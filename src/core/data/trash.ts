import { useUI } from "@/core/state/ui";
import { showToast } from "@/shell/Toasts";
import { api, errorMessage, isDesktop, type TrashKind } from "./backend";
import { reloadWorkspace } from "./boot";
import { track } from "./persist";
import { useWorkspace, type WorkspaceState } from "./store";
import type { ID } from "./types";

/**
 * Moving things to the Trash (desktop: stored, restorable for 30 days in Settings → Trash).
 * The item and everything inside it disappear from the workspace at once; a toast offers Undo.
 * In the browser preview the removal is local only and Undo puts the items back.
 */

type Slices = Pick<WorkspaceState, "courses" | "units" | "chapters" | "lessons" | "deadlines" | "events" | "holidays" | "resources" | "notes">;
const SLICES = ["courses", "units", "chapters", "lessons", "deadlines", "events", "holidays", "resources", "notes"] as const;

/** The ids of everything that goes with the item, per slice. */
function affected(s: Slices, kind: TrashKind, id: ID): Record<keyof Slices, Set<ID>> {
  const out = Object.fromEntries(SLICES.map((k) => [k, new Set<ID>()])) as Record<keyof Slices, Set<ID>>;
  if (kind === "course") {
    out.courses.add(id);
    s.units.filter((u) => u.courseId === id).forEach((u) => out.units.add(u.id));
    s.chapters.filter((c) => out.units.has(c.unitId)).forEach((c) => out.chapters.add(c.id));
    s.lessons.filter((l) => l.courseId === id).forEach((l) => out.lessons.add(l.id));
    s.deadlines.filter((d) => d.courseId === id).forEach((d) => out.deadlines.add(d.id));
    s.events.filter((e) => e.courseId === id).forEach((e) => out.events.add(e.id));
    s.events.filter((e) => e.seriesId && out.events.has(e.seriesId)).forEach((e) => out.events.add(e.id));
  } else if (kind === "unit") {
    out.units.add(id);
    s.chapters.filter((c) => c.unitId === id).forEach((c) => out.chapters.add(c.id));
    s.lessons.filter((l) => l.unitId === id).forEach((l) => out.lessons.add(l.id));
  } else if (kind === "chapter") {
    out.chapters.add(id);
    s.lessons.filter((l) => l.chapterId === id).forEach((l) => out.lessons.add(l.id));
  } else if (kind === "lesson") {
    out.lessons.add(id);
  } else if (kind === "event") {
    // A series takes its moved occurrences with it.
    out.events.add(id);
    s.events.filter((e) => e.seriesId === id).forEach((e) => out.events.add(e.id));
  } else if (kind === "holiday") {
    out.holidays.add(id);
  } else if (kind === "resource") {
    // Lessons keep their reference; it shows again when the resource is restored.
    out.resources.add(id);
  } else if (kind === "note") {
    out.notes.add(id);
  } else {
    out.deadlines.add(id);
  }
  return out;
}

function labelOf(s: Slices, kind: TrashKind, id: ID): string {
  switch (kind) {
    case "course": { const c = s.courses.find((x) => x.id === id); return c ? `${c.code} ${c.name}`.trim() : "Course"; }
    case "unit": return s.units.find((x) => x.id === id)?.title ?? "Unit";
    case "chapter": return s.chapters.find((x) => x.id === id)?.title ?? "Chapter";
    case "lesson": return s.lessons.find((x) => x.id === id)?.title || "Untitled lesson";
    case "deadline": return s.deadlines.find((x) => x.id === id)?.title ?? "Deadline";
    case "event": return s.events.find((x) => x.id === id)?.title ?? "Event";
    case "holiday": return s.holidays.find((x) => x.id === id)?.title ?? "Holiday";
    case "resource": return s.resources.find((x) => x.id === id)?.title ?? "Resource";
    case "note": { const n = s.notes.find((x) => x.id === id); return n?.title || n?.body.trim().slice(0, 40) || "Untitled note"; }
  }
}

/** Move an item to the Trash. `silent` skips the toast (for items removed along with another change). */
export async function moveToTrash(kind: TrashKind, id: ID, opts: { silent?: boolean } = {}): Promise<void> {
  const ws = useWorkspace.getState();
  const gone = affected(ws, kind, id);
  const label = labelOf(ws, kind, id);
  const removed = Object.fromEntries(SLICES.map((k) => [k, (ws[k] as Array<{ id: ID }>).filter((x) => gone[k].has(x.id))])) as unknown as Slices;

  // Leave pages that show what is being removed.
  const ui = useUI.getState();
  const p = ui.route.params ?? {};
  if (p.lessonId && gone.lessons.has(p.lessonId)) {
    const lesson = removed.lessons.find((l) => l.id === p.lessonId);
    if (lesson && !gone.courses.has(lesson.courseId)) ui.navigate("courses", { courseId: lesson.courseId, tab: "curriculum" });
    else ui.navigate("lessons");
  } else if (p.resourceId && gone.resources.has(p.resourceId)) {
    ui.navigate("library");
  } else if (p.courseId && gone.courses.has(p.courseId)) {
    ui.navigate("courses");
  }

  useWorkspace.setState((s) => Object.fromEntries(
    SLICES.map((k) => [k, (s[k] as Array<{ id: ID }>).filter((x) => !gone[k].has(x.id))]),
  ) as Partial<WorkspaceState>);

  const undo = isDesktop
    ? async () => {
        try {
          await track(() => api.trashRestore(kind, id));
          await reloadWorkspace();
          showToast({ message: `Restored “${label}”.` });
        } catch (e) {
          showToast({ message: `Could not restore: ${errorMessage(e)}` });
        }
      }
    : async () => {
        useWorkspace.setState((s) => Object.fromEntries(SLICES.map((k) => [k, [...(s[k] as unknown[]), ...(removed[k] as unknown[])]])) as Partial<WorkspaceState>);
      };

  if (isDesktop) {
    try {
      await track(() => api.trash(kind, id));
    } catch (e) {
      // Put the workspace back the way the database has it.
      await reloadWorkspace();
      showToast({ message: `Could not move to Trash: ${errorMessage(e)}` });
      return;
    }
  }
  if (!opts.silent) showToast({ message: `“${label}” moved to Trash.`, action: { label: "Undo", run: () => void undo() } });
}
