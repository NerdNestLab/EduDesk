import type { CalendarEvent, Holiday } from "@/core/data/types";
import { addDays, addMonths, daysBetween, daysInMonth, formatDay, weekdayOf, ymd } from "./dates";

/**
 * The part of RFC 5545 recurrence rules EduDesk understands: DAILY / WEEKLY / MONTHLY / YEARLY,
 * INTERVAL, COUNT, UNTIL, BYDAY (with an ordinal for monthly rules) and BYMONTHDAY. That covers
 * school timetables and what Google Calendar, Outlook and Apple Calendar normally write.
 */

export type Freq = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export interface ByDay { weekday: number; nth?: number }
export interface Rule {
  freq: Freq;
  interval: number;
  count?: number;
  /** Last possible date, `YYYY-MM-DD` (inclusive). */
  until?: string;
  byDay?: ByDay[];
  byMonthDay?: number[];
}

const WD = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const WD_LABEL = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export interface ParsedRule { rule: Rule | null; unsupported: string[] }

/** Parse an RRULE value. Parts it cannot honour are listed in `unsupported` (rule is null if FREQ is). */
export function parseRule(value: string): ParsedRule {
  const unsupported: string[] = [];
  const parts = new Map<string, string>();
  for (const p of value.replace(/^RRULE:/i, "").split(";")) {
    const [k, v] = p.split("=");
    if (k && v !== undefined) parts.set(k.trim().toUpperCase(), v.trim().toUpperCase());
  }
  const freq = parts.get("FREQ");
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") {
    return { rule: null, unsupported: [`FREQ=${freq ?? "?"}`] };
  }
  const rule: Rule = { freq, interval: 1 };
  for (const [k, v] of parts) {
    switch (k) {
      case "FREQ": break;
      case "INTERVAL": { const n = parseInt(v, 10); if (n >= 1 && n <= 1000) rule.interval = n; else unsupported.push(`${k}=${v}`); break; }
      case "COUNT": { const n = parseInt(v, 10); if (n >= 1) rule.count = Math.min(n, 5000); else unsupported.push(`${k}=${v}`); break; }
      case "UNTIL": {
        const m = /^(\d{4})(\d{2})(\d{2})/.exec(v);
        if (m) rule.until = `${m[1]}-${m[2]}-${m[3]}`; else unsupported.push(`${k}=${v}`);
        break;
      }
      case "BYDAY": {
        const days: ByDay[] = [];
        for (const d of v.split(",")) {
          const m = /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(d);
          if (!m) { unsupported.push(`BYDAY=${d}`); continue; }
          const nth = m[1] ? parseInt(m[1], 10) : undefined;
          if (nth !== undefined && (freq !== "MONTHLY" || nth === 0 || Math.abs(nth) > 5)) { unsupported.push(`BYDAY=${d}`); continue; }
          days.push({ weekday: WD.indexOf(m[2]!) + 1, ...(nth !== undefined ? { nth } : {}) });
        }
        if (days.length) rule.byDay = days;
        break;
      }
      case "BYMONTHDAY": {
        const nums = v.split(",").map((x) => parseInt(x, 10)).filter((n) => n !== 0 && Math.abs(n) <= 31);
        if (nums.length && freq === "MONTHLY") rule.byMonthDay = nums; else unsupported.push(`${k}=${v}`);
        break;
      }
      case "WKST": break; // weeks start on Monday here, which is the RFC default
      default: unsupported.push(`${k}=${v}`);
    }
  }
  return { rule, unsupported };
}

export function formatRule(r: Rule): string {
  const parts = [`FREQ=${r.freq}`];
  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);
  if (r.byDay?.length) parts.push(`BYDAY=${r.byDay.map((d) => `${d.nth ?? ""}${WD[d.weekday - 1]}`).join(",")}`);
  if (r.byMonthDay?.length) parts.push(`BYMONTHDAY=${r.byMonthDay.join(",")}`);
  if (r.count) parts.push(`COUNT=${r.count}`);
  else if (r.until) parts.push(`UNTIL=${r.until.replaceAll("-", "")}`);
  return parts.join(";");
}

/** Whether two RRULE values produce the same dates for a series starting on `start` (spelling aside). */
export function sameRule(a: string | null, b: string | null, start: string): boolean {
  if (!a || !b) return !a && !b;
  const norm = (v: string) => {
    const { rule, unsupported } = parseRule(v);
    if (!rule || unsupported.length) return v.toUpperCase();
    const r = { ...rule };
    if (r.freq === "WEEKLY" && !r.byDay?.length) r.byDay = [{ weekday: weekdayOf(start) }];
    if (r.freq === "MONTHLY" && !r.byDay?.length && !r.byMonthDay?.length) r.byMonthDay = [+start.slice(8, 10)];
    if (r.byDay) r.byDay = [...r.byDay].sort((x, y) => x.weekday - y.weekday || (x.nth ?? 0) - (y.nth ?? 0));
    return formatRule(r);
  };
  return norm(a) === norm(b);
}

const ORD = (n: number) => (n === -1 ? "last" : n === -2 ? "second-to-last" : ["", "1st", "2nd", "3rd", "4th", "5th"][n] ?? `${n}th`);

/** "Weekly on Mon, Wed until Dec 18", "Every 2 weeks on Fri, 10 times", "Monthly on the 1st Tue". */
export function describeRule(r: Rule, startDate: string): string {
  const every = (unit: string) => (r.interval > 1 ? `Every ${r.interval} ${unit}s` : { day: "Daily", week: "Weekly", month: "Monthly", year: "Yearly" }[unit]!);
  let text: string;
  switch (r.freq) {
    case "DAILY": text = every("day"); break;
    case "WEEKLY": {
      const days = (r.byDay?.length ? r.byDay.map((d) => d.weekday) : [weekdayOf(startDate)]).sort();
      text = `${every("week")} on ${days.map((d) => WD_LABEL[d - 1]).join(", ")}`;
      break;
    }
    case "MONTHLY":
      if (r.byDay?.length) text = `${every("month")} on the ${r.byDay.map((d) => `${d.nth ? `${ORD(d.nth)} ` : "every "}${WD_LABEL[d.weekday - 1]}`).join(", ")}`;
      else text = `${every("month")} on day ${(r.byMonthDay ?? [+startDate.slice(8)]).map((d) => (d < 0 ? ORD(d) : d)).join(", ")}`;
      break;
    case "YEARLY": text = `${every("year")} on ${formatDay(startDate, { month: "short", day: "numeric" })}`; break;
  }
  if (r.count) text += `, ${r.count} times`;
  else if (r.until) text += ` until ${formatDay(r.until, { month: "short", day: "numeric", year: "numeric" })}`;
  return text;
}

/**
 * Dates the rule produces from `start` (inclusive) up to `last` (inclusive), in order, honouring
 * COUNT and UNTIL. COUNT counts every generated date, including ones later skipped (EXDATE / holidays).
 */
export function ruleDates(r: Rule, start: string, last: string): string[] {
  const out: string[] = [];
  const end = r.until && r.until < last ? r.until : last;
  const limit = r.count ?? Infinity;
  let produced = 0;
  const push = (d: string): boolean => {
    if (d < start) return true;
    if (d > end || produced >= limit) return false;
    produced += 1;
    out.push(d);
    return true;
  };
  // Hard stop against runaway rules: about 30 years of daily events.
  const MAX_STEPS = 11_000;

  if (r.freq === "DAILY") {
    for (let i = 0, d = start; i < MAX_STEPS; i += 1, d = addDays(start, i * r.interval)) {
      if (!push(d)) break;
    }
  } else if (r.freq === "WEEKLY") {
    const weekdays = [...new Set(r.byDay?.length ? r.byDay.map((d) => d.weekday) : [weekdayOf(start)])].sort();
    const week0 = addDays(start, 1 - weekdayOf(start));
    outer: for (let w = 0; w < MAX_STEPS; w += 1) {
      const monday = addDays(week0, w * 7 * r.interval);
      if (monday > end) break;
      for (const wd of weekdays) if (!push(addDays(monday, wd - 1))) break outer;
    }
  } else if (r.freq === "MONTHLY") {
    const y0 = +start.slice(0, 4), m0 = +start.slice(5, 7);
    outer: for (let k = 0; k < MAX_STEPS / 4; k += 1) {
      const mi = m0 - 1 + k * r.interval;
      const year = y0 + Math.floor(mi / 12), month = (mi % 12) + 1;
      if (ymd(year, month, 1) > end) break;
      const n = daysInMonth(year, month);
      const days = new Set<number>();
      if (r.byDay?.length) {
        for (const bd of r.byDay) {
          const firstWd = weekdayOf(ymd(year, month, 1));
          const first = 1 + ((bd.weekday - firstWd + 7) % 7);
          const all = Array.from({ length: 6 }, (_, i) => first + i * 7).filter((d) => d <= n);
          if (bd.nth === undefined) all.forEach((d) => days.add(d));
          else { const d = bd.nth > 0 ? all[bd.nth - 1] : all[all.length + bd.nth]; if (d) days.add(d); }
        }
      } else {
        for (const md of r.byMonthDay ?? [+start.slice(8, 10)]) {
          const d = md > 0 ? md : n + 1 + md;
          if (d >= 1 && d <= n) days.add(d); // e.g. the 31st is skipped in shorter months, as RFC 5545 says
        }
      }
      for (const d of [...days].sort((a, b) => a - b)) if (!push(ymd(year, month, d))) break outer;
    }
  } else {
    const month = +start.slice(5, 7), date = +start.slice(8, 10);
    for (let k = 0; k < 500; k += 1) {
      const year = +start.slice(0, 4) + k * r.interval;
      if (ymd(year, month, 1) > end) break;
      if (date > daysInMonth(year, month)) continue; // Feb 29 only in leap years
      if (!push(ymd(year, month, date))) break;
    }
  }
  return out;
}

export interface Occurrence {
  /** `<event id>:<date>`: stable per occurrence. */
  key: string;
  event: CalendarEvent;
  date: string;
  endDate: string;
  start: string | null;
  end: string | null;
  /** True when this occurrence comes from a repeating series (moving it creates an exception). */
  repeating: boolean;
}

function inHoliday(day: string, holidays: Holiday[]): boolean {
  return holidays.some((h) => h.startDate <= day && day <= h.endDate);
}

/** The holiday covering `day`, if any. */
export function holidayOn(day: string, holidays: Holiday[]): Holiday | undefined {
  return holidays.find((h) => h.startDate <= day && day <= h.endDate);
}

/** Occurrences of one event that overlap `from` … `to` (inclusive). */
export function occurrencesOf(e: CalendarEvent, from: string, to: string, holidays: Holiday[] = []): Occurrence[] {
  const span = Math.max(0, daysBetween(e.startDate, e.endDate));
  const make = (date: string, repeating: boolean): Occurrence => ({
    key: `${e.id}:${date}`, event: e, date, endDate: addDays(date, span), start: e.startTime, end: e.endTime, repeating,
  });
  const rule = e.rrule ? parseRule(e.rrule).rule : null;
  if (!rule) {
    return e.startDate <= to && addDays(e.startDate, span) >= from ? [make(e.startDate, false)] : [];
  }
  const ex = new Set(e.exdates);
  // Start early enough to catch multi-day occurrences that began before `from`.
  return ruleDates(rule, e.startDate, to)
    .filter((d) => addDays(d, span) >= from && !ex.has(d) && !(e.skipHolidays && inHoliday(d, holidays)))
    .map((d) => make(d, true));
}

/** All occurrences in the range, sorted by date, then all-day first, then start time. */
export function occurrencesIn(events: CalendarEvent[], from: string, to: string, holidays: Holiday[] = []): Occurrence[] {
  return events
    .flatMap((e) => occurrencesOf(e, from, to, holidays))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? "").localeCompare(b.start ?? "") || a.event.title.localeCompare(b.event.title));
}

/** The date the series would next produce after its last generated date (for "ends" hints). */
export function lastDateOf(r: Rule, start: string): string | null {
  if (r.until) return r.until;
  if (!r.count) return null;
  const all = ruleDates(r, start, addMonths(start, 12 * 30));
  return all[all.length - 1] ?? null;
}

