import { LifeBuoy, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button } from "@/components/ui";
import { errorMessage } from "@/core/data/backend";
import { discardDrafts, recoverDrafts, useRecovery } from "@/core/data/boot";
import { useWorkspace } from "@/core/data/store";

/**
 * Shown at start-up when the previous session ended before some edits were saved
 * (crash, power loss, killed process). The edits were journaled and can be put back.
 */
export function RecoveryDialog() {
  const drafts = useRecovery((s) => s.drafts);
  const clear = useRecovery((s) => s.clear);
  const notify = useWorkspace((s) => s.notify);
  const [busy, setBusy] = useState<"restore" | "discard" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  if (!drafts.length) return null;

  const run = async (kind: "restore" | "discard") => {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "restore") {
        await recoverDrafts(drafts);
        notify({ title: "Unsaved changes recovered", body: `${drafts.length} change${drafts.length === 1 ? "" : "s"} from your last session were saved.`, tone: "success" });
      } else {
        await discardDrafts();
      }
      clear();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

  return (
    <Dialog
      title="Recover unsaved changes?"
      onClose={() => setConfirmDiscard(true)}
      dismissible={false}
      width={500}
      footer={
        confirmDiscard ? (
          <>
            <span className="mr-auto self-center text-xs text-danger">These changes will be lost for good.</span>
            <Button onClick={() => setConfirmDiscard(false)} disabled={busy !== null}>Back</Button>
            <Button variant="danger" onClick={() => void run("discard")} disabled={busy !== null}>
              {busy === "discard" && <LoaderCircle size={14} className="animate-spin" />} Discard changes
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setConfirmDiscard(true)} disabled={busy !== null}>Discard…</Button>
            <Button variant="primary" onClick={() => void run("restore")} disabled={busy !== null}>
              {busy === "restore" && <LoaderCircle size={14} className="animate-spin" />} Recover changes
            </Button>
          </>
        )
      }
    >
      <div className="flex gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-warning/12 text-warning"><LifeBuoy size={18} /></span>
        <div className="min-w-0 space-y-3 text-[13px] text-muted">
          <p>
            EduDesk closed before these edits were saved. They were kept safely and can be put back now; everything else in your workspace is as you left it.
          </p>
          <ul className="max-h-56 divide-y divide-line overflow-y-auto rounded-lg border border-line">
            {drafts.map((d) => (
              <li key={d.key} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1 truncate text-fg">{d.label}</span>
                <span className="shrink-0 text-[11px] text-subtle">{when(d.updatedAt)}</span>
              </li>
            ))}
          </ul>
          {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        </div>
      </div>
    </Dialog>
  );
}
