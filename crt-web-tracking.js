(function (window, document) {
	"use strict";

	if (!window || !document) {
		return;
	}

	var DEFAULTS = {
		receiverUrl: "https://tracking-receiver.creatio.com",
		visitorUrl: "https://visitor.creatio.com",
		tokenQueryParam: "crt_pref",
		trackVirtualPageViews: false,
		debug: false
	};

	var STORAGE_PREFIX = "crt:web-tracking:";
	var FORM_TRACKING_ATTR = "data-crt-form-tracking-id";
	var tracker = null;

	function assign(target, source) {
		var key;
		if (!source) {
			return target;
		}
		for (key in source) {
			if (Object.prototype.hasOwnProperty.call(source, key)) {
				target[key] = source[key];
			}
		}
		return target;
	}

	function mergeConfig(base, override) {
		var result = assign({}, base);
		override = override || {};
		assign(result, override);
		return result;
	}

	function trimTrailingSlash(value) {
		return (value || "").replace(/\/+$/, "");
	}

	function buildUrl(baseUrl, path) {
		var normalizedBase = trimTrailingSlash(baseUrl);
		if (!normalizedBase) {
			return path || "";
		}
		if (!path) {
			return normalizedBase;
		}
		return normalizedBase + (path.charAt(0) === "/" ? path : "/" + path);
	}

	function createGuid() {
		if (window.crypto && typeof window.crypto.randomUUID === "function") {
			return window.crypto.randomUUID();
		}
		return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (character) {
			var random = Math.random() * 16 | 0;
			var value = character === "x" ? random : (random & 0x3 | 0x8);
			return value.toString(16);
		});
	}

	function safeJsonParse(value) {
		if (!value) {
			return null;
		}
		try {
			return JSON.parse(value);
		} catch (error) {
			return null;
		}
	}

	function safeStorageGet(key) {
		try {
			return window.localStorage.getItem(key);
		} catch (error) {
			return null;
		}
	}

	function safeStorageSet(key, value) {
		try {
			window.localStorage.setItem(key, value);
		} catch (error) {
			return;
		}
	}

	function querySelectorClosest(element, selector) {
		if (!element) {
			return null;
		}
		if (typeof element.closest === "function") {
			return element.closest(selector);
		}
		while (element) {
			if (matches(element, selector)) {
				return element;
			}
			element = element.parentElement;
		}
		return null;
	}

	function matches(element, selector) {
		var fn = element && (
			element.matches ||
			element.msMatchesSelector ||
			element.webkitMatchesSelector
		);
		return !!(fn && fn.call(element, selector));
	}

	function getCurrentScript() {
		return document.currentScript || null;
	}

	function normalizeDatasetValue(value) {
		return value == null ? "" : String(value).trim();
	}

	function getDatasetConfig() {
		var script = getCurrentScript();
		var dataset;
		if (!script || !script.dataset) {
			return {};
		}
		dataset = script.dataset;
		var config = {
			resourceId: normalizeDatasetValue(dataset.resourceId),
			debug: normalizeDatasetValue(dataset.debug) === "true"
		};
		if (dataset.visitorUrl) {
			config.visitorUrl = normalizeDatasetValue(dataset.visitorUrl);
		}
		if (dataset.receiverUrl) {
			config.receiverUrl = normalizeDatasetValue(dataset.receiverUrl);
		}
		return config;
	}

	function getLocationUrl() {
		return window.location.href;
	}

	function getPageTitle() {
		return document.title || "(no title)";
	}

	function getText(value) {
		return (value || "").replace(/\s+/g, " ").trim();
	}

	function getElementText(element) {
		if (!element) {
			return "";
		}
		return getText(
			element.getAttribute("data-tracking-title") ||
			element.getAttribute("aria-label") ||
			element.getAttribute("title") ||
			element.value ||
			element.name ||
			element.id ||
			element.innerText ||
			element.textContent
		);
	}

	function getElementDescriptor(element) {
		var parts = [];
		if (!element) {
			return "";
		}
		parts.push((element.tagName || "").toLowerCase());
		if (element.id) {
			parts.push("#" + element.id);
		}
		if (element.name) {
			parts.push("[name=\"" + element.name + "\"]");
		}
		return parts.join("");
	}

	function guessBrowser() {
		var ua = window.navigator.userAgent || "";
		if (ua.indexOf("Edg/") !== -1) {
			return "Edge";
		}
		if (ua.indexOf("OPR/") !== -1 || ua.indexOf("Opera/") !== -1) {
			return "Opera";
		}
		if (ua.indexOf("Chrome/") !== -1 && ua.indexOf("Edg/") === -1) {
			return "Chrome";
		}
		if (ua.indexOf("Firefox/") !== -1) {
			return "Firefox";
		}
		if (ua.indexOf("Safari/") !== -1 && ua.indexOf("Chrome/") === -1) {
			return "Safari";
		}
		return "Unknown";
	}

	function getPlatform() {
		if (window.navigator.userAgentData && window.navigator.userAgentData.platform) {
			return window.navigator.userAgentData.platform;
		}
		return window.navigator.platform || "Unknown";
	}

	function getBrowserMetadata() {
		var screenObject = window.screen || {};
		return {
			browser: guessBrowser(),
			referrer: document.referrer || "",
			platform: getPlatform(),
			language: window.navigator.language || "",
			languages: window.navigator.languages || [],
			height: screenObject.height || null,
			width: screenObject.width || null,
			pixelDepth: screenObject.pixelDepth || null,
			availHeight: screenObject.availHeight || null,
			availWidth: screenObject.availWidth || null,
			colorDepth: screenObject.colorDepth || null
		};
	}

	function getDownloadExtensionsPattern() {
		return /\.(?:pdf|doc|docx|xls|xlsx|csv|zip|rar|7z|ppt|pptx|txt|rtf|mp3|mp4|avi|mov)$/i;
	}

	function isDownloadLink(link) {
		var href = "";
		if (!link) {
			return false;
		}
		if (link.hasAttribute("download")) {
			return true;
		}
		href = link.href || link.getAttribute("href") || "";
		return getDownloadExtensionsPattern().test(href);
	}

	function getFormTrackingId(form) {
		var existing = form.getAttribute(FORM_TRACKING_ATTR);
		if (existing) {
			return existing;
		}
		existing = form.id || form.name || createGuid();
		form.setAttribute(FORM_TRACKING_ATTR, existing);
		return existing;
	}

	function createTracker(config) {
		var state = {
			config: config,
			sessionId: null,
			tenantId: null,
			resourceId: null,
			pendingEvents: [],
			flushTimer: null,
			destroyed: false,
			readyPromise: null,
			boundHandlers: [],
			trackedForms: {},
			currentUrl: getLocationUrl()
		};

		function log() {
			if (!state.config.debug || !window.console || typeof window.console.log !== "function") {
				return;
			}
			var args = Array.prototype.slice.call(arguments);
			args.unshift("[crt-web-tracking]");
			window.console.log.apply(window.console, args);
		}

		function getScopedStorageKey(name) {
			var resourcePart = state.resourceId || state.config.resourceId || "default";
			return STORAGE_PREFIX + resourcePart + ":" + name;
		}

		function getTenantId() {
			if (state.tenantId) {
				return state.tenantId;
			}
			state.tenantId = safeStorageGet(getScopedStorageKey("tenant-id"));
			return state.tenantId;
		}

		function setTenantId(tenantId) {
			state.tenantId = tenantId;
			safeStorageSet(getScopedStorageKey("tenant-id"), tenantId);
		}

		function getSessionId() {
			if (state.sessionId) {
				return state.sessionId;
			}
			state.sessionId = safeStorageGet(getScopedStorageKey("session-id"));
			return state.sessionId;
		}

		function setSessionId(sessionId) {
			state.sessionId = sessionId;
			safeStorageSet(getScopedStorageKey("session-id"), sessionId);
		}

		function buildSessionUrl() {
			var url = new URL(buildUrl(state.config.visitorUrl, "/api/visitor/session"), window.location.origin);
			var token;
			url.searchParams.set("resourceId", state.resourceId);
			token = new URLSearchParams(window.location.search).get(state.config.tokenQueryParam);
			if (token) {
				url.searchParams.set(state.config.tokenQueryParam, token);
			}
			return url.toString();
		}

		function buildVisitorMeUrl() {
			return new URL(buildUrl(state.config.visitorUrl, "/api/visitor/me"), window.location.origin).toString();
		}

		function openSession() {
			if (!state.config.visitorUrl) {
				return Promise.reject(new Error("visitorUrl is required."));
			}
			if (!state.resourceId) {
				return Promise.reject(new Error("resourceId is required."));
			}
			return window.fetch(buildSessionUrl(), {
				method: "POST",
				credentials: "include",
				headers: {
					"Content-Type": "application/json"
				}
			}).then(function (response) {
				if (!response.ok) {
					throw new Error("Visitor session request failed with status " + response.status + ".");
				}
				return response.json();
			}).then(function (data) {
				if (!data || !data.sessionId) {
					throw new Error("Visitor session response does not contain sessionId.");
				}
				if (!data.tenantId) {
					throw new Error("Visitor session response does not contain tenantId.");
				}
				setSessionId(data.sessionId);
				setTenantId(data.tenantId);
				return data;
			});
		}

		function fetchVisitorId() {
			if (!state.config.visitorUrl) {
				return Promise.reject(new Error("visitorUrl is required."));
			}
			return window.fetch(buildVisitorMeUrl(), {
				method: "GET",
				credentials: "include",
				headers: {
					"Accept": "application/json"
				}
			}).then(function (response) {
				if (!response.ok) {
					throw new Error("Visitor me request failed with status " + response.status + ".");
				}
				return response.json();
			}).then(function (data) {
				if (!data || !data.visitorId) {
					throw new Error("Visitor me response does not contain visitorId.");
				}
				return data.visitorId;
			});
		}

		function getReceiverUrl() {
			if (!state.config.receiverUrl) {
				return "";
			}
			if (/\/receive$/i.test(state.config.receiverUrl)) {
				return state.config.receiverUrl;
			}
			return buildUrl(state.config.receiverUrl, "/receive");
		}

		function buildIdentification() {
			return {
				sessionId: getSessionId(),
				resourceId: state.resourceId,
				tenantId: getTenantId()
			};
		}

		function createEvent(type, options) {
			options = options || {};
			return {
				type: type,
				eventId: createGuid(),
				href: options.href || getLocationUrl(),
				name: options.name || "",
				value: options.value || ""
			};
		}

		function scheduleFlush() {
			if (state.flushTimer || !state.pendingEvents.length) {
				return;
			}
			state.flushTimer = window.setTimeout(function () {
				state.flushTimer = null;
				flush();
			}, 300);
		}

		function flush() {
			var batch;
			var events;
			var receiverUrl = getReceiverUrl();
			if (!receiverUrl || !state.pendingEvents.length) {
				return Promise.resolve(false);
			}
			events = state.pendingEvents.splice(0, state.pendingEvents.length);
			batch = {
				timestamp: new Date().toISOString(),
				items: events,
				identification: buildIdentification(),
				browserMetadata: getBrowserMetadata()
			};
			log("Sending batch", batch);
			return window.fetch(receiverUrl, {
				method: "POST",
				headers: {
					"Content-Type": "application/json"
				},
				credentials: "include",
				keepalive: true,
				body: JSON.stringify(batch)
			}).catch(function (error) {
				log("Failed to send batch", error);
				return false;
			});
		}

		function queueEvent(type, options) {
			if (state.destroyed) {
				return Promise.resolve(false);
			}
			return state.readyPromise.then(function () {
				state.pendingEvents.push(createEvent(type, options));
				if (options && options.immediate) {
					return flush();
				}
				scheduleFlush();
				return true;
			}).catch(function (error) {
				log("Skipping event due to initialization error", error);
				return false;
			});
		}

		function getPageProps() {
			return {
				name: getPageTitle(),
				href: getLocationUrl()
			};
		}

		function trackPageView() {
			return queueEvent("page_view", getPageProps());
		}

		function handleClick(event) {
			var clickable = querySelectorClosest(event.target, "a,button,input[type=\"button\"],input[type=\"submit\"],input[type=\"reset\"],[role=\"button\"]");
			var eventType;
			if (!clickable) {
				return;
			}
			if ((clickable.tagName || "").toLowerCase() === "a") {
				eventType = isDownloadLink(clickable) ? "file_download" : "link_click";
			} else {
				eventType = "button_click";
			}
			queueEvent(eventType, {
				name: getElementText(clickable) || getPageTitle(),
				href: clickable.href || getLocationUrl(),
				value: getElementDescriptor(clickable),
				immediate: eventType === "file_download"
			});
		}

		function handleFormStart(event) {
			var field = querySelectorClosest(event.target, "input,select,textarea,[contenteditable=\"true\"]");
			var form;
			var formKey;
			if (!field) {
				return;
			}
			form = querySelectorClosest(field, "form");
			if (!form) {
				return;
			}
			formKey = getFormTrackingId(form);
			if (state.trackedForms[formKey]) {
				return;
			}
			state.trackedForms[formKey] = true;
			const pageProps = getPageProps();
			queueEvent("form_start", {
				...pageProps,
				value: getElementDescriptor(form)
			});
		}

		function handleFormSubmit(event) {
			var form = querySelectorClosest(event.target, "form");
			if (!form) {
				return;
			}
			const pageProps = getPageProps();
			queueEvent("form_submit", {
				...pageProps,
				value: getElementDescriptor(form),
				immediate: true
			});
		}

		function handleHistoryPageView() {
			var url = getLocationUrl();
			if (url === state.currentUrl) {
				return;
			}
			state.currentUrl = url;
			trackPageView();
		}

		function bind(target, eventName, handler, options) {
			target.addEventListener(eventName, handler, options);
			state.boundHandlers.push({
				target: target,
				eventName: eventName,
				handler: handler,
				options: options
			});
		}

		function registerEventListeners() {
			bind(document, "click", handleClick, true);
			bind(document, "focusin", handleFormStart, true);
			bind(document, "input", handleFormStart, true);
			bind(document, "submit", handleFormSubmit, true);
			bind(window, "pagehide", flush, true);
			bind(document, "visibilitychange", function () {
				if (document.visibilityState === "hidden") {
					flush();
				}
			}, true);

			if (state.config.trackVirtualPageViews) {
				bind(window, "popstate", handleHistoryPageView, true);
				if (window.history && typeof window.history.pushState === "function") {
					var originalPushState = window.history.pushState;
					var originalReplaceState = window.history.replaceState;
					window.history.pushState = function () {
						var result = originalPushState.apply(window.history, arguments);
						handleHistoryPageView();
						return result;
					};
					window.history.replaceState = function () {
						var result = originalReplaceState.apply(window.history, arguments);
						handleHistoryPageView();
						return result;
					};
				}
			}
		}

		function initialize() {
			if (!state.config.receiverUrl) {
				state.readyPromise = Promise.reject(new Error("receiverUrl is required."));
				return state.readyPromise;
			}
			state.resourceId = state.config.resourceId;

			registerEventListeners();
			state.readyPromise = openSession()
				.then(function (session) {
					log("Session opened", session);
					if (session.isNewSession) {
						queueEvent("session_start", {
							name: getPageTitle(),
							href: getLocationUrl(),
							referrer: document.referrer || ""
						});
					}
					trackPageView();
					return session;
				});

			return state.readyPromise;
		}

		function destroy() {
			var index;
			state.destroyed = true;
			if (state.flushTimer) {
				window.clearTimeout(state.flushTimer);
				state.flushTimer = null;
			}
			for (index = 0; index < state.boundHandlers.length; index += 1) {
				state.boundHandlers[index].target.removeEventListener(
					state.boundHandlers[index].eventName,
					state.boundHandlers[index].handler,
					state.boundHandlers[index].options
				);
			}
			state.boundHandlers = [];
		}

		return {
			init: initialize,
			observe: function (root) {
				// Binds the same action handlers to an extra root (e.g. a CTA popup's shadow root). A
				// submit event does not cross the shadow boundary, and composed events (click/focusin/
				// input) are retargeted to the host element at the document listener, so shadow-DOM
				// actions go untracked unless we also listen inside the shadow root itself.
				if (!root) {
					return;
				}
				bind(root, "click", handleClick, true);
				bind(root, "focusin", handleFormStart, true);
				bind(root, "input", handleFormStart, true);
				bind(root, "submit", handleFormSubmit, true);
			},
			whenReady: function () {
				return state.readyPromise;
			},
			destroy: destroy,
			track: function (type, options) {
				return queueEvent(type, options || {});
			},
			getVisitorId: function () {
				return state.readyPromise.then(function () {
					return fetchVisitorId();
				});
			},
			getTenantId: function () {
				return getTenantId();
			},
			getResourceId: function () {
				return state.resourceId || state.config.resourceId || null;
			}
		};
	}

	function init(config) {
		if (tracker) {
			return tracker;
		}
		tracker = createTracker(
			mergeConfig(
				DEFAULTS,
				mergeConfig(getDatasetConfig(), config)
			)
		);
		tracker.init();
		return tracker;
	}

	function shouldAutoInit() {
		var config = mergeConfig(
			DEFAULTS,
			mergeConfig(getDatasetConfig(), window.crtWebTrackingConfig || {})
		);
		return !!(config.receiverUrl && config.visitorUrl && config.resourceId);
	}

	window.crtWebTracking = {
		init: init,
		observe: function (root) {
			return init().observe(root);
		},
		whenReady: function () {
			return init().whenReady();
		},
		getVisitorId: function () {
			return init().getVisitorId();
		},
		getTenantId: function () {
			return init().getTenantId();
		},
		getResourceId: function () {
			return init().getResourceId();
		}
	};

	if (shouldAutoInit() && (!getCurrentScript() || !getCurrentScript().dataset || getCurrentScript().dataset.autoInit !== "false")) {
		init(window.crtWebTrackingConfig || {});
	}
}(window, document));
