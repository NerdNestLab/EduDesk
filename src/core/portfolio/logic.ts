import { lessonDay } from "@/core/calendar/agenda";
import { addDays, formatDay } from "@/core/calendar/dates";
import type { AcademicYear, Course, Lesson, Term } from "@/core/data/types";
import { textBlocks, type Block, type ExportDocument, type Paper } from "@/core/export/document";
import type { Entry, EntryInput, EntryKind, EvidenceKind, Profile, TeachingRecord } from "./types";

/**
 * The Teaching Portfolio, the pure part: entry kinds, periods, picking lesson reflections and
 * the portfolio as a printable document. Students never appear by name; the teaching record
 * from Rust holds class sizes at most (ADR 0013).
 */

export const KINDS: Record<EntryKind, { label: string; section: string; hint: string }> = {
  teaching: { label: "Teaching", section: "Teaching", hint: "A course or programme you taught or designed." },
  development: { label: "Professional development", section: "Professional development", hint: "Workshops, courses, conferences attended (with hours)." },
  service: { label: "Service", section: "Service", hint: "Committees, mentoring, outreach, coordination roles." },
  award: { label: "Award", section: "Awards and recognition", hint: "Teaching awards, grants, nominations." },
  publication: { label: "Publication or talk", section: "Publications and presentations", hint: "Papers, conference talks, shared materials." },
  reflection: { label: "Reflection", section: "Reflections on teaching", hint: "What you tried, what you learned, what you would change." },
  other: { label: "Other", section: "Other", hint: "Anything else that belongs in your record." },
};
export const KIND_ORDER: EntryKind[] = ["teaching", "development", "service", "award", "publication", "reflection", "other"];

export const EVIDENCE_LABEL: Record<EvidenceKind, string> = {
  course: "Course", lesson: "Lesson", resource: "Library item", document: "Document", concept_map: "Concept map", assessment: "Assessment",
};

export type PortfolioSection = "statement" | "record" | "strategies" | EntryKind;
export const ALL_SECTIONS: PortfolioSection[] = ["statement", "record", "strategies", ...KIND_ORDER];
export const SECTION_LABEL: Record<PortfolioSection, string> = {
  statement: "Teaching statement", record: "Teaching record", strategies: "Differentiation strategies",
  ...Object.fromEntries(KIND_ORDER.map((k) => [k, KINDS[k].section])) as Record<EntryKind, string>,
};

export function emptyEntry(kind: EntryKind = "teaching"): EntryInput {
  return { kind, title: "", startDate: null, endDate: null, organisation: "", hours: null, description: "", evidence: [] };
}

export function toInput(e: Entry): EntryInput {
  return {
    kind: e.kind, title: e.title, startDate: e.startDate, endDate: e.endDate, organisation: e.organisation, hours: e.hours,
    description: e.description, evidence: e.evidence.map(({ kind, id }) => ({ kind, id })),
  };
}

export interface Period { id: string; label: string; from: string; to: string }

/** Academic years, terms, this calendar year and the last 12 months, the current ones first. */
export function periods(today: string, years: AcademicYear[], terms: Term[]): Period[] {
  const out: Period[] = [];
  const sortedYears = [...years].sort((a, b) => b.startDate.localeCompare(a.startDate));
  for (const y of sortedYears) out.push({ id: `year:${y.id}`, label: `Academic year ${y.name}`, from: y.startDate, to: y.endDate });
  for (const t of [...terms].sort((a, b) => b.startDate.localeCompare(a.startDate))) {
    const y = years.find((x) => x.id === t.yearId);
    out.push({ id: `term:${t.id}`, label: `${t.name}${y ? ` (${y.name})` : ""}`, from: t.startDate, to: t.endDate });
  }
  const year = today.slice(0, 4);
  out.push({ id: "calendar", label: `Calendar year ${year}`, from: `${year}-01-01`, to: `${year}-12-31` });
  out.push({ id: "last12", label: "Last 12 months", from: addDays(today, -364), to: today });
  // The period containing today first, then the rest as listed.
  const current = out.findIndex((p) => p.id.startsWith("year:") && p.from <= today && today <= p.to);
  if (current > 0) out.unshift(...out.splice(current, 1));
  return out;
}

export function formatRange(from: string | null, to: string | null): string {
  const f = (d: string) => formatDay(d, { year: "numeric", month: "short", day: "numeric" });
  if (from && to) return from === to ? f(from) : `${f(from)} – ${f(to)}`;
  if (from) return `Since ${f(from)}`;
  if (to) return `Until ${f(to)}`;
  return "";
}

/** Entries that overlap the period; undated entries always count. */
export function entriesIn(entries: Entry[], from: string, to: string): Entry[] {
  return entries.filter((e) => {
    const s = e.startDate ?? e.endDate;
    const end = e.endDate ?? (e.startDate && e.kind !== "service" && e.kind !== "teaching" ? e.startDate : null);
    if (!s && !end) return true;
    return (s ?? "0000") <= to && (end ?? "9999") >= from;
  });
}

export function hoursOf(entries: Entry[]): number {
  return entries.reduce((n, e) => n + (e.kind === "development" ? (e.hours ?? 0) : 0), 0);
}

export interface Reflection { lessonId: string; title: string; course: string; date: string | null; text: string }

/** Lessons with an after-class reflection, the latest first (undated last). */
export function reflectionsOf(lessons: Lesson[], courses: Course[]): Reflection[] {
  return lessons
    .filter((l) => l.sections.reflection?.trim())
    .map((l) => {
      const c = courses.find((x) => x.id === l.courseId);
      return { lessonId: l.id, title: l.title || "Untitled lesson", course: c ? [c.code, c.name].filter(Boolean).join(" ") : "", date: lessonDay(l), text: l.sections.reflection.trim() };
    })
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || a.title.localeCompare(b.title));
}

/** A reflection entry made from a lesson's reflection, with the lesson as evidence. */
export function reflectionEntry(r: Reflection): EntryInput {
  return {
    ...emptyEntry("reflection"),
    title: `Reflection: ${r.title}`.slice(0, 300),
    startDate: r.date,
    organisation: r.course,
    description: r.text,
    evidence: [{ kind: "lesson", id: r.lessonId }],
  };
}

/** Problems that stop an entry from being saved. */
export function entryProblems(e: EntryInput): string[] {
  const out: string[] = [];
  if (!e.title.trim()) out.push("Give the entry a title.");
  if (e.startDate && e.endDate && e.endDate < e.startDate) out.push("The end date is before the start date.");
  if (e.hours != null && !(e.hours >= 0 && e.hours <= 10000)) out.push("Hours must be between 0 and 10000.");
  return out;
}

const hoursText = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} hour${h === 1 ? "" : "s"}`;

export interface PortfolioOptions { from: string; to: string; sections: PortfolioSection[] }

/** The portfolio as a document. Exported with student names hidden. */
export function portfolioDocument(profile: Profile, entries: Entry[], record: TeachingRecord | null, opts: PortfolioOptions, paper: Paper): ExportDocument {
  const want = (s: PortfolioSection) => opts.sections.includes(s);
  const blocks: Block[] = [];
  if (want("statement") && profile.statement.trim()) {
    blocks.push({ type: "heading", level: 1, text: "Teaching statement" }, ...textBlocks(profile.statement));
  }
  if (want("record") && record && record.courses.length) {
    blocks.push({ type: "heading", level: 1, text: "Teaching record" });
    const students = record.studentsCounted && record.courses.some((c) => c.students != null);
    blocks.push({
      type: "table",
      header: ["Course", "Term", "Lessons taught / planned", "Assessments", "Adapted lessons", ...(students ? ["Students"] : [])],
      rows: record.courses.map((c) => [
        [c.code, c.name].filter(Boolean).join(" "), c.term ?? "", `${c.lessonsTaught} / ${c.lessonsPlanned}`, String(c.assessments), String(c.adaptations),
        ...(students ? [c.students == null ? "" : String(c.students)] : []),
      ]),
      widths: students ? [2.6, 1.2, 1.4, 1, 1, 0.9] : [2.8, 1.3, 1.5, 1.1, 1.1],
    });
    const made = record.courses.reduce((n, c) => n + c.documents + c.conceptMaps, 0);
    if (made) blocks.push({ type: "paragraph", runs: [{ text: `Teaching materials made in this period: ${made} documents and concept maps.` }] });
  }
  if (want("strategies") && record && record.strategies.length) {
    blocks.push({ type: "heading", level: 1, text: "Differentiation strategies" });
    blocks.push({ type: "paragraph", runs: [{ text: "Strategies used in adapted versions of lessons, with the number of lessons:" }] });
    blocks.push({ type: "list", ordered: false, items: record.strategies.map((s) => [{ text: `${s.strategy} (${s.lessons})` }]) });
  }
  const inPeriod = entriesIn(entries, opts.from, opts.to);
  for (const kind of KIND_ORDER) {
    if (!want(kind)) continue;
    const list = inPeriod.filter((e) => e.kind === kind).sort((a, b) => (b.startDate ?? b.endDate ?? "").localeCompare(a.startDate ?? a.endDate ?? ""));
    if (!list.length) continue;
    blocks.push({ type: "heading", level: 1, text: KINDS[kind].section });
    if (kind === "development") {
      const h = hoursOf(list);
      if (h > 0) blocks.push({ type: "paragraph", runs: [{ text: `${hoursText(h)} of professional development in this period.`, bold: true }] });
    }
    for (const e of list) {
      blocks.push({ type: "heading", level: 2, text: e.title });
      const facts = [e.organisation, formatRange(e.startDate, e.endDate), e.hours != null && e.kind === "development" ? hoursText(e.hours) : ""].filter(Boolean).join(" · ");
      if (facts) blocks.push({ type: "paragraph", runs: [{ text: facts, italic: true }] });
      if (e.description.trim()) blocks.push(...textBlocks(e.description));
      const ev = e.evidence.filter((x) => x.available);
      if (ev.length) {
        blocks.push({ type: "paragraph", runs: [{ text: "Evidence:", bold: true }] });
        blocks.push({ type: "list", ordered: false, items: ev.map((x) => [{ text: `${EVIDENCE_LABEL[x.kind]}: ${x.title}${x.course && x.kind !== "course" ? ` (${x.course})` : ""}` }]) });
      }
    }
  }
  const meta: Array<[string, string]> = [["Period", formatRange(opts.from, opts.to)]];
  if (profile.role.trim()) meta.push(["Role", profile.role.trim()]);
  if (profile.institution.trim()) meta.push(["Institution", profile.institution.trim()]);
  return {
    title: "Teaching Portfolio",
    ...(profile.name.trim() ? { subtitle: profile.name.trim() } : {}),
    meta,
    blocks,
    paper,
  };
}
