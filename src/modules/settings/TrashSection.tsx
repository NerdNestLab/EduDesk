import { Award, BookMarked, CalendarClock, CalendarDays, CircleHelp, ClipboardCheck, FileText, GraduationCap, Library, ListTree, LoaderCircle, Palmtree, Presentation, RotateCcw, SlidersHorizontal, StickyNote, Table2, Trash2, UserRoundCheck, Workflow } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Card, EmptyState } from "@/components/ui";
import { api, errorMessage, isDesktop, type TrashItem } from "@/core/data/backend";
import { reloadWorkspace } from "@/core/data/boot";
import { track } from "@/core/data/persist";
import { showToast } from "@/shell/Toasts";

const KIND: Record<TrashItem["kind"], { label: string; icon: typeof Trash2 }> = {
  question: { label: "Question", icon: CircleHelp },
  assessment: { label: "Assessment", icon: ClipboardCheck },
  rubric: { label: "Rubric", icon: Table2 },
  document: { label: "Document", icon: Presentation },
  framework: { label: "Standards framework", icon: Library },
  adaptation: { label: "Lesson adaptation", icon: SlidersHorizontal },
  concept_map: { label: "Concept map", icon: Workflow },
  substitute_packet: { label: "Substitute packet", icon: UserRoundCheck },
  portfolio_entry: { label: "Portfolio entry", icon: Award },
  course: { label: "Course", icon: GraduationCap },
  unit: { label: "Unit", icon: ListTree },
  chapter: { label: "Chapter", icon: BookMarked },
  lesson: { label: "Lesson", icon: FileText },
  deadline: { label: "Deadline", icon: CalendarClock },
  event: { label: "Calendar event", icon: CalendarDays },
  holiday: { label: "Holiday", icon: Palmtree },
  resource: { label: "Library resource", icon: Library },
  note: { label: "Note", icon: StickyNote },
};

const RETENTION_DAYS = 30;

function daysLeft(deletedAt: string): number {
  const left = RETENTION_DAYS - (Date.now() - Date.parse(deletedAt)) / 86_400_000;
  return Math.max(0, Math.ceil(left));
}

export function TrashSection() {
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ item?: TrashItem } | null>(null);

  const load = useCallback(() => {
    api.trashList().then(setItems, (e) => setError(errorMessage(e)));
  }, []);
  useEffect(() => { if (isDesktop) load(); }, [load]);

  if (!isDesktop) {
    return (
      <Card title="Trash" icon={Trash2}>
        <p className="text-[13px] text-muted">The Trash keeps deleted courses, units and lessons for {RETENTION_DAYS} days. It works in the desktop app; this browser preview does not save anything.</p>
      </Card>
    );
  }

  const run = async (key: string, f: () => Promise<unknown>, done: string) => {
    setBusy(key);
    setError(null);
    try {
      await track(f);
      await reloadWorkspace();
      showToast({ message: done });
      load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const restore = (i: TrashItem) => run(`r:${i.id}`, () => api.trashRestore(i.kind, i.id), `Restored “${i.title}”.`);
  const removeForever = (i?: TrashItem) =>
    i
      ? run(`d:${i.id}`, () => api.trashDelete(i.kind, i.id), `“${i.title}” was deleted permanently.`)
      : run("empty", () => api.trashEmpty(), "The Trash was emptied.");

  return (
    <>
      <Card
        title="Trash"
        icon={Trash2}
        actions={
          items && items.length > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => setConfirm({})} disabled={busy !== null}>Empty Trash…</Button>
          ) : undefined
        }
      >
        <p className="mb-3 text-[13px] text-muted">
          Deleted courses, units, chapters and lessons stay here for {RETENTION_DAYS} days, then they are removed for good.
          Restoring an item brings back everything that was deleted with it.
        </p>
        {error && <p role="alert" className="mb-3 text-xs text-danger">{error}</p>}
        {items === null ? (
          <p className="text-[13px] text-muted">Loading…</p>
        ) : items.length === 0 ? (
          <EmptyState icon={Trash2} title="The Trash is empty">Items you delete appear here.</EmptyState>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line">
            {items.map((i) => {
              const K = KIND[i.kind];
              const left = daysLeft(i.deletedAt);
              return (
                <li key={`${i.kind}:${i.id}`} className="flex items-center gap-3 px-3 py-2.5">
                  <K.icon size={16} className="shrink-0 text-subtle" style={i.color ? { color: i.color } : undefined} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-fg">{i.title || "Untitled"}</div>
                    <div className="truncate text-[11px] text-muted">
                      {K.label}{i.course ? ` · ${i.course}` : ""}
                      {i.contains > 0 ? ` · with ${i.contains} item${i.contains === 1 ? "" : "s"} inside` : ""}
                      {" · "}deleted {new Date(i.deletedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                      {" · "}{left === 0 ? "removed at next start" : `${left} day${left === 1 ? "" : "s"} left`}
                    </div>
                  </div>
                  <Button size="sm" onClick={() => void restore(i)} disabled={busy !== null}>
                    {busy === `r:${i.id}` ? <LoaderCircle size={14} className="animate-spin" /> : <RotateCcw size={14} />} Restore
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirm({ item: i })} disabled={busy !== null}>Delete…</Button>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {confirm && (
        <Dialog
          title={confirm.item ? "Delete permanently?" : "Empty the Trash?"}
          onClose={() => setConfirm(null)}
          width={440}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
              <Button variant="danger" onClick={() => { const it = confirm.item; setConfirm(null); void removeForever(it); }}>
                {confirm.item ? "Delete permanently" : `Delete ${items?.length ?? 0} item${items?.length === 1 ? "" : "s"}`}
              </Button>
            </>
          }
        >
          <p className="text-[13px] text-muted">
            {confirm.item
              ? <>“<b className="text-fg">{confirm.item.title}</b>”{confirm.item.contains > 0 ? ` and the ${confirm.item.contains} items inside it` : ""} will be deleted and can no longer be restored from the Trash.</>
              : "Everything in the Trash will be deleted and can no longer be restored from it."}
            {" "}A backup is made first, so it can still be recovered from Settings → Storage & backups if needed.
          </p>
        </Dialog>
      )}
    </>
  );
}
