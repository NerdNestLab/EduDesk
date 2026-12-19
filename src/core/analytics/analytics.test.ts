import { describe, expect, it } from "vitest";
import type { CalendarEvent, Course, Lesson, Term } from "@/core/data/types";
import type { Period } from "@/core/portfolio/logic";
import {
  comparisons, curriculum, defaultConfig, hours, preparation, readConfig, reportCourses, reportDocument, reportSheets, reportTables, SECTIONS, teachingTime,
  type ReportConfig, type ReportData,
} from "./logic";
import type { CourseStats } from "./types";

const course = (id: string, over: Partial<Course> = {}): Course => ({
  id, code: "BIO 201", name: "Cell Biology", description: "", termId: "t2", level: "undergraduate", credits: null, classSize: null,
  meetingPattern: "", sessionMinutes: 50, color: "#0a0", isMaster: false, archived: false,
  outcomes: [{ id: `${id}-o1`, code: "LO1", text: "Explain" }, { id: `${id}-o2`, code: "LO2", text: "Compare" }], updatedAt: "", ...over,
});

const lesson = (id: string, courseId: string, over: Partial<Lesson> = {}): Lesson => ({
  id, courseId, unitId: null, chapterId: null, title: id, date: null, durationMinutes: 50, status: "draft", objectives: [], components: [],
  sections: { preparation: "", introduction: "", content: "", activities: "", assessment: "", homework: "", reflection: "" }, resources: [], updatedAt: "", ...over,
});

const event = (over: Partial<CalendarEvent>): CalendarEvent => ({
  id: "e1", courseId: "c1", title: "Lecture", kind: "class", startDate: "2026-02-02", endDate: "2026-02-02", startTime: "09:00", endTime: "10:30",
  rrule: null, exdates: [], skipHolidays: true, location: "", notes: "", seriesId: null, recurrenceDate: null, icsUid: null, updatedAt: "", ...over,
});

// Local noon, so the local day is the same in every time zone the tests run in.
const at = (day: string) => new Date(`${day}T12:00:00`).toISOString();

const c1 = course("c1");
const c2 = course("c2", { code: "CHEM 101", name: "Chemistry", outcomes: [] });
const lessons: Lesson[] = [
  lesson("l1", "c1", { status: "taught", date: at("2026-02-02"), objectives: [{ id: "x1", text: "a", bloom: "remember", outcomeId: "c1-o1" }] }),
  lesson("l2", "c1", { status: "ready", date: at("2026-03-10"), objectives: [{ id: "x2", text: "b", bloom: "apply", outcomeId: "gone" }, { id: "x3", text: "c", bloom: "apply" }] }),
  lesson("l3", "c1", { status: "draft" }),
  lesson("l4", "c2", { status: "taught", date: at("2026-02-03"), durationMinutes: 90 }),
];

describe("preparation and curriculum", () => {
  it("counts lessons by status and in the period", () => {
    const [bio, chem] = preparation([c1, c2], lessons, "2026-02-01", "2026-02-28");
    expect(bio).toMatchObject({ lessons: 3, draft: 1, ready: 1, taught: 1, inPeriod: 1, taughtInPeriod: 1, undated: 1 });
    expect(bio!.prepared).toBeCloseTo(66.67, 1);
    expect(chem).toMatchObject({ lessons: 1, prepared: 100, inPeriod: 1 });
    expect(preparation([course("c9")], lessons, "2026-01-01", "2026-12-31")[0]!.prepared).toBeNull();
  });

  it("counts outcomes taught through objectives, and assessed from Rust", () => {
    const stats = [{ courseId: "c1", outcomesAssessed: 2 }] as CourseStats[];
    const [bio, chem] = curriculum([c1, c2], lessons, stats);
    expect(bio).toMatchObject({ outcomes: 2, taught: 1, assessed: 2, objectives: 3, unlinked: 2, lessonsWithoutObjectives: 1 });
    expect(chem).toMatchObject({ outcomes: 0, assessed: 0, lessonsWithoutObjectives: 1 });
    expect(curriculum([c1], lessons, null)[0]!.assessed).toBeNull();
  });
});

describe("teaching time", () => {
  it("adds up class meetings on the calendar, skipping holidays", () => {
    const events = [
      event({ rrule: "FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20260218" }),
      event({ id: "e2", courseId: "c2", startTime: null, endTime: null, kind: "lab" }),
      event({ id: "e3", kind: "office-hours" }),
      event({ id: "e4", courseId: null }),
    ];
    const holidays = [{ id: "h", title: "Break", startDate: "2026-02-09", endDate: "2026-02-11", kind: "break" as const, icsUid: null }];
    const t = teachingTime([c1, c2], lessons, events, holidays, "2026-02-01", "2026-02-28");
    const bio = t.rows.find((r) => r.courseId === "c1")!;
    // Mondays and Wednesdays 2–18 Feb: 6 meetings, the week of the break skipped → 4 × 90 min.
    expect(bio).toMatchObject({ sessions: 4, minutes: 360, lessons: 1, lessonMinutes: 50 });
    const chem = t.rows.find((r) => r.courseId === "c2")!;
    expect(chem).toMatchObject({ sessions: 1, minutes: 50, lessonMinutes: 90 }, );
    expect(t.total).toBe(410);
    expect(t.weeks.map((w) => w.week)).toEqual(["2026-02-02", "2026-02-16"]);
    expect(t.weeks[0]!.minutes).toBe(230);
    expect(hours(90)).toBe("1.5 h");
    expect(hours(120)).toBe("2 h");
  });
});

describe("term comparison", () => {
  it("groups the same course code across terms, oldest first", () => {
    const terms: Term[] = [
      { id: "t1", yearId: "y", name: "Fall", startDate: "2025-09-01", endDate: "2025-12-20" },
      { id: "t2", yearId: "y", name: "Spring", startDate: "2026-01-10", endDate: "2026-05-30" },
    ];
    const old = course("c0", { code: " bio  201", termId: "t1", archived: true, outcomes: [] });
    const master = course("cm", { isMaster: true, termId: null });
    const groups = comparisons([c1, c2, old, master], terms, [...lessons, lesson("l0", "c0", { status: "taught" })], [c1, c2]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.code).toBe("BIO 201");
    expect(groups[0]!.entries.map((e) => [e.term, e.lessons, e.taught])).toEqual([["Fall", 1, 1], ["Spring", 3, 1]]);
  });
});

describe("report settings and output", () => {
  const periods: Period[] = [{ id: "year:y", label: "2025-26", from: "2025-09-01", to: "2026-06-30" }];

  it("reads saved settings defensively", () => {
    const fallback = defaultConfig(periods, "2026-02-01");
    expect(fallback).toMatchObject({ periodId: "year:y", courseIds: null, sections: SECTIONS });
    expect(readConfig(null, periods, fallback)).toBe(fallback);
    const r = readConfig({ periodId: "year:y", from: "1999-01-01", courseIds: ["c1", 4], sections: ["grades", "nope"] }, periods, fallback);
    expect(r).toEqual({ periodId: "year:y", from: "2025-09-01", to: "2026-06-30", courseIds: ["c1"], sections: ["grades"] });
    const custom = readConfig({ periodId: "term:gone", from: "2026-03-01", to: "2026-02-01", sections: [] }, periods, fallback);
    expect(custom).toMatchObject({ periodId: "custom", from: "2026-03-01", to: "2026-03-01", courseIds: null, sections: SECTIONS });
    expect(reportCourses([c1, c2, course("cm", { isMaster: true })], { ...fallback, courseIds: ["c2", "cm", "gone"] }).map((c) => c.id)).toEqual(["c2"]);
  });

  const stats: CourseStats[] = [{
    courseId: "c1", enrolled: 24, assessments: 2, questions: 30, outcomesAssessed: 1, documents: 3, conceptMaps: 1, adaptations: 4,
    grades: { students: 24, graded: 20, average: 78.25, median: 80, letters: [{ label: "A", count: 5 }, { label: "F", count: 2 }], belowPassing: 2, categories: [], columns: 6, columnsGraded: 4, missing: 3 },
    attendance: { sessions: 10, present: 200, late: 10, absent: 30, excused: 4, rate: 0.875, weeks: [], studentsBelow: 2 },
  }];
  const cfg: ReportConfig = { periodId: "custom", from: "2026-02-01", to: "2026-02-28", courseIds: null, sections: [...SECTIONS] };
  const data = (over: Partial<ReportData> = {}): ReportData => ({
    courses: [c1, c2], prep: preparation([c1, c2], lessons, cfg.from, cfg.to), curriculum: curriculum([c1, c2], lessons, stats),
    time: teachingTime([c1, c2], lessons, [], [], cfg.from, cfg.to), stats, locked: false, compare: [], compareStats: null, ...over,
  });

  it("builds tables with numbers kept as numbers", () => {
    const t = reportTables(cfg, data());
    expect(t.map((s) => s.section)).toEqual(["preparation", "curriculum", "time", "grades", "attendance", "content"]);
    const grades = t.find((s) => s.section === "grades")!.tables[0]!;
    expect(grades.header).toContain("A");
    expect(grades.rows).toEqual([["BIO 201 Cell Biology", 24, 20, 78.3, 80, 5, 2, 2, 3, "4 of 6"]]);
    const att = t.find((s) => s.section === "attendance")!.tables[0]!;
    expect(att.rows[0]![2]).toBe(87.5);
  });

  it("leaves grades and attendance out while locked, and says so", () => {
    const d = data({ locked: true });
    expect(reportTables(cfg, d).map((s) => s.section)).not.toContain("grades");
    const doc = reportDocument("Term report", cfg, d, "a4");
    expect(JSON.stringify(doc)).toContain("EduDesk was locked");
    expect(doc.blocks[0]).toEqual({ type: "heading", level: 1, text: "Lesson preparation" });
  });

  it("makes one Excel sheet per table, notes under the table", () => {
    const sheets = reportSheets({ ...cfg, sections: ["curriculum", "attendance"] }, data());
    expect(sheets.map((s) => s.name)).toEqual(["Curriculum coverage", "Attendance"]);
    expect(sheets[0]!.rows[0]![0]).toBe("Course");
    expect(sheets[0]!.rows.at(-1)![0]).toMatch(/^An outcome is taught/);
    expect(sheets[0]!.widths![0]).toBe(32);
  });
});
