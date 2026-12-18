import type { Score, ScoreStatus } from "./api";

/** What a cell holds, as the grid edits it (the rubric marks stay with the stored score). */
export interface CellValue {
  points: number | null;
  status: ScoreStatus;
  late: boolean;
  comment: string;
}

export const EMPTY: CellValue = { points: null, status: "", late: false, comment: "" };

export type Parsed =
  | { kind: "value"; points: number | null; status: ScoreStatus; late: boolean | null }
  | { kind: "error"; message: string };

const EXCUSED = new Set(["ex", "exc", "excused", "e"]);
const MISSING = new Set(["m", "mi", "miss", "missing"]);

function num(s: string): number | null {
  const t = s.trim().replace(/\s+/g, "");
  // "8,5" (decimal comma) but not "1,000" thousands: a comma followed by 1–2 digits only.
  const n = /^\d+,\d{1,2}$/.test(t) ? t.replace(",", ".") : t.replace(/,/g, "");
  if (!/^\d*\.?\d+$|^\d+\.$/.test(n)) return null;
  const v = Number(n);
  return Number.isFinite(v) ? v : null;
}

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/**
 * Read what was typed or pasted into a cell of a column worth `max` points:
 * `8`, `8.5`, `8,5`, `17/20` (scaled to the maximum), `85%`, `EX` (excused), `M` (missing), empty
 * (clear). A trailing `L` marks the work late (`8L`, `M L`). Case is ignored.
 */
export function parseCellInput(text: string, max: number): Parsed {
  let t = text.trim().toLowerCase();
  let late: boolean | null = null;
  // No valid entry ends in "l" otherwise, so a trailing l can only be the late mark.
  if (t.length > 1 && t.endsWith("l")) {
    t = t.slice(0, -1).trim();
    late = true;
  }
  if (t === "") return { kind: "value", points: null, status: "", late };
  if (EXCUSED.has(t)) return { kind: "value", points: null, status: "excused", late };
  if (MISSING.has(t)) return { kind: "value", points: null, status: "missing", late };
  let points: number | null = null;
  const frac = /^(.+)\/(.+)$/.exec(t);
  if (frac) {
    const a = num(frac[1]!), b = num(frac[2]!);
    if (a == null || b == null || b <= 0) return { kind: "error", message: `“${text.trim()}” is not a score.` };
    points = (a / b) * max;
  } else if (t.endsWith("%")) {
    const p = num(t.slice(0, -1));
    if (p == null) return { kind: "error", message: `“${text.trim()}” is not a percentage.` };
    points = (p / 100) * max;
  } else {
    points = num(t);
    if (points == null) return { kind: "error", message: `“${text.trim()}” is not a score. Type points, EX (excused) or M (missing).` };
  }
  points = round4(points);
  if (points > max * 2) return { kind: "error", message: `${fmtPoints(points)} is more than twice the maximum of ${fmtPoints(max)}.` };
  return { kind: "value", points, status: "", late };
}

export function fmtPoints(v: number): string {
  return String(Math.round(v * 100) / 100);
}

/** The text a cell shows and copies; parses back to the same value. */
export function formatCell(v: Pick<CellValue, "points" | "status"> | undefined | null): string {
  if (!v) return "";
  if (v.status === "excused") return "EX";
  if (v.status === "missing") return "M";
  return v.points == null ? "" : fmtPoints(v.points);
}

export function sameValue(a: CellValue | undefined, b: CellValue | undefined): boolean {
  const x = a ?? EMPTY, y = b ?? EMPTY;
  return x.points === y.points && x.status === y.status && x.late === y.late && x.comment === y.comment;
}

export function toScore(columnId: string, studentId: string, v: CellValue, rubric: Record<string, string> = {}): Score {
  return { columnId, studentId, points: v.status ? null : v.points, status: v.status, late: v.late, comment: v.comment, rubric };
}

export function fromScore(s: Score | undefined): CellValue | undefined {
  if (!s) return undefined;
  return { points: s.points, status: s.status, late: s.late, comment: s.comment };
}

/**
 * Tab-separated text as spreadsheets put it on the clipboard: rows end in \r\n or \n, a final
 * line break is not an extra row, and quoted cells may hold tabs, line breaks and "" quotes.
 */
export function parseTSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let i = 0;
  let quoted = false;
  while (i < text.length) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 2; continue; }
      if (ch === '"') { quoted = false; i++; continue; }
      cell += ch; i++; continue;
    }
    if (ch === '"' && cell === "") { quoted = true; i++; continue; }
    if (ch === "\t") { row.push(cell); cell = ""; i++; continue; }
    if (ch === "\r" || ch === "\n") {
      row.push(cell); rows.push(row); row = []; cell = "";
      i += ch === "\r" && text[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    cell += ch; i++;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function toTSV(rows: string[][]): string {
  return rows.map((r) => r.map((c) => (/[\t\n\r"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join("\t")).join("\r\n");
}
