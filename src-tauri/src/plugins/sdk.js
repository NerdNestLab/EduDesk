/*
 * EduDesk plugin SDK (API version 1). EduDesk serves this file and puts it first in every plugin
 * page, so it runs before the plugin's own scripts. It does two things:
 *
 * 1. Hardening. The page's content security policy already blocks the network, frames, workers
 *    and forms. A few browser features are not covered by such a policy (peer-to-peer connections,
 *    and frames, which would give a fresh copy of every feature), so they are removed here before
 *    any plugin code runs. See docs/security/plugin-sandbox-review.md.
 * 2. The API: `window.edudesk`, which sends requests to EduDesk and returns promises.
 */
(() => {
  "use strict";
  const W = window;
  const lock = (obj, name, value) => {
    try {
      Object.defineProperty(obj, name, { value, writable: false, configurable: false, enumerable: false });
    } catch (_) {
      /* already locked or not present */
    }
  };

  // ── 1. Hardening ──────────────────────────────────────────────────────────────────────────
  for (const name of [
    "RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "RTCSessionDescription",
    "RTCIceCandidate", "RTCRtpSender", "RTCRtpReceiver", "RTCRtpTransceiver", "RTCDtlsTransport",
    "RTCIceTransport", "RTCSctpTransport", "RTCCertificate", "RTCEncodedAudioFrame",
    "RTCEncodedVideoFrame", "WebTransport", "WebSocket", "EventSource", "Worker", "SharedWorker",
    "XSLTProcessor", "BroadcastChannel",
  ]) {
    lock(W, name, undefined);
  }
  // The webview adds its own bridges to every frame. EduDesk does not answer them from a plugin
  // frame (the security review checks this), and they are removed as well so that stays true even
  // if the webview changes.
  for (const [obj, name] of [[W, "__TAURI_INTERNALS__"], [W, "__TAURI__"], [W, "__TAURI_IPC__"], [W.chrome, "webview"]]) {
    if (!obj) continue;
    const bridge = obj[name];
    if (bridge && typeof bridge === "object") {
      // Some of these cannot be removed from the window; empty them instead.
      for (const key of Object.getOwnPropertyNames(bridge)) {
        try { delete bridge[key]; } catch (_) { /* not deletable */ }
        lock(bridge, key, undefined);
      }
    }
    try { delete obj[name]; } catch (_) { /* not deletable */ }
    lock(obj, name, undefined);
  }
  try {
    lock(Navigator.prototype, "sendBeacon", undefined);
    lock(Navigator.prototype, "mediaDevices", undefined);
    lock(Navigator.prototype, "serviceWorker", undefined);
  } catch (_) { /* ignore */ }

  // No frames, objects or embeds: each would bring a new, unhardened copy of the browser's features.
  const FRAME_TAGS = new Set(["iframe", "frame", "frameset", "object", "embed", "portal", "fencedframe", "applet"]);
  const tagOf = (qualified) => String(qualified).toLowerCase().split(":").pop().trim();
  const refuse = () => {
    throw new DOMException("Plugins cannot create frames, objects or embeds.", "NotSupportedError");
  };
  const guardTag = (name) => {
    if (FRAME_TAGS.has(tagOf(name))) refuse();
  };
  const wrap = (proto, name, before) => {
    const original = proto[name];
    if (typeof original !== "function") return;
    lock(proto, name, function (...args) {
      before(args);
      return original.apply(this, args);
    });
  };
  wrap(Document.prototype, "createElement", (a) => guardTag(a[0]));
  wrap(Document.prototype, "createElementNS", (a) => guardTag(a[1]));
  wrap(DOMImplementation.prototype, "createDocument", (a) => {
    if (a[1]) guardTag(a[1]);
  });
  if (W.CustomElementRegistry) {
    wrap(CustomElementRegistry.prototype, "define", (a) => {
      const ext = a[2] && a[2].extends;
      if (ext) guardTag(ext);
    });
  }
  // HTML written as text (innerHTML, insertAdjacentHTML, DOMParser, document.write, ...) passes
  // through this filter: frame tags become plain text. The page's policy lets only this one
  // policy exist, so a plugin cannot make its own.
  const FRAME_RE = /<(\/?\s*)(i?frame|frameset|object|embed|portal|fencedframe|applet)(?=[\s/>]|$)/gi;
  const filterHtml = (s) => String(s).replace(FRAME_RE, "&lt;$1$2");
  if (W.trustedTypes && W.trustedTypes.createPolicy) {
    try {
      W.trustedTypes.createPolicy("default", {
        createHTML: filterHtml,
        createScript: () => null,
        createScriptURL: (u) => u,
      });
    } catch (_) { /* a policy already exists: the page cannot set HTML from text at all */ }
  }
  wrap(Document.prototype, "execCommand", (a) => {
    if (String(a[0]).toLowerCase() === "inserthtml" && a.length > 2) a[2] = filterHtml(a[2]);
  });

  // ── 2. The API ────────────────────────────────────────────────────────────────────────────
  const parent = W.parent;
  const pending = new Map();
  let seq = 0;
  const themeListeners = new Set();

  const applyTheme = (msg) => {
    const root = document.documentElement;
    root.dataset.theme = msg.theme === "dark" ? "dark" : "light";
    const vars = msg.vars && typeof msg.vars === "object" ? msg.vars : {};
    for (const [k, v] of Object.entries(vars)) {
      if (/^--ed-[a-z0-9-]+$/.test(k) && typeof v === "string" && v.length < 100) root.style.setProperty(k, v);
    }
    for (const fn of themeListeners) {
      try { fn(root.dataset.theme); } catch (_) { /* ignore */ }
    }
  };

  W.addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data;
    if (!m || m.edudesk !== 1) return;
    if (m.event === "theme") return applyTheme(m);
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    clearTimeout(p.timer);
    if (m.ok) p.resolve(m.result);
    else {
      const err = new Error((m.error && m.error.message) || "The request failed.");
      err.code = (m.error && m.error.code) || "error";
      p.reject(err);
    }
  });

  const call = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        const err = new Error("EduDesk did not answer in time.");
        err.code = "timeout";
        reject(err);
      }, 30000);
      pending.set(id, { resolve, reject, timer });
      parent.postMessage({ edudesk: 1, id, method: String(method), params: params || {} }, "*");
    });

  // Tell EduDesk what the sandbox blocked (shown in the plugin's activity log).
  document.addEventListener("securitypolicyviolation", (e) => {
    call("sandbox.violation", { directive: e.effectiveDirective || e.violatedDirective, blocked: String(e.blockedURI || "") }).catch(() => {});
  });

  const api = Object.freeze({
    apiVersion: 1,
    call,
    info: () => call("app.info"),
    courses: Object.freeze({
      list: () => call("courses.list"),
      outcomes: (courseId) => call("courses.outcomes", { courseId }),
      units: (courseId) => call("courses.units", { courseId }),
    }),
    lessons: Object.freeze({
      list: (courseId) => call("lessons.list", { courseId }),
      get: (lessonId) => call("lessons.get", { lessonId }),
      create: (lesson) => call("lessons.create", lesson),
    }),
    storage: Object.freeze({
      get: (key) => call("storage.get", { key }),
      set: (key, value) => call("storage.set", { key, value }),
      delete: (key) => call("storage.delete", { key }),
      keys: () => call("storage.keys"),
    }),
    notify: (text, tone) => call("ui.notify", { text, tone }),
    onTheme: (fn) => {
      themeListeners.add(fn);
      return () => themeListeners.delete(fn);
    },
  });
  lock(W, "edudesk", api);
})();
