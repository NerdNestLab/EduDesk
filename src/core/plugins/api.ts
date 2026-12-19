import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { isDesktop } from "@/core/data/backend";
import type { AuditEntry, HostSettings, InstalledPlugin, PluginPreview, PluginsState } from "./types";

/** Typed wrappers around src-tauri/src/plugins/commands.rs. */
const desktop = {
  list: () => invoke<PluginsState>("plugins_list"),
  /** Ask for a .edplugin file (or a folder, in Developer mode) and check it. `null` when cancelled. */
  inspect: (folder: boolean) => invoke<PluginPreview | null>("plugins_inspect", { folder }),
  /** Install what `inspect` checked, with the permissions allowed. */
  install: (granted: string[]) => invoke<InstalledPlugin>("plugins_install", { choices: { granted } }),
  setEnabled: (id: string, enabled: boolean) => invoke<InstalledPlugin>("plugins_set_enabled", { id, enabled }),
  setGranted: (id: string, granted: string[]) => invoke<InstalledPlugin>("plugins_set_granted", { id, granted }),
  remove: (id: string, keepData: boolean) => invoke<void>("plugins_remove", { id, keepData }),
  saveSettings: (settings: HostSettings) => invoke<HostSettings>("plugins_settings_save", { settings }),
  audit: (id: string, limit = 200) => invoke<AuditEntry[]>("plugins_audit", { id, limit }),
  /** A request from plugin `id`'s frame. Rejects with `{ code, message }`. */
  call: (id: string, method: string, params: Record<string, unknown>) =>
    invoke<unknown>("plugins_call", { id, method, params }),
  frameStopped: (id: string, reason: "navigated" | "unresponsive") => invoke<void>("plugins_frame_stopped", { id, reason }),
  /** Where plugin pages are served ("http://edplugin.localhost/" on Windows), ending with "/". */
  base: () => {
    const b = convertFileSrc("", "edplugin");
    return b.endsWith("/") ? b : `${b}/`;
  },
};

const desktopOnly = () => {
  throw { code: "unavailable", message: "Plugins are installed and run in the desktop app." };
};

// ───────────── browser preview: no plugins can run; settings kept in memory ─────────────

let previewSettings: HostSettings = { developerMode: false, allOff: false };

const preview: typeof desktop = {
  list: async () => ({ plugins: [], settings: previewSettings, apiVersion: 1 }),
  inspect: async () => desktopOnly(),
  install: async () => desktopOnly(),
  setEnabled: async () => desktopOnly(),
  setGranted: async () => desktopOnly(),
  remove: async () => desktopOnly(),
  saveSettings: async (s) => (previewSettings = { ...s }),
  audit: async () => [],
  call: async () => desktopOnly(),
  frameStopped: async () => undefined,
  base: () => "edplugin://localhost/",
};

export const pluginsApi = isDesktop ? desktop : preview;
