import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "@/core/data/types";
import { occurrencesOf } from "./recurrence";
import { changeOccurrence, removeOccurrence } from "./series";

const series: CalendarEvent = {
  id: "s", courseId: "c", title: "Lecture", kind: "class", startDate: "2026-08-24", endDate: "2026-08-24",
  startTime: "09:00", endTime: "09:50", rrule: "FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261223", exdates: ["2026-09-07"], skipHolidays: true,
  location: "SCI 204", notes: "", seriesId: null, recurrenceDate: null, icsUid: null, updatedAt: "",
};
const dates = (events: CalendarEvent[], from: string, to: string) =>
  events.flatMap((e) => occurrencesOf(e, from, to)).map((o) => `${o.date} ${o.start}`).sort();

describe("changing one occurrence", () => {
  it("this only: the series skips the date and an exception takes its place", () => {
    const { save } = changeOccurrence(series, "2026-09-09", "this", { startDate: "2026-09-10", endDate: "2026-09-10", startTime: "14:00", endTime: "14:50" });
    expect(save[0]!.exdates).toEqual(["2026-09-07", "2026-09-09"]);
    expect(save[1]).toMatchObject({ seriesId: "s", recurrenceDate: "2026-09-09", rrule: null, startDate: "2026-09-10", startTime: "14:00" });
    expect(dates(save, "2026-09-07", "2026-09-13")).toEqual(["2026-09-10 14:00"]);
  });

  it("this and following: the old series ends, a new one carries on with the change", () => {
    const { save } = changeOccurrence(series, "2026-10-05", "following", { startTime: "10:00", endTime: "10:50", location: "SCI 118" });
    const [before, after] = save;
    expect(before!.rrule).toBe("FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261004");
    expect(after).toMatchObject({ startDate: "2026-10-05", startTime: "10:00", location: "SCI 118", rrule: "FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261223" });
    expect(dates(save, "2026-09-28", "2026-10-07")).toEqual(["2026-09-28 09:00", "2026-09-30 09:00", "2026-10-05 10:00", "2026-10-07 10:00"]);
  });

  it("this and following keeps the total for COUNT rules", () => {
    const counted = { ...series, rrule: "FREQ=WEEKLY;BYDAY=MO;COUNT=10", exdates: [] };
    const { save } = changeOccurrence(counted, "2026-09-14", "following", { title: "Lecture (new room)" });
    expect(save[0]!.rrule).toBe("FREQ=WEEKLY;BYDAY=MO;UNTIL=20260913");
    expect(save[1]!.rrule).toBe("FREQ=WEEKLY;BYDAY=MO;COUNT=7");
    expect(dates(save, "2026-01-01", "2027-12-31")).toHaveLength(10);
  });

  it("all: dragging one occurrence a day later moves the whole series and its weekdays", () => {
    const { save } = changeOccurrence(series, "2026-09-09", "all", { startDate: "2026-09-10", endDate: "2026-09-10" });
    expect(save[0]).toMatchObject({ startDate: "2026-08-25", rrule: "FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20261224", exdates: ["2026-09-08"] });
  });

  it("a single event is simply updated", () => {
    const one = { ...series, rrule: null, exdates: [] };
    expect(changeOccurrence(one, one.startDate, "this", { title: "Guest lecture" }).save).toEqual([{ ...one, title: "Guest lecture" }]);
  });
});

describe("removing occurrences", () => {
  const moved: CalendarEvent = { ...series, id: "x", rrule: null, exdates: [], seriesId: "s", recurrenceDate: "2026-11-02", startDate: "2026-11-03", endDate: "2026-11-03" };

  it("this only adds an exception date", () => {
    expect(removeOccurrence(series, "2026-09-09", "this").save[0]!.exdates).toEqual(["2026-09-07", "2026-09-09"]);
  });
  it("this and following ends the series and takes later moved occurrences along", () => {
    const r = removeOccurrence(series, "2026-10-05", "following", [moved]);
    expect(r.save[0]!.rrule).toBe("FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261004");
    expect(r.trash).toEqual([moved]);
  });
  it("from the first date on means the whole series", () => {
    expect(removeOccurrence(series, "2026-08-24", "following").trashSeries).toBe(true);
  });
});
