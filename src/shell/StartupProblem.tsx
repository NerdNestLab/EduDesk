import { ArchiveRestore, FolderOpen, LoaderCircle, ScrollText } from "lucide-react";
import { useEffect, useState } from "react";
import { LogoMark } from "@/components/Logo";
import { Button } from "@/components/ui";
import { api, errorMessage, type BackupInfo } from "@/core/data/backend";

const KIND: Record<string, string> = {
  auto: "Automatic", on_exit: "On exit", manual: "Manual", pre_migration: "Before upgrade", pre_restore: "Before restore", pre_delete: "Before removal",
};

/**
 * Shown instead of the app when the workspace cannot be opened (damaged file, or created by a
 * newer EduDesk). Nothing has been changed; the teacher can restore a backup from here.
 */
export function StartupProblem({ message, code }: { message: string; code?: string }) {
  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const [choice, setChoice] = useState<BackupInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.backups().then(
      (b) => setBackups(b.filter((x) => x.courses + x.lessons > 0 || x.schemaVersion > 0)),
      (e) => setError(errorMessage(e)),
    );
  }, []);

  const restore = async (b: BackupInfo) => {
    setBusy(true);
    setError(null);
    try {
      await api.restoreBackup(b.file);
      window.location.reload();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  const newer = code === "newer_schema";
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto bg-app p-8 text-fg">
      <div className="w-full max-w-xl rounded-2xl border border-line bg-surface p-6 shadow-pop">
        <div className="mb-3 flex items-center gap-3">
          <LogoMark size={40} />
          <h1 className="text-lg font-semibold">EduDesk could not open your workspace</h1>
        </div>
        <p className="text-[13px] leading-relaxed text-muted">{message.charAt(0).toUpperCase() + message.slice(1)}</p>
        <p className="mt-2 text-[13px] leading-relaxed text-muted">
          {newer
            ? "The safest fix is to install the newer version of EduDesk. Restoring an older backup is possible, but changes made since that backup would be set aside."
            : "Nothing has been changed. You can restore one of your backups below; the current file is kept as a copy first, so nothing is lost."}
        </p>

        <div className="mt-4">
          <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-subtle">Backups</div>
          {backups === null ? (
            <p className="text-[13px] text-muted">Looking for backups…</p>
          ) : backups.length === 0 ? (
            <p className="text-[13px] text-muted">No backups were found.</p>
          ) : (
            <ul className="max-h-60 divide-y divide-line overflow-y-auto rounded-lg border border-line">
              {backups.map((b) => (
                <li key={b.file}>
                  <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-[13px] hover:bg-hover">
                    <input type="radio" name="backup" checked={choice?.file === b.file} onChange={() => setChoice(b)} />
                    <span className="flex-1">{new Date(b.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
                    <span className="text-xs text-subtle">{KIND[b.kind] ?? b.kind} · {b.courses} courses · {b.lessons} lessons</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>

        {error && <p role="alert" className="mt-3 text-xs text-danger">{error}</p>}

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={!choice || busy} onClick={() => choice && void restore(choice)}>
            {busy ? <LoaderCircle size={14} className="animate-spin" /> : <ArchiveRestore size={14} />} Restore selected backup
          </Button>
          <Button variant="ghost" onClick={() => void api.openFolder("backups").catch((e) => setError(errorMessage(e)))}>
            <FolderOpen size={14} /> Show backups folder
          </Button>
          <Button variant="ghost" onClick={() => void api.openFolder("logs").catch((e) => setError(errorMessage(e)))}>
            <ScrollText size={14} /> Show logs
          </Button>
        </div>
      </div>
    </div>
  );
}
