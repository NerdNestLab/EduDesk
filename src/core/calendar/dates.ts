/**
 * Calendar dates are plain `YYYY-MM-DD` strings and times `HH:MM` (local wall time), so a class
 * at 09:00 stays at 09:00 across daylight-saving changes. Arithmetic runs on UTC day numbers.
 */

const DAY_MS = 86_400_000;

export function dayNum(day: string): number {
  return Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / DAY_MS;
}

export function dayStr(n: number): string {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  return dayStr(dayNum(day) + n);
}

export function daysBetween(from: string, to: string): number {
  return dayNum(to) - dayNum(from);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function weekdayOf(day: string): number {
  return ((new Date(dayNum(day) * DAY_MS).getUTCDay() + 6) % 7) + 1;
}

/** The Monday of the week containing `day`. */
export function startOfWeek(day: string): string {
  return addDays(day, 1 - weekdayOf(day));
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function ymd(year: number, month: number, date: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
}

/** Add whole months, keeping the day of the month (clamped to the month's length). */
export function addMonths(day: string, n: number): string {
  const y = +day.slice(0, 4), m = +day.slice(5, 7) - 1 + n;
  const year = y + Math.floor(m / 12), month = ((m % 12) + 12) % 12 + 1;
  return ymd(year, month, Math.min(+day.slice(8, 10), daysInMonth(year, month)));
}

export function localDay(d: Date = new Date()): string {
  return ymd(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export function localTime(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** The instant of a local wall-clock day and time. */
export function fromLocal(day: string, time = "00:00"): Date {
  return new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), +time.slice(0, 2), +time.slice(3, 5));
}

export function minutesOf(time: string): number {
  return +time.slice(0, 2) * 60 + +time.slice(3, 5);
}

export function timeOf(minutes: number): string {
  const m = Math.max(0, Math.min(24 * 60 - 1, Math.round(minutes)));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function isDay(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && dayStr(dayNum(s)) === s;
}

export function isTime(s: unknown): s is string {
  return typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

export function formatDay(day: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }): string {
  return fromLocal(day).toLocaleDateString(undefined, opts);
}
