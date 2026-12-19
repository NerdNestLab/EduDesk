import { useEffect, useRef, useState } from "react";
import { Button, Card } from "@/components/ui";
import type { GradeCategory, GradeColumn, Gradebook, RosterEntry, Score, StudentResult } from "@/core/gradebook/api";
import { setSaverForBench, useGradebook } from "@/core/gradebook/store";
import { GradeGrid } from "./GradeGrid";
import { useGridUi } from "./gridState";

/**
 * Development only (#/__bench/grades): the real grade grid with an invented 40 × 60 sheet, driven
 * by keystrokes like a teacher typing scores, while every animation frame is timed. Nothing is
 * saved: saves are answered here with made-up results after a short delay, as Rust would.
 * The roadmap's goal: edits at 60 fps, i.e. frames within 16.7 ms.
 */

const R = 40, C = 60;

function invented(): Gradebook {
  const categories: GradeCategory[] = ["Homework", "Quizzes", "Labs", "Tests"].map((name, i) => ({ id: `k${i}`, name, weight: [20, 20, 20, 40][i]!, dropLowest: i === 0 ? 1 : 0, color: "", position: i }));
  const students: RosterEntry[] = Array.from({ length: R }, (_, i) => ({
    id: `s${i}`, givenName: `Student`, familyName: `Bench ${String(i + 1).padStart(2, "0")}`, preferredName: "", studentNumber: `B${1000 + i}`, leftOn: null, isSample: true,
  }));
  const columns: GradeColumn[] = Array.from({ length: C }, (_, j) => ({
    id: `c${j}`, courseId: "bench", categoryId: `k${j % 4}`, assessmentId: null, rubricId: null, title: `Task ${j + 1}`, shortTitle: `T${j + 1}`,
    maxPoints: j % 4 === 3 ? 100 : 10, dueOn: null, counts: true, extraCredit: false, position: j,
  }));
  const scores: Score[] = [];
  students.forEach((s, i) => columns.forEach((c, j) => {
    if ((i * 7 + j * 3) % 23 === 0) return;
    scores.push({ studentId: s.id, columnId: c.id, points: Math.round(c.maxPoints * (0.55 + ((i * 13 + j * 5) % 45) / 100) * 2) / 2, status: (i + j) % 31 === 0 ? "missing" : "", late: false, comment: "", rubric: {} });
  }));
  for (const s of scores) if (s.status) s.points = null;
  return { courseId: "bench", settings: { scale: [{ label: "A", min: 90 }, { label: "B", min: 80 }, { label: "C", min: 70 }, { label: "D", min: 60 }, { label: "F", min: 0 }], decimals: 1 }, categories, columns, students, scores, results: students.map((s) => result(s.id, 75)), rubrics: [] };
}

function result(studentId: string, percent: number): StudentResult {
  return { studentId, percent, rounded: Math.round(percent * 10) / 10, letter: percent >= 90 ? "A" : percent >= 80 ? "B" : percent >= 70 ? "C" : percent >= 60 ? "D" : "F", categories: [], graded: 1, missing: 0, excused: 0 };
}

interface Report { phase: string; frames: number; p50: number; p95: number; max: number; over: number }

function summarise(phase: string, d: number[]): Report {
  const s = [...d].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0;
  return { phase, frames: d.length, p50: q(0.5), p95: q(0.95), max: s.at(-1) ?? 0, over: d.filter((x) => x > 16.7 * 1.25).length };
}

const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));

export function GridBench() {
  const [ready, setReady] = useState(false);
  const [running, setRunning] = useState(false);
  const [reports, setReports] = useState<Report[]>([]);
  const book = useGradebook((s) => s.book);
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSaverForBench(async (_course, cells) => {
      await new Promise((r) => setTimeout(r, 3));
      return { scores: cells, results: [...new Set(cells.map((c) => c.studentId))].map((id) => result(id, 60 + Math.random() * 40)) };
    });
    useGradebook.getState().clear();
    useGradebook.getState().replace(invented());
    setReady(true);
  }, []);

  const run = async () => {
    const grid = host.current?.querySelector<HTMLElement>("[role=grid]");
    if (!grid) return;
    setRunning(true);
    grid.focus();
    const key = (target: HTMLElement, k: string) => target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    const out: Report[] = [];

    // 1. Typing: one score per two frames (type a digit, then Enter), down and across the sheet.
    useGridUi.getState().setSel({ ar: 0, ac: 0, fr: 0, fc: 0 });
    let last = await nextFrame();
    const typing: number[] = [];
    for (let i = 0; i < 200; i++) {
      if (i % 40 === 0 && i) key(grid, "ArrowRight");
      key(grid, String((i % 9) + 1));
      let t = await nextFrame(); typing.push(t - last); last = t;
      const input = grid.querySelector<HTMLInputElement>("input");
      if (input) key(input, "Enter");
      t = await nextFrame(); typing.push(t - last); last = t;
      if (i % 40 === 39) for (let k = 0; k < 39; k++) key(grid, "ArrowUp");
    }
    out.push(summarise("Typing 200 scores", typing));

    // 2. Moving: arrow keys across the sheet, one per frame (scrolls sideways and down).
    const moving: number[] = [];
    last = await nextFrame();
    for (let i = 0; i < 240; i++) {
      key(grid, i < 59 ? "ArrowRight" : i < 98 ? "ArrowDown" : i < 157 ? "ArrowLeft" : "ArrowUp");
      const t = await nextFrame(); moving.push(t - last); last = t;
    }
    out.push(summarise("Moving 240 cells", moving));

    // 3. Pasting a 40 × 10 block from the clipboard, five times.
    const pasting: number[] = [];
    const block = Array.from({ length: R }, (_, i) => Array.from({ length: 10 }, (_, j) => String((i + j) % 10)).join("\t")).join("\r\n");
    last = await nextFrame();
    for (let i = 0; i < 5; i++) {
      useGridUi.getState().setSel({ ar: 0, ac: i * 10, fr: 0, fc: i * 10 });
      const data = new DataTransfer();
      data.setData("text/plain", block);
      grid.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      for (let k = 0; k < 3; k++) { const t = await nextFrame(); pasting.push(t - last); last = t; }
    }
    out.push(summarise("Pasting 40 × 10 blocks", pasting));

    // 4. Scrolling the whole sheet.
    const scrolling: number[] = [];
    last = await nextFrame();
    for (let i = 0; i < 120; i++) {
      grid.scrollLeft = (i % 60) * 40;
      grid.scrollTop = (i % 40) * 12;
      const t = await nextFrame(); scrolling.push(t - last); last = t;
    }
    out.push(summarise("Scrolling", scrolling));

    await useGradebook.getState().flush();
    setReports(out);
    (window as unknown as { __gridBench: Report[] }).__gridBench = out;
    setRunning(false);
  };

  return (
    <div className="h-full overflow-auto bg-app p-6 text-fg">
      <div className="mx-auto max-w-[1400px] space-y-4">
        <div className="flex items-center gap-3">
          <h1 className="text-lg font-semibold">Grade grid benchmark · 40 students × 60 columns (invented data)</h1>
          <Button variant="primary" className="ml-auto" disabled={!ready || running} onClick={() => void run()}>{running ? "Running…" : "Run"}</Button>
        </div>
        {reports.length > 0 && (
          <table id="bench-results" className="w-full text-[13px] tabular-nums">
            <thead><tr className="text-left text-muted"><th>Phase</th><th>Frames</th><th>Median ms</th><th>95th pct ms</th><th>Longest ms</th><th>Frames over 20.9 ms</th></tr></thead>
            <tbody>{reports.map((r) => <tr key={r.phase}><td>{r.phase}</td><td>{r.frames}</td><td>{r.p50.toFixed(1)}</td><td>{r.p95.toFixed(1)}</td><td>{r.max.toFixed(1)}</td><td>{r.over}</td></tr>)}</tbody>
          </table>
        )}
        <Card bodyClassName="p-0">
          <div ref={host}>
            {book && <GradeGrid students={book.students} columns={book.columns} categories={book.categories} settings={book.settings} showNumbers={false} onEditColumn={() => undefined} onRubric={() => undefined} />}
          </div>
        </Card>
      </div>
    </div>
  );
}
