import type { CalendarEvent, Holiday, ID, Lesson } from "@/core/data/types";
import { localDay, localTime, minutesOf, timeOf } from "./dates";
import { occurrencesIn, type Occurrence } from "./recurrence";

/**
 * What happens on each day: event occurrences plus lessons that have a date. A lesson whose start
 * falls inside a class of the same course is shown on that class ("the lesson for this class")
 * instead of as a separate item, which is what dragging a lesson onto a class does.
 */
export interface AgendaItem {
  key: string;
  date: string;
  endDate: string;
  /** null = all day. */
  start: string | null;
  end: string | null;
  title: string;
  courseId: ID | null;
  location: string;
  occurrence?: Occurrence;
  /** The lesson taught in this slot, or the lesson itself for a lesson-only item. */
  lesson?: Lesson;
}

const TEACHING = new Set(["class", "lab", "journal-club"]);

export function lessonDay(l: Lesson): string | null {
  return l.date ? localDay(new Date(l.date)) : null;
}

export function lessonTime(l: Lesson): string | null {
  return l.date ? localTime(new Date(l.date)) : null;
}

export interface AgendaInput { events: CalendarEvent[]; holidays: Holiday[]; lessons: Lesson[] }

export function agenda({ events, holidays, lessons }: AgendaInput, from: string, to: string): AgendaItem[] {
  const items: AgendaItem[] = occurrencesIn(events, from, to, holidays).map((o) => ({
    key: o.key, date: o.date, endDate: o.endDate, start: o.start, end: o.end, title: o.event.title,
    courseId: o.event.courseId, location: o.event.location, occurrence: o,
  }));
  for (const l of lessons) {
    const day = lessonDay(l);
    if (!day || day < from || day > to) continue;
    const t = lessonTime(l)!;
    const slot = items.find((i) =>
      i.occurrence && !i.lesson && i.date === day && i.start !== null && i.end !== null
      && i.courseId === l.courseId && TEACHING.has(i.occurrence.event.kind) && i.start <= t && t < i.end);
    if (slot) { slot.lesson = l; continue; }
    const endMin = minutesOf(t) + Math.max(5, l.durationMinutes);
    items.push({
      key: `lesson:${l.id}`, date: day, endDate: day, start: t, end: timeOf(Math.min(endMin, 24 * 60 - 1)),
      title: l.title || "Untitled lesson", courseId: l.courseId, location: "", lesson: l,
    });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? "").localeCompare(b.start ?? "") || a.title.localeCompare(b.title));
}

/** Items that touch `day` (multi-day items included). */
export function itemsOn(items: AgendaItem[], day: string): AgendaItem[] {
  return items.filter((i) => i.date <= day && day <= i.endDate);
}

/** A lesson date (ISO instant) for a local day and time. */
export function lessonDateFor(day: string, time: string): string {
  return new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), +time.slice(0, 2), +time.slice(3, 5)).toISOString();
}

export function isTeaching(kind: string): boolean {
  return TEACHING.has(kind);
}

