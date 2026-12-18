const DAY = 86_400_000;

export function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/**
 * A date or date-time. A bare date ("2026-12-18") is that day in local time; `new Date()` alone
 * would read it as midnight UTC, which west of Greenwich is still the day before.
 */
export function parseIso(iso: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00`) : new Date(iso);
}

/** Whole calendar days from today to `iso` (negative = past). */
export function daysFromToday(iso: string): number {
  return Math.round((startOfDay(parseIso(iso)).getTime() - startOfDay(new Date()).getTime()) / DAY);
}

export function relativeDay(iso: string): string {
  const d = daysFromToday(iso);
  if (d === 0) return "Today";
  if (d === 1) return "Tomorrow";
  if (d === -1) return "Yesterday";
  if (d > 1 && d < 7) return parseIso(iso).toLocaleDateString(undefined, { weekday: "long" });
  return parseIso(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return relativeDay(iso);
}

export function formatDate(iso: string | null, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }): string {
  if (!iso) return "Unscheduled";
  return parseIso(iso).toLocaleDateString(undefined, opts);
}

export function minutesBetween(start: string, end: string): number {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  return (eh! * 60 + em!) - (sh! * 60 + sm!);
}

export function formatClock(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const d = new Date();
  d.setHours(h!, m!, 0, 0);
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function isoWeekday(d = new Date()): number {
  return ((d.getDay() + 6) % 7) + 1;
}
