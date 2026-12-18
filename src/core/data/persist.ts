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
 * Because every op is a complete upsert (there are no deletes yet), a batch can be sorted by
 * dependency — courses before units before chapters before lessons — and still mean the same
 * thing. Revisit this when delete ops are added.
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

const RANK: Record<Op["op"], number> = { upsertCourse: 0, upsertUnit: 1, upsertChapter: 2, upsertLesson: 3, upsertDeadline: 4 };
const APPLY_DELAY_MS = 400;
const DRAFT_DELAY_MS = 60;

export function keyOf(op: Op): string {
  switch (op.op) {
    case "upsertCourse": return `course:${op.course.id}`;
    case "upsertUnit": return `unit:${op.unit.id}`;
    case "upsertChapter": return `chapter:${op.chapter.id}`;
    case "upsertLesson": return `lesson:${op.lesson.id}`;
    case "upsertDeadline": return `deadline:${op.deadline.id}`;
  }
}

/** Human-readable name of what an op changes (shown in the recovery dialog). */
export function labelOf(op: Op): string {
  switch (op.op) {
    case "upsertCourse": return `Course · ${[op.course.code, op.course.name].filter(Boolean).join(" ")}`;
    case "upsertUnit": return `Unit · ${op.unit.title}`;
    case "upsertChapter": return `Chapter · ${op.chapter.title}`;
    case "upsertLesson": return `Lesson · ${op.lesson.title || "Untitled lesson"}`;
    case "upsertDeadline": return `Deadline · ${op.deadline.title}`;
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
  const batch = [...pending.values()].sort((a, b) => RANK[a.op] - RANK[b.op]);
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
