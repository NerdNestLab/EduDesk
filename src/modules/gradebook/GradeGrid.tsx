import clsx from "clsx";
import { Clock } from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent } from "react";
import type { GradeCategory, GradeColumn, GradeSettings, RosterEntry } from "@/core/gradebook/api";
import { type Change, cellKey, useGradebook } from "@/core/gradebook/store";
import { EMPTY, type CellValue, formatCell, fmtPoints, fromScore, parseCellInput, parseTSV, toTSV } from "@/core/gradebook/input";
import { studentLabel } from "./labels";
import { bandColor, categoryColor } from "./colors";
import { showToast } from "@/shell/Toasts";
import { bounds, clamp, useGridUi, type GridSel } from "./gridState";

/**
 * The grade sheet: students down, grade columns across, with the final grade and letter pinned
 * next to the names and category percentages at the end. Built for speed with plain elements:
 * each cell subscribes to its own entry in the store (an edit re-renders one cell and that
 * student's results), the selection is one outline drawn over the grid, and there is a single
 * text box, placed over the cell being edited. Keyboard and clipboard work as in a spreadsheet.
 */

export const ROW_H = 32;
export const COL_W = 80;
const NAME_W = 210;
const FINAL_W = 64;
const LETTER_W = 52;
const CAT_W = 96;
const HEAD_H = 60;
const FOOT_H = 30;
const PIN_W = NAME_W + FINAL_W + LETTER_W;

interface Props {
  students: RosterEntry[];
  columns: GradeColumn[];
  categories: GradeCategory[];
  settings: GradeSettings;
  showNumbers: boolean;
  onEditColumn: (c: GradeColumn) => void;
  onRubric: (studentId: string, column: GradeColumn) => void;
}

function valueOf(studentId: string, columnId: string): CellValue {
  return fromScore(useGradebook.getState().cells[cellKey(studentId, columnId)]) ?? EMPTY;
}

export function GradeGrid({ students, columns, categories, settings, showNumbers, onEditColumn, onRubric }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const sel = useGridUi((s) => s.sel);
  const editing = useGridUi((s) => s.editing);
  const setSel = useGridUi((s) => s.setSel);
  const edit = useGridUi((s) => s.edit);
  const commit = useGradebook((s) => s.commit);
  const dragging = useRef(false);
  const rows = students.length;
  const cols = columns.length;
  const failBelow = useMemo(() => [...settings.scale].sort((a, b) => b.min - a.min).at(-2)?.min ?? 0, [settings.scale]);
  const catIndex = useMemo(() => new Map(categories.map((k, i) => [k.id, i])), [categories]);
  const width = PIN_W + cols * COL_W + categories.length * CAT_W;

  // Keep the cursor inside the grid when students or columns change.
  useEffect(() => {
    const s = useGridUi.getState().sel;
    const r = clamp(s.ar, 0, Math.max(0, rows - 1)), c = clamp(s.ac, 0, Math.max(0, cols - 1));
    if (r !== s.ar || c !== s.ac || s.fr >= rows || s.fc >= cols) setSel({ ar: r, ac: c, fr: r, fc: c });
  }, [rows, cols, setSel]);

  // Scroll the active cell into view (past the pinned columns, header and footer).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !rows || !cols) return;
    const x = PIN_W + sel.ac * COL_W, y = HEAD_H + sel.ar * ROW_H;
    if (x < el.scrollLeft + PIN_W) el.scrollLeft = x - PIN_W;
    else if (x + COL_W > el.scrollLeft + el.clientWidth) el.scrollLeft = x + COL_W - el.clientWidth;
    if (y < el.scrollTop + HEAD_H) el.scrollTop = y - HEAD_H;
    else if (y + ROW_H > el.scrollTop + el.clientHeight - FOOT_H) el.scrollTop = y + ROW_H - el.clientHeight + FOOT_H;
  }, [sel.ar, sel.ac, rows, cols]);

  const move = useCallback((dr: number, dc: number, extend = false) => {
    const s = useGridUi.getState().sel;
    if (extend) {
      setSel({ ...s, fr: clamp(s.fr + dr, 0, rows - 1), fc: clamp(s.fc + dc, 0, cols - 1) });
    } else {
      const r = clamp(s.ar + dr, 0, rows - 1), c = clamp(s.ac + dc, 0, cols - 1);
      setSel({ ar: r, ac: c, fr: r, fc: c });
    }
  }, [rows, cols, setSel]);

  const goTo = useCallback((r: number, c: number) => setSel({ ar: r, ac: c, fr: r, fc: c }), [setSel]);

  const each = (s: GridSel, fn: (student: RosterEntry, column: GradeColumn) => Change | null): Change[] => {
    const { r0, r1, c0, c1 } = bounds(s);
    const out: Change[] = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const ch = fn(students[r]!, columns[c]!);
      if (ch) out.push(ch);
    }
    return out;
  };

  const clearSelection = () => {
    commit(each(useGridUi.getState().sel, (st, col) => {
      const v = valueOf(st.id, col.id);
      return { studentId: st.id, columnId: col.id, value: { ...v, points: null, status: "", late: false } };
    }));
  };

  const toggleLate = () => {
    const s = useGridUi.getState().sel;
    const first = valueOf(students[s.ar]!.id, columns[s.ac]!.id);
    const late = !first.late;
    commit(each(s, (st, col) => {
      const cur = useGradebook.getState().cells[cellKey(st.id, col.id)];
      const v = fromScore(cur) ?? EMPTY;
      return { studentId: st.id, columnId: col.id, value: { ...v, late }, rubric: cur?.rubric };
    }));
  };

  const startEdit = (quickText: string | null) => {
    const s = useGridUi.getState().sel;
    const st = students[s.ar], col = columns[s.ac];
    if (!st || !col) return;
    if (quickText == null && col.rubricId) {
      onRubric(st.id, col);
      return;
    }
    edit(quickText == null ? { text: formatCell(valueOf(st.id, col.id)), quick: false } : { text: quickText, quick: true });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (editing || !rows || !cols) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key;
    let handled = true;
    if (k === "ArrowDown") move(ctrl ? rows : 1, 0, e.shiftKey);
    else if (k === "ArrowUp") move(ctrl ? -rows : -1, 0, e.shiftKey);
    else if (k === "ArrowRight") move(0, ctrl ? cols : 1, e.shiftKey);
    else if (k === "ArrowLeft") move(0, ctrl ? -cols : -1, e.shiftKey);
    else if (k === "Tab") move(0, e.shiftKey ? -1 : 1);
    else if (k === "Enter" && e.shiftKey) move(-1, 0);
    else if (k === "Enter" || k === "F2") startEdit(null);
    else if (k === "PageDown") move(10, 0, e.shiftKey);
    else if (k === "PageUp") move(-10, 0, e.shiftKey);
    else if (k === "Home") goTo(ctrl ? 0 : sel.ar, 0);
    else if (k === "End") goTo(ctrl ? rows - 1 : sel.ar, cols - 1);
    else if (k === "Delete" || k === "Backspace") clearSelection();
    else if (k === "Escape") goTo(sel.ar, sel.ac);
    else if (ctrl && (k === "z" || k === "Z")) (e.shiftKey ? useGradebook.getState().redo : useGradebook.getState().undo)();
    else if (ctrl && (k === "y" || k === "Y")) useGradebook.getState().redo();
    else if (ctrl && (k === "l" || k === "L")) toggleLate();
    else if (ctrl && (k === "a" || k === "A")) setSel({ ar: 0, ac: 0, fr: rows - 1, fc: cols - 1 });
    else if (k.length === 1 && !ctrl && !e.altKey) startEdit(k);
    else handled = false;
    if (handled) e.preventDefault();
  };

  const onCopy = (e: ClipboardEvent<HTMLDivElement>) => {
    if (editing || !rows || !cols) return;
    const { r0, r1, c0, c1 } = bounds(sel);
    const out: string[][] = [];
    for (let r = r0; r <= r1; r++) {
      const row: string[] = [];
      for (let c = c0; c <= c1; c++) row.push(formatCell(valueOf(students[r]!.id, columns[c]!.id)));
      out.push(row);
    }
    e.clipboardData.setData("text/plain", toTSV(out));
    e.preventDefault();
  };

  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (editing || !rows || !cols) return;
    e.preventDefault();
    const data = parseTSV(e.clipboardData.getData("text/plain"));
    if (!data.length) return;
    const { r0, r1, c0, c1 } = bounds(sel);
    const fill = data.length === 1 && data[0]!.length === 1 && (r1 > r0 || c1 > c0);
    const height = fill ? r1 - r0 + 1 : data.length;
    const widthN = fill ? c1 - c0 + 1 : Math.max(...data.map((r) => r.length));
    const changes: Change[] = [];
    const problems: string[] = [];
    let clipped = false;
    for (let i = 0; i < height; i++) for (let j = 0; j < widthN; j++) {
      const text = fill ? data[0]![0]! : data[i]?.[j];
      if (text == null) continue;
      const r = r0 + i, c = c0 + j;
      if (r >= rows || c >= cols) { clipped = true; continue; }
      const st = students[r]!, col = columns[c]!;
      const p = parseCellInput(text, col.maxPoints);
      if (p.kind === "error") { problems.push(`Row ${r + 1}, ${col.shortTitle || col.title}: ${p.message}`); continue; }
      const cur = valueOf(st.id, col.id);
      changes.push({ studentId: st.id, columnId: col.id, value: { ...cur, points: p.points, status: p.status, late: p.late ?? cur.late } });
    }
    commit(changes);
    setSel({ ar: r0, ac: c0, fr: Math.min(rows - 1, r0 + height - 1), fc: Math.min(cols - 1, c0 + widthN - 1) });
    if (problems.length || clipped) {
      const parts = [`Pasted ${changes.length} ${changes.length === 1 ? "cell" : "cells"}.`];
      if (problems.length) parts.push(`${problems.length} left out — ${problems[0]}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ""}`);
      if (clipped) parts.push("Cells beyond the sheet were left out.");
      showToast({ message: parts.join(" ") });
    }
  };

  const cellAt = (e: MouseEvent): [number, number] | null => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-r]");
    if (!el) return null;
    return [Number(el.dataset.r), Number(el.dataset.c)];
  };

  const onMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    const at = cellAt(e);
    if (!at || e.button !== 0) return;
    if (editing) edit(null);
    const [r, c] = at;
    if (e.shiftKey) setSel({ ...useGridUi.getState().sel, fr: r, fc: c });
    else setSel({ ar: r, ac: c, fr: r, fc: c });
    dragging.current = true;
    scroller.current?.focus({ preventScroll: true });
    e.preventDefault();
  };

  const onMouseOver = (e: MouseEvent<HTMLDivElement>) => {
    if (!dragging.current || !(e.buttons & 1)) { dragging.current = false; return; }
    const at = cellAt(e);
    if (at) setSel({ ...useGridUi.getState().sel, fr: at[0], fc: at[1] });
  };

  return (
    <div
      ref={scroller}
      role="grid"
      aria-label="Grade sheet"
      aria-rowcount={rows + 2}
      aria-colcount={cols + 3 + categories.length}
      aria-multiselectable
      aria-activedescendant={rows && cols ? `gc-${sel.ar}-${sel.ac}` : undefined}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onCopy={onCopy}
      onPaste={onPaste}
      onMouseDown={onMouseDown}
      onMouseOver={onMouseOver}
      onMouseUp={() => { dragging.current = false; }}
      onDoubleClick={(e) => { if (cellAt(e)) startEdit(null); }}
      className="relative max-h-[calc(100vh-300px)] min-h-[280px] overflow-auto rounded-b-xl outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      style={{ contain: "strict", height: Math.min(HEAD_H + rows * ROW_H + FOOT_H + 2, 2000) }}
    >
      <div className="relative" style={{ width, height: HEAD_H + rows * ROW_H + FOOT_H }}>
        <Header columns={columns} categories={categories} catIndex={catIndex} onEditColumn={onEditColumn} width={width} />
        {students.map((s, r) => (
          <Row key={s.id} student={s} r={r} columns={columns} categories={categories} failBelow={failBelow} showNumbers={showNumbers} scale={settings.scale} decimals={settings.decimals} />
        ))}
        {/* Rows are placed absolutely; this keeps the footer's own place below them. */}
        <div aria-hidden style={{ height: rows * ROW_H }} />
        <Footer students={students} columns={columns} categories={categories} width={width} />
        {rows > 0 && cols > 0 && <Outline />}
        {editing && rows > 0 && cols > 0 && (
          <Editor students={students} columns={columns} onDone={(dr, dc) => { edit(null); if (dr || dc) move(dr, dc); scroller.current?.focus({ preventScroll: true }); }} />
        )}
      </div>
    </div>
  );
}

// ───────────────────────────── header and footer ─────────────────────────────

const Header = memo(function Header({ columns, categories, catIndex, onEditColumn, width }: {
  columns: GradeColumn[]; categories: GradeCategory[]; catIndex: Map<string, number>; onEditColumn: (c: GradeColumn) => void; width: number;
}) {
  const totalWeight = categories.reduce((a, k) => a + k.weight, 0);
  return (
    <div role="row" aria-rowindex={1} className="sticky top-0 z-20 flex border-b border-line-strong bg-surface-2 text-xs" style={{ height: HEAD_H, width }}>
      <div role="columnheader" className="sticky left-0 z-10 flex items-end border-r border-line bg-surface-2 px-3 pb-2 font-medium text-muted" style={{ width: NAME_W }}>Student</div>
      <div role="columnheader" className="sticky z-10 flex items-end justify-end bg-surface-2 px-2 pb-2 font-semibold text-fg" style={{ left: NAME_W, width: FINAL_W }}>Final</div>
      <div role="columnheader" className="sticky z-10 flex items-end justify-center border-r border-line-strong bg-surface-2 px-2 pb-2 font-semibold text-fg" style={{ left: NAME_W + FINAL_W, width: LETTER_W }}>Grade</div>
      {columns.map((c) => {
        const k = c.categoryId ? catIndex.get(c.categoryId) : undefined;
        const cat = k != null ? categories[k] : undefined;
        const uncounted = !c.counts || (categories.length > 0 && !cat);
        return (
          <button
            key={c.id}
            role="columnheader"
            title={`${c.title} · out of ${fmtPoints(c.maxPoints)}${cat ? ` · ${cat.name}` : ""}${uncounted ? " · not counted" : ""}${c.extraCredit ? " · extra credit" : ""}\nClick to edit the column`}
            onClick={() => onEditColumn(c)}
            className="group relative flex flex-col justify-end border-l border-line px-2 pb-1.5 text-right hover:bg-hover"
            style={{ width: COL_W, minWidth: COL_W }}
          >
            <span className="absolute inset-x-0 top-0 h-1" style={{ background: cat ? categoryColor(cat, k!) : "transparent" }} />
            <span className={clsx("truncate font-medium", uncounted ? "text-subtle line-through decoration-subtle/60" : "text-fg")}>{c.shortTitle || c.title}</span>
            <span className="truncate text-[11px] text-subtle tabular-nums">
              {c.extraCredit ? "+" : "/"}{fmtPoints(c.maxPoints)}{c.rubricId ? " · rubric" : ""}
            </span>
          </button>
        );
      })}
      {categories.map((k, i) => (
        <div key={k.id} role="columnheader" className="flex flex-col justify-end border-l border-line px-2 pb-1.5 text-right" style={{ width: CAT_W, minWidth: CAT_W }}>
          <span className="truncate font-medium" style={{ color: categoryColor(k, i) }}>{k.name}</span>
          <span className="text-[11px] text-subtle tabular-nums">
            {totalWeight > 0 ? `${fmtPoints((k.weight / totalWeight) * 100)}%` : "0%"}{k.dropLowest ? ` · drop ${k.dropLowest}` : ""}
          </span>
        </div>
      ))}
    </div>
  );
});

/** Class averages under each column, for the students shown: missing counts as 0, excused is left out. */
function Footer({ students, columns, categories, width }: { students: RosterEntry[]; columns: GradeColumn[]; categories: GradeCategory[]; width: number }) {
  const cells = useGradebook((s) => s.cells);
  const results = useGradebook((s) => s.results);
  const avgs = useMemo(() => columns.map((c) => {
    let sum = 0, n = 0;
    for (const st of students) {
      const v = cells[cellKey(st.id, c.id)];
      if (!v) continue;
      if (v.status === "missing") { n++; continue; }
      if (v.status === "excused" || v.points == null) continue;
      sum += v.points / c.maxPoints; n++;
    }
    return n ? (sum / n) * 100 : null;
  }), [cells, students, columns]);
  const finals = students.map((s) => results[s.id]?.percent).filter((v): v is number => v != null);
  const mean = finals.length ? finals.reduce((a, b) => a + b, 0) / finals.length : null;
  const catMeans = categories.map((k) => {
    const vs = students.map((s) => results[s.id]?.categories.find((x) => x.categoryId === k.id)?.percent).filter((v): v is number => v != null);
    return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null;
  });
  const pct = (v: number | null) => (v == null ? "—" : `${v.toFixed(0)}%`);
  return (
    <div role="row" className="sticky bottom-0 z-20 flex border-t border-line-strong bg-surface-2 text-xs text-muted tabular-nums" style={{ height: FOOT_H, width }}>
      <div role="rowheader" className="sticky left-0 z-10 flex items-center border-r border-line bg-surface-2 px-3 font-medium" style={{ width: NAME_W }}>Class average</div>
      <div className="sticky z-10 flex items-center justify-end bg-surface-2 px-2 font-semibold text-fg" style={{ left: NAME_W, width: FINAL_W }}>{mean == null ? "—" : mean.toFixed(1)}</div>
      <div className="sticky z-10 border-r border-line-strong bg-surface-2" style={{ left: NAME_W + FINAL_W, width: LETTER_W }} />
      {avgs.map((a, i) => (
        <div key={columns[i]!.id} className="flex items-center justify-end border-l border-line px-2" style={{ width: COL_W, minWidth: COL_W }}>{pct(a)}</div>
      ))}
      {catMeans.map((a, i) => (
        <div key={categories[i]!.id} className="flex items-center justify-end border-l border-line px-2" style={{ width: CAT_W, minWidth: CAT_W }}>{pct(a)}</div>
      ))}
    </div>
  );
}

// ───────────────────────────── rows and cells ─────────────────────────────

const Row = memo(function Row({ student, r, columns, categories, failBelow, showNumbers, scale, decimals }: {
  student: RosterEntry; r: number; columns: GradeColumn[]; categories: GradeCategory[]; failBelow: number; showNumbers: boolean; scale: GradeSettings["scale"]; decimals: number;
}) {
  return (
    <div role="row" aria-rowindex={r + 2} className="absolute left-0 flex border-b border-line text-[13px]" style={{ top: HEAD_H + r * ROW_H, height: ROW_H }}>
      <div role="rowheader" className="sticky left-0 z-10 flex items-center gap-2 border-r border-line bg-surface px-3" style={{ width: NAME_W }}>
        <span className={clsx("truncate", student.leftOn ? "text-subtle" : "text-fg")}>{studentLabel(student)}</span>
        {showNumbers && student.studentNumber && <span className="ml-auto shrink-0 text-[11px] text-subtle tabular-nums">{student.studentNumber}</span>}
        {student.leftOn && <span className="ml-auto shrink-0 rounded bg-surface-2 px-1 text-[10px] text-subtle">left</span>}
      </div>
      <FinalCells studentId={student.id} scale={scale} decimals={decimals} />
      {columns.map((c, i) => (
        <GradeCell key={c.id} studentId={student.id} columnId={c.id} r={r} c={i} max={c.maxPoints} failBelow={failBelow} rubric={!!c.rubricId} />
      ))}
      {categories.map((k) => <CategoryCell key={k.id} studentId={student.id} categoryId={k.id} />)}
    </div>
  );
});

function FinalCells({ studentId, scale, decimals }: { studentId: string; scale: GradeSettings["scale"]; decimals: number }) {
  const rounded = useGradebook((s) => s.results[studentId]?.rounded ?? null);
  const letter = useGradebook((s) => s.results[studentId]?.letter ?? null);
  const color = letter ? bandColor(scale, letter) : undefined;
  return (
    <>
      <div className="sticky z-10 flex items-center justify-end bg-surface px-2 font-semibold tabular-nums" style={{ left: NAME_W, width: FINAL_W }}>
        {rounded == null ? <span className="text-subtle">—</span> : rounded.toFixed(decimals)}
      </div>
      <div className="sticky z-10 flex items-center justify-center border-r border-line-strong bg-surface px-1" style={{ left: NAME_W + FINAL_W, width: LETTER_W }}>
        {letter && <span className="min-w-6 rounded px-1 text-center text-xs font-semibold" style={{ color, background: `color-mix(in srgb, ${color} 14%, transparent)` }}>{letter}</span>}
      </div>
    </>
  );
}

const CategoryCell = memo(function CategoryCell({ studentId, categoryId }: { studentId: string; categoryId: string }) {
  const pct = useGradebook((s) => s.results[studentId]?.categories.find((x) => x.categoryId === categoryId)?.percent ?? null);
  const dropped = useGradebook((s) => s.results[studentId]?.categories.find((x) => x.categoryId === categoryId)?.dropped.length ?? 0);
  return (
    <div className="flex items-center justify-end gap-1 border-l border-line bg-surface-2/30 px-2 text-muted tabular-nums" style={{ width: CAT_W, minWidth: CAT_W }} title={dropped ? `${dropped} dropped` : undefined}>
      {dropped > 0 && <span className="text-[10px] text-subtle">−{dropped}</span>}
      {pct == null ? "—" : `${pct.toFixed(1)}%`}
    </div>
  );
});

export const GradeCell = memo(function GradeCell({ studentId, columnId, r, c, max, failBelow, rubric }: {
  studentId: string; columnId: string; r: number; c: number; max: number; failBelow: number; rubric: boolean;
}) {
  const key = cellKey(studentId, columnId);
  const v = useGradebook((s) => s.cells[key]);
  const failed = useGradebook((s) => !!s.failed[key]);
  const text = formatCell(v);
  const pct = v?.points != null ? (v.points / max) * 100 : null;
  const incompleteRubric = rubric && v && v.points == null && !v.status && Object.keys(v.rubric).length > 0;
  return (
    <div
      id={`gc-${r}-${c}`}
      role="gridcell"
      aria-colindex={c + 4}
      data-r={r}
      data-c={c}
      className={clsx(
        "relative flex cursor-cell items-center justify-end border-l border-line px-2 tabular-nums select-none",
        v?.status === "excused" && "text-subtle italic",
        v?.status === "missing" && "font-semibold text-danger",
        pct != null && (pct > 100 ? "text-warning" : pct < failBelow ? "text-danger" : "text-fg"),
        failed && "bg-danger/10",
      )}
      style={{ width: COL_W, minWidth: COL_W }}
      title={[
        v?.late ? "Late" : "",
        v?.comment ? `Comment: ${v.comment}` : "",
        pct != null && pct > 100 ? `Above the maximum of ${fmtPoints(max)}` : "",
        incompleteRubric ? "Rubric not finished: not graded yet" : "",
        failed ? "Not saved" : "",
      ].filter(Boolean).join("\n") || undefined}
    >
      {v?.comment && <span aria-label="Has a comment" className="absolute top-0 left-0 size-0 border-t-[7px] border-r-[7px] border-t-info border-r-transparent" />}
      {v?.late && <Clock aria-label="Late" size={10} className="absolute top-1 left-1.5 text-warning" />}
      {incompleteRubric ? <span className="text-[11px] text-subtle">…</span> : text}
    </div>
  );
});

// ───────────────────────────── selection and editor ─────────────────────────────

function Outline() {
  const sel = useGridUi((s) => s.sel);
  const { r0, r1, c0, c1 } = bounds(sel);
  const multi = r1 > r0 || c1 > c0;
  return (
    <>
      {multi && (
        <div
          aria-hidden
          className="pointer-events-none absolute z-[5] border border-accent bg-accent/8"
          style={{ left: PIN_W + c0 * COL_W, top: HEAD_H + r0 * ROW_H, width: (c1 - c0 + 1) * COL_W, height: (r1 - r0 + 1) * ROW_H }}
        />
      )}
      <div
        aria-hidden
        className="pointer-events-none absolute z-[6] border-2 border-accent"
        style={{ left: PIN_W + sel.ac * COL_W - 1, top: HEAD_H + sel.ar * ROW_H - 1, width: COL_W + 1, height: ROW_H + 1 }}
      />
    </>
  );
}

function Editor({ students, columns, onDone }: { students: RosterEntry[]; columns: GradeColumn[]; onDone: (dr: number, dc: number) => void }) {
  const sel = useGridUi((s) => s.sel);
  const editing = useGridUi((s) => s.editing)!;
  const commit = useGradebook((s) => s.commit);
  const [text, setText] = useState(editing.text);
  const ref = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const st = students[sel.ar]!, col = columns[sel.ac]!;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, []);

  /** Save what was typed. Returns false (and keeps editing) when it cannot be read. */
  const save = (): boolean => {
    if (text.trim() === editing.text.trim() && !editing.quick) return true;
    const p = parseCellInput(text, col.maxPoints);
    if (p.kind === "error") {
      showToast({ message: p.message });
      ref.current?.select();
      return false;
    }
    const cur = valueOf(st.id, col.id);
    commit([{ studentId: st.id, columnId: col.id, value: { ...cur, points: p.points, status: p.status, late: p.late ?? cur.late } }]);
    return true;
  };

  const finish = (dr: number, dc: number, keep: boolean) => {
    if (finished.current) return;
    if (keep && !save()) return;
    finished.current = true;
    onDone(dr, dc);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    const k = e.key;
    if (k === "Enter") { e.preventDefault(); finish(e.shiftKey ? -1 : 1, 0, true); }
    else if (k === "Tab") { e.preventDefault(); finish(0, e.shiftKey ? -1 : 1, true); }
    else if (k === "Escape") { e.preventDefault(); finish(0, 0, false); }
    else if (editing.quick && k.startsWith("Arrow")) {
      e.preventDefault();
      finish(k === "ArrowDown" ? 1 : k === "ArrowUp" ? -1 : 0, k === "ArrowRight" ? 1 : k === "ArrowLeft" ? -1 : 0, true);
    }
  };

  return (
    <input
      ref={ref}
      aria-label={`${studentLabel(st)}, ${col.title} (out of ${fmtPoints(col.maxPoints)})`}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={() => finish(0, 0, true)}
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute z-[7] border-2 border-accent bg-surface px-2 text-right text-[13px] tabular-nums text-fg outline-none"
      style={{ left: PIN_W + sel.ac * COL_W - 1, top: HEAD_H + sel.ar * ROW_H - 1, width: COL_W + 1, height: ROW_H + 1 }}
    />
  );
}
