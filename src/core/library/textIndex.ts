import { listen } from "@tauri-apps/api/event";
import { isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import type { BlobInfo } from "@/core/data/types";

let listening = false;
/** Keep stored files' text status current while the background reader works (desktop). */
export function listenForTextIndexing() {
  if (!isDesktop || listening) return;
  listening = true;
  // A big import reads hundreds of files a second: collect the results and update the store
  // in one go a few times a second instead of once per file.
  let pending = new Map<string, BlobInfo["textStatus"]>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    const batch = pending;
    pending = new Map();
    if (batch.size) useWorkspace.getState().setTextStatus(batch);
  };
  void listen<{ sha256: string; status: BlobInfo["textStatus"] }>("library://text-indexed", (e) => {
    pending.set(e.payload.sha256, e.payload.status);
    timer ??= setTimeout(flush, 250);
  });
  void listen("library://indexing-done", () => {
    if (timer) clearTimeout(timer);
    flush();
  });
}
