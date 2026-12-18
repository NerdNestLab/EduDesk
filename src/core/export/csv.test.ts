import { describe, expect, it } from "vitest";
import { exportCSV, parseCSV, parseDay, planImport, toCSV, type WorkspaceLists } from "./csv";
import type { Course } from "@/core/data/types";

const course = { id: "c1", code: "BIO 201", name: "Cell Biology", sessionMinutes: 50 } as Course;
const ws: WorkspaceLists = {
  courses: [course], units: [{ id: "u1", courseId: "c1", title: "Membranes", position: 1 }],
  lessons: [], deadlines: [], todos: [], resources: [],
};

describe("CSV", () => {
  it("round-trips quotes, commas and line breaks, and defuses formulas", () => {
    const text = toCSV(["A", "B"], [['He said "hi", twice', "line 1\nline 2"], ["=HYPERLINK(1)", "-5"]]);
    expect(text.startsWith("\uFEFF")).toBe(true);
    expect(parseCSV(text)).toEqual([["A", "B"], ['He said "hi", twice', "line 1\nline 2"], ["'=HYPERLINK(1)", "'-5"]]);
  });

  it("reads semicolon and tab separated files", () => {
    expect(parseCSV("Title;Date\r\nOsmosis;2027-01-15\r\n")).toEqual([["Title", "Date"], ["Osmosis", "2027-01-15"]]);
    expect(parseCSV("Title\tDate\nOsmosis\t2027-01-15")).toEqual([["Title", "Date"], ["Osmosis", "2027-01-15"]]);
  });

  it("accepts only real dates", () => {
    expect(parseDay("2027-1-5")).toBe("2027-01-05");
    expect(parseDay("15.01.2027")).toBe("2027-01-15");
    expect(parseDay("2027-02-30")).toBeNull();
    expect(parseDay("01/15/2027")).toBeNull();
  });

  it("plans a lesson import: units matched or created, bad rows reported, nothing else changed", () => {
    const file = "Lesson title,Unit,Date,Time,Duration,Objectives\n" +
      "Osmosis,membranes,2027-01-15,10:30,75,Explain osmosis; Predict water movement\n" +
      "Diffusion lab,Transport,2027-01-17,,,\n" +
      ",Transport,2027-01-18,,,\n" +
      "Enzymes,,someday,,,\n";
    const plan = planImport(file, "lessons", ws, "c1");
    expect(plan.problem).toBeNull();
    expect(plan.rows.map((r) => r.error === null)).toEqual([true, true, false, false]);
    expect(plan.rows[3]!.error).toContain("someday");
    expect(plan.lessons).toHaveLength(2);
    expect(plan.lessons[0]!.unitId).toBe("u1");
    expect(plan.lessons[0]!.durationMinutes).toBe(75);
    expect(plan.lessons[0]!.objectives.map((o) => o.text)).toEqual(["Explain osmosis", "Predict water movement"]);
    expect(new Date(plan.lessons[0]!.date!).getHours()).toBe(10);
    expect(plan.units).toHaveLength(1);
    expect(plan.units[0]!.title).toBe("Transport");
    expect(plan.lessons[1]!.unitId).toBe(plan.units[0]!.id);
    expect(plan.lessons[1]!.durationMinutes).toBe(50);
  });

  it("needs a course for lessons and a due date for deadlines", () => {
    expect(planImport("Title\nOsmosis\n", "lessons", ws, null).rows[0]!.error).toMatch(/course/);
    expect(planImport("Title,Course\nOsmosis,CHEM 1\n", "lessons", ws, null).rows[0]!.error).toMatch(/CHEM 1/);
    expect(planImport("Title\nExam\n", "deadlines", ws, null).problem).toMatch(/Due date/);
    const d = planImport("Title,Course,Kind,Due date,Done\nUnit 3 exam,bio 201,Exam,2027-03-01,yes\n", "deadlines", ws, null);
    expect(d.deadlines[0]).toMatchObject({ courseId: "c1", kind: "exam", done: true });
  });

  it("exports what it can import", () => {
    const plan = planImport("Title,Date\nOsmosis,2027-01-15\n", "lessons", ws, "c1");
    const again = planImport(exportCSV({ ...ws, lessons: plan.lessons }, "lessons", null), "lessons", ws, null);
    expect(again.rows.every((r) => r.error === null)).toBe(true);
    expect(again.lessons[0]).toMatchObject({ title: "Osmosis", courseId: "c1", date: plan.lessons[0]!.date });
  });
});
