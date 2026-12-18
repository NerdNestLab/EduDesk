import { newId } from "@/core/data/ids";
import type { CalendarEvent } from "@/core/data/types";
import { addDays, daysBetween } from "./dates";
import { formatRule, parseRule, ruleDates } from "./recurrence";

/**
 * Changing one occurrence of a repeating event, the way calendar apps do it:
 *  - "this"      only this date: the series skips the date and a separate event (an exception
 *                tied to the series) takes its place;
 *  - "following" this and later dates: the series ends the day before and a new series starts;
 *  - "all"       the whole series.
 * Every function is pure: it returns the events to save, nothing is changed in place.
 */
export type Scope = "this" | "following" | "all";

/** Fields a change can touch. Dates and times of the occurrence (not the series start) are given for "this". */
export type EventPatch = Partial<Pick<CalendarEvent,
  "title" | "kind" | "courseId" | "location" | "notes" | "startDate" | "endDate" | "startTime" | "endTime" | "rrule" | "skipHolidays">>;

export interface SeriesChange {
  save: CalendarEvent[];
  /** Events to move to the Trash (moved occurrences on dates the change removes). */
  trash: CalendarEvent[];
}

const withExdate = (e: CalendarEvent, day: string): CalendarEvent => ({ ...e, exdates: [...new Set([...e.exdates, day])].sort() });

/** The series ends before `day`: UNTIL = the day before (a COUNT is turned into the matching UNTIL). */
export function endBefore(series: CalendarEvent, day: string): CalendarEvent {
  const parsed = series.rrule ? parseRule(series.rrule).rule : null;
  if (!parsed) return series;
  const { count: _count, ...rest } = parsed;
  void _count;
  return { ...series, rrule: formatRule({ ...rest, until: addDays(day, -1) }), exdates: series.exdates.filter((d) => d < day) };
}

/** Shift a series by `delta` days: start, exception dates, end date, and weekly weekdays move together. */
function shiftSeries(e: CalendarEvent, delta: number): CalendarEvent {
  if (!delta) return e;
  const parsed = e.rrule ? parseRule(e.rrule).rule : null;
  let rrule = e.rrule;
  if (parsed) {
    const r = { ...parsed };
    if (r.until) r.until = addDays(r.until, delta);
    if (r.byDay?.length && r.freq === "WEEKLY") r.byDay = r.byDay.map((d) => ({ weekday: ((d.weekday - 1 + delta) % 7 + 7) % 7 + 1 }));
    if (r.byMonthDay?.length) r.byMonthDay = undefined; // falls back to the (shifted) start's day of month
    rrule = formatRule(r);
  }
  return {
    ...e, rrule,
    startDate: addDays(e.startDate, delta), endDate: addDays(e.endDate, delta),
    exdates: e.exdates.map((d) => addDays(d, delta)),
  };
}

/**
 * Apply `patch` to the occurrence of `event` on `date` (`event` is the series, or a single event,
 * or an exception row; `exceptions` are the rows tied to the series).
 */
export function changeOccurrence(
  event: CalendarEvent, date: string, scope: Scope, patch: EventPatch, exceptions: CalendarEvent[] = [],
): SeriesChange {
  // A single event or an already-moved occurrence: just update it.
  if (!event.rrule || event.seriesId) return { save: [{ ...event, ...patch }], trash: [] };

  const startDate = patch.startDate ?? date;
  const span = daysBetween(event.startDate, event.endDate);
  const occurrence = { ...event, ...patch, startDate, endDate: patch.endDate ?? addDays(startDate, span) };

  if (scope === "this") {
    const exception: CalendarEvent = {
      ...occurrence, id: newId("ev"), rrule: null, exdates: [], seriesId: event.id, recurrenceDate: date, icsUid: null,
    };
    return { save: [withExdate(event, date), exception], trash: [] };
  }

  if (scope === "all" || date <= event.startDate) {
    // Moving one occurrence by N days moves the whole series by N days.
    const delta = patch.startDate ? daysBetween(date, patch.startDate) : 0;
    const { startDate: _s, endDate: _e, ...rest } = patch;
    void _s; void _e;
    const shifted = shiftSeries({ ...event, ...rest }, delta);
    const moved = exceptions.map((x) => ({ ...x, recurrenceDate: x.recurrenceDate ? addDays(x.recurrenceDate, delta) : x.recurrenceDate }));
    return { save: [shifted, ...(delta ? moved : [])], trash: [] };
  }

  // "following": the old series stops before `date`, a new one carries on from the (possibly moved) date.
  const before = endBefore(event, date);
  const parsed = parseRule(event.rrule).rule!;
  const rest = { ...parsed };
  if (rest.count) {
    const used = ruleDates(parsed, event.startDate, addDays(date, -1)).length;
    rest.count = Math.max(1, parsed.count! - used);
  }
  const delta = daysBetween(date, startDate);
  const nextRule = patch.rrule !== undefined ? patch.rrule : formatRule(rest);
  const fresh = shiftSeries({
    ...event, ...patch, id: newId("ev"), startDate: date, endDate: addDays(date, span), rrule: nextRule,
    exdates: event.exdates.filter((d) => d >= date), icsUid: null, seriesId: null, recurrenceDate: null,
  }, delta);
  if (patch.startTime !== undefined) fresh.startTime = patch.startTime;
  if (patch.endTime !== undefined) fresh.endTime = patch.endTime;
  const later = exceptions.filter((x) => x.recurrenceDate && x.recurrenceDate >= date);
  return {
    save: [before, fresh, ...later.map((x) => ({ ...x, seriesId: fresh.id, recurrenceDate: addDays(x.recurrenceDate!, delta) }))],
    trash: [],
  };
}

/** Remove the occurrence on `date` (scope "this"), it and later ones, or the whole series. */
export function removeOccurrence(event: CalendarEvent, date: string, scope: Scope, exceptions: CalendarEvent[] = []): SeriesChange & { trashSeries: boolean } {
  if (!event.rrule || event.seriesId) return { save: [], trash: [event], trashSeries: false };
  if (scope === "all" || (scope === "following" && date <= event.startDate)) return { save: [], trash: [], trashSeries: true };
  if (scope === "this") return { save: [withExdate(event, date)], trash: [], trashSeries: false };
  return {
    save: [endBefore(event, date)],
    trash: exceptions.filter((x) => x.recurrenceDate && x.recurrenceDate >= date),
    trashSeries: false,
  };
}

/** Weekly rule on the given weekdays (1 = Mon … 7 = Sun) until `until`, or for `count` times. */
export function weeklyRule(weekdays: number[], end: { until?: string; count?: number }, interval = 1): string {
  return formatRule({
    freq: "WEEKLY", interval,
    byDay: [...new Set(weekdays)].sort().map((weekday) => ({ weekday })),
    ...(end.count ? { count: end.count } : end.until ? { until: end.until } : {}),
  });
}


