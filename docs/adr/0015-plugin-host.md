# ADR 0015: Plugin host (Milestone 15)

Status: accepted, 2026-12-19

Scope from docs/08 P6 and ADR 0014 §1: M15 is the plugin host: running other people's code in EduDesk safely, with permissions the teacher controls and a security review. The design starts from docs/02 §2.10. The author guide is [docs/plugins.md](../plugins.md); the security review is [docs/security/plugin-sandbox-review.md](../security/plugin-sandbox-review.md). Acceptance: the checklist at the end of this ADR.

## 1. What a plugin is

**Context.** Teachers and colleagues want small tools (counters, timers, checklists, generators) without waiting for a release. Anything that runs inside EduDesk sits next to student records, grades and API keys, so a plugin must not be able to do more than the teacher allowed, and it must not be able to reach the internet with what it read.

**Decision.** A plugin is a page made of **static web files** (HTML, JavaScript, CSS, pictures, fonts; no native code, no Node, no WebAssembly host functions) and a `plugin.json` manifest, shared as a `.edplugin` zip. The manifest gives a reverse-DNS id, name, version, description, author, an `https://` homepage, the oldest EduDesk it runs on, the entry page and the permissions it asks for (docs/plugins.md §2). Limits: 500 files, 10 MB each, 25 MB in all, 5,000 zip entries, 64 KB manifest; only listed file types are kept; a path with `..`, a reserved Windows name or a duplicate (ignoring case) is refused; a page that contains a frame, object or embed tag is refused.

A plugin adds one page, opened from **Plugins** (a module, off by default). It cannot add menu items, commands, editors or anything to other pages in this milestone.

**Alternatives.** WebAssembly backends via Extism (docs/02 §2.10) were left for later: nothing in M15 needs code outside the page. Loading plugins as JavaScript modules into the window was rejected outright: they would share the window's privileges.

## 2. The sandbox

**Decision.** Five layers, each of which on its own blocks the plain ways out:

1. **The frame.** The page runs in an `<iframe sandbox="allow-scripts">`: an opaque origin with no access to the window, its storage or cookies, no pop-ups, no forms, no top-level navigation, no downloads, and `allow=""` (no camera, microphone, geolocation and so on).
2. **Its own address.** Plugin files are served by the custom protocol `edplugin` (`http://edplugin.localhost/<id>/…` on Windows), never by the window's own origin and never from disk directly. Only an installed, running plugin's own files are served, and each file only if its size and SHA-256 still match what was recorded at install. Only `GET`.
3. **Its own content policy**, sent with every page: `default-src 'none'`; scripts and styles from the plugin's own folder and the SDK only (styles may also be inline); pictures and fonts also from `data:`; `connect-src`, `frame-src`, `child-src`, `worker-src`, `object-src`, `media-src`, `manifest-src`, `form-action` and `base-uri` all `'none'`; Trusted Types required; `webrtc 'block'`; `sandbox allow-scripts`. Other files are served with `default-src 'none'; sandbox`, so nothing runs if one is opened as a page. Also `nosniff`, `no-store`, `no-referrer`, DNS prefetch off and a Permissions-Policy that turns off every device feature.
4. **The SDK**, which EduDesk puts first in every page, before the plugin's scripts. It removes and locks what a content policy does not fully cover: WebRTC (`RTCPeerConnection` and its relatives), WebTransport, WebSocket, EventSource, workers, `BroadcastChannel`, `XSLTProcessor`, `sendBeacon`, `mediaDevices` and `serviceWorker`. It refuses every way to create a frame, object or embed (`createElement`, `createElementNS`, `createDocument`, customised built-ins), and installs the page's only allowed Trusted Types policy, which turns frame tags in HTML written as text into plain text and refuses scripts written as text. It empties the webview's own bridges (`__TAURI_INTERNALS__`, `__TAURI__`, `chrome.webview`). It then exposes the API as a frozen `window.edudesk`.
5. **The window's content policy** (`tauri.conf.json`) allows frames only from the `edplugin` addresses.

A page that navigates anywhere is **stopped**: the frame's second load is taken as a navigation, the page is replaced by a notice, and the plugin's Activity records it. A plugin is one page.

**Alternatives.** A separate webview window per plugin was considered: stronger isolation (its own process) but no way, in Tauri 2 on all three platforms, to stop it from opening network connections, and much heavier. Kept for later if the review finds the frame insufficient. Serving plugins from `data:` or `blob:` URLs was rejected: they would inherit parts of the window's policy and could not have their own.

## 3. Trust: signatures and Developer mode

**Decision.** A plugin may carry `signature.json`: an ed25519 signature over `"EduDesk plugin signature v1\n"` followed by `"<path>\n<sha256>\n"` for every other file, sorted by path. EduDesk checks it with `verify_strict`. A plugin is:

- **verified** when the key is one EduDesk ships with (`TRUSTED_KEYS`; empty until the community library, M16, has a publisher key);
- **signed** when the key is unknown: it installs, the key's fingerprint is shown, and the key is **pinned**: a later version signed by another key (or not signed) is refused;
- **unsigned**: it installs and runs only with **Developer mode** on, which also allows installing from a folder. Turning Developer mode off stops unsigned and folder plugins at once.

A signature that does not match is always refused, Developer mode or not. Signing is done with `cargo run --example edplugin -- keygen | pack … --key …`.

**Alternatives.** Requiring signatures from a central authority was rejected for M15: there is no authority yet, and teachers must be able to share a plugin between colleagues. Trust on first use with key pinning gives updates a guarantee without one.

## 4. Permissions and the broker

**Decision.** A plugin asks EduDesk for everything through `window.edudesk`, which posts a message to the window. The window's broker (`src/core/plugins/broker.ts`) relays a request only when it comes from a frame it opened, under the plugin that frame was opened for (never a name in the message), and answers only that frame. Rust (`plugins_call`) then checks, for every request: that the plugin is installed, turned on and not stopped, that all plugins are not turned off, Developer mode for unsigned and folder plugins, the permission, the request's size (256 KB) and the rate. Permissions:

| Permission | Allows |
|---|---|
| `courses:read` | Course names, codes, terms, units, chapters and learning outcomes. |
| `lessons:read` | Lesson titles, dates, status, objectives, timeline and section text, with student names replaced by `[student]`. Never the teacher's private notes or after-class reflections. |
| `lessons:write` | Adding new **draft** lessons. Never changing or deleting lessons. Unticked at install unless the teacher ticks it. |
| `storage` | Its own key-value store (`plugin_kv`): 5 MB, 1,000 keys, 256 KB per value. |
| `notifications` | Short messages in EduDesk's window, shown under the plugin's name. |

No permission gives students, groups, grades, attendance, the calendar, files, settings or AI; there is no network permission. The install dialog lists what a plugin asks for in plain words, and the teacher can untick any of it then or later. An update keeps what the teacher allowed; permissions it newly asks for are marked **New** and start unticked.

**Rate limits** (token buckets per plugin, in memory): 40 requests at once then 20 a second; adding lessons 5 then one every 6 s; messages 3 then one every 10 s; sandbox reports 5 then one every 6 s. A refused request is logged at most once every 10 s.

**Activity.** Every request is logged (`plugin_audit`): when, what was asked, what happened (done, refused, too many, failed, blocked) and a short detail (ids and counts, never the content). Installs, updates, permission changes, navigations, sandbox reports (only the host it tried to reach) and changed files are logged too. The last 1,000 entries per plugin are kept; the Activity dialog shows the newest 200.

**Kill switch.** "Turn off all plugins" stops every plugin at once without removing anything, and every request is refused while it is on. Each plugin also has its own switch.

**Alternatives.** Checking permissions in the window only was rejected: the window is a webview too, so Rust decides. `pii:students` and `net:<origin>` (docs/02 §2.10) were left out of this milestone: no plugin needs them yet, and each would need a review of its own.

## 5. Installing, updating, removing

**Decision.** Opening a file (or a folder in Developer mode) reads and checks it in Rust and keeps it there; the window gets a preview (name, version, trust, publisher key, permissions, warnings, or why it cannot be installed) and passes back only the chosen permissions. Installing writes the files to a staging folder, swaps it with the plugin's folder (keeping the old one aside until the database row is written), and records each file's size and SHA-256. Folders an interrupted install left behind are tidied at start-up. An update keeps what the teacher allowed and stored. Removing deletes the files, the record and the Activity; what the plugin stored is kept unless the teacher chooses to delete it, and comes back if it is installed again.

If an installed file is changed or removed, the file is not served, the plugin's card says so, and its Activity records it.

## 6. Where the code lives

- Rust `src-tauri/src/plugins/`: `mod.rs` (format, checks, signatures, trust, install, update, remove, settings, audit), `broker.rs` (requests, permissions, rate limits), `serve.rs` (the `edplugin` protocol, content policies, SDK injection), `commands.rs` (10 commands), `tool.rs` (packing and signing, shared with the `edplugin` example), `sdk.js`, `tests.rs`.
- Frontend `src/core/plugins/` (types, logic, typed commands with an in-memory browser preview, the window's broker) and `src/modules/plugins/PluginsPage.tsx`.
- Migration `0017_plugins.sql` (docs/03 §3.3n).
- `src-tauri/examples/edplugin.rs` (key generation and packing), `examples/plugins/lesson-word-count/` (an example plugin) and `docs/security/sandbox-probe/` (the escape probe used for the review).

## Not in this milestone

Plugins that add commands, menus, panels or editors to other pages; background plugins; WebAssembly backends; network access of any kind; access to students, grades, attendance, the calendar, files or AI; a plugin catalogue or automatic updates (M16 and M17); verified publisher keys (M16); several pages per plugin.

## Acceptance checklist

- A `.edplugin` file is read with limits, checked, previewed and installed; broken, oversized, path-escaping, frame-containing and wrongly signed plugins are refused ✔ (Rust tests; desktop).
- Unsigned and folder plugins need Developer mode, and stop when it is turned off; a signed plugin's key is pinned for updates ✔ (Rust tests; desktop: an update signed by another key was refused, the same key accepted).
- Plugins run in a sandboxed frame with their own content policy and the SDK first; the escape probe's 42 checks held, with one note, and nothing reached a local listener ✔ (desktop, Windows, in a production-configuration build; two residual risks and the untested platforms are in the security review).
- Every request is checked against what the teacher allowed, the rate limits and the switches, and is listed in the plugin's Activity without its data ✔ (Rust tests; vitest; desktop).
- `lessons:write` adds draft lessons only and is opt-in ✔ (Rust tests; desktop).
- A file changed after install is not loaded, and the teacher is told ✔ (Rust tests; desktop).
- Turning off all plugins stops every plugin at once ✔ (Rust tests; desktop).
- Removing a plugin keeps or deletes its stored data as chosen ✔ (Rust tests; desktop: removed keeping its data, checked in the database).
