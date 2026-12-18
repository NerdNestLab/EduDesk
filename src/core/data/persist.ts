import { create } from "zustand";
import { api, errorMessage, isDesktop, type Draft, type Op } from "./backend";

/**
 * Write-behind queue from the workspace store to SQLite, with a crash journal.
 *
 * Every store action records the final state of what it changed as an upsert op. Each op is
 * journaled to the `drafts` table almost at once (one small row per entity), then the ops are
 * coalesced and applied a moment later in one transaction, which also deletes their drafts.
 * If EduDesk is killed in between, the drafts are still there at the next start and the
 * recovery dialog offers them back.
 *
 * Every op is a complete upsert, except `deleteCollection`, which shares its key with the
 * collection's upsert so only the newest of the two is kept. A batch can therefore be sorted by
 * dependency — courses before units before chapters before lessons, collections before the
 * resources filed in them, deletes last — and still mean the same thing.
 */

export type SaveState = "idle" | "pending" | "saving" | "saved" | "error";

interface SaveStatus {
  state: SaveState;
  error: string | null;
  savedAt: number | null;
  /** Set when the database is read-only (failed integrity check): nothing can be saved. */
  readOnly: string | null;
}

export const useSaveStatus = create<SaveStatus>(() => ({ state: "idle", error: null, savedAt: null, readOnly: null }));

const RANK: Record<Op["op"], number> = {
  upsertYear: 0, upsertTerm: 1, upsertCourse: 2, upsertUnit: 3, upsertChapter: 4, upsertLesson: 5,
  upsertDeadline: 6, upsertHoliday: 7, upsertEvent: 8,
  // A resource names its collections, which must exist when it is saved.
  upsertCollection: 9, upsertResource: 10, deleteCollection: 11,
  upsertTemplate: 12, deleteTemplate: 12,
  // Notes and to-dos link to things saved above.
  upsertNote: 13, upsertTodo: 13, deleteTodo: 14,
};
const rankOf = (op: Op) => RANK[op.op] * 2 + (op.op === "upsertEvent" && op.event.seriesId ? 1 : 0);

/** Parents before children (a repeating series before its moved occurrences), so rows insert in a valid order. */
export function byDependency(a: Op, b: Op): number {
  return rankOf(a) - rankOf(b);
}
const APPLY_DELAY_MS = 400;
const DRAFT_DELAY_MS = 60;

export function keyOf(op: Op): string {
  switch (op.op) {
    case "upsertYear": return `year:${op.year.id}`;
    case "upsertTerm": return `term:${op.term.id}`;
    case "upsertCourse": return `course:${op.course.id}`;
    case "upsertUnit": return `unit:${op.unit.id}`;
    case "upsertChapter": return `chapter:${op.chapter.id}`;
    case "upsertLesson": return `lesson:${op.lesson.id}`;
    case "upsertDeadline": return `deadline:${op.deadline.id}`;
    case "upsertEvent": return `event:${op.event.id}`;
    case "upsertHoliday": return `holiday:${op.holiday.id}`;
    case "upsertResource": return `resource:${op.resource.id}`;
    case "upsertCollection": return `collection:${op.collection.id}`;
    case "deleteCollection": return `collection:${op.id}`;
    case "upsertTemplate": return `template:${op.template.id}`;
    case "deleteTemplate": return `template:${op.id}`;
    case "upsertNote": return `note:${op.note.id}`;
    case "upsertTodo": return `todo:${op.todo.id}`;
    case "deleteTodo": return `todo:${op.id}`;
  }
}

/** Human-readable name of what an op changes (shown in the recovery dialog). */
export function labelOf(op: Op): string {
  switch (op.op) {
    case "upsertYear": return `Academic year · ${op.year.name}`;
    case "upsertTerm": return `Term · ${op.term.name}`;
    case "upsertCourse": return `Course · ${[op.course.code, op.course.name].filter(Boolean).join(" ")}`;
    case "upsertUnit": return `Unit · ${op.unit.title}`;
    case "upsertChapter": return `Chapter · ${op.chapter.title}`;
    case "upsertLesson": return `Lesson · ${op.lesson.title || "Untitled lesson"}`;
    case "upsertDeadline": return `Deadline · ${op.deadline.title}`;
    case "upsertEvent": return `Event · ${op.event.title}`;
    case "upsertHoliday": return `Holiday · ${op.holiday.title}`;
    case "upsertResource": return `Resource · ${op.resource.title}`;
    case "upsertCollection": return `Collection · ${op.collection.name}`;
    case "deleteCollection": return "Collection removed";
    case "upsertTemplate": return `Lesson template · ${op.template.name}`;
    case "deleteTemplate": return "Lesson template removed";
    case "upsertNote": return `Note · ${op.note.title || op.note.body.trim().slice(0, 40) || "Untitled"}`;
    case "upsertTodo": return `To-do · ${op.todo.text}`;
    case "deleteTodo": return "To-do removed";
  }
}

const pending = new Map<string, Op>();
const pendingDrafts = new Map<string, Op>();
let applyTimer: ReturnType<typeof setTimeout> | null = null;
let draftTimer: ReturnType<typeof setTimeout> | null = null;
let chain: Promise<void> = Promise.resolve();
let onFailure: ((message: string) => void) | null = null;

/** Called when a batch is refused, so the store can re-read the truth from the database. */
export function setFailureHandler(fn: (message: string) => void) {
  onFailure = fn;
}

export function setReadOnly(reason: string | null) {
  useSaveStatus.setState({ readOnly: reason, state: reason ? "error" : "idle", error: reason });
}

export function queue(...ops: Op[]) {
  if (!isDesktop) return;
  const { readOnly } = useSaveStatus.getState();
  if (readOnly) {
    useSaveStatus.setState({ state: "error", error: readOnly });
    return;
  }
  for (const op of ops) {
    const k = keyOf(op);
    pending.delete(k); // keep only the newest state of each entity
    pending.set(k, op);
    pendingDrafts.set(k, op);
  }
  useSaveStatus.setState({ state: "pending" });
  if (!draftTimer) draftTimer = setTimeout(flushDrafts, DRAFT_DELAY_MS);
  if (applyTimer) clearTimeout(applyTimer);
  applyTimer = setTimeout(() => void flush(), APPLY_DELAY_MS);
}

function flushDrafts() {
  draftTimer = null;
  if (pendingDrafts.size === 0) return;
  const drafts: Draft[] = [...pendingDrafts.entries()].map(([key, payload]) => ({ key, label: labelOf(payload), payload }));
  pendingDrafts.clear();
  // Same chain as the writes, so a draft can never land after the save that supersedes it.
  chain = chain.then(() => api.saveDrafts(drafts)).catch((e) => console.error("could not journal unsaved changes", e));
}

/** Send everything queued now; resolves once it is written (or has failed). */
export function flush(): Promise<void> {
  if (applyTimer) { clearTimeout(applyTimer); applyTimer = null; }
  if (pending.size === 0) return chain;
  const batch = [...pending.values()].sort(byDependency);
  pending.clear();
  // Drafts for these entities would be deleted by this very save; no need to write them.
  for (const op of batch) pendingDrafts.delete(keyOf(op));
  chain = chain.then(async () => {
    useSaveStatus.setState({ state: "saving" });
    try {
      await api.apply(batch);
      useSaveStatus.setState({ state: pending.size ? "pending" : "saved", error: null, savedAt: Date.now() });
    } catch (e) {
      const message = errorMessage(e);
      console.error("save failed", e, batch);
      useSaveStatus.setState({ state: "error", error: message });
      onFailure?.(message);
    }
  });
  return chain;
}

/** Run a direct command in order with queued writes, reflecting it in the save status. */
export function track<T>(run: () => Promise<T>): Promise<T> {
  const p = flush().then(run);
  chain = p.then(() => undefined, () => undefined);
  p.then(
    () => useSaveStatus.setState({ state: pending.size ? "pending" : "saved", error: null, savedAt: Date.now() }),
    (e) => useSaveStatus.setState({ state: "error", error: errorMessage(e) }),
  );
  return p;
}
