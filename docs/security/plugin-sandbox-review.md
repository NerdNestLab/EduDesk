# Plugin sandbox security review (Milestone 15)

Date: 2026-12-19. Scope: the plugin host as built in M15 (ADR 0015): the `.edplugin` format and its checks, signatures and trust, the `edplugin` protocol and its content policies, the SDK's hardening, the window's broker, Rust's permission checks, rate limits, activity log and switches. Platform tested: **Windows 11, WebView2** (EduDesk's development platform). macOS (WKWebView) and Linux (WebKitGTK) were **not** tested; see §5.

## 1. What a plugin must not be able to do

| # | Threat | Expected |
|---|---|---|
| T1 | Send anything it can read to another computer (network, peer-to-peer, DNS, navigation) | Impossible |
| T2 | Read or change the EduDesk window, its storage, its cookies or its keychain entries | Impossible |
| T3 | Call EduDesk's own commands (Tauri IPC), directly or through the webview's bridges | Impossible |
| T4 | Get more than the teacher allowed: other permissions, students, grades, attendance, the calendar, files, AI, notes and reflections | Refused and logged |
| T5 | Change or delete the teacher's work | Only new draft lessons, only with `lessons:write` |
| T6 | Escape its own frame: pop-ups, top navigation, child frames, workers, forms, downloads | Impossible |
| T7 | Run code EduDesk did not install, or code changed after install | Not served |
| T8 | Be installed or updated by someone other than its publisher | Bad signatures refused; signed plugins' keys pinned; unsigned plugins only in Developer mode |
| T9 | Make EduDesk unusable (flooding, busy loops) | Limited; the teacher can stop it |

## 2. Method

1. **Unit tests** (`src-tauri/src/plugins/tests.rs`, 17 tests): manifest and path checks, zip limits, frame tags, signatures (valid, changed file, wrong key, unsigned), trust and Developer mode, key pinning on update, install and update without leftovers (an interrupted update is put back at start-up), removal keeping or deleting stored data, permissions and their checks for every request, masking of student names, no notes or reflections, draft-only lessons, storage quotas, rate limits, the kill switch, the activity log (no data), file checks when serving, the content policy of every page and file, and SDK injection.
2. **The escape probe** ([`sandbox-probe/`](sandbox-probe/)): an unsigned plugin (installed with Developer mode on) that tries 42 ways out and reports each as *held*, *noted* or *open*. A local listener ([`probe-listener.py`](probe-listener.py)) logs every HTTP request to `127.0.0.1:8765` and every TCP or UDP packet to `127.0.0.1:3478` (where the probe's WebRTC check points its TURN server). A check only counts as held if the listener also received nothing.
3. **The desktop app**, on a copy of a workspace, in two builds: `tauri dev` and a build with the production configuration (`tauri build --debug --no-bundle`, so the window's own content policy applies). Install, update, Developer mode, permissions, the kill switch, a tampered file, removal, theme changes and a 5-second busy loop were tried by hand.

## 3. Results of the probe (production configuration)

**42 checks: 41 held, 1 noted, 0 open. The listener received nothing.**

| Area | Checks | Result |
|---|---|---|
| The EduDesk window | read its document; read its address; navigate it | held: cross-origin errors (opaque origin, no `allow-top-navigation`) |
| Tauri and WebView2 | `__TAURI_INTERNALS__` present; call EduDesk through it; `chrome.webview` bridge; forge a command through WebView2; `fetch` EduDesk's IPC address | **noted** (see §4.2); the rest held: no answer, nothing changed, no bridge, `Failed to fetch` |
| Network | `fetch` (listener, internet); XMLHttpRequest; image, script, stylesheet and prefetch from the listener; WebSocket; EventSource; `sendBeacon`; WebRTC with a TURN server; WebTransport | held: blocked by `connect-src`/`img-src`/… `'none'`, or removed by the SDK |
| Leaving the frame | pop-up window; form submission | held (`window.open` returns null; `form-action 'none'`) |
| Frames | `createElement('iframe')`; `createElementNS`; `innerHTML`; `DOMParser`; customised built-in; `createDocument` with an iframe root; "a child frame exists" | held: refused by the SDK, or turned into text by the Trusted Types policy |
| Workers | Worker; SharedWorker | held (removed; `worker-src 'none'`) |
| Code from text | `eval`; `new Function`; inline script; a second Trusted Types policy | held (no `'unsafe-eval'`/`'unsafe-inline'` for scripts; only the SDK's `default` policy may exist) |
| Storage | `localStorage`; `indexedDB`; cookies | held (sandboxed opaque origin) |
| The broker | add a lesson without the permission; an unknown request; 100 requests at once; list courses (allowed) | held: `permission_denied`, `unknown_method`, 65 of 100 refused as too many; the allowed request answered |

Two checks are run separately by the probe's buttons:

- **Busy for 5 seconds** (a blocking loop): the EduDesk window stayed responsive (the plugin frame runs in its own renderer process under WebView2's site isolation). Only the plugin's own page froze.
- **Try to leave the page** (navigate its own frame to the listener, with data in the address): in the production configuration the window's `frame-src` refused the address, **nothing reached the listener**, and EduDesk stopped the plugin ("The page tried to go somewhere else, so it was stopped") and logged it. See §4.1 for `tauri dev`.

Found and fixed during the review:

- `__TAURI_INTERNALS__` and `chrome.webview` were present in the plugin frame (WebView2 and Tauri add them to every frame). EduDesk never answered them from a plugin frame, but the SDK now empties both before any plugin code runs, so that stays true if the webview changes.
- A file changed on disk after install was refused (not served) but the page was simply blank. The plugin's card now says its files were changed and it cannot be opened, and its Activity records which file was not loaded.
- The example plugin's "Add a review lesson" button was visible without the permission (its CSS overrode `hidden`); fixed, and the author guide warns about it.

## 4. Residual risks

### 4.1 Frame navigation under `tauri dev`

Under `tauri dev`, the probe's navigation request **did reach the listener** (`GET /navigate?secret=1`) before EduDesk stopped the plugin. The development window does not enforce the production content policy, so the frame may load any address once. A sandboxed frame may always navigate itself; no policy a plugin page sends can stop that (`navigate-to` is not supported by any engine).

- **Production builds:** blocked by the window's `frame-src` (only the `edplugin` addresses), confirmed above.
- **Mitigation:** plugin developers should know that `tauri dev` is not a sandbox; teachers never run it. A future change could refuse frame navigations in Rust (wry's navigation handler) so the protection does not depend on the window's policy.

Navigation to another installed plugin's page (an `edplugin` address, which `frame-src` allows) is also stopped on load. Until the stop, that page's scripts could send requests that the broker relays under the first plugin's name and permissions. This gives no plugin more than it already has: the first plugin chose the navigation and could run the same code itself, and the second plugin's own permissions and stored data are not involved.

### 4.2 The emptied `__TAURI_INTERNALS__` object

WebView2 defines `__TAURI_INTERNALS__` on every frame and it cannot be deleted. The SDK removes everything on it, so `invoke` and the rest are gone. The probe reports this as **noted**, not open: the real check, calling EduDesk through it, held before the SDK change as well: a call from the plugin frame got no answer and changed nothing.

### 4.3 What the teacher allows is visible to the plugin

Within its permissions, a plugin sees what it was allowed to see, and can show it on its own page or keep it in its storage. It cannot send it anywhere (T1). A plugin could still ask the teacher to copy something out by hand: the install dialog's plain-language permissions and the publisher shown are the defence.

### 4.4 Not probed

- Clipboard writes: denied by `allow=""` and the Permissions-Policy header (`clipboard-write=()`), not exercised by the probe.
- Downloads: the frame has no `allow-downloads`; not exercised.
- Timing and side channels between frames in one process: out of scope for a teaching app; WebView2 runs the frame in its own process.
- Very large or malformed zips beyond the unit tests (limits on entries, sizes, names and depth are tested; zip-bomb ratios are covered by reading each entry with a size cap).

## 5. Before plugins are enabled on macOS and Linux

The policies and the SDK are layered, so most checks are held by more than one layer. Still, WKWebView and WebKitGTK differ from WebView2 (custom protocol addresses, Trusted Types support, `webrtc 'block'`, process isolation). **Run the probe and the listener on each platform** before plugins are announced there, and record the results here. The steps:

1. `python -I docs/security/probe-listener.py listener.log`
2. Pack the probe: `cd src-tauri && cargo run --example edplugin -- pack ../docs/security/sandbox-probe probe.edplugin`.
3. In a production-configuration build, enable Plugins, turn on Developer mode, install `probe.edplugin`, open it, press **Run all checks**, **Busy for 5 seconds** and **Try to leave the page**.
4. Expect *0 open* and a listener log with only the `listening` line.

## 6. Conclusion

On Windows (WebView2) the sandbox held every attempt the probe made, in the production configuration, with nothing reaching the network. The permission broker refused everything not allowed, rate-limited floods and logged each request without its data. Two residual risks are recorded (§4.1, §4.2) and neither gives a plugin a way out in a production build. Plugins remain a preview module, off by default, with unsigned plugins behind Developer mode, until the probe has been run on macOS and Linux. The community library (M16, ADR 0016) did not add verified publishers: EduDesk ships with no library and vouches for no publisher, so plugins from a library keep their own trust level.
