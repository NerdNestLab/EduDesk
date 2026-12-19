/**
 * Semester Auto-Planner (Milestone 11, ADR 0011). Pure functions: given a course's lessons in
 * curriculum order and its class sessions, propose a planned date for every lesson.
 *
 * - Sessions are the course's classes in the calendar (repeating classes, holidays skipped, moved
 *   and cancelled occurrences respected) between the first and last day. A course with no classes
 *   in the calendar can use chosen weekdays instead.
 * - Lessons marked taught, locked lessons and lessons moved by hand in the preview keep their
 *   date and use up the class they sit in. Every other lesson is planned again, in order.
 * - Days with an exam of the course (a calendar exam or an exam deadline) are kept free unless
 *   the teacher says otherwise.
 * - Three plans to compare: in order; catch-up classes at the end of units; a review class before
 *   each exam. Spare classes left over are listed, and lessons that do not fit are named.
 * Nothing here writes: the page applies the changes the teacher accepts, with one Undo.
 */
import type { CalendarEvent, Chapter, Course, Deadline, Holiday, Lesson, Term, Unit } from "@/core/data/types";
import { occurrencesIn, holidayOn } from "@/core/calendar/recurrence";
import { addDays, localDay, minutesOf, weekdayOf, isDay, isTime } from "@/core/calendar/dates";
import { isTeaching, lessonDateFor, lessonDay, lessonTime } from "@/core/calendar/agenda";

export type Strategy = "sequence" | "unit-buffers" | "exam-review";

export const STRATEGIES: Array<{ id: Strategy; label: string; hint: string }> = [
  { id: "sequence", label: "In order", hint: "Every lesson in the next class; spare classes stay at the end." },
  { id: "unit-buffers", label: "Catch-up after units", hint: "A spare class after each unit, for catching up or review." },
  { id: "exam-review", label: "Review before exams", hint: "The class before each exam is kept for review." },
];

export interface PlannerSettings {
  locked: string[];
  from: string | null;
  to: string | null;
  weekdays: number[];
  time: string | null;
  keepExamDaysFree: boolean;
  strategy: Strategy | null;
}

export const DEFAULT_SETTINGS: PlannerSettings = {
  locked: [], from: null, to: null, weekdays: [], time: null, keepExamDaysFree: true, strategy: null,
};

/** One class meeting the planner can put a lesson in. */
export interface Session {
  /** `YYYY-MM-DD HH:MM`: unique per course. */
  key: string;
  day: string;
  start: string;
  minutes: number;
  title: string;
}

const DEFAULT_TIME = "09:00";

// ───────────────────────────── inputs ─────────────────────────────

/** The course's lessons as the curriculum lists them: units in order (chapters in order, then
 *  lessons outside a chapter), then lessons in no unit. */
export function lessonsInOrder(courseId: string, lessons: Lesson[], units: Unit[], chapters: Chapter[]): Lesson[] {
  const own = lessons.filter((l) => l.courseId === courseId);
  const us = units.filter((u) => u.courseId === courseId).sort((a, b) => a.position - b.position);
  const out: Lesson[] = [];
  const seen = new Set<string>();
  const take = (l: Lesson) => { if (!seen.has(l.id)) { seen.add(l.id); out.push(l); } };
  for (const u of us) {
    const inUnit = own.filter((l) => l.unitId === u.id);
    const chs = chapters.filter((c) => c.unitId === u.id).sort((a, b) => a.position - b.position);
    for (const ch of chs) inUnit.filter((l) => l.chapterId === ch.id).forEach(take);
    inUnit.forEach(take);
  }
  own.forEach(take);
  return out;
}

export interface Range { from: string; to: string }

/** The days to plan: from the chosen first day (else today or the term start, whichever is
 *  later) to the chosen last day (else the term end, else 16 weeks on). */
export function planRange(course: Course, terms: Term[], settings: PlannerSettings, today: string): Range {
  const term = terms.find((t) => t.id === course.termId);
  let from = settings.from && isDay(settings.from) ? settings.from : term && term.startDate > today ? term.startDate : today;
  const to = settings.to && isDay(settings.to) ? settings.to : term && term.endDate >= from ? term.endDate : addDays(from, 16 * 7 - 1);
  if (to < from) from = to;
  return { from, to };
}

export interface SessionSource { sessions: Session[]; source: "calendar" | "weekdays" | "none" }

/** The course's classes (class, lab and journal-club events) in the range; or the chosen
 *  weekdays, holidays left out, when the calendar has none. */
export function classSessions(
  course: Course, events: CalendarEvent[], holidays: Holiday[], range: Range, settings: PlannerSettings,
): SessionSource {
  const time = settings.time && isTime(settings.time) ? settings.time : DEFAULT_TIME;
  const own = events.filter((e) => e.courseId === course.id && isTeaching(e.kind));
  const byKey = new Map<string, Session>();
  for (const o of occurrencesIn(own, range.from, range.to, holidays)) {
    if (o.date < range.from || o.date > range.to) continue;
    const start = o.start ?? time;
    const minutes = o.start && o.end && o.date === o.endDate ? minutesOf(o.end) - minutesOf(o.start) : course.sessionMinutes;
    const key = `${o.date} ${start}`;
    if (!byKey.has(key)) byKey.set(key, { key, day: o.date, start, minutes: Math.max(1, minutes), title: o.event.title });
  }
  if (byKey.size) return { sessions: sortSessions([...byKey.values()]), source: "calendar" };
  if (!settings.weekdays.length) return { sessions: [], source: "none" };
  const out: Session[] = [];
  for (let d = range.from; d <= range.to; d = addDays(d, 1)) {
    if (settings.weekdays.includes(weekdayOf(d)) && !holidayOn(d, holidays)) {
      out.push({ key: `${d} ${time}`, day: d, start: time, minutes: course.sessionMinutes, title: "Class" });
    }
  }
  return { sessions: out, source: "weekdays" };
}

function sortSessions(s: Session[]): Session[] {
  return s.sort((a, b) => a.key.localeCompare(b.key));
}

/** Days with an exam of the course in the range: calendar exams and exam deadlines not done. */
export function examDays(course: Course, events: CalendarEvent[], deadlines: Deadline[], holidays: Holiday[], range: Range): Map<string, string> {
  const out = new Map<string, string>();
  const exams = events.filter((e) => e.courseId === course.id && e.kind === "exam");
  for (const o of occurrencesIn(exams, range.from, range.to, holidays)) {
    for (let d = o.date; d <= o.endDate; d = addDays(d, 1)) if (d >= range.from && d <= range.to && !out.has(d)) out.set(d, o.event.title);
  }
  for (const d of deadlines) {
    if (d.courseId !== course.id || d.kind !== "exam" || d.done) continue;
    const day = d.due.length === 10 ? d.due : localDay(new Date(d.due));
    if (day >= range.from && day <= range.to && !out.has(day)) out.set(day, d.title);
  }
  return out;
}

// ───────────────────────────── planning ─────────────────────────────

export type Keep = "taught" | "locked" | "moved";

export type Row =
  | { kind: "lesson"; session: Session; lessonId: string; keep: Keep | null }
  | { kind: "gap"; session: Session; reason: "buffer" | "review" | "spare" }
  | { kind: "exam"; session: Session; title: string };

export interface Change { lessonId: string; from: string | null; to: string | null }

export interface Plan {
  strategy: Strategy;
  /** Every class in the range, in date order, with what happens in it. */
  rows: Row[];
  /** Lessons that keep a date outside the classes (taught or locked on another day). */
  keptElsewhere: string[];
  /** Lessons with no class left: their date is cleared. */
  overflow: string[];
  spare: number;
  buffers: number;
  reviews: number;
  /** Last day a lesson is planned on. */
  lastDay: string | null;
  /** Lessons longer than the class they are in. */
  overLong: string[];
  /** Lessons planned before a lesson that comes earlier in the curriculum (because of locks). */
  outOfOrder: string[];
  /** Lessons on an exam day (kept, or exam days not kept free). */
  onExamDay: string[];
  /** Lessons planned before the first day that are not marked taught (they are planned again). */
  replanned: string[];
  changes: Change[];
}

export interface PlanInput {
  /** The course's lessons in curriculum order. */
  lessons: Lesson[];
  sessions: Session[];
  exams: Map<string, string>;
  range: Range;
  locked: Set<string>;
  /** Lessons moved by hand in the preview: lesson id → session key. */
  moved: Map<string, string>;
  keepExamDaysFree: boolean;
}

function keepOf(l: Lesson, input: PlanInput): Keep | null {
  if (input.moved.has(l.id)) return "moved";
  if (l.status === "taught" && l.date) return "taught";
  if (input.locked.has(l.id) && l.date) return "locked";
  return null;
}

/** The plan for one strategy. */
export function makePlan(input: PlanInput, strategy: Strategy): Plan {
  const { lessons, sessions, exams, range } = input;
  const byKey = new Map(sessions.map((s) => [s.key, s]));
  const used = new Map<string, { lessonId: string; keep: Keep }>();
  const placed = new Map<string, Session | null>();
  const keptElsewhere: string[] = [];

  // Kept lessons first: moved by hand, taught, locked. A lesson marked taught without a date is
  // left out altogether.
  const leftOut = new Set(lessons.filter((l) => l.status === "taught" && !l.date && !input.moved.has(l.id)).map((l) => l.id));
  for (const l of lessons) {
    if (leftOut.has(l.id)) continue;
    const keep = keepOf(l, input);
    if (!keep) continue;
    let session: Session | undefined;
    if (keep === "moved") {
      session = byKey.get(input.moved.get(l.id)!);
    } else {
      const day = lessonDay(l)!, time = lessonTime(l)!;
      session = byKey.get(`${day} ${time}`) ?? sessions.find((s) => s.day === day && !used.has(s.key));
      if (!session) {
        // Only worth saying for a date inside the planned days (earlier classes are not listed).
        if (day >= range.from && day <= range.to) keptElsewhere.push(l.id);
        placed.set(l.id, { key: `${day} ${time}`, day, start: time, minutes: l.durationMinutes, title: "" });
        continue;
      }
    }
    if (!session || used.has(session.key)) {
      // A hand move to a class that is gone or taken: plan the lesson normally.
      if (keep === "moved") continue;
      keptElsewhere.push(l.id);
      placed.set(l.id, { key: session!.key, day: session!.day, start: session!.start, minutes: l.durationMinutes, title: "" });
      continue;
    }
    used.set(session.key, { lessonId: l.id, keep });
    // Taught and locked lessons keep their own time, even in a class that starts at another time.
    placed.set(l.id, keep === "moved" ? session : { ...session, start: lessonTime(l)! });
  }

  const movable = lessons.filter((l) => !placed.has(l.id) && !leftOut.has(l.id));
  const free = sessions.filter((s) => s.day >= range.from && !used.has(s.key) && !(input.keepExamDaysFree && exams.has(s.day)));
  let spare = Math.max(0, free.length - movable.length);

  // Where the strategy leaves classes free on purpose.
  const reserved = new Map<string, "buffer" | "review">();
  let bufferAfter = new Map<number, number>(); // index in `movable` → catch-up classes after it
  if (strategy === "exam-review" && spare > 0) {
    for (const day of [...exams.keys()].filter((d) => d >= range.from).sort()) {
      if (spare <= 0) break;
      const before = [...free].reverse().find((s) => s.day < day && !reserved.has(s.key));
      if (before) { reserved.set(before.key, "review"); spare--; }
    }
  }
  if (strategy === "unit-buffers" && spare > 0) bufferAfter = unitBuffers(movable, spare);

  // Fill the free classes in order.
  const fill = new Map<string, string>(); // session key → lesson id
  let li = 0;
  let pendingBuffers = 0;
  const bufferKeys = new Set<string>();
  for (const s of free) {
    if (reserved.has(s.key)) continue;
    if (pendingBuffers > 0) { bufferKeys.add(s.key); pendingBuffers--; continue; }
    if (li >= movable.length) break;
    const next = movable[li]!;
    fill.set(s.key, next.id);
    placed.set(next.id, s);
    pendingBuffers = bufferAfter.get(li) ?? 0;
    li++;
  }
  const overflow = movable.slice(li).map((l) => l.id);
  for (const id of overflow) placed.set(id, null);

  // The rows, in date order.
  const rows: Row[] = [];
  const lastLessonKey = [...placed.values()].filter((s): s is Session => !!s && byKey.has(s.key)).reduce<string | null>((m, s) => (m === null || s.key > m ? s.key : m), null);
  for (const s of sessions) {
    if (s.day < range.from && !used.has(s.key)) continue;
    const u = used.get(s.key);
    if (u) { rows.push({ kind: "lesson", session: s, lessonId: u.lessonId, keep: u.keep }); continue; }
    const f = fill.get(s.key);
    if (f) { rows.push({ kind: "lesson", session: s, lessonId: f, keep: null }); continue; }
    if (input.keepExamDaysFree && exams.has(s.day)) { rows.push({ kind: "exam", session: s, title: exams.get(s.day)! }); continue; }
    const r = reserved.get(s.key);
    if (r) { rows.push({ kind: "gap", session: s, reason: r }); continue; }
    if (bufferKeys.has(s.key) && lastLessonKey !== null && s.key < lastLessonKey) { rows.push({ kind: "gap", session: s, reason: "buffer" }); continue; }
    rows.push({ kind: "gap", session: s, reason: "spare" });
  }

  // Checks.
  const lessonById = new Map(lessons.map((l) => [l.id, l]));
  const overLong: string[] = [];
  const onExamDay: string[] = [];
  let lastDay: string | null = null;
  for (const [id, s] of placed) {
    if (!s) continue;
    const l = lessonById.get(id)!;
    if (byKey.has(s.key) && l.durationMinutes > s.minutes) overLong.push(id);
    if (exams.has(s.day)) onExamDay.push(id);
    if (!lastDay || s.day > lastDay) lastDay = s.day;
  }
  const outOfOrder: string[] = [];
  let latest = "";
  for (const l of lessons) {
    const s = placed.get(l.id);
    if (!s) continue;
    if (s.key < latest) outOfOrder.push(l.id);
    else latest = s.key;
  }
  const replanned = movable.filter((l) => { const d = lessonDay(l); return d !== null && d < range.from; }).map((l) => l.id);

  const changes: Change[] = [];
  for (const l of lessons) {
    if (leftOut.has(l.id)) continue;
    const s = placed.get(l.id);
    const to = s ? lessonDateFor(s.day, s.start) : null;
    const same = s ? lessonDay(l) === s.day && lessonTime(l) === s.start : l.date === null;
    if (!same) changes.push({ lessonId: l.id, from: l.date, to });
  }

  return {
    strategy, rows, keptElsewhere, overflow,
    spare: rows.filter((r) => r.kind === "gap" && r.reason === "spare").length,
    buffers: rows.filter((r) => r.kind === "gap" && r.reason === "buffer").length,
    reviews: rows.filter((r) => r.kind === "gap" && r.reason === "review").length,
    lastDay, overLong, outOfOrder, onExamDay, replanned, changes,
  };
}

/** Catch-up classes after units: one after each unit (the longest units first when there are
 *  not enough spare classes); none after the last unit, where spare classes stay anyway. */
function unitBuffers(movable: Lesson[], spare: number): Map<number, number> {
  const ends: Array<{ index: number; size: number }> = [];
  let size = 0;
  for (let i = 0; i < movable.length - 1; i++) {
    size++;
    if (movable[i]!.unitId !== movable[i + 1]!.unitId) { ends.push({ index: i, size }); size = 0; }
  }
  const chosen = [...ends].sort((a, b) => b.size - a.size || a.index - b.index).slice(0, spare);
  return new Map(chosen.map((e) => [e.index, 1]));
}

/** All three plans, for comparing. */
export function makePlans(input: PlanInput): Plan[] {
  return STRATEGIES.map((s) => makePlan(input, s.id));
}
