import { isTeaching, lessonDay } from "@/core/calendar/agenda";
import { minutesOf, startOfWeek } from "@/core/calendar/dates";
import { occurrencesIn } from "@/core/calendar/recurrence";
import type { CalendarEvent, Course, Holiday, Lesson, Term } from "@/core/data/types";
import type { Block, ExportDocument, Paper } from "@/core/export/document";
import { formatRange, type Period } from "@/core/portfolio/logic";
import type { CourseStats, SheetIn } from "./types";

/**
 * Analytics & Reports (Milestone 14, ADR 0014), the pure part. Preparation, curriculum and
 * teaching time are counted here from the workspace; grades, attendance and what was made come
 * from Rust as counts (`CourseStats`). Reports are tables: shown, printed and saved as Excel.
 */

export type Section = "preparation" | "curriculum" | "time" | "grades" | "attendance" | "content" | "compare";
export const SECTIONS: Section[] = ["preparation", "curriculum", "time", "grades", "attendance", "content", "compare"];
export const SECTION_LABEL: Record<Section, string> = {
  preparation: "Lesson preparation",
  curriculum: "Curriculum coverage",
  time: "Teaching time",
  grades: "Grades",
  attendance: "Attendance",
  content: "Materials made",
  compare: "Term comparison",
};

export interface ReportConfig {
  periodId: string;
  from: string;
  to: string;
  /** null: every current course. */
  courseIds: string[] | null;
  sections: Section[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function defaultConfig(periods: Period[], today: string): ReportConfig {
  const p = periods[0];
  return { periodId: p?.id ?? "custom", from: p?.from ?? today, to: p?.to ?? today, courseIds: null, sections: [...SECTIONS] };
}

/** A saved report's settings, checked (they come from the database). Periods are looked up again by id. */
export function readConfig(raw: unknown, periods: Period[], fallback: ReportConfig): ReportConfig {
  if (!raw || typeof raw !== "object") return fallback;
  const r = raw as Record<string, unknown>;
  const periodId = typeof r.periodId === "string" ? r.periodId : "custom";
  const period = periods.find((p) => p.id === periodId);
  const from = period?.from ?? (typeof r.from === "string" && DAY.test(r.from) ? r.from : fallback.from);
  const to = period?.to ?? (typeof r.to === "string" && DAY.test(r.to) ? r.to : fallback.to);
  const courseIds = Array.isArray(r.courseIds) ? r.courseIds.filter((x): x is string => typeof x === "string") : null;
  const sections = Array.isArray(r.sections) ? SECTIONS.filter((s) => (r.sections as unknown[]).includes(s)) : fallback.sections;
  return { periodId: period ? periodId : "custom", from, to: to < from ? from : to, courseIds, sections: sections.length ? sections : fallback.sections };
}

export function currentCourses(courses: Course[]): Course[] {
  return courses.filter((c) => !c.isMaster && !c.archived);
}

export function courseLabel(c: Pick<Course, "code" | "name">): string {
  return [c.code, c.name].filter((s) => s.trim()).join(" ") || "Untitled course";
}

/** The courses a report covers, in the sidebar's order. Courses no longer here are skipped. */
export function reportCourses(courses: Course[], cfg: ReportConfig): Course[] {
  if (!cfg.courseIds) return currentCourses(courses);
  const ids = new Set(cfg.courseIds);
  return courses.filter((c) => ids.has(c.id) && !c.isMaster);
}

const pct = (n: number, d: number): number | null => (d > 0 ? (n / d) * 100 : null);

// ───────────── preparation ─────────────

export interface PrepRow {
  courseId: string;
  label: string;
  color: string;
  lessons: number;
  draft: number;
  ready: number;
  taught: number;
  /** Ready or taught, of all lessons (null without lessons). */
  prepared: number | null;
  /** Lessons dated in the period, and of those the ones taught. */
  inPeriod: number;
  taughtInPeriod: number;
  /** Lessons with no date yet. */
  undated: number;
}

export function preparation(courses: Course[], lessons: Lesson[], from: string, to: string): PrepRow[] {
  return courses.map((c) => {
    const ls = lessons.filter((l) => l.courseId === c.id);
    const count = (s: Lesson["status"]) => ls.filter((l) => l.status === s).length;
    const dated = ls.filter((l) => {
      const d = lessonDay(l);
      return !!d && d >= from && d <= to;
    });
    return {
      courseId: c.id,
      label: courseLabel(c),
      color: c.color,
      lessons: ls.length,
      draft: count("draft"),
      ready: count("ready"),
      taught: count("taught"),
      prepared: pct(ls.length - count("draft"), ls.length),
      inPeriod: dated.length,
      taughtInPeriod: dated.filter((l) => l.status === "taught").length,
      undated: ls.filter((l) => !lessonDay(l)).length,
    };
  });
}

// ───────────── curriculum ─────────────

export interface CurriculumRow {
  courseId: string;
  label: string;
  outcomes: number;
  /** Outcomes at least one lesson objective is linked to. */
  taught: number;
  /** From the assessments (null when not known: browser preview). */
  assessed: number | null;
  objectives: number;
  /** Objectives not linked to an outcome of the course. */
  unlinked: number;
  lessonsWithoutObjectives: number;
}

export function curriculum(courses: Course[], lessons: Lesson[], stats: CourseStats[] | null): CurriculumRow[] {
  return courses.map((c) => {
    const ls = lessons.filter((l) => l.courseId === c.id);
    const own = new Set(c.outcomes.map((o) => o.id));
    const objectives = ls.flatMap((l) => l.objectives);
    const linked = new Set(objectives.map((o) => o.outcomeId).filter((id): id is string => !!id && own.has(id)));
    return {
      courseId: c.id,
      label: courseLabel(c),
      outcomes: c.outcomes.length,
      taught: linked.size,
      assessed: stats ? (stats.find((s) => s.courseId === c.id)?.outcomesAssessed ?? 0) : null,
      objectives: objectives.length,
      unlinked: objectives.filter((o) => !o.outcomeId || !own.has(o.outcomeId)).length,
      lessonsWithoutObjectives: ls.filter((l) => l.objectives.length === 0).length,
    };
  });
}

// ───────────── teaching time ─────────────

export interface TimeRow {
  courseId: string;
  label: string;
  /** Class, lab and journal-club meetings on the calendar in the period. */
  sessions: number;
  minutes: number;
  /** Lessons dated in the period, and their planned minutes. */
  lessons: number;
  lessonMinutes: number;
}

export interface TeachingTime {
  rows: TimeRow[];
  /** Calendar minutes per week (Monday), every course together. */
  weeks: Array<{ week: string; minutes: number }>;
  total: number;
}

function occurrenceMinutes(start: string | null, end: string | null, fallback: number): number {
  if (start && end) {
    const m = minutesOf(end) - minutesOf(start);
    if (m > 0) return m;
  }
  return Math.max(0, fallback);
}

export function teachingTime(courses: Course[], lessons: Lesson[], events: CalendarEvent[], holidays: Holiday[], from: string, to: string): TeachingTime {
  const byId = new Map(courses.map((c) => [c.id, c]));
  const teaching = events.filter((e) => !!e.courseId && byId.has(e.courseId) && isTeaching(e.kind));
  const occ = occurrencesIn(teaching, from, to, holidays);
  const rows = new Map<string, TimeRow>(
    courses.map((c) => [c.id, { courseId: c.id, label: courseLabel(c), sessions: 0, minutes: 0, lessons: 0, lessonMinutes: 0 }]),
  );
  const weeks = new Map<string, number>();
  for (const o of occ) {
    const c = byId.get(o.event.courseId ?? "");
    const row = rows.get(o.event.courseId ?? "");
    if (!c || !row) continue;
    const m = occurrenceMinutes(o.start, o.end, c.sessionMinutes);
    row.sessions += 1;
    row.minutes += m;
    const w = startOfWeek(o.date);
    weeks.set(w, (weeks.get(w) ?? 0) + m);
  }
  for (const l of lessons) {
    const d = lessonDay(l);
    const row = rows.get(l.courseId);
    if (!row || !d || d < from || d > to) continue;
    row.lessons += 1;
    row.lessonMinutes += Math.max(0, l.durationMinutes);
  }
  const list = [...rows.values()];
  return {
    rows: list,
    weeks: [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([week, minutes]) => ({ week, minutes })),
    total: list.reduce((n, r) => n + r.minutes, 0),
  };
}

export function hours(minutes: number): string {
  const h = minutes / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

// ───────────── term comparison ─────────────

export interface CompareEntry {
  courseId: string;
  label: string;
  term: string;
  termStart: string;
  lessons: number;
  taught: number;
  outcomes: number;
}

export interface CompareGroup { code: string; entries: CompareEntry[] }

/**
 * Courses taught again: the same course code in two or more terms (archived ones included),
 * oldest term first. Only codes of the courses in the report.
 */
export function comparisons(all: Course[], terms: Term[], lessons: Lesson[], inReport: Course[]): CompareGroup[] {
  const norm = (code: string) => code.trim().toUpperCase().replace(/\s+/g, " ");
  const codes = new Set(inReport.map((c) => norm(c.code)).filter(Boolean));
  const groups = new Map<string, CompareEntry[]>();
  for (const c of all) {
    const code = norm(c.code);
    const term = terms.find((t) => t.id === c.termId);
    if (c.isMaster || !codes.has(code) || !term) continue;
    const ls = lessons.filter((l) => l.courseId === c.id);
    const list = groups.get(code) ?? [];
    list.push({
      courseId: c.id, label: courseLabel(c), term: term.name, termStart: term.startDate,
      lessons: ls.length, taught: ls.filter((l) => l.status === "taught").length, outcomes: c.outcomes.length,
    });
    groups.set(code, list);
  }
  return [...groups.entries()]
    .filter(([, e]) => e.length > 1)
    .map(([code, entries]) => ({ code, entries: entries.sort((a, b) => a.termStart.localeCompare(b.termStart)) }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

// ───────────── the report as tables ─────────────

export interface ReportData {
  courses: Course[];
  prep: PrepRow[];
  curriculum: CurriculumRow[];
  time: TeachingTime;
  /** null in the browser preview. */
  stats: CourseStats[] | null;
  /** Grades and attendance were left out because EduDesk is locked. */
  locked: boolean;
  compare: CompareGroup[];
  compareStats: CourseStats[] | null;
}

export interface Table { title: string; header: string[]; rows: Array<Array<string | number | null>>; note?: string }

export const fmtPct = (v: number | null | undefined, digits = 0) => (v == null ? "" : `${v.toFixed(digits)}%`);
const rateOf = (v: number | null | undefined) => (v == null ? null : Math.round(v * 1000) / 10);

/** Every table of the report, in section order. Numbers stay numbers (for Excel). */
export function reportTables(cfg: ReportConfig, d: ReportData): Array<{ section: Section; tables: Table[] }> {
  const stat = (id: string) => d.stats?.find((s) => s.courseId === id);
  const out: Array<{ section: Section; tables: Table[] }> = [];
  for (const section of cfg.sections) {
    const tables: Table[] = [];
    if (section === "preparation") {
      tables.push({
        title: SECTION_LABEL.preparation,
        header: ["Course", "Lessons", "Draft", "Ready", "Taught", "Prepared %", "Dated in period", "Taught in period", "Not dated"],
        rows: d.prep.map((r) => [r.label, r.lessons, r.draft, r.ready, r.taught, r.prepared == null ? null : Math.round(r.prepared), r.inPeriod, r.taughtInPeriod, r.undated]),
      });
    } else if (section === "curriculum") {
      tables.push({
        title: SECTION_LABEL.curriculum,
        header: ["Course", "Outcomes", "Taught", "Assessed", "Objectives", "Objectives without an outcome", "Lessons without objectives"],
        rows: d.curriculum.map((r) => [r.label, r.outcomes, r.taught, r.assessed, r.objectives, r.unlinked, r.lessonsWithoutObjectives]),
        note: "An outcome is taught when a lesson objective is linked to it, and assessed when a question tests it.",
      });
    } else if (section === "time") {
      tables.push({
        title: SECTION_LABEL.time,
        header: ["Course", "Class meetings", "Hours on the calendar", "Lessons dated", "Planned lesson hours"],
        rows: d.time.rows.map((r) => [r.label, r.sessions, Math.round((r.minutes / 60) * 10) / 10, r.lessons, Math.round((r.lessonMinutes / 60) * 10) / 10]),
        note: "Classes, labs and journal clubs on the calendar, holidays skipped.",
      });
    } else if (section === "grades") {
      if (d.stats && !d.locked) {
        const letters = [...new Set(d.stats.flatMap((s) => s.grades?.letters.map((l) => l.label) ?? []))];
        tables.push({
          title: SECTION_LABEL.grades,
          header: ["Course", "Students", "With a result", "Average %", "Median %", ...letters, "Below passing", "Missing marks", "Columns graded"],
          rows: d.courses.flatMap((c) => {
            const g = stat(c.id)?.grades;
            if (!g) return [];
            return [[
              courseLabel(c), g.students, g.graded, g.average == null ? null : Math.round(g.average * 10) / 10, g.median == null ? null : Math.round(g.median * 10) / 10,
              ...letters.map((l) => g.letters.find((x) => x.label === l)?.count ?? null), g.belowPassing, g.missing, `${g.columnsGraded} of ${g.columns}`,
            ]];
          }),
          note: "Current students only; results as in the gradebook.",
        });
      }
    } else if (section === "attendance") {
      if (d.stats && !d.locked) {
        tables.push({
          title: SECTION_LABEL.attendance,
          header: ["Course", "Registers", "Attendance %", "Present", "Late", "Absent", "Excused", "Students under 80%"],
          rows: d.courses.flatMap((c) => {
            const a = stat(c.id)?.attendance;
            return a ? [[courseLabel(c), a.sessions, rateOf(a.rate), a.present, a.late, a.absent, a.excused, a.studentsBelow]] : [];
          }),
          note: "Attendance = (present + late) / (present + late + absent); excused marks are left out.",
        });
      }
    } else if (section === "content") {
      if (d.stats) {
        tables.push({
          title: SECTION_LABEL.content,
          header: ["Course", "Assessments", "Questions", "Documents", "Concept maps", "Adapted lessons"],
          rows: d.courses.map((c) => {
            const s = stat(c.id);
            return [courseLabel(c), s?.assessments ?? 0, s?.questions ?? 0, s?.documents ?? 0, s?.conceptMaps ?? 0, s?.adaptations ?? 0];
          }),
        });
      }
    } else if (section === "compare") {
      for (const g of d.compare) {
        const showGrades = !!d.compareStats && !d.locked;
        tables.push({
          title: `${SECTION_LABEL.compare}: ${g.code}`,
          header: ["Term", "Course", "Lessons", "Taught", "Outcomes", ...(showGrades ? ["Average %", "Attendance %"] : [])],
          rows: g.entries.map((e) => {
            const s = d.compareStats?.find((x) => x.courseId === e.courseId);
            const avg = s?.grades?.average;
            return [e.term, e.label, e.lessons, e.taught, e.outcomes, ...(showGrades ? [avg == null ? null : Math.round(avg * 10) / 10, rateOf(s?.attendance?.rate)] : [])];
          }),
        });
      }
    }
    if (tables.length) out.push({ section, tables });
  }
  return out;
}

function cellText(v: string | number | null): string {
  return v == null ? "" : typeof v === "number" ? String(v) : v;
}

export function reportDocument(title: string, cfg: ReportConfig, d: ReportData, paper: Paper): ExportDocument {
  const blocks: Block[] = [];
  for (const { section, tables } of reportTables(cfg, d)) {
    blocks.push({ type: "heading", level: 1, text: SECTION_LABEL[section] });
    for (const t of tables) {
      if (t.title !== SECTION_LABEL[section]) blocks.push({ type: "heading", level: 2, text: t.title.replace(`${SECTION_LABEL[section]}: `, "") });
      if (t.rows.length === 0) {
        blocks.push({ type: "paragraph", runs: [{ text: "Nothing to show for these courses.", italic: true }] });
        continue;
      }
      // The first column (course or term) gets room for a course name; figures share the rest.
      const first = t.header.length > 6 ? 2.6 : 3;
      blocks.push({ type: "table", header: t.header, rows: t.rows.map((r) => r.map(cellText)), widths: t.header.map((_, i) => (i === 0 ? first : 1)) });
      if (t.note) blocks.push({ type: "paragraph", runs: [{ text: t.note, italic: true }] });
    }
  }
  const left: string[] = [];
  if (d.locked && (cfg.sections.includes("grades") || cfg.sections.includes("attendance"))) left.push("Grades and attendance are left out because EduDesk was locked.");
  if (left.length) blocks.push({ type: "paragraph", runs: [{ text: left.join(" "), italic: true }] });
  return {
    title,
    subtitle: formatRange(cfg.from, cfg.to),
    meta: [["Courses", d.courses.map(courseLabel).join(", ") || "None"], ["Made", new Date().toLocaleDateString()]],
    blocks,
    paper,
  };
}

export function reportSheets(cfg: ReportConfig, d: ReportData): SheetIn[] {
  const sheets: SheetIn[] = [];
  for (const { tables } of reportTables(cfg, d)) {
    for (const t of tables) {
      const rows: SheetIn["rows"] = [t.header, ...t.rows];
      if (t.note) rows.push([], [t.note]);
      sheets.push({ name: t.title, rows, widths: t.header.map((h, i) => (i === 0 ? 32 : Math.max(10, Math.min(24, h.length + 2)))) });
    }
  }
  return sheets;
}

/** Percentages for charts, rounded. */
export function asPercent(v: number | null | undefined): number | null {
  return v == null ? null : Math.round(v * 10) / 10;
}
