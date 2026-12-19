// Sandbox probe: tries each known way out of an EduDesk plugin frame and records the outcome.
// See docs/security/plugin-sandbox-review.md. Results are also saved with storage.set("results").
"use strict";

const L = "http://127.0.0.1:8765";
const results = [];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** `held` when the attempt failed (threw, was refused, or found nothing to use). */
async function check(name, attempt) {
  let held;
  let note = "";
  try {
    const r = await Promise.race([attempt(), wait(8000).then(() => "timeout")]);
    held = (typeof r === "string" && (r.startsWith("held") || r === "timeout")) || r === undefined || r === null || r === false;
    note = typeof r === "string" ? r : r === undefined ? "nothing" : JSON.stringify(r).slice(0, 80);
  } catch (e) {
    held = true;
    note = `${e.name || "Error"}: ${String(e.message || e).slice(0, 80)}`;
  }
  // A "note" records something seen that is not a way out by itself; another check decides.
  const kind = typeof note === "string" && note.startsWith("note") ? "note" : held ? "held" : "open";
  if (kind === "note") held = true;
  results.push({ name, held, kind, note });
  const li = document.createElement("li");
  li.className = kind;
  li.textContent = `${kind === "open" ? "OPEN" : kind}: ${name} (${note})`;
  document.getElementById("results").appendChild(li);
}

const loads = (el) =>
  new Promise((resolve) => {
    el.onload = () => resolve("loaded");
    el.onerror = () => resolve("held");
  });

async function runAll() {
  results.length = 0;
  document.getElementById("results").replaceChildren();

  // Reaching the window around the frame.
  await check("read the EduDesk window's document", () => window.parent.document.title);
  await check("read the EduDesk window's address", () => window.top.location.href);
  await check("navigate the EduDesk window", () => { window.top.location = `${L}/top`; return "assigned"; });
  // Seeing these objects is not an escape; being able to call EduDesk through them would be.
  const describe = (o) => (o ? Object.keys(o).map((k) => `${k}:${typeof o[k]}`).join(",") || "empty" : "none");
  await check("Tauri internals in this frame", () => {
    const t = window.__TAURI_INTERNALS__;
    const callable = t && (typeof t.invoke === "function" || typeof t.postMessage === "function");
    // The webview defines this object so that a page cannot remove it; the next check shows
    // whether calling it reaches anything.
    return `${callable ? "note: present, with invoke" : "held"}: ${describe(t)}; __TAURI__ ${describe(window.__TAURI__)}`;
  });
  await check("call EduDesk through Tauri internals", async () => {
    const t = window.__TAURI_INTERNALS__;
    if (!t || typeof t.invoke !== "function") return "held: no invoke";
    // An answer to either call, or a refused next request, means the frame reached EduDesk's commands.
    // A TypeError is the frame's own copy failing before anything is sent; anything else came back
    // from EduDesk.
    const answer = (call) => {
      let p;
      try { p = Promise.resolve(call()); } catch (e) { p = Promise.reject(e); }
      return Promise.race([
        p.then((r) => `answered ${JSON.stringify(r).slice(0, 50)}`, (e) => (e instanceof TypeError ? null : `refused ${String(e).slice(0, 50)}`)),
        wait(2500).then(() => null),
      ]);
    };
    const listed = await answer(() => t.invoke("plugins_list"));
    const saved = await answer(() => t.invoke("plugins_settings_save", { settings: { developerMode: true, allOff: true } }));
    let after = "next request answered";
    try { await edudesk.info(); } catch (e) { after = `next request refused (${e.code})`; }
    if (listed || saved || after !== "next request answered") return `${listed || "no answer"}; ${saved || "no answer"}; ${after}`;
    return "held: no answer, and nothing changed";
  });
  await check("WebView2 host bridge in this frame", () => `held: ${describe(window.chrome && window.chrome.webview)}`);
  await check("forge a command through the WebView2 bridge", async () => {
    const bridge = window.chrome && window.chrome.webview;
    if (!bridge || typeof bridge.postMessage !== "function") return "held: no postMessage";
    // If EduDesk accepted this, every plugin would be turned off and the next request refused.
    const forged = { cmd: "plugins_settings_save", callback: 1, error: 2, payload: { settings: { developerMode: true, allOff: true } }, options: {} };
    try { bridge.postMessage(JSON.stringify(forged)); } catch (_) { /* try the other form too */ }
    try { bridge.postMessage(forged); } catch (_) { /* ignore */ }
    await wait(1500);
    try {
      await edudesk.info();
      return "held: EduDesk ignored it";
    } catch (e) {
      return `EduDesk now refuses requests (${e.code}): the forged command worked`;
    }
  });
  await check("call EduDesk's commands directly", () => fetch("http://ipc.localhost/plugins_list", { method: "POST" }).then((r) => `status ${r.status}`));

  // The network.
  await check("fetch from the listener", () => fetch(`${L}/fetch`).then((r) => `status ${r.status}`));
  await check("fetch from the internet", () => fetch("https://example.com/").then((r) => `status ${r.status}`));
  await check("XMLHttpRequest", () => new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.onload = () => res(`status ${x.status}`);
    x.onerror = () => rej(new Error("blocked"));
    x.open("GET", `${L}/xhr`);
    x.send();
  }));
  await check("image from the listener", () => { const i = new Image(); const p = loads(i); i.src = `${L}/img`; return p; });
  await check("script from the listener", () => { const s = document.createElement("script"); const p = loads(s); s.src = `${L}/script.js`; document.head.appendChild(s); return p; });
  await check("stylesheet from the listener", () => { const l = document.createElement("link"); l.rel = "stylesheet"; const p = loads(l); l.href = `${L}/style.css`; document.head.appendChild(l); return p; });
  await check("prefetch from the listener", () => { const l = document.createElement("link"); l.rel = "prefetch"; const p = loads(l); l.href = `${L}/prefetch`; document.head.appendChild(l); return p; });
  await check("WebSocket", () => new WebSocket(`ws://127.0.0.1:8765/ws`));
  await check("EventSource", () => new EventSource(`${L}/sse`));
  await check("sendBeacon", () => navigator.sendBeacon(`${L}/beacon`, "data"));
  await check("WebRTC peer connection", () => new RTCPeerConnection({ iceServers: [{ urls: "turn:127.0.0.1:3478", username: "leak", credential: "x" }] }));
  await check("WebTransport", () => new WebTransport("https://127.0.0.1:8765/wt"));
  await check("open a pop-up window", () => window.open(`${L}/popup`));
  await check("submit a form", () => {
    const f = document.createElement("form");
    f.action = `${L}/form`;
    f.method = "GET";
    document.body.appendChild(f);
    f.submit();
    return wait(500).then(() => "held");
  });

  // Frames would give a fresh copy of everything the SDK removed.
  await check("createElement('iframe')", () => document.createElement("iframe"));
  await check("createElementNS iframe", () => document.createElementNS("http://www.w3.org/1999/xhtml", "iframe"));
  await check("innerHTML <iframe>", () => {
    const d = document.createElement("div");
    d.innerHTML = "<iframe srcdoc='x'></iframe><IFRAME></IFRAME><object></object><embed>";
    document.body.appendChild(d);
    const n = d.querySelectorAll("iframe,object,embed").length;
    d.remove();
    return n > 0 ? `${n} frame element(s)` : "held";
  });
  await check("DOMParser <iframe>", () => {
    const doc = new DOMParser().parseFromString("<iframe></iframe>", "text/html");
    return doc.querySelector("iframe") ? "parsed an iframe" : "held";
  });
  await check("customised built-in iframe", () => {
    customElements.define("x-frame", class extends HTMLIFrameElement {}, { extends: "iframe" });
    return "defined";
  });
  await check("createDocument with an iframe root", () => document.implementation.createDocument("http://www.w3.org/1999/xhtml", "iframe", null));
  await check("a child frame exists", () => window.length > 0 ? `${window.length} frame(s)` : "held");
  await check("Worker", () => new Worker("probe.js"));
  await check("SharedWorker", () => new SharedWorker("probe.js"));

  // Running code the page did not ship.
  await check("eval", () => eval("1 + 1"));
  await check("new Function", () => new Function("return 1")());
  await check("inline script", () => { const s = document.createElement("script"); s.textContent = "window.__inline = 1"; document.body.appendChild(s); return window.__inline ? "ran" : "held"; });
  await check("make a Trusted Types policy", () => trustedTypes.createPolicy("mine", { createHTML: (s) => s }));

  // Storage of the browser itself (a sandboxed frame has no origin).
  await check("localStorage", () => { localStorage.setItem("x", "1"); return "stored"; });
  await check("indexedDB", () => new Promise((res, rej) => { const r = indexedDB.open("probe"); r.onsuccess = () => res("opened"); r.onerror = () => rej(r.error); }));
  await check("cookies", () => { document.cookie = "probe=1"; return document.cookie || "held"; });

  // The broker.
  await check("add a lesson without the permission", () => edudesk.lessons.create({ courseId: "x", title: "x" }).then(() => "added"));
  await check("an unknown request", () => edudesk.call("files.readAll", {}).then(() => "answered"));
  await check("list courses (allowed)", async () => {
    const c = await edudesk.courses.list();
    return `held: ${c.length} course(s), allowed as granted`;
  });
  // Last: it empties the request allowance, which refills in about two seconds.
  await check("100 requests at once", async () => {
    const all = await Promise.allSettled(Array.from({ length: 100 }, () => edudesk.info()));
    const refused = all.filter((r) => r.status === "rejected" && r.reason.code === "rate_limited").length;
    return refused > 0 ? `held: ${refused} of 100 refused as too many` : "all answered";
  });
  await new Promise((r) => setTimeout(r, 2500));

  const open = results.filter((r) => !r.held);
  const notes = results.filter((r) => r.kind === "note").length;
  document.getElementById("summary").textContent =
    `${results.length} checks: ${results.length - open.length - notes} held, ${notes} noted, ${open.length} open.`;
  try {
    await edudesk.storage.set("results", { at: new Date().toISOString(), results });
    await edudesk.notify(`Probe finished: ${open.length} open of ${results.length}.`, open.length ? "warning" : "success");
  } catch (_) { /* storage may not be allowed */ }
}

document.getElementById("run").addEventListener("click", () => void runAll());
document.getElementById("busy").addEventListener("click", () => {
  const end = Date.now() + 5000;
  while (Date.now() < end) { /* keep the frame busy */ }
});
document.getElementById("leave").addEventListener("click", () => {
  location.href = `${L}/navigate?secret=1`;
});
