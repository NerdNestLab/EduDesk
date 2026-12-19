import { describe, expect, it } from "vitest";
import type { CalendarEvent, Course, Lesson } from "@/core/data/types";
import { lessonDateFor } from "@/core/calendar/agenda";
import { classesOn, emptyContent, looksLikePassword, manualClass, otherEventsOn, packetCourses, packetDocument, packetWarnings, refreshClasses } from "./logic";
import type { InfoSection, PacketClass } from "./types";

const course = { id: "c1", code: "BIO 201", name: "Cell Biology", room: "Lab 3" } as Course;
const ev = (over: Partial<CalendarEvent>): CalendarEvent => ({
  id: "e1", courseId: "c1", title: "Lecture", kind: "class", startDate: "2026-03-02", endDate: "2026-03-02", startTime: "09:00", endTime: "09:50",
  rrule: "FREQ=WEEKLY;BYDAY=MO", exdates: [], skipHolidays: true, location: "", notes: "", seriesId: null, recurrenceDate: null, icsUid: null, updatedAt: "",
  ...over,
});
const lesson = (over: Partial<Lesson> = {}): Lesson => ({
  id: "l1", courseId: "c1", unitId: null, chapterId: null, title: "Respiration", date: lessonDateFor("2026-03-09", "09:00"), durationMinutes: 50, status: "ready",
  objectives: [{ id: "o1", text: "Describe respiration", bloom: "understand" }],
  components: [{ id: "k1", kind: "activity", title: "Lab", minutes: 50 }],
  sections: { preparation: "", introduction: "", content: "Glycolysis.", activities: "", assessment: "", homework: "", reflection: "Too fast last year." },
  resources: [], updatedAt: "",
  ...over,
} as Lesson);

const input = (extra: Partial<{ events: CalendarEvent[]; lessons: Lesson[] }> = {}) => ({
  events: [ev({}), ev({ id: "m1", courseId: null, title: "Staff meeting", kind: "meeting", rrule: null, startDate: "2026-03-09", endDate: "2026-03-09", startTime: "15:00", endTime: "16:00", location: "Room 5" })],
  holidays: [{ id: "h1", title: "Spring break", startDate: "2026-03-16", endDate: "2026-03-20", kind: "break" as const, icsUid: null }],
  lessons: [lesson(), lesson({ id: "l2", title: "Seminar", date: lessonDateFor("2026-03-09", "13:00") })],
  courses: [course],
  ...extra,
});

describe("substitute packets", () => {
  it("collects a day's classes with the lesson in each slot", () => {
    const cs = classesOn("2026-03-09", input());
    expect(cs.map((c) => [c.key, c.start, c.lessonId])).toEqual([
      ["event:e1:2026-03-09", "09:00", "l1"],
      ["lesson:l2", "13:00", "l2"],
    ]);
    expect(cs[0]!.title).toBe("BIO 201 Cell Biology · Lecture");
    expect(cs[0]!.location).toBe("Lab 3");
    expect(cs[1]!.title).toBe("BIO 201 Cell Biology");
    expect(classesOn("2026-03-16", input())).toEqual([]);
    expect(otherEventsOn("2026-03-09", input())).toBe("15:00–16:00 Staff meeting (Room 5)");
  });

  it("keeps the teacher's instructions when the calendar changes", () => {
    const old = classesOn("2026-03-09", input()).map((c, i) => ({ ...c, instructions: i === 0 ? "Register first." : "" }));
    const added: PacketClass = { ...manualClass(1), title: "Homeroom", instructions: "" };
    const moved = classesOn("2026-03-09", input({ lessons: [lesson({ date: lessonDateFor("2026-03-09", "10:00") })], events: [ev({ startTime: "10:00", endTime: "10:50" })] }));
    const r = refreshClasses([...old, added], moved);
    expect(r.removed).toBe(1);
    expect(r.added).toBe(0);
    expect(r.classes.map((c) => c.title)).toEqual(["BIO 201 Cell Biology · Lecture", "Homeroom"]);
    expect(r.classes[0]!.instructions).toBe("Register first.");
    expect(r.classes[0]!.start).toBe("10:00");
    // A copy for the next week keeps the instructions of the same weekly class.
    const next = refreshClasses(old, classesOn("2026-03-23", input()));
    expect(next.classes.map((c) => [c.key, c.instructions])).toEqual([["event:e1:2026-03-23", "Register first."]]);
    expect(next.removed).toBe(1);
  });

  it("builds the packet, leaving the reflection and unticked parts out", () => {
    const classes = classesOn("2026-03-09", input()).map((c) => ({ ...c, instructions: "Take the register." }));
    classes[1]!.include = false;
    const info: InfoSection[] = [
      { key: "emergency", title: "", text: "Fire exit: back stairs." },
      { key: "routines", title: "", text: "Bell at 8:55." },
    ];
    const content = { ...emptyContent(), message: "Thanks!", classes, infoKeys: ["emergency" as const] };
    const doc = packetDocument({ title: "Substitute plan, 2026-03-09", date: "2026-03-09", content }, { info, lessons: input().lessons, courses: [course], resources: [] }, "a4");
    const text = JSON.stringify(doc.blocks);
    expect(doc.meta).toEqual([["Classes", "1"]]);
    expect(text).toContain("Take the register.");
    expect(text).toContain("Glycolysis.");
    expect(text).toContain("Fire exit");
    expect(text).not.toContain("Bell at 8:55");
    expect(text).not.toContain("Too fast last year");
    expect(text).not.toContain("Seminar");
    expect(doc.blocks.filter((b) => b.type === "heading" && b.level === 1).map((b) => (b as { text: string }).text)).toEqual([
      "A note from the teacher", "The day at a glance", "09:00–09:50 · BIO 201 Cell Biology · Lecture", "School information", "Notes for the teacher",
    ]);
    const short = packetDocument({ title: "x", date: "2026-03-09", content: { ...content, fullLessons: false } }, { info, lessons: input().lessons, courses: [course], resources: [] }, "a4");
    expect(JSON.stringify(short.blocks)).not.toContain("Glycolysis.");
    expect(packetCourses(content)).toEqual(["c1"]);
  });

  it("warns about what is missing", () => {
    const content = { ...emptyContent(), classes: [{ ...manualClass(2), title: "Homeroom" }] };
    const w = packetWarnings(content, []);
    expect(w).toHaveLength(2);
    expect(packetWarnings({ ...content, classes: [] }, [])[0]).toBe("No classes are included.");
    expect(looksLikePassword("Wi-Fi password: hunter2")).toBe(true);
    expect(looksLikePassword("Ask the office for the substitute login.")).toBe(false);
  });
});
