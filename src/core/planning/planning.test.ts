import { describe, expect, it } from "vitest";
import type { CalendarEvent, Course, Deadline, Holiday, Lesson, Term, Unit, Chapter } from "@/core/data/types";
import { lessonDateFor, lessonDay, lessonTime } from "@/core/calendar/agenda";
import {
  DEFAULT_SETTINGS, classSessions, examDays, lessonsInOrder, makePlan, makePlans, planRange,
  type Plan, type PlanInput, type PlannerSettings,
} from "./planner";
import { coverage, normalizeObjective, repeatedObjectives } from "./coverage";
import { parseStandards } from "./standardsImport";
import type { StandardInfo } from "./types";

const course: Course = {
  id: "c1", code: "BIO 201", name: "Cells", description: "", termId: "t1", level: "undergraduate", credits: null,
  classSize: null, meetingPattern: "", sessionMinutes: 50, color: "#000", isMaster: false, archived: false,
  outcomes: [
    { id: "o1", code: "CO1", text: "Explain cell structure" },
    { id: "o2", code: "CO2", text: "Describe respiration" },
    { id: "o3", code: "CO3", text: "Design an experiment" },
  ],
  updatedAt: "",
};
const term: Term = { id: "t1", yearId: "y", name: "Fall", startDate: "2026-09-07", endDate: "2026-10-02" };

function lesson(id: string, unitId: string | null, extra: Partial<Lesson> = {}): Lesson {
  return {
    id, courseId: "c1", unitId, chapterId: null, title: `Lesson ${id}`, date: null, durationMinutes: 50, status: "draft",
    objectives: [], components: [], sections: { preparation: "", introduction: "", content: "", activities: "", assessment: "", homework: "", reflection: "" },
    resources: [], updatedAt: "", ...extra,
  };
}

function event(id: string, extra: Partial<CalendarEvent>): CalendarEvent {
  return {
    id, courseId: "c1", title: "BIO 201 lecture", kind: "class", startDate: "2026-09-07", endDate: "2026-09-07",
    startTime: "09:00", endTime: "09:50", rrule: null, exdates: [], skipHolidays: true, location: "", notes: "",
    seriesId: null, recurrenceDate: null, icsUid: null, updatedAt: "", ...extra,
  };
}

// Mon/Wed/Fri lectures for four weeks: 12 classes, one of them on a holiday.
const lectures = event("e1", { rrule: "FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20261002" });
const holidays: Holiday[] = [{ id: "h1", title: "Reading day", startDate: "2026-09-16", endDate: "2026-09-16", kind: "no-classes", icsUid: null }];
const range = planRange(course, [term], DEFAULT_SETTINGS, "2026-09-01");

function input(lessons: Lesson[], extra: Partial<PlanInput> = {}): PlanInput {
  const { sessions } = classSessions(course, [lectures], holidays, range, DEFAULT_SETTINGS);
  return { lessons, sessions, exams: new Map(), range, locked: new Set(), moved: new Map(), keepExamDaysFree: true, ...extra };
}

const at = (l: Lesson | undefined) => (l?.date ? `${lessonDay(l)} ${lessonTime(l)}` : null);
const dayOf = (p: ReturnType<typeof makePlan>, id: string) => {
  const c = p.changes.find((x) => x.lessonId === id);
  return c?.to ? lessonDay({ date: c.to } as Lesson) : null;
};

describe("auto-planner", () => {
  it("orders lessons by unit, chapter, then lessons outside units", () => {
    const units: Unit[] = [{ id: "u2", courseId: "c1", title: "B", position: 2 }, { id: "u1", courseId: "c1", title: "A", position: 1 }];
    const chapters: Chapter[] = [{ id: "ch1", unitId: "u1", title: "x", position: 1 }];
    const ls = [lesson("free", null), lesson("b1", "u2"), lesson("a-loose", "u1"), lesson("a-ch", "u1", { chapterId: "ch1" })];
    expect(lessonsInOrder("c1", ls, units, chapters).map((l) => l.id)).toEqual(["a-ch", "a-loose", "b1", "free"]);
  });

  it("plans from today or the term start, to the term end", () => {
    expect(range).toEqual({ from: "2026-09-07", to: "2026-10-02" });
    expect(planRange(course, [term], DEFAULT_SETTINGS, "2026-09-20").from).toBe("2026-09-20");
    expect(planRange({ ...course, termId: null }, [], DEFAULT_SETTINGS, "2026-09-01")).toEqual({ from: "2026-09-01", to: "2026-12-21" });
    expect(planRange(course, [term], { ...DEFAULT_SETTINGS, from: "2026-09-14", to: "2026-09-25" }, "2026-09-01")).toEqual({ from: "2026-09-14", to: "2026-09-25" });
  });

  it("uses the calendar's classes, skipping holidays and cancelled classes", () => {
    const withCancelled = { ...lectures, exdates: ["2026-09-09"] };
    const { sessions, source } = classSessions(course, [withCancelled], holidays, range, DEFAULT_SETTINGS);
    expect(source).toBe("calendar");
    expect(sessions).toHaveLength(10);
    expect(sessions.map((s) => s.day)).not.toContain("2026-09-16");
    expect(sessions.map((s) => s.day)).not.toContain("2026-09-09");
    expect(sessions[0]).toMatchObject({ day: "2026-09-07", start: "09:00", minutes: 50 });
  });

  it("falls back to chosen weekdays when the calendar has no classes", () => {
    const s: PlannerSettings = { ...DEFAULT_SETTINGS, weekdays: [2, 4], time: "13:30" };
    const r = classSessions(course, [], holidays, range, s);
    expect(r.source).toBe("weekdays");
    expect(r.sessions).toHaveLength(8);
    expect(r.sessions[0]).toMatchObject({ day: "2026-09-08", start: "13:30", minutes: 50 });
    expect(classSessions(course, [], holidays, range, DEFAULT_SETTINGS).source).toBe("none");
  });

  it("finds exam days from calendar exams and exam deadlines", () => {
    const exam = event("x", { kind: "exam", title: "Midterm", startDate: "2026-09-25", endDate: "2026-09-25", startTime: "09:00", endTime: "10:00" });
    const deadlines: Deadline[] = [
      { id: "d1", courseId: "c1", title: "Quiz exam", kind: "exam", due: "2026-09-14", done: false },
      { id: "d2", courseId: "c1", title: "Old", kind: "exam", due: "2026-09-18", done: true },
      { id: "d3", courseId: "c1", title: "Essay", kind: "assignment", due: "2026-09-21", done: false },
    ];
    expect([...examDays(course, [exam], deadlines, holidays, range)]).toEqual([["2026-09-25", "Midterm"], ["2026-09-14", "Quiz exam"]]);
  });

  it("puts lessons in order into the next classes and names what does not fit", () => {
    const ls = Array.from({ length: 13 }, (_, i) => lesson(`l${i}`, "u1"));
    const p = makePlan(input(ls), "sequence");
    expect(dayOf(p, "l0")).toBe("2026-09-07");
    expect(dayOf(p, "l1")).toBe("2026-09-09");
    expect(dayOf(p, "l4")).toBe("2026-09-18"); // the 16th is a holiday
    expect(p.overflow).toEqual(["l11", "l12"]);
    expect(p.spare).toBe(0);
    expect(p.lastDay).toBe("2026-10-02");
    expect(p.changes.find((c) => c.lessonId === "l0")?.to).toBe(lessonDateFor("2026-09-07", "09:00"));
  });

  it("keeps taught, locked and hand-moved lessons where they are", () => {
    const ls = [
      lesson("a", "u1", { status: "taught", date: lessonDateFor("2026-09-09", "09:00") }),
      lesson("b", "u1", { date: lessonDateFor("2026-09-30", "09:30") }),
      lesson("c", "u1"),
      lesson("d", "u1"),
    ];
    const p = makePlan(input(ls, { locked: new Set(["b"]), moved: new Map([["d", "2026-09-21 09:00"]]) }), "sequence");
    expect(p.changes.map((c) => c.lessonId).sort()).toEqual(["c", "d"]);
    expect(dayOf(p, "c")).toBe("2026-09-07");
    expect(dayOf(p, "d")).toBe("2026-09-21");
    // The locked lesson keeps its own time in the class it sits in.
    expect(p.rows.find((r) => r.kind === "lesson" && r.lessonId === "b")).toMatchObject({ keep: "locked", session: { day: "2026-09-30" } });
    // c and d come after a and b in the curriculum but are planned before them.
    expect(p.outOfOrder).toEqual(["c", "d"]);
    expect(at(ls[1])).toBe("2026-09-30 09:30");
  });

  it("plans again earlier lessons that were not taught, and leaves out undated taught ones", () => {
    const late = { ...range, from: "2026-09-14" };
    const ls = [lesson("missed", "u1", { date: lessonDateFor("2026-09-07", "09:00") }), lesson("done", "u1", { status: "taught" }), lesson("next", "u1")];
    const p = makePlan(input(ls, { range: late }), "sequence");
    expect(p.replanned).toEqual(["missed"]);
    expect(dayOf(p, "missed")).toBe("2026-09-14");
    expect(dayOf(p, "next")).toBe("2026-09-18");
    expect(p.changes.some((c) => c.lessonId === "done")).toBe(false);
  });

  it("keeps exam days free, or not", () => {
    const exams = new Map([["2026-09-09", "Quiz"]]);
    const ls = [lesson("a", "u1"), lesson("b", "u1")];
    const free = makePlan(input(ls, { exams }), "sequence");
    expect(dayOf(free, "b")).toBe("2026-09-11");
    expect(free.rows[1]).toMatchObject({ kind: "exam", title: "Quiz" });
    const notFree = makePlan(input(ls, { exams, keepExamDaysFree: false }), "sequence");
    expect(dayOf(notFree, "b")).toBe("2026-09-09");
    expect(notFree.onExamDay).toEqual(["b"]);
  });

  it("compares plans: catch-up after units and review before exams", () => {
    const ls = [lesson("a1", "u1"), lesson("a2", "u1"), lesson("a3", "u1"), lesson("b1", "u2"), lesson("b2", "u2"), lesson("c1", "u3")];
    const exams = new Map([["2026-09-25", "Midterm"]]);
    const [seq, units, review] = makePlans(input(ls, { exams })) as [Plan, Plan, Plan];
    expect(seq.strategy).toBe("sequence");
    // Classes: 7, 9, 11, 14, (16 holiday), 18, 21, 23, (25 exam), 28, 30 Sep, 2 Oct.
    expect(dayOf(seq, "b1")).toBe("2026-09-14");
    expect(seq.spare).toBe(4); // 11 classes, one on the exam day, 6 lessons

    expect(dayOf(units, "b1")).toBe("2026-09-18"); // one catch-up class after unit 1
    expect(dayOf(units, "c1")).toBe("2026-09-28"); // one after unit 2, then the exam day
    expect(units.buffers).toBe(2);
    expect(units.spare).toBe(2);

    // The class before the midterm (Wed 23rd) is kept for review.
    expect(review.reviews).toBe(1);
    expect(review.rows.find((r) => r.kind === "gap" && r.reason === "review")?.session.day).toBe("2026-09-23");
    expect(dayOf(review, "c1")).toBe("2026-09-21");
  });

  it("gives catch-up classes to the longest units when spare classes are few", () => {
    const ls = [lesson("a1", "u1"), lesson("b1", "u2"), lesson("b2", "u2"), lesson("b3", "u2"), lesson("c1", "u3"), ...Array.from({ length: 5 }, (_, i) => lesson(`d${i}`, "u4"))];
    const p = makePlan(input(ls), "unit-buffers"); // 11 classes, 10 lessons: one spare
    expect(p.buffers).toBe(1);
    expect(dayOf(p, "b3")).toBe("2026-09-14");
    expect(dayOf(p, "c1")).toBe("2026-09-21"); // the catch-up class (18th) follows unit 2, the longest before the last
  });

  it("flags lessons longer than their class", () => {
    const p = makePlan(input([lesson("long", "u1", { durationMinutes: 90 })]), "sequence");
    expect(p.overLong).toEqual(["long"]);
  });
});

describe("outcome mapper", () => {
  const obj = (id: string, text: string, outcomeId?: string, bloom: Lesson["objectives"][number]["bloom"] = "understand") => ({ id, text, bloom, outcomeId });
  const units: Unit[] = [{ id: "u1", courseId: "c1", title: "Cells", position: 1 }, { id: "u2", courseId: "c1", title: "Energy", position: 2 }];
  const ls = [
    lesson("l1", "u1", { objectives: [obj("j1", "Students will be able to explain the cell membrane.", "o1"), obj("j2", "Label organelles", undefined)] }),
    lesson("l2", "u2", { objectives: [obj("j3", "Explain the cell membrane", "o1", "analyze"), obj("j4", "Describe glycolysis", "o2", "remember")] }),
    lesson("l3", null, { objectives: [obj("j5", "Old aim", "gone")] }),
  ];
  const standards = new Map<string, StandardInfo>([
    ["s1", { id: "s1", code: "LS.1", text: "Cells", grouping: "", frameworkId: "f1", frameworkName: "Sample" }],
    ["s2", { id: "s2", code: "LS.2", text: "Energy", grouping: "", frameworkId: "f1", frameworkName: "Sample" }],
    ["s3", { id: "s3", code: "X.1", text: "Other", grouping: "", frameworkId: "f2", frameworkName: "Unused" }],
  ]);

  it("builds the matrix and the findings", () => {
    const cov = coverage({
      course, lessons: ls, units, links: [{ outcomeId: "o1", standardId: "s1" }], standards,
      assessed: [{ outcomeId: "o1", questions: 3, assessments: [{ id: "a1", title: "Quiz" }] }, { outcomeId: "o2", questions: 0, assessments: [] }, { outcomeId: "o3", questions: 0, assessments: [] }],
    });
    expect(cov.columns.map((c) => c.title)).toEqual(["Cells", "Energy", "No unit"]);
    const o1 = cov.rows[0]!;
    expect(o1.cells.map((c) => c.length)).toEqual([1, 1, 0]);
    expect(o1.lessons).toBe(2);
    expect(o1.questions).toBe(3);
    expect(o1.standards.map((s) => s.code)).toEqual(["LS.1"]);
    expect(cov.findings.notTaught.map((o) => o.id)).toEqual(["o3"]);
    expect(cov.findings.notAssessed.map((o) => o.id)).toEqual(["o2", "o3"]);
    expect(cov.findings.lowerOnly.map((o) => o.id)).toEqual(["o2"]);
    expect(cov.findings.noStandard.map((o) => o.id)).toEqual(["o2", "o3"]);
    expect(cov.findings.unlinked.map((r) => r.objectiveId)).toEqual(["j2", "j5"]);
    expect(cov.findings.repeated.map((g) => g.map((r) => r.objectiveId))).toEqual([["j1", "j3"]]);
    expect(cov.findings.uncoveredStandards).toEqual([{ frameworkId: "f1", frameworkName: "Sample", standards: [standards.get("s2")] }]);
  });

  it("does not claim anything about assessments it cannot see", () => {
    const cov = coverage({ course, lessons: ls, units, links: [], standards, assessed: null });
    expect(cov.rows[0]!.questions).toBeNull();
    expect(cov.findings.notAssessed).toEqual([]);
    expect(cov.findings.noStandard).toEqual([]);
  });

  it("finds repeated objectives by wording, not by chance overlap", () => {
    expect(normalizeObjective("SWBAT: Explain   the Cell-Membrane!")).toBe("explain the cell membrane");
    const ref = (id: string, text: string) => ({ lessonId: id, lessonTitle: id, objectiveId: id, text, bloom: "apply" as const });
    const groups = repeatedObjectives([
      ref("a", "Calculate the rate of photosynthesis from oxygen data"),
      ref("b", "calculate the rate of photosynthesis from the oxygen data."),
      ref("c", "Calculate the rate of respiration from carbon dioxide data"),
      ref("d", "Explain"), ref("e", "Explain"),
    ]);
    expect(groups.map((g) => g.map((r) => r.objectiveId))).toEqual([["a", "b"], ["d", "e"]]);
  });
});

describe("standards import", () => {
  it("reads plain lines with codes and group headings", () => {
    const r = parseStandards("Life science:\nLS.1 Explain cells\n- LS.2: Describe energy\n\n# Practice\nAsk questions\n1.2.3 – Plan investigations");
    expect(r.standards).toEqual([
      { code: "LS.1", text: "Explain cells", grouping: "Life science" },
      { code: "LS.2", text: "Describe energy", grouping: "Life science" },
      { code: "", text: "Ask questions", grouping: "Practice" },
      { code: "1.2.3", text: "Plan investigations", grouping: "Practice" },
    ]);
  });

  it("reads spreadsheet rows, with or without a header", () => {
    expect(parseStandards("Strand\tCode\tStandard\nLife\tLS.1\tExplain cells\nLife\tLS.2\t\n").standards).toEqual([
      { code: "LS.1", text: "Explain cells", grouping: "Life" },
    ]);
    expect(parseStandards("Strand\tCode\tStandard\nLife\tLS.1\tExplain cells\nLife\tLS.2\t\n").skipped).toBe(1);
    expect(parseStandards("LS.1\tExplain cells\nLS.2\tDescribe energy").standards.map((s) => s.code)).toEqual(["LS.1", "LS.2"]);
    expect(parseStandards('code,text\nA.1,"Explain, with evidence"\n').standards).toEqual([{ code: "A.1", text: "Explain, with evidence", grouping: "" }]);
    expect(parseStandards("   ").standards).toEqual([]);
  });
});
