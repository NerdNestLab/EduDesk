import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isDesktop } from "@/core/data/backend";
import type { Got, Library, LibraryPreview, Progress } from "./types";

/** Typed wrappers around src-tauri/src/community/commands.rs. */
const desktop = {
  /** Fetch and check a library's signed index; nothing is stored. */
  check: (address: string) => invoke<LibraryPreview>("community_check", { address }),
  /** Add the library `check` showed, pinning the key the teacher saw. */
  add: (publicKey: string) => invoke<Library>("community_add", { publicKey }),
  list: () => invoke<Library[]>("community_list"),
  refresh: (id: string) => invoke<Library>("community_refresh", { id }),
  remove: (id: string) => invoke<void>("community_remove", { id }),
  /** Download and check an entry; then import with packagesApi or install with pluginsApi. */
  get: (libraryId: string, entryId: string) => invoke<Got>("community_get", { libraryId, entryId }),
  onProgress: (f: (p: Progress) => void): Promise<UnlistenFn> =>
    listen<Progress>("community://progress", (e) => f(e.payload)),
};

const desktopOnly = () => {
  throw { code: "unavailable", message: "Libraries are reached from the desktop app." };
};

// ───────────── browser preview: no network; nothing to list ─────────────

const preview: typeof desktop = {
  check: async () => desktopOnly(),
  add: async () => desktopOnly(),
  list: async () => [],
  refresh: async () => desktopOnly(),
  remove: async () => desktopOnly(),
  get: async () => desktopOnly(),
  onProgress: async () => () => undefined,
};

export const communityApi = isDesktop ? desktop : preview;
