import { create } from "zustand";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { onBeforeLock } from "@/core/students/store";
import { showToast } from "@/shell/Toasts";
import { gradebookApi, type Gradebook, type Saved, type Score, type StudentResult } from "./api";
import { type CellValue, EMPTY, sameValue } from "./input";

/**
 * The open grade sheet. Cells are kept by "studentId|columnId" so a grid cell subscribes to its
 * own entry and only the edited cell re-renders. Edits show at once, are batched for ~120 ms and
 * saved in one call; Rust sends back the stored cells and the students' new results. A refused
 * batch puts the cells back as they were saved and says why. Nothing here is logged: grades are
 * student records.
 */

export const cellKey = (studentId: string, columnId: string) => `${studentId}|${columnId}`;

export interface Change {
  studentId: string;
  columnId: string;
  value: CellValue;
  /** Rubric marks (criterion → level). Omitted: none (typed points replace rubric marks). */
  rubric?: Record<string, string>;
}

interface Patch { key: string; before: Score | undefined; after: Score | undefined }

type Meta = Omit<Gradebook, "scores" | "results">;

interface GradebookState {
  courseId: string | null;
  book: Meta | null;
  cells: Record<string, Score>;
  results: Record<string, StudentResult>;
  /** Cells whose last save was refused. */
  failed: Record<string, true>;
  loading: boolean;
  error: string | null;
  undoStack: Patch[][];
  redoStack: Patch[][];
  load: (courseId: string, force?: boolean) => Promise<void>;
  /** Take a whole sheet from Rust (after a change to columns, categories or the scale). */
  replace: (book: Gradebook) => void;
  commit: (changes: Change[]) => void;
  flush: () => Promise<void>;
  undo: () => void;
  redo: () => void;
  clear: () => void;
}

function keyed(scores: Score[]): Record<string, Score> {
  const out: Record<string, Score> = {};
  for (const s of scores) out[cellKey(s.studentId, s.columnId)] = s;
  return out;
}

function byStudent(results: StudentResult[]): Record<string, StudentResult> {
  const out: Record<string, StudentResult> = {};
  for (const r of results) out[r.studentId] = r;
  return out;
}

const isBlank = (s: Score) => s.points == null && !s.status && !s.late && !s.comment && Object.keys(s.rubric).length === 0;

type Saver = (courseId: string, scores: Score[]) => Promise<Saved>;
let saver: Saver = (courseId, scores) => gradebookApi.saveScores(courseId, scores);

/** Dev builds only: the grid benchmark saves into nothing instead of the database. */
export function setSaverForBench(fn: Saver) {
  if (import.meta.env.DEV) saver = fn;
}

// Saving: pending changes by key (last one wins), one request at a time.
let pending = new Map<string, Score>();
let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight: Promise<void> | null = null;
/** Edits per key, to tell whether a reply is still about the latest value. */
const seq = new Map<string, number>();
/** The cells as last confirmed by Rust. */
let saved: Record<string, Score> = {};

export const useGradebook = create<GradebookState>((set, get) => {
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void get().flush(), 120);
  };

  const apply = (patches: Patch[]) => {
    const cells = { ...get().cells };
    const failed = { ...get().failed };
    for (const p of patches) {
      if (p.after && !isBlank(p.after)) cells[p.key] = p.after;
      else delete cells[p.key];
      delete failed[p.key];
      seq.set(p.key, (seq.get(p.key) ?? 0) + 1);
      const [studentId, columnId] = p.key.split("|") as [string, string];
      pending.set(p.key, p.after ?? { columnId, studentId, points: null, status: "", late: false, comment: "", rubric: {} });
    }
    set({ cells, failed });
    schedule();
  };

  return {
    courseId: null,
    book: null,
    cells: {},
    results: {},
    failed: {},
    loading: false,
    error: null,
    undoStack: [],
    redoStack: [],

    load: async (courseId, force = false) => {
      if (!isDesktop) return;
      if (get().courseId === courseId && get().book && !force) return;
      await get().flush();
      set({ loading: get().courseId !== courseId || !get().book, error: null });
      try {
        const book = await gradebookApi.get(courseId);
        if (get().courseId !== courseId) set({ undoStack: [], redoStack: [] });
        set({ courseId });
        get().replace(book);
      } catch (e) {
        set({ loading: false, error: errorMessage(e) });
      }
    },

    replace: (book) => {
      const { scores, results, ...meta } = book;
      saved = keyed(scores);
      // Cells still waiting to be saved keep what the teacher typed.
      const cells = { ...saved };
      for (const [k, s] of pending) {
        if (isBlank(s)) delete cells[k];
        else cells[k] = s;
      }
      set({ courseId: book.courseId, book: meta, cells, results: byStudent(results), loading: false, error: null });
    },

    commit: (changes) => {
      const { cells } = get();
      const patches: Patch[] = [];
      for (const c of changes) {
        const key = cellKey(c.studentId, c.columnId);
        const before = cells[key];
        const rubric = c.rubric ?? {};
        const after: Score = {
          columnId: c.columnId, studentId: c.studentId,
          points: c.value.status ? null : c.value.points, status: c.value.status, late: c.value.late, comment: c.value.comment,
          rubric: c.value.status ? {} : rubric,
        };
        const unchanged = sameValue(before ?? EMPTY, after) && JSON.stringify(before?.rubric ?? {}) === JSON.stringify(after.rubric);
        if (!unchanged) patches.push({ key, before, after });
      }
      if (!patches.length) return;
      apply(patches);
      set((s) => ({ undoStack: [...s.undoStack.slice(-99), patches], redoStack: [] }));
    },

    flush: async () => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (inFlight) await inFlight;
      const courseId = get().courseId;
      if (!pending.size || !courseId) return;
      const batch = pending;
      pending = new Map();
      const sent = new Map([...batch.keys()].map((k) => [k, seq.get(k) ?? 0]));
      const run = async () => {
        let reply: Saved;
        try {
          reply = await track(() => saver(courseId, [...batch.values()]));
        } catch (e) {
          // Put back what was last saved, unless the teacher has typed again since.
          const cells = { ...get().cells };
          const failed = { ...get().failed };
          for (const k of batch.keys()) {
            if ((seq.get(k) ?? 0) !== sent.get(k)) continue;
            if (saved[k]) cells[k] = saved[k]!;
            else delete cells[k];
            failed[k] = true;
          }
          set({ cells, failed });
          showToast({ message: `Grades not saved: ${errorMessage(e)}` });
          return;
        }
        if (get().courseId !== courseId) return;
        const cells = { ...get().cells };
        for (const s of reply.scores) {
          const k = cellKey(s.studentId, s.columnId);
          if (isBlank(s)) delete saved[k];
          else saved[k] = s;
          if ((seq.get(k) ?? 0) !== sent.get(k)) continue;
          if (isBlank(s)) delete cells[k];
          else cells[k] = s;
        }
        const results = { ...get().results };
        for (const r of reply.results) results[r.studentId] = r;
        set({ cells, results });
      };
      inFlight = run().finally(() => { inFlight = null; });
      await inFlight;
      if (pending.size) await get().flush();
    },

    undo: () => {
      const stack = get().undoStack;
      const last = stack.at(-1);
      if (!last) return;
      apply(last.map((p) => ({ key: p.key, before: p.after, after: p.before })));
      set((s) => ({ undoStack: stack.slice(0, -1), redoStack: [...s.redoStack, last] }));
    },

    redo: () => {
      const stack = get().redoStack;
      const last = stack.at(-1);
      if (!last) return;
      apply(last);
      set((s) => ({ redoStack: stack.slice(0, -1), undoStack: [...s.undoStack, last] }));
    },

    clear: () => {
      if (timer) { clearTimeout(timer); timer = null; }
      pending = new Map();
      saved = {};
      seq.clear();
      set({ courseId: null, book: null, cells: {}, results: {}, failed: {}, undoStack: [], redoStack: [], error: null, loading: false });
    },
  };
});

// Waiting edits are saved before EduDesk locks; then the sheet is dropped from memory.
onBeforeLock(async () => {
  try {
    await useGradebook.getState().flush();
  } finally {
    useGradebook.getState().clear();
  }
});
