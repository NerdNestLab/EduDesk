import { errorMessage } from "@/core/data/backend";
import { reloadWorkspace } from "@/core/data/boot";
import { useUI } from "@/core/state/ui";
import { showToast } from "@/shell/Toasts";
import { pluginsApi } from "./api";
import { parseRequest, THEME_VARS } from "./logic";
import type { PluginFailure } from "./types";

/**
 * The window's side of the permission broker. Plugin frames post requests to the window; this
 * relays a request to Rust only when it comes from a frame registered here, under the plugin that
 * frame was opened for (never trusting a name in the message), and posts the answer back to that
 * frame only. Rust checks the permission, the rate and whether the plugin may run.
 */

interface Frame {
  id: string;
  name: string;
}

const frames = new Map<Window, Frame>();
let listening = false;

function failure(e: unknown): PluginFailure {
  if (e && typeof e === "object" && "code" in e && "message" in e) {
    const f = e as { code: unknown; message: unknown };
    return { code: String(f.code), message: String(f.message) };
  }
  return { code: "error", message: errorMessage(e) };
}

function post(win: Window, message: unknown) {
  // Sandboxed frames have no origin to name; the message goes to this frame's window only.
  if (frames.has(win)) win.postMessage(message, "*");
}

function theme(): { theme: "dark" | "light"; vars: Record<string, string> } {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const vars: Record<string, string> = {};
  for (const v of THEME_VARS) {
    const value = css.getPropertyValue(v).trim();
    if (value) vars[v] = value;
  }
  return { theme: root.dataset.theme === "light" ? "light" : "dark", vars };
}

/** Send the current colours to a frame (on load and when the theme changes). */
export function sendTheme(win: Window) {
  post(win, { edudesk: 1, event: "theme", ...theme() });
}

async function onMessage(e: MessageEvent) {
  const win = e.source as Window | null;
  const frame = win ? frames.get(win) : undefined;
  if (!win || !frame) return;
  const req = parseRequest(e.data);
  if (!req) return;
  try {
    let result = await pluginsApi.call(frame.id, req.method, req.params);
    if (req.method === "ui.notify") {
      const r = result as { text: string };
      showToast({ message: `${frame.name}: ${r.text}` });
      result = { shown: true };
    } else if (req.method === "lessons.create") {
      const r = result as { lessonId: string; title: string };
      await reloadWorkspace();
      showToast({
        message: `${frame.name} added the draft lesson “${r.title}”.`,
        action: { label: "Open", run: () => useUI.getState().navigate("lessons", { lessonId: r.lessonId }) },
      });
    } else if (req.method === "app.info") {
      result = { ...(result as object), theme: theme().theme };
    }
    post(win, { edudesk: 1, id: req.id, ok: true, result });
  } catch (err) {
    post(win, { edudesk: 1, id: req.id, ok: false, error: failure(err) });
  }
}

/** Start relaying requests from `win` (a plugin frame's window) for plugin `id`. Returns the stop. */
export function registerFrame(win: Window, plugin: Frame): () => void {
  if (!listening) {
    window.addEventListener("message", (e) => void onMessage(e));
    listening = true;
  }
  frames.set(win, { id: plugin.id, name: plugin.name });
  return () => {
    if (frames.get(win)?.id === plugin.id) frames.delete(win);
  };
}

/** For tests. */
export function registeredFrames(): number {
  return frames.size;
}
