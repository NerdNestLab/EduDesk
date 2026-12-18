import { History, LoaderCircle, RotateCcw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, IconButton, inputCls } from "@/components/ui";
import { errorMessage } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { documentsApi } from "@/core/documents/api";
import { useDocuments } from "@/core/documents/store";
import type { VersionInfo } from "@/core/documents/types";
import { showToast } from "@/shell/Toasts";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Saved versions of a document. Restoring first keeps the current state as a version of its
 * own ("Before restoring…"), so a restore can always be undone.
 */
export function VersionsDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { saveNow, replace } = useDocuments();
  const [list, setList] = useState<VersionInfo[] | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<VersionInfo | null>(null);

  const load = useCallback(async () => {
    try {
      setList(await documentsApi.versions(id));
    } catch (e) {
      showToast({ message: errorMessage(e) });
      setList([]);
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await saveNow();
      await track(fn);
      await load();
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Versions" onClose={onClose} width={560} footer={<Button variant="ghost" onClick={onClose}>Close</Button>}>
      <div className="mb-4 flex gap-2">
        <input autoFocus className={inputCls("flex-1")} placeholder="Name this version, e.g. “Before the inspection”" value={label} maxLength={120}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void act(async () => { await documentsApi.saveVersion(id, label); setLabel(""); }); }} />
        <Button icon={busy ? LoaderCircle : History} disabled={busy} onClick={() => void act(async () => { await documentsApi.saveVersion(id, label); setLabel(""); })}>Save version</Button>
      </div>
      {list === null ? (
        <p className="text-[13px] text-muted">Loading…</p>
      ) : list.length === 0 ? (
        <p className="py-4 text-center text-[13px] text-muted">No versions yet. Save one before big changes, so you can go back to it.</p>
      ) : (
        <ul className="max-h-[340px] divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {list.map((v) => (
            <li key={v.id} className="flex items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px]">{v.label}</div>
                <div className="text-[11.5px] text-muted">{when(v.createdAt)}{v.slideCount ? ` · ${v.slideCount} slides` : ""}{v.reason === "before_restore" ? " · kept automatically" : ""}</div>
              </div>
              <Button size="sm" icon={RotateCcw} disabled={busy} onClick={() => setConfirm(v)}>Restore</Button>
              <IconButton icon={Trash2} label="Delete version" className="h-7 w-7" disabled={busy}
                onClick={() => void act(() => documentsApi.deleteVersion(id, v.id))} />
            </li>
          ))}
        </ul>
      )}
      {confirm && (
        <Dialog title="Restore this version?" width={440} onClose={() => setConfirm(null)}
          footer={<>
            <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant="primary" onClick={() => {
              const v = confirm;
              setConfirm(null);
              void act(async () => {
                const d = await documentsApi.restoreVersion(id, v.id);
                replace(d);
                showToast({ message: `Restored “${v.label}”. The version before it was kept.` });
              });
            }}>Restore</Button>
          </>}>
          <p className="text-[13px]">The document goes back to <b>{confirm.label}</b> ({when(confirm.createdAt)}). What it is now is saved as a version first, so you can come back to it.</p>
        </Dialog>
      )}
    </Dialog>
  );
}
