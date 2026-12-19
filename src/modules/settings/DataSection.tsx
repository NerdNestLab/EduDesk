import clsx from "clsx";
import {
  Archive, ArchiveRestore, Database, FileUp, FolderOpen, HardDrive, History, LoaderCircle, Pin, PinOff, RotateCcw, ScrollText, ShieldCheck, Sparkles, Trash2,
} from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Card, IconButton } from "@/components/ui";
import { api, errorMessage, isDesktop, type ArchiveInfo, type BackupInfo, type DataInfo } from "@/core/data/backend";
import { showToast } from "@/shell/Toasts";
import { reloadWorkspace } from "@/core/data/boot";
import { track } from "@/core/data/persist";
import { labelledSampleWorkspace, useWorkspace } from "@/core/data/store";
import { useUI } from "@/core/state/ui";

function Row({ title, desc, children }: { title: string; desc?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-center gap-6 border-b border-line py-3.5 last:border-0">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-fg">{title}</div>
        {desc && <div className="text-xs text-muted">{desc}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

const KIND_LABEL: Record<BackupInfo["kind"], string> = {
  auto: "Automatic",
  on_exit: "On exit",
  manual: "Manual",
  pre_migration: "Before upgrade",
  pre_restore: "Before restore",
  pre_delete: "Before removal",
  archive: "From archive",
};

const INTERVALS = [
  { hours: 0, label: "Off" },
  { hours: 1, label: "Every hour" },
  { hours: 3, label: "Every 3 hours" },
  { hours: 6, label: "Every 6 hours" },
  { hours: 12, label: "Every 12 hours" },
  { hours: 24, label: "Once a day" },
];

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function DataSection() {
  if (!isDesktop) return <PreviewDataSection />;
  return <DesktopDataSection />;
}

function PreviewDataSection() {
  const reset = useWorkspace((s) => s.resetPreviewData);
  const [done, setDone] = useState(false);
  return (
    <>
      <div className="rounded-lg border border-warning/25 bg-warning/8 px-3 py-2.5 text-xs text-warning">
        This browser tab is an interface preview: nothing is saved to disk. The database, backups and restore are in the EduDesk desktop app.
      </div>
      <Card title="Preview data" icon={RotateCcw}>
        <Row title="Reset sample workspace" desc="Restore the sample courses and lessons used by this preview.">
          <Button size="sm" variant="danger" onClick={() => { reset(); setDone(true); }}>{done ? "Sample data restored" : "Reset preview data"}</Button>
        </Row>
      </Card>
    </>
  );
}

type Confirm =
  | { kind: "restore"; backup: BackupInfo }
  | { kind: "delete"; backup: BackupInfo }
  | { kind: "remove-sample" }
  | { kind: "archive"; archive: ArchiveInfo };

function DesktopDataSection() {
  const [info, setInfo] = useState<DataInfo | null>(null);
  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const hasSample = useWorkspace((s) => s.hasSampleData);
  const notify = useWorkspace((s) => s.notify);
  const interval = useUI((s) => s.backupIntervalHours);
  const setInterval_ = useUI((s) => s.setBackupIntervalHours);

  const refresh = useCallback(async () => {
    try {
      const [i, b] = await Promise.all([api.dataInfo(), api.backups()]);
      setInfo(i);
      setBackups(b);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  /** Run an action with a busy marker; errors are shown on the page, never swallowed. */
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
      void refresh();
    }
  };

  const backupNow = () => run("backup", async () => {
    const b = await track(() => api.backupNow());
    notify({ title: "Backup created", body: `${b.courses} courses and ${b.lessons} lessons saved (${formatBytes(b.sizeBytes)}).`, tone: "success" });
  });

  const doConfirm = async () => {
    const c = confirm;
    setConfirm(null);
    if (!c) return;
    if (c.kind === "restore" || c.kind === "archive") {
      await run("restore", async () => {
        await track(() => (c.kind === "archive" ? api.restoreArchive() : api.restoreBackup(c.backup.file)));
        // Start fresh from the restored database.
        window.location.reload();
      });
    } else if (c.kind === "delete") {
      await run("delete", () => api.deleteBackup(c.backup.file));
    } else {
      await run("sample", async () => {
        const n = await track(() => api.removeSample());
        await reloadWorkspace();
        notify({ title: "Sample data removed", body: `${n} sample items were deleted. A backup was taken first.`, tone: "success" });
      });
    }
  };

  const saveArchive = () => run("archive", async () => {
    const saved = await track(() => api.createArchive());
    if (saved) showToast({ message: `Saved the whole workspace to “${saved.name}”.` });
  });

  const chooseArchive = () => run("inspect", async () => {
    const a = await api.inspectArchive();
    if (a) setConfirm({ kind: "archive", archive: a });
  });

  const loadSample = () => run("sample", async () => {
    await track(() => api.importData(labelledSampleWorkspace(), true));
    await reloadWorkspace();
    notify({ title: "Sample courses loaded", body: "They are marked as samples and can be removed in one step.", tone: "info" });
  });

  return (
    <>
      {error && (
        <div role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2.5 text-xs text-danger">{error}</div>
      )}

      <Card title="Storage location" icon={HardDrive}>
        <Row title="Workspace folder" desc={<span className="break-all font-mono text-[11px]">{info?.dataDir ?? "…"}</span>}>
          <Button size="sm" onClick={() => run("open", () => api.openFolder("data"))}><FolderOpen size={14} /> Open folder</Button>
        </Row>
        <Row
          title="Database"
          desc={info ? `SQLite · schema v${info.schemaVersion} · ${formatBytes(info.dbSizeBytes)} · ${info.courses} courses, ${info.lessons} lessons` : "…"}
        >
          <Badge tone="success"><ShieldCheck size={12} /> Saved on this computer</Badge>
        </Row>
        <Row title="Logs" desc="Start-up checks, backups and errors are recorded here; useful when reporting a problem.">
          <Button size="sm" variant="ghost" onClick={() => run("open", () => api.openFolder("logs"))}><ScrollText size={14} /> Show logs</Button>
        </Row>
      </Card>

      <Card
        title="Backups"
        icon={Database}
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => run("open", () => api.openFolder("backups"))}><FolderOpen size={14} /> Show folder</Button>
            <Button size="sm" variant="primary" disabled={busy !== null} onClick={backupNow}>
              {busy === "backup" ? <LoaderCircle size={14} className="animate-spin" /> : <History size={14} />} Back up now
            </Button>
          </div>
        }
      >
        <Row
          title="Automatic backups"
          desc="Taken while EduDesk runs and when you close it. Recent, daily, weekly and monthly copies are kept; manual and pinned backups are never removed automatically."
        >
          <select
            aria-label="Automatic backup interval"
            value={interval}
            onChange={(e) => setInterval_(Number(e.target.value))}
            className="h-8 rounded-lg border border-line bg-input px-2 text-[13px] text-fg"
          >
            {INTERVALS.map((i) => <option key={i.hours} value={i.hours}>{i.label}</option>)}
          </select>
        </Row>

        <div className="mt-3">
          {backups === null ? (
            <p className="py-3 text-[13px] text-muted">Loading backups…</p>
          ) : backups.length === 0 ? (
            <p className="py-3 text-[13px] text-muted">No backups yet. The first automatic backup is taken shortly after start-up, or use “Back up now”.</p>
          ) : (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-line text-left text-[11px] uppercase tracking-wide text-subtle">
                  <th className="py-2 font-medium">Created</th>
                  <th className="py-2 font-medium">Type</th>
                  <th className="py-2 font-medium">Contents</th>
                  <th className="py-2 text-right font-medium">Size</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {backups.map((b) => (
                  <tr key={b.file} className="border-b border-line last:border-0">
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-1.5">
                        {when(b.createdAt)}
                        {b.pinned && <Pin size={12} className="text-accent" aria-label="Pinned" />}
                      </div>
                      {b.note && <div className="text-[11px] text-subtle">{b.note}</div>}
                    </td>
                    <td className="py-2 pr-3"><Badge tone={b.kind === "manual" ? "accent" : "neutral"}>{KIND_LABEL[b.kind] ?? b.kind}</Badge></td>
                    <td className="py-2 pr-3 text-muted">{b.courses} courses · {b.lessons} lessons</td>
                    <td className="py-2 text-right tabular-nums text-muted">{formatBytes(b.sizeBytes)}</td>
                    <td className="py-2 pl-2">
                      <div className="flex justify-end gap-0.5">
                        <IconButton
                          icon={b.pinned ? PinOff : Pin}
                          label={b.pinned ? "Unpin (allow automatic clean-up)" : "Pin (keep forever)"}
                          disabled={busy !== null}
                          onClick={() => run("pin", async () => { await api.pinBackup(b.file, !b.pinned); })}
                        />
                        <IconButton icon={ArchiveRestore} label="Restore this backup" disabled={busy !== null} onClick={() => setConfirm({ kind: "restore", backup: b })} />
                        <IconButton icon={Trash2} label="Delete this backup" disabled={busy !== null} onClick={() => setConfirm({ kind: "delete", backup: b })} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Card title="Full backup archive" icon={Archive}>
        <Row
          title="Save everything in one file"
          desc="Courses, lessons, calendar, notes and every library file, as an .edudesk-backup file to keep on another drive or move to another computer."
        >
          <Button size="sm" disabled={busy !== null} onClick={saveArchive}>
            {busy === "archive" ? <LoaderCircle size={14} className="animate-spin" /> : <Archive size={14} />} Save archive…
          </Button>
        </Row>
        <Row title="Restore from an archive" desc="Every file in the archive is checked before anything changes; your current workspace is kept as a backup first.">
          <Button size="sm" disabled={busy !== null} onClick={chooseArchive}>
            {busy === "inspect" ? <LoaderCircle size={14} className="animate-spin" /> : <FileUp size={14} />} Restore from archive…
          </Button>
        </Row>
      </Card>

      <Card title="Sample data" icon={Sparkles}>
        {hasSample ? (
          <Row title="Remove sample courses" desc="Deletes the sample courses, their lessons, schedule and deadlines. Your own courses are kept. A backup is taken first.">
            <Button size="sm" variant="danger" disabled={busy !== null} onClick={() => setConfirm({ kind: "remove-sample" })}>
              {busy === "sample" && <LoaderCircle size={14} className="animate-spin" />} Remove sample data
            </Button>
          </Row>
        ) : (
          <Row title="Load sample courses" desc="Adds four example courses and a master library, marked as samples so they can be removed in one step.">
            <Button size="sm" disabled={busy !== null} onClick={loadSample}>
              {busy === "sample" && <LoaderCircle size={14} className="animate-spin" />} Load sample data
            </Button>
          </Row>
        )}
      </Card>

      {busy === "restore" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-4 py-3 text-[13px]">
            <LoaderCircle size={16} className="animate-spin" /> Restoring…
          </div>
        </div>
      )}

      {confirm && <ConfirmDialog confirm={confirm} onCancel={() => setConfirm(null)} onConfirm={() => void doConfirm()} />}
    </>
  );
}

function ConfirmDialog({ confirm, onCancel, onConfirm }: { confirm: Confirm; onCancel: () => void; onConfirm: () => void }) {
  const title = confirm.kind === "restore" ? "Restore this backup?" : confirm.kind === "archive" ? "Restore this archive?"
    : confirm.kind === "delete" ? "Delete this backup?" : "Remove sample data?";
  const action = confirm.kind === "restore" || confirm.kind === "archive" ? "Restore" : confirm.kind === "delete" ? "Delete backup" : "Remove sample data";
  return (
    <Dialog
      title={title}
      onClose={onCancel}
      width={460}
      footer={
        <>
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant={confirm.kind === "restore" || confirm.kind === "archive" ? "primary" : "danger"} onClick={onConfirm}>{action}</Button>
        </>
      }
    >
      <div className={clsx("space-y-2 text-[13px] leading-relaxed text-muted")}>
        {confirm.kind === "restore" && (
          <>
            <p>
              Your current workspace will be replaced by the backup from <b className="text-fg">{when(confirm.backup.createdAt)}</b>{" "}
              ({confirm.backup.courses} courses, {confirm.backup.lessons} lessons).
            </p>
            <p>The backup is checked first. A safety backup of your current workspace is taken before anything is replaced, so you can go back.</p>
          </>
        )}
        {confirm.kind === "archive" && (
          <>
            <p>
              <b className="text-fg">{confirm.archive.name}</b> was saved {when(confirm.archive.createdAt)} by EduDesk {confirm.archive.appVersion}.
              It holds {confirm.archive.courses} courses, {confirm.archive.lessons} lessons, {confirm.archive.resources} library items
              and {confirm.archive.files} stored files ({formatBytes(confirm.archive.totalBytes)}). Every file passed its checksum.
            </p>
            <p>
              Your current workspace will be replaced by the archive. A safety backup of it is taken first, so you can go back;
              library files you have now are kept on disk.
            </p>
          </>
        )}
        {confirm.kind === "delete" && (
          <p>
            The backup from <b className="text-fg">{when(confirm.backup.createdAt)}</b> will be deleted from disk. This cannot be undone. Your current workspace is not affected.
          </p>
        )}
        {confirm.kind === "remove-sample" && (
          <p>
            The sample courses will be deleted with their units, lessons, schedule and deadlines, including anything you added inside them.
            Courses you created yourself are kept.
            A backup is taken first, so you can restore the samples later.
          </p>
        )}
      </div>
    </Dialog>
  );
}
