import { describe, expect, it } from "vitest";
import type { CalendarEvent, Course, Deadline, Holiday, Lesson } from "@/core/data/types";
import { escapeText, foldLine, parseDuration, parseICS, parseWhen, planImport, toICS, unescapeText, type ImportOptions } from "./ics";

const course = { id: "c1", code: "BIO 201", name: "Cell Biology", color: "#3B82F6" } as Course;
const ev = (p: Partial<CalendarEvent>): CalendarEvent => ({
  id: "e1", courseId: "c1", title: "Lecture", kind: "class", startDate: "2026-08-24", endDate: "2026-08-24",
  startTime: "09:00", endTime: "09:50", rrule: null, exdates: [], skipHolidays: true, location: "SCI 204", notes: "",
  seriesId: null, recurrenceDate: null, icsUid: null, updatedAt: "", ...p,
});
const opts: ImportOptions = { courseId: null, kind: "other", allDayAsHolidays: false };
const empty = { events: [], holidays: [], deadlines: [], lessons: [], courses: [course] };

const workspace = {
  events: [
    ev({ id: "s", rrule: "FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261223", exdates: ["2026-09-07", "2026-09-09"], notes: "Bring clickers; slides, v2\nRoom may change" }),
    // The 9 Sep class moved to the 10th, 14:00
    ev({ id: "x", seriesId: "s", recurrenceDate: "2026-09-09", startDate: "2026-09-10", endDate: "2026-09-10", startTime: "14:00", endTime: "14:50" }),
    ev({ id: "trip", courseId: null, title: "Field trip: Botanical garden", kind: "other", startDate: "2026-10-01", endDate: "2026-10-02", startTime: null, endTime: null, location: "" }),
    ev({ id: "oh", courseId: null, title: "Office hours", kind: "office-hours", rrule: "FREQ=WEEKLY;INTERVAL=2;COUNT=6", skipHolidays: false, location: "SCI 310" }),
  ],
  holidays: [{ id: "h", title: "Reading week", startDate: "2026-10-12", endDate: "2026-10-16", kind: "break", icsUid: null }] as Holiday[],
  deadlines: [{ id: "d", courseId: "c1", title: "Unit 3 exam", kind: "exam", due: new Date(2026, 9, 1, 9, 0).toISOString(), done: false }] as Deadline[],
  lessons: [{ id: "l", courseId: "c1", title: "Glycolysis", date: new Date(2026, 8, 2, 9, 0).toISOString(), durationMinutes: 50 }] as Lesson[],
  courses: [course],
};

describe("text and lines", () => {
  it("escapes and unescapes", () => {
    const s = "a; b, c\\d\ne";
    expect(escapeText(s)).toBe("a\\; b\\, c\\\\d\\ne");
    expect(unescapeText(escapeText(s))).toBe(s);
  });
  it("folds long lines at 75 octets without splitting characters", () => {
    const line = `SUMMARY:${"é".repeat(60)}`;
    const folded = foldLine(line).split("\r\n");
    expect(folded.length).toBeGreaterThan(1);
    expect(folded.every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(folded.map((l, i) => (i ? l.slice(1) : l)).join("")).toBe(line);
  });
  it("reads dates, times and durations", () => {
    const w = () => {};
    expect(parseWhen("20260824", {}, w)).toEqual({ day: "2026-08-24", time: null });
    expect(parseWhen("20260824T090000", {}, w)).toEqual({ day: "2026-08-24", time: "09:00" });
    const utc = parseWhen("20260824T090000Z", {}, w)!;
    const local = new Date(Date.UTC(2026, 7, 24, 9, 0));
    expect(utc.time).toBe(`${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`);
    expect(parseDuration("PT1H30M")).toBe(90);
    expect(parseDuration("P1D")).toBe(1440);
  });
  it("converts named time zones and keeps unknown ones as written", () => {
    const warnings: string[] = [];
    const ny = parseWhen("20260824T090000", { TZID: "America/New_York" }, (x) => warnings.push(x))!;
    const expected = new Date(Date.UTC(2026, 7, 24, 13, 0)); // 09:00 EDT = 13:00 UTC
    expect(ny.time).toBe(`${String(expected.getHours()).padStart(2, "0")}:${String(expected.getMinutes()).padStart(2, "0")}`);
    expect(parseWhen("20260824T090000", { TZID: "Pacific Standard Time" }, (x) => warnings.push(x))).toEqual({ day: "2026-08-24", time: "09:00" });
    expect(warnings).toHaveLength(1);
  });
});

describe("round trip", () => {
  const text = toICS(workspace, new Date(Date.UTC(2026, 11, 18)));

  it("writes a valid calendar that other apps can read", () => {
    expect(text.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(text.trimEnd().endsWith("END:VCALENDAR")).toBe(true);
    expect(text).toContain("RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261223");
    expect(text).toContain("EXDATE:20260907T090000,20260909T090000");
    expect(text).toContain("RECURRENCE-ID:20260909T090000");
    expect(text).toContain("DTEND;VALUE=DATE:20261003"); // all-day end is exclusive
    expect(text.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
  });

  it("imports into an empty workspace without losing anything", () => {
    const plan = planImport(parseICS(text), empty, opts);
    expect(plan.warnings).toEqual([]);
    expect(plan.duplicates).toBe(0);
    const strip = (e: CalendarEvent) => ({ ...e, id: "", seriesId: e.seriesId ? "series" : null, icsUid: null, updatedAt: "" });
    const byTitle = (a: CalendarEvent, b: CalendarEvent) => a.title.localeCompare(b.title) || a.startDate.localeCompare(b.startDate);
    const original = workspace.events.map(strip).sort(byTitle);
    const imported = plan.events.filter((e) => e.title !== "BIO 201 · Glycolysis").map(strip).sort(byTitle);
    expect(imported).toEqual(original);
    expect(plan.events.find((e) => e.title === "Office hours")!.id).toBe("oh"); // ids survive the round trip
    const series = plan.events.find((e) => e.rrule?.startsWith("FREQ=WEEKLY;BYDAY"))!;
    expect(plan.events.find((e) => e.recurrenceDate)!.seriesId).toBe(series.id);
    expect(plan.holidays.map((h) => ({ ...h, id: "", icsUid: null }))).toEqual([{ ...workspace.holidays[0], id: "" }]);
    expect(plan.deadlines.map((d) => ({ ...d, id: "" }))).toEqual([{ ...workspace.deadlines[0], id: "" }]);
  });

  it("importing the workspace's own file again adds nothing", () => {
    const plan = planImport(parseICS(text), workspace, opts);
    expect(plan.events.length + plan.holidays.length + plan.deadlines.length).toBe(0);
    expect(plan.duplicates).toBe(workspace.events.length + 2 + 1); // events (incl. the moved one), holiday, deadline, lesson
  });

  it("re-importing an imported file adds nothing either", () => {
    const first = planImport(parseICS(text), empty, opts);
    const after = { ...empty, events: first.events, holidays: first.holidays, deadlines: first.deadlines };
    const again = planImport(parseICS(text), after, opts);
    expect(again.events.length + again.holidays.length + again.deadlines.length).toBe(0);
  });
});

describe("files from other calendar apps", () => {
  const google = [
    "BEGIN:VCALENDAR", "PRODID:-//Google Inc//Google Calendar 70.9054//EN", "VERSION:2.0",
    "BEGIN:VTIMEZONE", "TZID:Europe/Madrid", "END:VTIMEZONE",
    "BEGIN:VEVENT", "DTSTART;TZID=Europe/Madrid:20260915T100000", "DTEND;TZID=Europe/Madrid:20260915T113000",
    "RRULE:FREQ=WEEKLY;WKST=MO;UNTIL=20261215T085959Z;BYDAY=TU", "UID:abc123@google.com",
    "SUMMARY:Seminar\\, room change", "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT10M", "END:VALARM", "END:VEVENT",
    "BEGIN:VEVENT", "DTSTART;VALUE=DATE:20261224", "DTEND;VALUE=DATE:20270107", "UID:xmas@school", "SUMMARY:Winter break", "END:VEVENT",
    "BEGIN:VEVENT", "DTSTART:20261001T120000Z", "RRULE:FREQ=MONTHLY;BYSETPOS=-1;BYDAY=MO,TU", "UID:odd@x", "SUMMARY:Staff lunch", "END:VEVENT",
    "BEGIN:VEVENT", "DTSTART;TZID=Europe/Madrid:20260922T100000", "RECURRENCE-ID;TZID=Europe/Madrid:20260922T100000",
    "UID:abc123@google.com", "STATUS:CANCELLED", "SUMMARY:Seminar", "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  it("reads Google-style files: time zones, alarms, cancelled occurrences, unsupported rules", () => {
    const plan = planImport(parseICS(google), empty, { courseId: "c1", kind: "class", allDayAsHolidays: true });
    const seminar = plan.events.find((e) => e.title === "Seminar, room change")!;
    expect(seminar).toMatchObject({ courseId: "c1", kind: "class", rrule: "FREQ=WEEKLY;WKST=MO;UNTIL=20261215T085959Z;BYDAY=TU", exdates: ["2026-09-22"] });
    expect(plan.holidays).toMatchObject([{ title: "Winter break", startDate: "2026-12-24", endDate: "2027-01-06", kind: "holiday" }]);
    const lunch = plan.events.find((e) => e.title === "Staff lunch")!;
    expect(lunch.rrule).toBeNull();
    expect(plan.warnings).toHaveLength(1);
  });

  it("rejects files that are not calendars", () => {
    expect(parseICS("hello").warnings).toEqual(["This file is not an iCalendar (.ics) file."]);
  });
});
