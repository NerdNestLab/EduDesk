import type { DraftQuestion, RubricResult } from "@/core/ai/api";
import { textBlocks, type Block, type ExportDocument, type Paper, type Run } from "@/core/export/document";
import type {
  Assessment, AssessmentKind, Bloom, Difficulty, Item, Paper as AssessmentPaper, Pool, Question, QuestionBody, QuestionKind,
  Rubric, Version,
} from "./api";

/** Labels and the pure logic of the Assessments screens (no IO; tested in model.test.ts). */

export const KIND_LABELS: Record<QuestionKind, string> = {
  single: "Multiple choice",
  multiple: "Multiple answers",
  true_false: "True / false",
  short: "Short answer",
  numeric: "Numeric",
  matching: "Matching",
  essay: "Essay",
};
export const KINDS = Object.keys(KIND_LABELS) as QuestionKind[];

export const ASSESSMENT_KINDS: Record<AssessmentKind, string> = {
  quiz: "Quiz", test: "Test", exam: "Exam", assignment: "Assignment", project: "Project", other: "Other",
};

export const DIFFICULTY_LABELS: Record<Difficulty, string> = { easy: "Easy", medium: "Medium", hard: "Hard" };

export const BLOOM_LABELS: Record<Exclude<Bloom, "">, string> = {
  remember: "Remember", understand: "Understand", apply: "Apply", analyze: "Analyze", evaluate: "Evaluate", create: "Create",
};

export const ORIGIN_LABELS: Record<Question["origin"], string> = {
  manual: "Written by you", ai: "AI draft", ai_edited: "AI draft, edited", imported: "Imported",
};

let seq = 0;
/** A fresh id for a new row (Rust keeps ids it is given and makes one when empty). */
export function tempId(prefix: string): string {
  seq += 1;
  return `${prefix}_${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function emptyBody(): QuestionBody {
  return {
    options: [], answer: null, answers: [], caseSensitive: false, value: null, tolerance: 0, unit: "",
    pairs: [], lines: 0, guidance: "",
  };
}

/** A new question with the parts its kind needs to be filled in. */
export function blankQuestion(kind: QuestionKind, courseId: string | null): Question {
  const body = emptyBody();
  const opt = (correct: boolean) => ({ id: tempId("opt"), text: "", correct, fixed: false });
  if (kind === "single") body.options = [opt(true), opt(false), opt(false), opt(false)];
  if (kind === "multiple") body.options = [opt(true), opt(true), opt(false), opt(false)];
  if (kind === "true_false") body.answer = true;
  if (kind === "short") { body.answers = [""]; body.lines = 2; }
  if (kind === "matching") body.pairs = [{ left: "", right: "" }, { left: "", right: "" }, { left: "", right: "" }];
  if (kind === "essay") body.lines = 10;
  return {
    id: "", courseId, kind, stem: "", body, explanation: "", points: kind === "essay" ? 10 : 1,
    difficulty: "medium", bloom: "", lessonId: null, rubricId: null, source: "", origin: "manual",
    tags: [], outcomeIds: [], usedIn: 0, updatedAt: "",
  };
}

/** Keep what still fits when the kind changes (the stem, options for choice kinds). */
export function changeKind(q: Question, kind: QuestionKind): Question {
  const fresh = blankQuestion(kind, q.courseId);
  const keepOptions = (kind === "single" || kind === "multiple") && q.body.options.length >= 2;
  const options = keepOptions
    ? q.body.options.map((o, i) => ({ ...o, correct: kind === "single" ? i === q.body.options.findIndex((x) => x.correct) : o.correct }))
    : fresh.body.options;
  return { ...q, kind, body: { ...fresh.body, options }, points: kind === "essay" && q.points === 1 ? 10 : q.points };
}

/** The correct answer in a few words, for lists. */
export function answerSummary(q: Question): string {
  const b = q.body;
  switch (q.kind) {
    case "single":
    case "multiple": return b.options.filter((o) => o.correct).map((o) => o.text).join("; ");
    case "true_false": return b.answer == null ? "" : b.answer ? "True" : "False";
    case "short": return b.answers.join(" / ");
    case "numeric": return b.value == null ? "" : `${b.value}${b.tolerance ? ` ± ${b.tolerance}` : ""}${b.unit ? ` ${b.unit}` : ""}`;
    case "matching": return `${b.pairs.length} pairs`;
    case "essay": return q.rubricId ? "Marked with a rubric" : b.guidance ? "Marking guidance" : "";
  }
}

export const fmtPoints = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2).replace(/0+$/, "")} ${n === 1 ? "point" : "points"}`;

// ─────────────────────────── pools ───────────────────────────

export function emptyPool(): Pool {
  return { count: 5, tags: [], kinds: [], difficulties: [], includeShared: true };
}

/** What the pool can draw from, as Rust counts it (fixed questions of the assessment excluded). */
export function poolMatches(pool: Pool, courseId: string, questions: Question[], fixed: Set<string>): Question[] {
  const tags = pool.tags.map((t) => t.toLowerCase());
  return questions.filter((q) =>
    !fixed.has(q.id)
    && (q.courseId === courseId || (pool.includeShared && q.courseId == null))
    && (pool.kinds.length === 0 || pool.kinds.includes(q.kind))
    && (pool.difficulties.length === 0 || pool.difficulties.includes(q.difficulty))
    && (tags.length === 0 || q.tags.some((t) => tags.includes(t.toLowerCase()))),
  );
}

/** Questions and points one paper will have. Pools count `count` × their points (or each question's). */
export function assessmentTotals(a: Pick<Assessment, "items" | "courseId">, questions: Question[]): { count: number; points: number; short: string[] } {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const fixed = new Set(a.items.filter((i) => i.kind === "question" && i.questionId).map((i) => i.questionId!));
  let count = 0;
  let points = 0;
  const short: string[] = [];
  for (const it of a.items) {
    if (it.kind === "question") {
      const q = it.questionId ? byId.get(it.questionId) : undefined;
      if (!q) continue;
      count += 1;
      points += it.points ?? q.points;
    } else if (it.kind === "pool") {
      const m = poolMatches(it.pool, a.courseId, questions, fixed);
      count += it.pool.count;
      const avg = m.length ? m.reduce((s, q) => s + q.points, 0) / m.length : 1;
      points += (it.points ?? avg) * it.pool.count;
      if (m.length < it.pool.count) short.push(`${it.title || "A pool"}: ${m.length} of ${it.pool.count} questions available`);
    }
  }
  return { count, points: Math.round(points * 100) / 100, short };
}

export function newItem(kind: Item["kind"], questionId: string | null = null): Item {
  return { id: tempId("itm"), kind, questionId, title: kind === "section" ? "Part" : "", body: "", pool: emptyPool(), points: null };
}

export function blankAssessment(courseId: string): Assessment {
  return {
    id: "", courseId, title: "", kind: "quiz", instructions: "", dueOn: null, durationMinutes: null,
    shuffleQuestions: true, shuffleOptions: true, rubricId: null, items: [], versions: [], updatedAt: "",
  };
}

export function blankRubric(courseId: string | null): Rubric {
  const lv = (label: string, points: number) => ({ id: tempId("lvl"), label, points });
  const levels = [lv("Excellent", 4), lv("Good", 3), lv("Developing", 2), lv("Beginning", 1)];
  const cr = (title: string) => ({ id: tempId("crt"), title, description: "", weight: 1, outcomeId: null, descriptors: levels.map(() => "") });
  return {
    id: "", courseId, title: "", description: "", origin: "manual", levels,
    criteria: [cr("Content"), cr("Organization"), cr("Use of evidence")], maxPoints: 0, usedIn: 0, updatedAt: "",
  };
}

/** Highest score the rubric gives: top level × the sum of weights. */
export function rubricMax(r: Pick<Rubric, "levels" | "criteria">): number {
  const top = Math.max(0, ...r.levels.map((l) => l.points));
  return Math.round(top * r.criteria.reduce((s, c) => s + c.weight, 0) * 100) / 100;
}

// ─────────────────────────── AI drafts ───────────────────────────

/** A drafted question as it would go into the bank (labelled as an AI draft). */
export function draftToQuestion(d: DraftQuestion, courseId: string | null, ctx: { lessonId?: string | null; source?: string }): Question {
  const kind = (KINDS as string[]).includes(d.kind) ? (d.kind as QuestionKind) : "short";
  const q = blankQuestion(kind, courseId);
  q.stem = d.stem.trim();
  q.body = {
    ...q.body,
    options: d.options.map((o) => ({ id: tempId("opt"), text: o.text, correct: o.correct, fixed: false })),
    answer: d.answer,
    answers: d.answers,
    value: d.value,
    tolerance: d.tolerance,
    unit: d.unit,
    pairs: d.pairs,
    guidance: d.guidance,
  };
  q.explanation = d.explanation;
  q.difficulty = (["easy", "medium", "hard"] as const).find((x) => x === d.difficulty) ?? "medium";
  q.bloom = (Object.keys(BLOOM_LABELS) as Bloom[]).find((x) => x === d.bloom) ?? "";
  q.lessonId = ctx.lessonId ?? null;
  q.source = ctx.source ?? "";
  q.origin = "ai";
  return q;
}

/** A drafted rubric as an editable rubric. Outcomes are matched by their code or text. */
export function draftToRubric(d: RubricResult, courseId: string | null, outcomes: Array<{ id: string; code: string; text: string }>): Rubric {
  const levels = d.levels.map((l) => ({ id: tempId("lvl"), label: l.label, points: l.points }));
  const outcomeOf = (raw: string) => {
    const x = raw.trim().toLowerCase();
    if (!x) return null;
    return outcomes.find((o) => o.code.toLowerCase() === x || o.text.toLowerCase() === x || x.startsWith(`${o.code.toLowerCase()} `) || x.startsWith(`${o.code.toLowerCase()}:`))?.id ?? null;
  };
  return {
    id: "", courseId, title: d.title, description: d.description, origin: "ai", levels,
    criteria: d.criteria.map((c) => ({
      id: tempId("crt"), title: c.title, description: c.description, weight: 1, outcomeId: outcomeOf(c.outcome),
      descriptors: levels.map((_, i) => c.descriptors[i] ?? ""),
    })),
    maxPoints: 0, usedIn: 0, updatedAt: "",
  };
}

// ─────────────────────────── GIFT import ───────────────────────────

export interface ImportResult {
  questions: Question[];
  /** "Question 3: …" — lines that could not be read; nothing is skipped silently. */
  problems: string[];
}

const GIFT_ESCAPES = /\\([~=#{}:\\])/g;
const unescape = (s: string) => s.replace(GIFT_ESCAPES, "$1").trim();

/** Split on a character that is not escaped with a backslash. */
function splitUnescaped(s: string, ch: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && i + 1 < s.length) { cur += s[i]! + s[i + 1]!; i++; continue; }
    if (s[i] === ch) { out.push(cur); cur = ""; continue; }
    cur += s[i];
  }
  out.push(cur);
  return out;
}

function findUnescaped(s: string, ch: string, from = 0): number {
  for (let i = from; i < s.length; i++) {
    if (s[i] === "\\") { i++; continue; }
    if (s[i] === ch) return i;
  }
  return -1;
}

/** `=right ~wrong ~%50%half` → parts with their marker. Feedback after `#` is dropped. */
function answerParts(body: string): Array<{ mark: "=" | "~"; text: string; weight: number | null }> {
  const parts: Array<{ mark: "=" | "~"; text: string; weight: number | null }> = [];
  let i = 0;
  let start = -1;
  let mark: "=" | "~" = "=";
  const push = (end: number) => {
    if (start < 0) return;
    let text = body.slice(start, end);
    const fb = findUnescaped(text, "#");
    if (fb >= 0) text = text.slice(0, fb);
    let weight: number | null = null;
    const w = /^\s*%(-?\d+(?:\.\d+)?)%/.exec(text);
    if (w) { weight = Number(w[1]); text = text.slice(w[0].length); }
    parts.push({ mark, text: unescape(text), weight });
  };
  for (; i < body.length; i++) {
    const c = body[i];
    if (c === "\\") { i++; continue; }
    if (c === "=" || c === "~") {
      // "->" inside a matching pair is not a marker.
      push(i);
      mark = c;
      start = i + 1;
    }
  }
  push(body.length);
  return parts;
}

/**
 * Questions in Moodle's GIFT format (the one most question banks export). Supported: multiple
 * choice and multiple answers, true/false, short answer, numeric, matching and essay. Titles
 * (`::title::`) become tags; `$CATEGORY:` lines become tags of the questions after them.
 */
export function parseGift(text: string, courseId: string | null): ImportResult {
  const questions: Question[] = [];
  const problems: string[] = [];
  let category = "";
  const blocks = text.replace(/\r\n?/g, "\n").split(/\n\s*\n/);
  let n = 0;
  for (const raw of blocks) {
    const lines = raw.split("\n").filter((l) => !/^\s*\/\//.test(l));
    const catLine = lines.find((l) => /^\s*\$CATEGORY:/i.test(l));
    if (catLine) category = catLine.replace(/^\s*\$CATEGORY:\s*/i, "").split("/").filter(Boolean).pop()?.replace(/^\$\w+\$/, "").trim() ?? "";
    let src = lines.filter((l) => !/^\s*\$CATEGORY:/i.test(l)).join("\n").trim();
    if (!src) continue;
    n += 1;
    const fail = (why: string) => problems.push(`Question ${n}: ${why}`);
    let title = "";
    const t = /^::([\s\S]*?)::/.exec(src);
    if (t) { title = unescape(t[1]!); src = src.slice(t[0].length).trim(); }
    src = src.replace(/^\[(html|moodle|markdown|plain)\]/i, "");
    const open = findUnescaped(src, "{");
    const close = open >= 0 ? findUnescaped(src, "}", open) : -1;
    if (open < 0 || close < 0) { fail("no answer part in { } was found."); continue; }
    const stem = unescape(`${src.slice(0, open)} ${open > 0 && close < src.length - 1 ? "_____ " : ""}${src.slice(close + 1)}`.replace(/\s+/g, " "));
    const ans = src.slice(open + 1, close).trim();
    const tags = [title, category].filter((x) => x && x.length <= 40);
    const q = (kind: QuestionKind): Question => ({ ...blankQuestion(kind, courseId), stem, tags, origin: "imported" });

    if (ans === "") {
      questions.push(q("essay"));
    } else if (/^(T|TRUE|F|FALSE)(\s*#.*)?$/i.test(ans)) {
      const x = q("true_false");
      x.body.answer = /^T/i.test(ans);
      questions.push(x);
    } else if (ans.startsWith("#")) {
      const m = /^#\s*(-?\d+(?:\.\d+)?)(?:\s*:\s*(\d+(?:\.\d+)?)|\s*\.\.\s*(-?\d+(?:\.\d+)?))?/.exec(ans.replace(/^#\s*=/, "#"));
      if (!m) { fail("the numeric answer could not be read."); continue; }
      const x = q("numeric");
      if (m[3] != null) {
        const lo = Number(m[1]), hi = Number(m[3]);
        x.body.value = (lo + hi) / 2;
        x.body.tolerance = Math.abs(hi - lo) / 2;
      } else {
        x.body.value = Number(m[1]);
        x.body.tolerance = m[2] ? Number(m[2]) : 0;
      }
      questions.push(x);
    } else {
      const parts = answerParts(ans);
      if (parts.length === 0) { fail("no answers were found."); continue; }
      if (parts.every((p) => p.mark === "=") && parts.some((p) => splitUnescaped(p.text, "-").length > 1 && /->/.test(p.text))) {
        const x = q("matching");
        x.body.pairs = parts.map((p) => {
          const at = p.text.indexOf("->");
          return { left: unescape(p.text.slice(0, at)), right: unescape(p.text.slice(at + 2)) };
        });
        questions.push(x);
      } else if (parts.every((p) => p.mark === "=")) {
        const x = q("short");
        x.body.answers = parts.map((p) => p.text).filter(Boolean);
        questions.push(x);
      } else if (parts.some((p) => p.weight != null)) {
        const x = q("multiple");
        x.body.options = parts.map((p) => ({ id: tempId("opt"), text: p.text, correct: (p.weight ?? 0) > 0, fixed: false }));
        questions.push(x);
      } else {
        const x = q("single");
        x.body.options = parts.map((p) => ({ id: tempId("opt"), text: p.text, correct: p.mark === "=", fixed: false }));
        questions.push(x);
      }
    }
  }
  return { questions, problems };
}

// ─────────────────────────── printing ───────────────────────────

export interface PrintOptions {
  /** What goes in the file. */
  content: "paper" | "key" | "both";
  paper: Paper;
  /** A line for the student's name and the date at the top. */
  nameLine: boolean;
  /** Points next to each question. */
  showPoints: boolean;
}

function stemBlocks(number: number, stem: string, tail: Run[]): Block[] {
  const paras = stem.replace(/\r\n?/g, "\n").split(/\n\s*\n/).map((p) => p.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
  const first: Run[] = [{ text: `${number}. `, bold: true }, { text: paras[0] ?? "" }, ...tail];
  return [{ type: "paragraph", runs: first }, ...paras.slice(1).map((p): Block => ({ type: "paragraph", runs: [{ text: p }] }))];
}

const LETTERS = (i: number): string => {
  let n = i + 1;
  let s = "";
  while (n > 0) { n -= 1; s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26); }
  return s;
};

function paperBlocks(p: AssessmentPaper, o: PrintOptions, label: string | null): Block[] {
  const blocks: Block[] = [];
  if (label) blocks.push({ type: "heading", level: 1, text: `Version ${label}` });
  if (o.nameLine) blocks.push({ type: "paragraph", runs: [{ text: "Name: ______________________________     Date: ______________" }] });
  if (p.instructions.trim()) blocks.push(...textBlocks(p.instructions));
  for (const s of p.sections) {
    if (s.title.trim()) blocks.push({ type: "heading", level: label ? 2 : 1, text: s.title });
    if (s.body.trim()) blocks.push(...textBlocks(s.body));
    for (const q of s.questions) {
      const tail: Run[] = [];
      if (q.kind === "multiple") tail.push({ text: " (Choose all that apply.)", italic: true });
      if (o.showPoints) tail.push({ text: ` [${fmtPoints(q.points)}]`, italic: true });
      blocks.push(...stemBlocks(q.number, q.stem, tail));
      switch (q.kind) {
        case "single":
        case "multiple":
        case "true_false":
          blocks.push({ type: "list", ordered: true, letters: true, items: q.options.map((x) => [{ text: x }]) });
          break;
        case "short":
          blocks.push({ type: "lines", count: Math.min(Math.max(q.lines, 1), 40) });
          break;
        case "numeric":
          blocks.push({ type: "paragraph", runs: [{ text: `Answer: ____________________${q.unit ? ` ${q.unit}` : ""}` }] });
          break;
        case "matching":
          blocks.push({
            type: "table",
            header: ["", "Item", "Answer", "", "Option"],
            rows: q.left.map((l, i) => [String(i + 1), l, "", q.right[i] != null ? LETTERS(i) : "", q.right[i] ?? ""]),
            widths: [0.4, 3, 0.9, 0.4, 3],
          });
          break;
        case "essay":
          blocks.push({ type: "lines", count: Math.min(Math.max(q.lines, 1), 40) });
          break;
      }
    }
  }
  return blocks;
}

function keyBlocks(p: AssessmentPaper, label: string | null, rubrics: Rubric[]): Block[] {
  const blocks: Block[] = [{ type: "heading", level: 1, text: label ? `Answer key · Version ${label}` : "Answer key" }];
  const rows: string[][] = [];
  const notes: Block[] = [];
  for (const s of p.sections) {
    for (const q of s.questions) {
      const rubric = q.rubricId ? rubrics.find((r) => r.id === q.rubricId) : undefined;
      const answer = q.key || (rubric ? `Rubric: ${rubric.title}` : q.guidance ? "See marking guidance" : "Marked by the teacher");
      rows.push([String(q.number), answer, String(q.points)]);
      const extra = [q.guidance && `Guidance: ${q.guidance}`, q.explanation && `Why: ${q.explanation}`].filter(Boolean) as string[];
      if (extra.length) notes.push({ type: "paragraph", runs: [{ text: `${q.number}. `, bold: true }, { text: extra.join("  ") }] });
    }
  }
  blocks.push({ type: "table", header: ["#", "Answer", "Points"], rows, widths: [0.5, 5, 0.8] });
  blocks.push({ type: "paragraph", runs: [{ text: `Total: ${fmtPoints(p.totalPoints)}`, bold: true }] });
  if (notes.length) blocks.push({ type: "heading", level: 2, text: "Notes for marking" }, ...notes);
  return blocks;
}

/** One or more versions as a printable document: the papers, the answer keys, or both. */
export function versionsDocument(
  versions: Version[],
  ctx: { courseLabel: string; rubrics: Rubric[] },
  o: PrintOptions,
): ExportDocument {
  if (!versions.length) throw new Error("Choose at least one version.");
  const first = versions[0]!.paper;
  const many = versions.length > 1;
  const blocks: Block[] = [];
  const pushBreak = () => { if (blocks.length) blocks.push({ type: "pageBreak" }); };
  if (o.content !== "key") {
    for (const v of versions) {
      pushBreak();
      blocks.push(...paperBlocks(v.paper, o, many ? v.label : null));
    }
  }
  if (o.content !== "paper") {
    for (const v of versions) {
      pushBreak();
      blocks.push(...keyBlocks(v.paper, many || o.content === "key" ? v.label : null, ctx.rubrics));
    }
  }
  const meta: Array<[string, string]> = [["Course", ctx.courseLabel]];
  if (first.durationMinutes) meta.push(["Time", `${first.durationMinutes} minutes`]);
  meta.push(["Questions", String(first.questionCount)], ["Total", fmtPoints(first.totalPoints)]);
  return {
    title: first.title,
    subtitle: [ASSESSMENT_KINDS[first.kind], many ? `Versions ${versions.map((v) => v.label).join(", ")}` : `Version ${versions[0]!.label}`, o.content === "key" ? "Answer key" : ""]
      .filter(Boolean).join(" · "),
    meta,
    blocks,
    paper: o.paper,
  };
}
