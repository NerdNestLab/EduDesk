import { describe, expect, it } from "vitest";
import type { CalendarEvent, Holiday } from "@/core/data/types";
import { addMonths, startOfWeek, weekdayOf } from "./dates";
import { describeRule, formatRule, occurrencesIn, occurrencesOf, parseRule, ruleDates, sameRule } from "./recurrence";

const ev = (p: Partial<CalendarEvent>): CalendarEvent => ({
  id: "e", courseId: null, title: "Lecture", kind: "class", startDate: "2026-08-24", endDate: "2026-08-24",
  startTime: "09:00", endTime: "09:50", rrule: null, exdates: [], skipHolidays: true, location: "", notes: "",
  seriesId: null, recurrenceDate: null, icsUid: null, updatedAt: "", ...p,
});
const rule = (s: string) => parseRule(s).rule!;

describe("dates", () => {
  it("knows weekdays and week starts", () => {
    expect(weekdayOf("2026-08-24")).toBe(1); // Monday
    expect(weekdayOf("2026-08-30")).toBe(7);
    expect(startOfWeek("2026-08-30")).toBe("2026-08-24");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
  });
});

describe("parseRule", () => {
  it("reads the common parts and lists what it cannot honour", () => {
    expect(parseRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20261218T235959Z")).toEqual({
      rule: { freq: "WEEKLY", interval: 2, byDay: [{ weekday: 1 }, { weekday: 3 }], until: "2026-12-18" }, unsupported: [],
    });
    expect(parseRule("FREQ=MONTHLY;BYDAY=-1FR").rule?.byDay).toEqual([{ weekday: 5, nth: -1 }]);
    expect(parseRule("FREQ=HOURLY").rule).toBeNull();
    expect(parseRule("FREQ=WEEKLY;BYSETPOS=1").unsupported).toEqual(["BYSETPOS=1"]);
  });

  it("writes rules back in a stable form", () => {
    expect(formatRule(rule("FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261223"))).toBe("FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261223");
    expect(formatRule(rule("FREQ=MONTHLY;BYDAY=2TU;COUNT=6"))).toBe("FREQ=MONTHLY;BYDAY=2TU;COUNT=6");
  });

  it("compares rules by the dates they produce", () => {
    expect(sameRule("FREQ=WEEKLY;UNTIL=20270222", "FREQ=WEEKLY;BYDAY=FR;UNTIL=20270222", "2026-10-23")).toBe(true);
    expect(sameRule("FREQ=WEEKLY;BYDAY=WE,MO", "FREQ=WEEKLY;BYDAY=MO,WE", "2026-08-24")).toBe(true);
    expect(sameRule("FREQ=MONTHLY", "FREQ=MONTHLY;BYMONTHDAY=24", "2026-08-24")).toBe(true);
    expect(sameRule("FREQ=WEEKLY;UNTIL=20270222", "FREQ=WEEKLY;UNTIL=20270301", "2026-10-23")).toBe(false);
    expect(sameRule(null, "FREQ=DAILY", "2026-10-23")).toBe(false);
  });

  it("describes rules in plain words", () => {
    expect(describeRule(rule("FREQ=WEEKLY;BYDAY=WE,MO"), "2026-08-24")).toBe("Weekly on Mon, Wed");
    expect(describeRule(rule("FREQ=WEEKLY;INTERVAL=2;COUNT=5"), "2026-08-28")).toBe("Every 2 weeks on Fri, 5 times");
    expect(describeRule(rule("FREQ=MONTHLY;BYDAY=1TU"), "2026-09-01")).toBe("Monthly on the 1st Tue");
  });
});

describe("ruleDates", () => {
  it("weekly on several days, until a date", () => {
    expect(ruleDates(rule("FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20260904"), "2026-08-24", "2026-12-31"))
      .toEqual(["2026-08-24", "2026-08-26", "2026-08-28", "2026-08-31", "2026-09-02", "2026-09-04"]);
  });

  it("does not produce dates before the start, and counts from it", () => {
    expect(ruleDates(rule("FREQ=WEEKLY;BYDAY=MO,FR;COUNT=3"), "2026-08-26", "2026-12-31"))
      .toEqual(["2026-08-28", "2026-08-31", "2026-09-04"]);
  });

  it("every other week", () => {
    expect(ruleDates(rule("FREQ=WEEKLY;INTERVAL=2;COUNT=3"), "2026-08-28", "2027-12-31")).toEqual(["2026-08-28", "2026-09-11", "2026-09-25"]);
  });

  it("monthly by weekday ordinal and by day, skipping months without that day", () => {
    expect(ruleDates(rule("FREQ=MONTHLY;BYDAY=-1FR;COUNT=3"), "2026-09-01", "2027-12-31")).toEqual(["2026-09-25", "2026-10-30", "2026-11-27"]);
    expect(ruleDates(rule("FREQ=MONTHLY;COUNT=4"), "2027-01-31", "2028-12-31")).toEqual(["2027-01-31", "2027-03-31", "2027-05-31", "2027-07-31"]);
  });

  it("daily and yearly (Feb 29 only in leap years)", () => {
    expect(ruleDates(rule("FREQ=DAILY;INTERVAL=3"), "2026-08-24", "2026-09-02")).toEqual(["2026-08-24", "2026-08-27", "2026-08-30", "2026-09-02"]);
    expect(ruleDates(rule("FREQ=YEARLY;COUNT=2"), "2028-02-29", "2040-01-01")).toEqual(["2028-02-29", "2032-02-29"]);
  });

  it("stops on its own for open-ended rules", () => {
    const daily = ruleDates(rule("FREQ=DAILY"), "2026-01-01", "2099-12-31");
    expect(daily.length).toBeLessThanOrEqual(11_000);
  });
});

describe("occurrences", () => {
  const term = ev({ rrule: "FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261223", exdates: ["2026-09-07"] });
  const holidays: Holiday[] = [{ id: "h", title: "Reading week", startDate: "2026-10-12", endDate: "2026-10-16", kind: "break", icsUid: null }];

  it("skips exception dates and holidays, but only when asked to skip holidays", () => {
    const sept = occurrencesOf(term, "2026-09-01", "2026-09-10").map((o) => o.date);
    expect(sept).toEqual(["2026-09-02", "2026-09-09"]);
    expect(occurrencesOf(term, "2026-10-12", "2026-10-16", holidays)).toEqual([]);
    expect(occurrencesOf({ ...term, skipHolidays: false }, "2026-10-12", "2026-10-16", holidays)).toHaveLength(2);
  });

  it("a single event appears once, also when it spans days", () => {
    const trip = ev({ startDate: "2026-09-10", endDate: "2026-09-12", startTime: null, endTime: null });
    expect(occurrencesOf(trip, "2026-09-11", "2026-09-30").map((o) => [o.date, o.endDate, o.repeating])).toEqual([["2026-09-10", "2026-09-12", false]]);
    expect(occurrencesOf(trip, "2026-09-13", "2026-09-30")).toEqual([]);
  });

  it("sorts a mixed range by date, all-day first, then time", () => {
    const list = occurrencesIn(
      [ev({ id: "b", startTime: "13:00", endTime: "14:00" }), ev({ id: "a" }), ev({ id: "c", startTime: null, endTime: null })],
      "2026-08-24", "2026-08-24",
    );
    expect(list.map((o) => o.event.id)).toEqual(["c", "a", "b"]);
  });
});
