import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Gradebook, Score } from "./api";

const saveScores = vi.fn();
vi.mock("@/core/data/backend", () => ({ isDesktop: true, errorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)) }));
vi.mock("@/core/data/persist", () => ({ track: <T,>(run: () => Promise<T>) => run() }));
vi.mock("@/shell/Toasts", () => ({ showToast: vi.fn() }));
vi.mock("./api", () => ({ gradebookApi: { saveScores: (...a: unknown[]) => saveScores(...a), get: vi.fn() } }));

const { useGradebook, cellKey } = await import("./store");

const R = 40, C = 60;

function sheet(): Gradebook {
  const students = Array.from({ length: R }, (_, i) => ({ id: `s${i}`, givenName: "A", familyName: `F${i}`, preferredName: "", studentNumber: "", leftOn: null, isSample: true }));
  const columns = Array.from({ length: C }, (_, j) => ({
    id: `c${j}`, courseId: "k", categoryId: null, assessmentId: null, rubricId: null, title: `C${j}`, shortTitle: "", maxPoints: 10, dueOn: null, counts: true, extraCredit: false, position: j,
  }));
  const scores: Score[] = [];
  for (const s of students) for (const c of columns) scores.push({ studentId: s.id, columnId: c.id, points: 5, status: "", late: false, comment: "", rubric: {} });
  return { courseId: "k", settings: { scale: [], decimals: 1 }, categories: [], columns, students, scores, results: [], rubrics: [] };
}

const echo = () => saveScores.mockImplementation(async (_course: string, cells: Score[]) => ({
  scores: cells,
  results: [...new Set(cells.map((c) => c.studentId))].map((id) => ({ studentId: id, percent: 50, rounded: 50, letter: "F", categories: [], graded: 1, missing: 0, excused: 0 })),
}));
const value = (points: number | null, status: "" | "missing" | "excused" = "") => ({ points, status, late: false, comment: "" });

beforeEach(() => {
  saveScores.mockReset();
  useGradebook.getState().clear();
  useGradebook.getState().replace(sheet());
});

describe("grade sheet store", () => {
  it("re-renders only the edited cell of a 40 × 60 sheet", () => {
    echo();
    const fired = new Map<string, number>();
    const unsubs: Array<() => void> = [];
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
      const k = cellKey(`s${r}`, `c${c}`);
      unsubs.push(useGradebook.subscribe((s, prev) => { if (s.cells[k] !== prev.cells[k]) fired.set(k, (fired.get(k) ?? 0) + 1); }));
    }
    useGradebook.getState().commit([{ studentId: "s3", columnId: "c7", value: value(9) }]);
    expect([...fired.entries()]).toEqual([[cellKey("s3", "c7"), 1]]);
    unsubs.forEach((u) => u());
  });

  it("applies a whole-sheet paste well within one frame", () => {
    echo();
    const changes = [];
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) changes.push({ studentId: `s${r}`, columnId: `c${c}`, value: value(7) });
    const t0 = performance.now();
    useGradebook.getState().commit(changes);
    expect(performance.now() - t0).toBeLessThan(16);
    expect(useGradebook.getState().cells[cellKey("s39", "c59")]?.points).toBe(7);
  });

  it("batches edits into one save, last value winning, and takes the results", async () => {
    echo();
    const { commit, flush } = useGradebook.getState();
    commit([{ studentId: "s1", columnId: "c1", value: value(6) }]);
    commit([{ studentId: "s1", columnId: "c1", value: value(8) }]);
    commit([{ studentId: "s2", columnId: "c1", value: value(null, "missing") }]);
    await flush();
    expect(saveScores).toHaveBeenCalledTimes(1);
    const sent = saveScores.mock.calls[0]![1] as Score[];
    expect(sent.map((s) => [s.studentId, s.points, s.status])).toEqual([["s1", 8, ""], ["s2", null, "missing"]]);
    expect(useGradebook.getState().results.s1?.letter).toBe("F");
  });

  it("puts cells back as saved when Rust refuses the batch", async () => {
    saveScores.mockRejectedValue(new Error("refused"));
    const { commit, flush } = useGradebook.getState();
    commit([{ studentId: "s1", columnId: "c1", value: value(9) }]);
    expect(useGradebook.getState().cells[cellKey("s1", "c1")]?.points).toBe(9);
    await flush();
    expect(useGradebook.getState().cells[cellKey("s1", "c1")]?.points).toBe(5);
    expect(useGradebook.getState().failed[cellKey("s1", "c1")]).toBe(true);
  });

  it("undoes and redoes a paste as one step, saving each time", async () => {
    echo();
    const s = useGradebook.getState();
    s.commit([{ studentId: "s1", columnId: "c1", value: value(1) }, { studentId: "s1", columnId: "c2", value: value(null) }]);
    await s.flush();
    expect(useGradebook.getState().cells[cellKey("s1", "c2")]).toBeUndefined();
    s.undo();
    expect(useGradebook.getState().cells[cellKey("s1", "c1")]?.points).toBe(5);
    expect(useGradebook.getState().cells[cellKey("s1", "c2")]?.points).toBe(5);
    await s.flush();
    s.redo();
    await s.flush();
    expect(useGradebook.getState().cells[cellKey("s1", "c1")]?.points).toBe(1);
    expect(saveScores).toHaveBeenCalledTimes(3);
  });

  it("does nothing for an edit that changes nothing", () => {
    useGradebook.getState().commit([{ studentId: "s1", columnId: "c1", value: value(5) }]);
    expect(useGradebook.getState().undoStack).toHaveLength(0);
  });
});
