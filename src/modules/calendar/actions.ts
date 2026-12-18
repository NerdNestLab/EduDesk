import { useWorkspace } from "@/core/data/store";
import { moveToTrash } from "@/core/data/trash";
import type { CalendarEvent, ID, Lesson } from "@/core/data/types";
import { showToast } from "@/shell/Toasts";
import { lessonDateFor, lessonDay, lessonTime } from "@/core/calendar/agenda";
import { occurrencesOf } from "@/core/calendar/recurrence";
import { changeOccurrence, removeOccurrence, type EventPatch, type Scope } from "@/core/calendar/series";

/** Exceptions (moved occurrences) that belong to a series. */
export function exceptionsOf(seriesId: ID): CalendarEvent[] {
  return useWorkspace.getState().events.filter((e) => e.seriesId === seriesId);
}

/** The series an occurrence belongs to (itself unless it is a moved occurrence). */
export function seriesOf(e: CalendarEvent): CalendarEvent {
  if (!e.seriesId) return e;
  return useWorkspace.getState().events.find((x) => x.id === e.seriesId) ?? e;
}

/** Lessons taught in the occurrence of `event` on `date` (same course, starting within its times). */
function lessonsIn(event: CalendarEvent, date: string): Lesson[] {
  const { startTime: start, endTime: end } = event; // an occurrence has its series' times
  if (!event.courseId || !start || !end) return [];
  return useWorkspace.getState().lessons.filter((l) => {
    if (l.courseId !== event.courseId || lessonDay(l) !== date) return false;
    const t = lessonTime(l)!;
    return start <= t && t < end;
  });
}

/** Save a change to the occurrence of `event` on `date`, with Undo. Lessons taught in a moved occurrence move with it. */
export function applyChange(event: CalendarEvent, date: string, scope: Scope, patch: EventPatch, message = "Event updated.") {
  const ws = useWorkspace.getState();
  const before = ws.events.filter((e) => e.id === event.id || e.seriesId === event.id);
  const movedLessons = scope === "this" || !event.rrule ? lessonsIn(event, event.rrule ? date : event.startDate) : [];
  const { save, trash } = changeOccurrence(event, date, scope, patch, exceptionsOf(event.id));
  ws.saveEvents(save);
  for (const t of trash) void moveToTrash("event", t.id, { silent: true });
  const newDay = patch.startDate ?? (event.rrule ? date : event.startDate);
  const newStart = patch.startTime === undefined ? event.startTime : patch.startTime;
  const lessonDates = new Map(movedLessons.map((l) => [l.id, l.date]));
  if (newStart) {
    for (const l of movedLessons) ws.updateLesson(l.id, { date: lessonDateFor(newDay, newStart) });
  }
  const created = save.filter((s) => !before.some((b) => b.id === s.id));
  showToast({
    message: newStart && movedLessons.length ? `${message} Its lesson moved along.` : message,
    action: {
      label: "Undo",
      run: () => {
        const now = useWorkspace.getState();
        now.saveEvents(before);
        for (const c of created) void moveToTrash("event", c.id, { silent: true });
        for (const [id, d] of lessonDates) now.updateLesson(id, { date: d });
      },
    },
  });
}

/** Remove the occurrence on `date`, later ones, or the whole series. */
export async function removeEvent(event: CalendarEvent, date: string, scope: Scope) {
  const ws = useWorkspace.getState();
  const r = removeOccurrence(event, date, scope, exceptionsOf(event.id));
  if (r.trashSeries) { await moveToTrash("event", event.id); return; }
  if (r.save.length) {
    const before = ws.events.filter((e) => r.save.some((s) => s.id === e.id));
    ws.saveEvents(r.save);
    for (const t of r.trash) await moveToTrash("event", t.id, { silent: true });
    showToast({ message: scope === "this" ? "Occurrence removed." : "Later occurrences removed.", action: { label: "Undo", run: () => ws.saveEvents(before) } });
    return;
  }
  for (const t of r.trash) await moveToTrash("event", t.id);
}

/**
 * Schedule a lesson on `date`. With no time given, it takes the start of that day's class of the
 * same course (so it shows on the class), else 09:00.
 */
export function scheduleLesson(lessonId: ID, date: string, time?: string) {
  const ws = useWorkspace.getState();
  const lesson = ws.lessons.find((l) => l.id === lessonId);
  if (!lesson) return;
  const classes = ws.events
    .filter((e) => e.courseId === lesson.courseId && (e.kind === "class" || e.kind === "lab" || e.kind === "journal-club"))
    .flatMap((e) => occurrencesOf(e, date, date, ws.holidays))
    .filter((o) => o.start && o.end && o.date === date)
    .sort((a, b) => a.start!.localeCompare(b.start!));
  // Dropped inside one of the course's classes: the lesson starts with the class.
  const inside = time ? classes.find((o) => o.start! <= time && time < o.end!) : classes[0];
  const at = inside?.start ?? time ?? "09:00";
  const previous = lesson.date;
  ws.updateLesson(lessonId, { date: lessonDateFor(date, at) });
  showToast({
    message: `“${lesson.title || "Untitled lesson"}” scheduled.`,
    action: { label: "Undo", run: () => useWorkspace.getState().updateLesson(lessonId, { date: previous }) },
  });
}

export function unscheduleLesson(lessonId: ID) {
  const ws = useWorkspace.getState();
  const lesson = ws.lessons.find((l) => l.id === lessonId);
  if (!lesson?.date) return;
  const previous = lesson.date;
  ws.updateLesson(lessonId, { date: null });
  showToast({
    message: `“${lesson.title || "Untitled lesson"}” is no longer scheduled.`,
    action: { label: "Undo", run: () => useWorkspace.getState().updateLesson(lessonId, { date: previous }) },
  });
}
