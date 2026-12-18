import { newId } from "@/core/data/ids";
import type { CalendarEvent, Course, Deadline, DeadlineKind, EventKind, Holiday, HolidayKind, ID, Lesson } from "@/core/data/types";
import { addDays, fromLocal, isDay, isTime, localDay, localTime, minutesOf, timeOf } from "./dates";
import { parseRule } from "./recurrence";

/**
 * iCalendar (RFC 5545) export and import. Exported files open in Google Calendar, Outlook and
 * Apple Calendar; `X-EDUDESK-*` properties let EduDesk read its own files back without loss.
 * Class times are written as floating local times (no time zone), which is how a timetable
 * behaves: 09:00 stays 09:00 wherever the calendar is opened.
 */

const UID_SUFFIX = "@edudesk";
const EVENT_KINDS: EventKind[] = ["class", "lab", "office-hours", "meeting", "journal-club", "exam", "other"];
const HOLIDAY_KINDS: HolidayKind[] = ["holiday", "break", "no-classes"];
const DEADLINE_KINDS: DeadlineKind[] = ["exam", "assignment", "grading", "presentation", "other"];

/* ───────────────────────────── writing ───────────────────────────── */

export function escapeText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Fold a content line at 75 octets (never inside a UTF-8 character), continuation lines start with a space. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = "", size = 0, max = 75;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > max) { out.push(cur); cur = ""; size = 0; max = 74; }
    cur += ch;
    size += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

const compactDay = (day: string) => day.replaceAll("-", "");
const compactTime = (t: string) => `${t.replace(":", "")}00`;
const floating = (day: string, time: string) => `${compactDay(day)}T${compactTime(time)}`;
function utcStamp(d: Date): string {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

export interface ExportInput {
  events: CalendarEvent[];
  holidays: Holiday[];
  deadlines: Deadline[];
  lessons: Lesson[];
  courses: Course[];
}

export function uidOf(id: ID, icsUid?: string | null): string {
  return icsUid ?? `${id}${UID_SUFFIX}`;
}

/** The whole input as one VCALENDAR document (CRLF line endings, folded lines). */
export function toICS(input: ExportInput, now = new Date()): string {
  const lines: string[] = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//EduDesk//EduDesk Calendar//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:EduDesk"];
  const stamp = utcStamp(now);
  const course = (id: ID | null) => input.courses.find((c) => c.id === id);
  const vevent = (props: Array<[string, string | null | undefined]>) => {
    lines.push("BEGIN:VEVENT");
    for (const [k, v] of props) if (v !== null && v !== undefined && v !== "") lines.push(`${k}:${v}`);
    lines.push("END:VEVENT");
  };
  const dateProps = (startDate: string, endDate: string, startTime: string | null, endTime: string | null): Array<[string, string]> =>
    startTime && endTime
      ? [["DTSTART", floating(startDate, startTime)], ["DTEND", floating(endDate, endTime)]]
      : [["DTSTART;VALUE=DATE", compactDay(startDate)], ["DTEND;VALUE=DATE", compactDay(addDays(endDate, 1))]];

  const seriesUid = new Map(input.events.map((e) => [e.id, uidOf(e.id, e.icsUid)]));
  for (const e of input.events) {
    const c = course(e.courseId);
    const exception = e.seriesId && e.recurrenceDate && seriesUid.has(e.seriesId);
    const series = exception ? input.events.find((x) => x.id === e.seriesId) : undefined;
    vevent([
      ["UID", exception ? seriesUid.get(e.seriesId!)! : uidOf(e.id, e.icsUid)],
      ["DTSTAMP", stamp],
      ...dateProps(e.startDate, e.endDate, e.startTime, e.endTime),
      ...(exception
        ? [[series?.startTime ? "RECURRENCE-ID" : "RECURRENCE-ID;VALUE=DATE", series?.startTime ? floating(e.recurrenceDate!, series.startTime) : compactDay(e.recurrenceDate!)] as [string, string]]
        : []),
      ["RRULE", exception ? null : e.rrule],
      ...(!exception && e.rrule && e.exdates.length
        ? [[e.startTime ? "EXDATE" : "EXDATE;VALUE=DATE", e.exdates.map((d) => (e.startTime ? floating(d, e.startTime) : compactDay(d))).join(",")] as [string, string]]
        : []),
      ["SUMMARY", escapeText(e.title)],
      ["LOCATION", escapeText(e.location)],
      ["DESCRIPTION", escapeText(e.notes)],
      ["CATEGORIES", escapeText(c ? c.code : e.kind)],
      ["X-EDUDESK-KIND", e.kind],
      ["X-EDUDESK-COURSE", c ? escapeText(c.code) : null],
      ["X-EDUDESK-SKIP-HOLIDAYS", e.rrule ? (e.skipHolidays ? "1" : "0") : null],
    ]);
  }
  for (const h of input.holidays) {
    vevent([
      ["UID", uidOf(h.id, h.icsUid)], ["DTSTAMP", stamp],
      ...dateProps(h.startDate, h.endDate, null, null),
      ["SUMMARY", escapeText(h.title)], ["TRANSP", "TRANSPARENT"], ["CATEGORIES", "Holiday"], ["X-EDUDESK-KIND", h.kind],
    ]);
  }
  for (const d of input.deadlines) {
    const c = course(d.courseId);
    vevent([
      ["UID", uidOf(d.id)], ["DTSTAMP", stamp], ["DTSTART", utcStamp(new Date(d.due))],
      ["SUMMARY", escapeText(c ? `${c.code} · ${d.title}` : d.title)], ["TRANSP", "TRANSPARENT"], ["CATEGORIES", "Deadline"],
      ["X-EDUDESK-KIND", `deadline-${d.kind}`], ["X-EDUDESK-COURSE", c ? escapeText(c.code) : null], ["X-EDUDESK-DONE", d.done ? "1" : null],
    ]);
  }
  for (const l of input.lessons) {
    if (!l.date) continue;
    const c = course(l.courseId);
    const start = new Date(l.date);
    vevent([
      ["UID", uidOf(l.id)], ["DTSTAMP", stamp], ["DTSTART", utcStamp(start)],
      ["DTEND", utcStamp(new Date(start.getTime() + Math.max(5, l.durationMinutes) * 60_000))],
      ["SUMMARY", escapeText(c ? `${c.code} · ${l.title}` : l.title)], ["CATEGORIES", "Lesson"],
      ["X-EDUDESK-KIND", "lesson"], ["X-EDUDESK-COURSE", c ? escapeText(c.code) : null],
    ]);
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

/* ───────────────────────────── reading ───────────────────────────── */

interface Prop { name: string; params: Record<string, string>; value: string }

export function unescapeText(s: string): string {
  return s.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

function parseLine(line: string): Prop | null {
  // NAME;PARAM=a;PARAM="b:c":VALUE (colons may appear inside quoted parameter values)
  let i = 0, inQuote = false;
  for (; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    else if (ch === ":" && !inQuote) break;
  }
  if (i >= line.length) return null;
  const [name, ...params] = line.slice(0, i).split(";");
  const p: Record<string, string> = {};
  for (const kv of params) {
    const eq = kv.indexOf("=");
    if (eq > 0) p[kv.slice(0, eq).toUpperCase()] = kv.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: name!.toUpperCase(), params: p, value: line.slice(i + 1) };
}

/** A moment as local wall time. `time` is null for all-day values. */
export interface When { day: string; time: string | null }

/** Offset of `tz` from UTC at instant `ms`, in milliseconds (via Intl). */
function zoneOffset(ms: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t: string) => +(parts.find((x) => x.type === t)?.value ?? 0);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - ms;
}

export function parseWhen(value: string, params: Record<string, string>, warn: (w: string) => void): When | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  if (!isDay(day)) return null;
  if (params.VALUE === "DATE" || m[4] === undefined) return { day, time: null };
  const [y, mo, d, h, mi] = [+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!];
  if (m[7] === "Z") {
    const t = new Date(Date.UTC(y, mo, d, h, mi));
    return { day: localDay(t), time: localTime(t) };
  }
  const tz = params.TZID;
  if (tz) {
    try {
      const guess = Date.UTC(y, mo, d, h, mi);
      const t = new Date(guess - zoneOffset(guess - zoneOffset(guess, tz), tz));
      return { day: localDay(t), time: localTime(t) };
    } catch {
      warn(`Unknown time zone "${tz}": its times were kept as written.`);
    }
  }
  return { day, time: `${m[4]}:${m[5]}` };
}

/** "PT1H30M", "P1D", "P1W" → minutes. */
export function parseDuration(v: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const mins = (+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 1440 + +(m[4] ?? 0) * 60 + +(m[5] ?? 0) + Math.floor(+(m[6] ?? 0) / 60);
  return m[1] === "-" ? -mins : mins;
}

export interface ParsedEvent {
  uid: string;
  summary: string;
  description: string;
  location: string;
  start: When;
  end: When;
  rrule: string | null;
  exdates: string[];
  recurrenceId: string | null;
  cancelled: boolean;
  categories: string[];
  x: Record<string, string>;
}

export interface ParsedCalendar { events: ParsedEvent[]; warnings: string[] }

export function parseICS(text: string): ParsedCalendar {
  const warnings = new Set<string>();
  const warn = (w: string) => { warnings.add(w); };
  const raw = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  const lines: string[] = [];
  for (const l of raw) {
    if ((l.startsWith(" ") || l.startsWith("\t")) && lines.length) lines[lines.length - 1] += l.slice(1);
    else if (l.length) lines.push(l);
  }
  if (!lines.some((l) => l.toUpperCase() === "BEGIN:VCALENDAR")) {
    return { events: [], warnings: ["This file is not an iCalendar (.ics) file."] };
  }
  const events: ParsedEvent[] = [];
  let cur: Prop[] | null = null;
  let depth = 0; // nested components inside a VEVENT (VALARM) are skipped
  for (const line of lines) {
    const up = line.toUpperCase();
    if (up === "BEGIN:VEVENT") { cur = []; depth = 0; continue; }
    if (cur && up.startsWith("BEGIN:")) { depth += 1; continue; }
    if (cur && up.startsWith("END:") && depth > 0) { depth -= 1; continue; }
    if (up === "END:VEVENT" && cur) {
      const ev = buildEvent(cur, warn);
      if (ev) events.push(ev);
      cur = null;
      continue;
    }
    if (cur && depth === 0) { const p = parseLine(line); if (p) cur.push(p); }
  }
  return { events, warnings: [...warnings] };
}

function buildEvent(props: Prop[], warn: (w: string) => void): ParsedEvent | null {
  const one = (n: string) => props.find((p) => p.name === n);
  const dtstart = one("DTSTART");
  const start = dtstart ? parseWhen(dtstart.value, dtstart.params, warn) : null;
  if (!start) { warn("Some events had no readable start date and were left out."); return null; }
  let end: When | null = null;
  const dtend = one("DTEND");
  if (dtend) end = parseWhen(dtend.value, dtend.params, warn);
  if (end && start.time === null) end = { day: addDays(end.day, -1), time: null }; // DTEND of all-day events is exclusive
  if (!end) {
    const dur = one("DURATION") ? parseDuration(one("DURATION")!.value) : null;
    if (start.time === null) end = { day: dur ? addDays(start.day, Math.max(0, Math.ceil(dur / 1440) - 1)) : start.day, time: null };
    else {
      const total = minutesOf(start.time) + (dur && dur > 0 ? dur : 0);
      end = { day: addDays(start.day, Math.floor(total / 1440)), time: timeOf(total % 1440) };
    }
  }
  // Timed events need an end after the start; ending at midnight the next day means "end of day".
  if (start.time !== null && end.time !== null) {
    let { day, time } = end as { day: string; time: string };
    if (day > start.day && time === "00:00" && addDays(start.day, 1) === day) { day = start.day; time = "23:59"; }
    if (day < start.day || (day === start.day && time <= start.time)) { day = start.day; time = timeOf(Math.min(minutesOf(start.time) + 30, 1439)); }
    if (day === start.day && time <= start.time) { day = addDays(start.day, 1); time = "00:00"; }
    end = { day, time };
  }
  if (start.time === null && end.day < start.day) end = { day: start.day, time: null };
  if ((start.time === null) !== (end.time === null)) end = start.time === null ? { day: end.day, time: null } : { day: start.day, time: timeOf(minutesOf(start.time) + 60) };

  const exdates: string[] = [];
  for (const p of props.filter((x) => x.name === "EXDATE")) {
    for (const v of p.value.split(",")) { const w = parseWhen(v, p.params, warn); if (w) exdates.push(w.day); }
  }
  const rid = one("RECURRENCE-ID");
  const x: Record<string, string> = {};
  for (const p of props) if (p.name.startsWith("X-EDUDESK-")) x[p.name.slice(10)] = unescapeText(p.value);
  return {
    uid: one("UID")?.value.trim() || `${start.day}-${one("SUMMARY")?.value ?? ""}`,
    summary: unescapeText(one("SUMMARY")?.value ?? "").trim(),
    description: unescapeText(one("DESCRIPTION")?.value ?? ""),
    location: unescapeText(one("LOCATION")?.value ?? ""),
    start, end,
    rrule: one("RRULE")?.value.trim() || null,
    exdates,
    recurrenceId: rid ? parseWhen(rid.value, rid.params, warn)?.day ?? null : null,
    cancelled: one("STATUS")?.value.trim().toUpperCase() === "CANCELLED",
    categories: props.filter((p) => p.name === "CATEGORIES").flatMap((p) => p.value.split(",").map(unescapeText)),
    x,
  };
}

/* ───────────────────────────── import planning ───────────────────────────── */

export interface ImportOptions {
  /** Course for events the file does not tie to one of your courses. */
  courseId: ID | null;
  /** Kind for events that carry no EduDesk kind. */
  kind: EventKind;
  /** Treat all-day events without an EduDesk kind as holidays / days off (for school calendars). */
  allDayAsHolidays: boolean;
}

export interface ImportPlan {
  events: CalendarEvent[];
  holidays: Holiday[];
  deadlines: Deadline[];
  /** Items already in the workspace (same UID), left untouched. */
  duplicates: number;
  warnings: string[];
}

export interface ExistingData { events: CalendarEvent[]; holidays: Holiday[]; deadlines: Deadline[]; lessons: Lesson[]; courses: Course[] }

/** What importing `parsed` would add. Nothing that already exists is changed or duplicated. */
export function planImport(parsed: ParsedCalendar, ws: ExistingData, opts: ImportOptions, now = new Date().toISOString()): ImportPlan {
  const warnings = new Set(parsed.warnings);
  const known = new Set<string>([
    ...ws.events.flatMap((e) => [uidOf(e.id), ...(e.icsUid ? [e.icsUid] : [])]),
    ...ws.holidays.flatMap((h) => [uidOf(h.id), ...(h.icsUid ? [h.icsUid] : [])]),
    ...ws.deadlines.map((d) => uidOf(d.id)),
    ...ws.lessons.map((l) => uidOf(l.id)),
  ]);
  const courseByCode = new Map(ws.courses.map((c) => [c.code.trim().toLowerCase(), c.id]));
  const plan: ImportPlan = { events: [], holidays: [], deadlines: [], duplicates: 0, warnings: [] };
  const seriesByUid = new Map<string, CalendarEvent>();
  // Items from an EduDesk file keep their id, so the file and the workspace stay recognisably the same.
  const own = (uid: string) => uid.endsWith(UID_SUFFIX) && !uid.slice(0, -UID_SUFFIX.length).includes("@");
  const idFor = (uid: string, prefix: string) => (own(uid) ? uid.slice(0, -UID_SUFFIX.length) : newId(prefix));
  const foreignUid = (uid: string) => (own(uid) ? null : uid);

  const masters = parsed.events.filter((e) => !e.recurrenceId);
  const exceptions = parsed.events.filter((e) => e.recurrenceId);

  for (const p of masters) {
    if (known.has(p.uid)) { plan.duplicates += 1; continue; }
    known.add(p.uid);
    const kindX = p.x.KIND?.toLowerCase() ?? "";
    const courseId = (p.x.COURSE && courseByCode.get(p.x.COURSE.trim().toLowerCase())) || opts.courseId;
    const title = p.summary || "Untitled";

    if ((HOLIDAY_KINDS as string[]).includes(kindX) || (!kindX && opts.allDayAsHolidays && p.start.time === null)) {
      plan.holidays.push({
        id: idFor(p.uid, "hd"), title, startDate: p.start.day, endDate: p.end.day,
        kind: (HOLIDAY_KINDS as string[]).includes(kindX) ? (kindX as HolidayKind) : "holiday", icsUid: foreignUid(p.uid),
      });
      continue;
    }
    if (kindX.startsWith("deadline-")) {
      const k = kindX.slice(9);
      const code = p.x.COURSE?.trim();
      plan.deadlines.push({
        id: idFor(p.uid, "d"), courseId, kind: (DEADLINE_KINDS as string[]).includes(k) ? (k as DeadlineKind) : "other",
        title: code && title.startsWith(`${code} · `) ? title.slice(code.length + 3) : title,
        due: fromLocal(p.start.day, p.start.time ?? "23:59").toISOString(),
        done: p.x.DONE === "1",
      });
      continue;
    }
    let rrule: string | null = null;
    if (p.rrule) {
      const r = parseRule(p.rrule);
      if (!r.rule || r.unsupported.length) {
        warnings.add("Some repeat rules use options EduDesk does not support yet; those events were imported as their first occurrence only.");
      } else rrule = p.rrule.replace(/^RRULE:/i, "").toUpperCase();
    }
    const ev: CalendarEvent = {
      id: idFor(p.uid, "ev"), courseId, title,
      kind: (EVENT_KINDS as string[]).includes(kindX) ? (kindX as EventKind) : kindX === "lesson" ? "class" : opts.kind,
      startDate: p.start.day, endDate: p.end.day, startTime: p.start.time, endTime: p.end.time,
      rrule, exdates: rrule ? [...new Set(p.exdates)].sort() : [],
      skipHolidays: rrule ? p.x["SKIP-HOLIDAYS"] !== "0" : true,
      location: p.location, notes: p.description, seriesId: null, recurrenceDate: null, icsUid: foreignUid(p.uid), updatedAt: now,
    };
    if (p.cancelled && !rrule) continue;
    plan.events.push(ev);
    if (rrule) seriesByUid.set(p.uid, ev);
  }

  for (const p of exceptions) {
    const series = seriesByUid.get(p.uid);
    if (!series) {
      if (known.has(p.uid)) { plan.duplicates += 1; continue; }
      if (p.cancelled) continue;
      warnings.add("Some changed occurrences belonged to a repeating event that is not in the file; they were imported as separate events.");
    } else {
      series.exdates = [...new Set([...series.exdates, p.recurrenceId!])].sort();
      if (p.cancelled) continue;
    }
    const kindX = p.x.KIND?.toLowerCase() ?? "";
    plan.events.push({
      id: newId("ev"), courseId: series?.courseId ?? ((p.x.COURSE && courseByCode.get(p.x.COURSE.trim().toLowerCase())) || opts.courseId),
      title: p.summary || series?.title || "Untitled",
      kind: series?.kind ?? ((EVENT_KINDS as string[]).includes(kindX) ? (kindX as EventKind) : opts.kind),
      startDate: p.start.day, endDate: p.end.day, startTime: p.start.time, endTime: p.end.time,
      rrule: null, exdates: [], skipHolidays: true, location: p.location, notes: p.description,
      seriesId: series?.id ?? null, recurrenceDate: series ? p.recurrenceId : null,
      icsUid: series ? null : `${p.uid}#${p.recurrenceId}`, updatedAt: now,
    });
  }
  plan.warnings = [...warnings];
  return plan;
}

export function isValidEvent(e: CalendarEvent): boolean {
  return isDay(e.startDate) && isDay(e.endDate) && e.endDate >= e.startDate
    && (e.startTime === null) === (e.endTime === null)
    && (e.startTime === null || (isTime(e.startTime) && isTime(e.endTime) && (e.endDate > e.startDate || e.endTime! > e.startTime)));
}
