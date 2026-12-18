import { CalendarClock, CalendarDays, FileText, FolderOpen, Library, ListTree, Plus, X, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { inputClass, inputCls } from "@/components/ui";
import { useWorkspace } from "@/core/data/store";
import type { EntityRef, LinkKind } from "@/core/data/types";
import { useUI } from "@/core/state/ui";

/** Something a note or to-do can point at, as the UI shows it. */
export interface LinkTarget extends EntityRef {
  label: string;
  /** Course code, or what kind of thing it is. */
  sub: string;
  color?: string;
}

export const LINK_META: Record<LinkKind, { label: string; icon: LucideIcon }> = {
  course: { label: "Course", icon: FolderOpen },
  unit: { label: "Unit", icon: ListTree },
  lesson: { label: "Lesson", icon: FileText },
  resource: { label: "Library", icon: Library },
  deadline: { label: "Deadline", icon: CalendarClock },
  event: { label: "Calendar", icon: CalendarDays },
};

/** Everything that can be linked, by "kind:id". */
export function useLinkTargets(): Map<string, LinkTarget> {
  const courses = useWorkspace((s) => s.courses);
  const units = useWorkspace((s) => s.units);
  const lessons = useWorkspace((s) => s.lessons);
  const resources = useWorkspace((s) => s.resources);
  const deadlines = useWorkspace((s) => s.deadlines);
  const events = useWorkspace((s) => s.events);
  return useMemo(() => {
    const course = new Map(courses.map((c) => [c.id, c]));
    const out = new Map<string, LinkTarget>();
    const add = (t: LinkTarget) => out.set(`${t.kind}:${t.id}`, t);
    for (const c of courses) add({ kind: "course", id: c.id, label: `${c.code} ${c.name}`.trim(), sub: c.archived ? "Archived course" : "Course", color: c.color });
    for (const u of units) { const c = course.get(u.courseId); add({ kind: "unit", id: u.id, label: u.title, sub: c ? `${c.code} · unit` : "Unit", color: c?.color }); }
    for (const l of lessons) { const c = course.get(l.courseId); add({ kind: "lesson", id: l.id, label: l.title || "Untitled lesson", sub: c ? `${c.code} · lesson` : "Lesson", color: c?.color }); }
    for (const r of resources) add({ kind: "resource", id: r.id, label: r.title, sub: "Library" });
    for (const d of deadlines) { const c = d.courseId ? course.get(d.courseId) : undefined; add({ kind: "deadline", id: d.id, label: d.title, sub: c ? `${c.code} · deadline` : "Deadline", color: c?.color }); }
    // Occurrences moved out of a series are listed with their series.
    for (const e of events) if (!e.seriesId) { const c = e.courseId ? course.get(e.courseId) : undefined; add({ kind: "event", id: e.id, label: e.title, sub: c ? `${c.code} · calendar` : "Calendar", color: c?.color }); }
    return out;
  }, [courses, units, lessons, resources, deadlines, events]);
}

/** Open what a link points at. */
export function useOpenLink() {
  const navigate = useUI((s) => s.navigate);
  const ws = useWorkspace;
  return (ref: EntityRef) => {
    const s = ws.getState();
    switch (ref.kind) {
      case "course": return navigate("courses", { courseId: ref.id });
      case "unit": {
        const u = s.units.find((x) => x.id === ref.id);
        return u && navigate("courses", { courseId: u.courseId, tab: "curriculum", focus: u.id });
      }
      case "lesson": return navigate("lessons", { lessonId: ref.id });
      case "resource": return navigate("library", { resourceId: ref.id });
      case "deadline": {
        const d = s.deadlines.find((x) => x.id === ref.id);
        return navigate("calendar", d ? { view: "week", date: d.due.slice(0, 10) } : {});
      }
      case "event": {
        const e = s.events.find((x) => x.id === ref.id);
        return navigate("calendar", e ? { view: "week", date: e.startDate } : {});
      }
    }
  };
}

/** The links as chips: click opens, × removes. Links to things now in the Trash are hidden. */
export function LinkChips({ links, onRemove, onAdd }: {
  links: EntityRef[]; onRemove?: (ref: EntityRef) => void; onAdd?: () => void;
}) {
  const targets = useLinkTargets();
  const open = useOpenLink();
  const shown = links.map((l) => targets.get(`${l.kind}:${l.id}`)).filter((t): t is LinkTarget => !!t);
  if (shown.length === 0 && !onAdd) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {shown.map((t) => {
        const I = LINK_META[t.kind].icon;
        return (
          <span key={`${t.kind}:${t.id}`} className="inline-flex max-w-[260px] items-center gap-1 rounded-md border border-line bg-surface-2 py-0.5 pr-1 pl-1.5 text-[12px]">
            <button className="inline-flex min-w-0 items-center gap-1 hover:underline" title={`${t.sub}: ${t.label}`} onClick={() => open(t)}>
              <I size={12} className="shrink-0" style={t.color ? { color: t.color } : undefined} />
              <span className="truncate">{t.label}</span>
            </button>
            {onRemove && (
              <button aria-label={`Remove link to ${t.label}`} className="rounded p-0.5 text-subtle hover:bg-hover hover:text-fg" onClick={() => onRemove(t)}>
                <X size={11} />
              </button>
            )}
          </span>
        );
      })}
      {onAdd && (
        <button className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] text-muted hover:bg-hover hover:text-fg" onClick={onAdd}>
          <Plus size={12} /> Link
        </button>
      )}
    </div>
  );
}

/** Choose something to link to, by name. */
export function LinkPicker({ exclude, onPick, onClose }: {
  exclude: EntityRef[]; onPick: (ref: EntityRef) => void; onClose: () => void;
}) {
  const targets = useLinkTargets();
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<LinkKind | "all">("all");
  const taken = new Set(exclude.map((l) => `${l.kind}:${l.id}`));
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = [...targets.values()]
    .filter((t) => !taken.has(`${t.kind}:${t.id}`) && (kind === "all" || t.kind === kind))
    .filter((t) => words.every((w) => `${t.label} ${t.sub}`.toLowerCase().includes(w)))
    .slice(0, 60);
  return (
    <Dialog title="Link to…" onClose={onClose} width={520}>
      <div className="mb-2 flex gap-2">
        <input autoFocus className={inputClass} placeholder="Search courses, lessons, library, deadlines…" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && list[0]) onPick(list[0]); }} />
        <select aria-label="Kind" className={inputCls("w-32")} value={kind} onChange={(e) => setKind(e.target.value as LinkKind | "all")}>
          <option value="all">Everything</option>
          {Object.entries(LINK_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
        </select>
      </div>
      <ul className="max-h-[46vh] overflow-y-auto" role="listbox" aria-label="Things to link">
        {list.length === 0 && <li className="px-2 py-6 text-center text-[13px] text-muted">Nothing matches.</li>}
        {list.map((t) => {
          const I = LINK_META[t.kind].icon;
          return (
            <li key={`${t.kind}:${t.id}`}>
              <button role="option" aria-selected={false} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-hover"
                onClick={() => onPick({ kind: t.kind, id: t.id })}>
                <I size={15} className="shrink-0 text-muted" style={t.color ? { color: t.color } : undefined} />
                <span className="min-w-0 flex-1 truncate">{t.label}</span>
                <span className="shrink-0 text-[11px] text-subtle">{t.sub}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </Dialog>
  );
}
