import { agenda, isTeaching, type AgendaInput } from "@/core/calendar/agenda";
import { formatDay } from "@/core/calendar/dates";
import type { Course, Lesson, Resource } from "@/core/data/types";
import { DEFAULT_LESSON_EXPORT, lessonDocument, textBlocks, type Block, type ExportDocument, type Paper } from "@/core/export/document";
import { INFO_SECTIONS, type InfoKey, type InfoSection, type Packet, type PacketClass, type PacketContent, type RosterOptions } from "./types";

/**
 * Substitute packets, the pure part: which classes a day has, keeping the teacher's
 * instructions when the calendar changes, and the packet as a printable document. Class lists
 * are never built here: Rust adds them at export, so student names do not pass through the
 * window for a packet (ADR 0013).
 */

export function emptyContent(): PacketContent {
  return { message: "", classes: [], alsoToday: "", spareTime: "", infoKeys: INFO_SECTIONS.map((s) => s.key), fullLessons: true };
}

export function defaultRoster(courses: string[] = []): RosterOptions {
  return { courses, names: "preferred_family", pronouns: false, groupSet: null, register: true, support: false };
}

/** The date stays in ISO form so a copy for another day (`duplicate`) can swap it. */
export function packetTitle(date: string): string {
  return `Substitute plan, ${date}`;
}

/** "Monday, March 2" for lists. */
export function packetDay(date: string): string {
  return formatDay(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

export interface DayInput extends AgendaInput { courses: Course[] }

const courseLabel = (c: Course | undefined) => (c ? [c.code, c.name].filter(Boolean).join(" ") : "");

/**
 * The classes of a day: calendar classes, labs and journal clubs (repeats expanded, holidays
 * skipped) with the lesson planned in each slot, and lessons dated that day that sit in no
 * class. In time order; all included.
 */
export function classesOn(day: string, input: DayInput): PacketClass[] {
  return agenda(input, day, day)
    .filter((i) => i.date === day && (i.occurrence ? isTeaching(i.occurrence.event.kind) : !!i.lesson))
    .map((i) => {
      const course = input.courses.find((c) => c.id === i.courseId);
      const title = i.occurrence
        ? (course && !i.title.toLowerCase().includes((course.code || course.name).toLowerCase()) ? `${courseLabel(course)} · ${i.title}` : i.title)
        : courseLabel(course) || i.title;
      return {
        key: i.occurrence ? `event:${i.occurrence.key}` : i.key,
        courseId: i.courseId,
        lessonId: i.lesson?.id ?? null,
        start: i.start,
        end: i.end,
        title: title.trim() || "Class",
        location: i.location || course?.room || "",
        instructions: "",
        include: true,
      };
    });
}

/** Other things in the calendar that day (meetings, office hours, exams), one line each. */
export function otherEventsOn(day: string, input: DayInput): string {
  return agenda(input, day, day)
    .filter((i) => i.occurrence && !isTeaching(i.occurrence.event.kind) && i.date <= day && day <= i.endDate)
    .map((i) => [i.start && i.end ? `${i.start}–${i.end}` : "All day", i.title, i.location && `(${i.location})`].filter(Boolean).join(" "))
    .join("\n");
}

export interface Refreshed { classes: PacketClass[]; added: number; removed: number }

/**
 * The day's classes again after the calendar changed: classes still there keep their
 * instructions and whether they are included; new ones are added; ones no longer in the
 * calendar are dropped only if the teacher wrote nothing for them. Classes added by hand stay.
 */
export function refreshClasses(existing: PacketClass[], fresh: PacketClass[]): Refreshed {
  const byKey = new Map(existing.map((c) => [c.key, c]));
  // Another day of the same repeating class (a packet copied to a new date) matches too.
  const bySeries = new Map<string, PacketClass>();
  for (const c of existing) if (!fresh.some((f) => f.key === c.key)) bySeries.set(seriesKey(c.key), c);
  const used = new Set<string>();
  let added = 0;
  const merged = fresh.map((f) => {
    const old = byKey.get(f.key) ?? bySeries.get(seriesKey(f.key));
    if (!old || used.has(old.key)) {
      added++;
      return f;
    }
    used.add(old.key);
    return { ...f, instructions: old.instructions, include: old.include, title: old.title || f.title, location: old.location || f.location };
  });
  let removed = 0;
  for (const c of existing) {
    if (used.has(c.key)) continue;
    if (c.key.startsWith("manual:") || c.instructions.trim()) merged.push(c);
    else removed++;
  }
  return { classes: sortClasses(merged), added, removed };
}

/** `event:<event id>:<date>` without the date; other keys as they are. */
function seriesKey(key: string): string {
  return key.startsWith("event:") ? key.replace(/:\d{4}-\d{2}-\d{2}$/, "") : key;
}

export function sortClasses(classes: PacketClass[]): PacketClass[] {
  return [...classes].sort((a, b) => (a.start ?? "99").localeCompare(b.start ?? "99") || a.title.localeCompare(b.title));
}

export function manualClass(n = Date.now()): PacketClass {
  return { key: `manual:${n.toString(36)}`, courseId: null, lessonId: null, start: null, end: null, title: "", location: "", instructions: "", include: true };
}

/** Courses of the included classes, in order, for the class-list options. */
export function packetCourses(content: PacketContent): string[] {
  return [...new Set(content.classes.filter((c) => c.include && c.courseId).map((c) => c.courseId!))];
}

/** Why the packet is not ready to print, if anything is missing. */
export function packetWarnings(content: PacketContent, info: InfoSection[]): string[] {
  const out: string[] = [];
  const included = content.classes.filter((c) => c.include);
  if (!included.length) out.push("No classes are included.");
  const bare = included.filter((c) => !c.instructions.trim() && !c.lessonId);
  if (bare.length) out.push(`${bare.length === 1 ? "One class has" : `${bare.length} classes have`} neither instructions nor a lesson plan.`);
  const empty = content.infoKeys.filter((k) => !info.find((s) => s.key === k)?.text.trim());
  if (empty.length) out.push(`${empty.length === 1 ? "One school information section is" : `${empty.length} school information sections are`} ticked but empty; empty sections are left out.`);
  return out;
}

const time = (c: PacketClass) => (c.start ? (c.end ? `${c.start}–${c.end}` : c.start) : "");

const PASSWORDY = /\b(password|passcode|passwd|pwd|pin)\s*[:=]/i;
/** Text that looks like it holds a password: such text should never be printed for a substitute. */
export function looksLikePassword(text: string): boolean {
  return PASSWORDY.test(text);
}

export interface PacketContext {
  info: InfoSection[];
  lessons: Lesson[];
  courses: Course[];
  resources: Resource[];
  locale?: string;
}

/**
 * The packet as a document. Student names it might contain are hidden in Rust at export;
 * the class lists the options ask for are appended there too.
 */
export function packetDocument(packet: Pick<Packet, "title" | "date" | "content">, ctx: PacketContext, paper: Paper): ExportDocument {
  const c = packet.content;
  const included = sortClasses(c.classes.filter((x) => x.include));
  const blocks: Block[] = [];
  const lessonOf = (x: PacketClass) => (x.lessonId ? ctx.lessons.find((l) => l.id === x.lessonId) : undefined);

  if (c.message.trim()) {
    blocks.push({ type: "heading", level: 1, text: "A note from the teacher" }, ...textBlocks(c.message));
  }
  if (included.length) {
    blocks.push({ type: "heading", level: 1, text: "The day at a glance" });
    blocks.push({
      type: "table",
      header: ["Time", "Class", "Room", "Lesson"],
      rows: included.map((x) => [time(x), x.title, x.location, lessonOf(x)?.title || ""]),
      widths: [1.2, 2.6, 1.2, 2.6],
    });
  }
  if (c.alsoToday.trim()) blocks.push({ type: "heading", level: 1, text: "Also today" }, ...textBlocks(c.alsoToday));

  for (const x of included) {
    blocks.push({ type: "heading", level: 1, text: [time(x), x.title].filter(Boolean).join(" · ") });
    const lesson = lessonOf(x);
    const facts = [x.location && `Room: ${x.location}`, lesson && `Lesson: ${lesson.title || "Untitled lesson"}`].filter(Boolean).join("   ");
    if (facts) blocks.push({ type: "paragraph", runs: [{ text: facts, italic: true }] });
    if (x.instructions.trim()) blocks.push({ type: "heading", level: 2, text: "Instructions" }, ...textBlocks(x.instructions));
    if (lesson && c.fullLessons) {
      const doc = lessonDocument(lesson, { course: ctx.courses.find((k) => k.id === lesson.courseId), resources: ctx.resources, locale: ctx.locale }, {
        ...DEFAULT_LESSON_EXPORT,
        // The after-class reflection is the teacher's own and stays out.
        sections: DEFAULT_LESSON_EXPORT.sections.filter((s) => s !== "reflection"),
        paper,
      });
      blocks.push(...doc.blocks.map((b): Block => (b.type === "heading" ? { ...b, level: 2 } : b)));
    }
  }

  if (c.spareTime.trim()) blocks.push({ type: "heading", level: 1, text: "If there is time left" }, ...textBlocks(c.spareTime));

  const info = INFO_SECTIONS
    .filter((s) => c.infoKeys.includes(s.key))
    .map((s) => ({ ...s, text: ctx.info.find((i) => i.key === s.key)?.text.trim() ?? "" }))
    .filter((s) => s.text);
  if (info.length) {
    blocks.push({ type: "heading", level: 1, text: "School information" });
    for (const s of info) blocks.push({ type: "heading", level: 2, text: s.title }, ...textBlocks(s.text));
  }

  blocks.push(
    { type: "heading", level: 1, text: "Notes for the teacher" },
    { type: "paragraph", runs: [{ text: "How did the day go? What was covered, who was absent, anything I should know.", italic: true }] },
    { type: "lines", count: 10 },
  );

  const day = new Date(`${packet.date}T12:00:00`).toLocaleDateString(ctx.locale, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  return {
    title: packet.title.trim() || "Substitute plan",
    subtitle: day,
    meta: [["Classes", String(included.length)]],
    blocks,
    paper,
  };
}

export function infoTitle(key: InfoKey): string {
  return INFO_SECTIONS.find((s) => s.key === key)?.title ?? key;
}
