/**
 * Learning Outcome Mapper (Milestone 11, ADR 0011): which course outcomes the lessons teach (through
 * lesson objectives linked to an outcome), which the assessment questions test, which standards
 * they meet, and what is missing or repeated. Pure functions over the workspace and what Rust
 * returns (assessment counts, outcome ↔ standard links).
 */
import type { BloomLevel, Course, Lesson, Outcome, Unit } from "@/core/data/types";
import type { AssessmentRef, OutcomeAssessed, OutcomeLink, StandardInfo } from "./types";

export interface ObjectiveRef {
  lessonId: string;
  lessonTitle: string;
  objectiveId: string;
  text: string;
  bloom: BloomLevel;
}

/** A matrix column: a unit of the course, or lessons outside any unit (`unitId` null). */
export interface Column { unitId: string | null; title: string }

export interface OutcomeRow {
  outcome: Outcome;
  /** Objectives linked to the outcome, per column (same order as `columns`). */
  cells: ObjectiveRef[][];
  objectives: ObjectiveRef[];
  lessons: number;
  blooms: Partial<Record<BloomLevel, number>>;
  /** null when assessment data is not available (browser preview, Assessments off). */
  questions: number | null;
  assessments: AssessmentRef[];
  standards: StandardInfo[];
}

export interface Coverage {
  columns: Column[];
  rows: OutcomeRow[];
  findings: {
    notTaught: Outcome[];
    notAssessed: Outcome[];
    /** Taught only at the Remember and Understand levels. */
    lowerOnly: Outcome[];
    noStandard: Outcome[];
    /** Objectives with no outcome, or linked to an outcome the course no longer has. */
    unlinked: ObjectiveRef[];
    /** Groups of objectives with the same or almost the same wording. */
    repeated: ObjectiveRef[][];
    /** Per framework the course uses: its standards no outcome is linked to. */
    uncoveredStandards: Array<{ frameworkId: string; frameworkName: string; standards: StandardInfo[] }>;
  };
}

export interface CoverageInput {
  course: Course;
  /** The course's lessons in curriculum order. */
  lessons: Lesson[];
  /** The course's units in order. */
  units: Unit[];
  assessed: OutcomeAssessed[] | null;
  links: OutcomeLink[];
  /** Every standard of every live framework, by id. */
  standards: Map<string, StandardInfo>;
}

const LOWER: BloomLevel[] = ["remember", "understand"];

export function coverage(input: CoverageInput): Coverage {
  const { course, lessons, units, assessed, links, standards } = input;
  const columns: Column[] = units.map((u) => ({ unitId: u.id, title: u.title }));
  const unitIds = new Set(units.map((u) => u.id));
  if (lessons.some((l) => !l.unitId || !unitIds.has(l.unitId))) columns.push({ unitId: null, title: "No unit" });
  const colOf = (l: Lesson) => columns.findIndex((c) => c.unitId === (l.unitId && unitIds.has(l.unitId) ? l.unitId : null));

  const outcomeIds = new Set(course.outcomes.map((o) => o.id));
  const byOutcome = new Map<string, Array<{ ref: ObjectiveRef; col: number }>>();
  const all: ObjectiveRef[] = [];
  const unlinked: ObjectiveRef[] = [];
  for (const l of lessons) {
    for (const o of l.objectives) {
      if (!o.text.trim()) continue;
      const ref: ObjectiveRef = { lessonId: l.id, lessonTitle: l.title || "Untitled lesson", objectiveId: o.id, text: o.text.trim(), bloom: o.bloom };
      all.push(ref);
      if (o.outcomeId && outcomeIds.has(o.outcomeId)) {
        const list = byOutcome.get(o.outcomeId) ?? [];
        list.push({ ref, col: colOf(l) });
        byOutcome.set(o.outcomeId, list);
      } else {
        unlinked.push(ref);
      }
    }
  }

  const assessedBy = new Map((assessed ?? []).map((a) => [a.outcomeId, a]));
  const linkedStd = new Map<string, StandardInfo[]>();
  for (const k of links) {
    const s = standards.get(k.standardId);
    if (!s || !outcomeIds.has(k.outcomeId)) continue;
    linkedStd.set(k.outcomeId, [...(linkedStd.get(k.outcomeId) ?? []), s]);
  }

  const rows: OutcomeRow[] = course.outcomes.map((outcome) => {
    const refs = byOutcome.get(outcome.id) ?? [];
    const cells: ObjectiveRef[][] = columns.map(() => []);
    const blooms: Partial<Record<BloomLevel, number>> = {};
    for (const { ref, col } of refs) {
      cells[col]!.push(ref);
      blooms[ref.bloom] = (blooms[ref.bloom] ?? 0) + 1;
    }
    const a = assessedBy.get(outcome.id);
    return {
      outcome, cells, objectives: refs.map((r) => r.ref),
      lessons: new Set(refs.map((r) => r.ref.lessonId)).size,
      blooms,
      questions: assessed ? a?.questions ?? 0 : null,
      assessments: a?.assessments ?? [],
      standards: linkedStd.get(outcome.id) ?? [],
    };
  });

  // Frameworks the course uses, and their standards no outcome meets.
  const used = new Map<string, string>();
  for (const list of linkedStd.values()) for (const s of list) used.set(s.frameworkId, s.frameworkName);
  const met = new Set([...linkedStd.values()].flat().map((s) => s.id));
  const uncoveredStandards = [...used].map(([frameworkId, frameworkName]) => ({
    frameworkId, frameworkName,
    standards: [...standards.values()].filter((s) => s.frameworkId === frameworkId && !met.has(s.id)),
  })).filter((f) => f.standards.length > 0);

  return {
    columns,
    rows,
    findings: {
      notTaught: rows.filter((r) => r.objectives.length === 0).map((r) => r.outcome),
      notAssessed: assessed ? rows.filter((r) => (r.questions ?? 0) === 0).map((r) => r.outcome) : [],
      lowerOnly: rows.filter((r) => r.objectives.length > 0 && r.objectives.every((o) => LOWER.includes(o.bloom))).map((r) => r.outcome),
      noStandard: used.size ? rows.filter((r) => r.standards.length === 0).map((r) => r.outcome) : [],
      unlinked,
      repeated: repeatedObjectives(all),
      uncoveredStandards,
    },
  };
}

// ───────────────────────────── repeated objectives ─────────────────────────────

const LEAD = /^(?:students?\s+(?:will|should|can)\s+(?:be\s+able\s+to\s+)?|swbat\s+|i\s+can\s+|to\s+)/;
const STOP = new Set(["a", "an", "the", "of", "and", "or", "to", "in", "on", "for", "with", "how", "their", "its", "by", "from", "at", "as", "is", "are"]);

/** Wording for comparison: lower case, no punctuation, no "Students will be able to". */
export function normalizeObjective(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(LEAD, "");
}

function words(norm: string): Set<string> {
  return new Set(norm.split(" ").filter((w) => w && !STOP.has(w)));
}

function similar(a: Set<string>, b: Set<string>): boolean {
  if (a.size < 3 || b.size < 3) return false;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both) >= 0.8;
}

/** Objectives that say the same thing, in different lessons or twice in one: same wording once
 *  normalised, or at least 80 % of their words in common (at least three words each). */
export function repeatedObjectives(list: ObjectiveRef[]): ObjectiveRef[][] {
  const norm = list.map((r) => normalizeObjective(r.text));
  const sets = norm.map(words);
  const parent = list.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  for (let i = 0; i < list.length; i++) {
    if (!norm[i]) continue;
    for (let j = i + 1; j < list.length; j++) {
      if (norm[i] === norm[j] || similar(sets[i]!, sets[j]!)) parent[find(j)] = find(i);
    }
  }
  const groups = new Map<number, ObjectiveRef[]>();
  list.forEach((r, i) => {
    const g = find(i);
    groups.set(g, [...(groups.get(g) ?? []), r]);
  });
  return [...groups.values()].filter((g) => g.length > 1);
}
