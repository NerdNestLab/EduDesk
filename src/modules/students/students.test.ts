import { describe, expect, it } from "vitest";
import { emptyStudent, inCourse, studentName, sortName } from "@/core/students/api";
import { attendanceRate, detectColumns, dueForErasure, makeGroups, planRoster, splitFullName } from "./logic";

describe("class list columns", () => {
  it("recognises headings in any order, case and language", () => {
    const c = detectColumns(["Student ID", "SURNAME", "First Name", "Parent email", "E-mail", "Pronouns"]);
    expect(c.studentNumber).toBe(0);
    expect(c.familyName).toBe(1);
    expect(c.givenName).toBe(2);
    expect(c.guardianContact).toBe(3);
    expect(c.email).toBe(4);
    expect(c.pronouns).toBe(5);
    expect(c.fullName).toBe(-1);
    expect(detectColumns(["Nombre", "Apellidos", "Correo"])).toMatchObject({ givenName: 0, familyName: 1, email: 2 });
  });

  it("splits full names", () => {
    expect(splitFullName("López, María José")).toEqual(["María José", "López"]);
    expect(splitFullName("María José López")).toEqual(["María José", "López"]);
    expect(splitFullName("Cher")).toEqual(["Cher", ""]);
  });

  it("reads rows from a full-name column and skips empty lines", () => {
    const plan = planRoster([
      ["Name", "Student number", "Email"],
      ["Okafor, Ben", "1001", "ben@school.example"],
      ["", "", ""],
      ["Ana Silva", "1002", ""],
    ]);
    expect(plan.error).toBeNull();
    expect(plan.rows.map((r) => [r.givenName, r.familyName, r.studentNumber])).toEqual([["Ben", "Okafor", "1001"], ["Ana", "Silva", "1002"]]);
  });

  it("explains files it cannot read", () => {
    expect(planRoster([["Score", "Grade"], ["1", "A"]]).error).toMatch(/No name column/);
    expect(planRoster([["First name"]]).error).toMatch(/no rows/);
  });
});

describe("random groups", () => {
  const ids = Array.from({ length: 10 }, (_, i) => `s${i}`);

  it("uses every student once", () => {
    const g = makeGroups(ids, "size", 3, 42);
    expect(g.flat().sort()).toEqual([...ids].sort());
    // 10 students in groups of about 3 → 3 groups of 4, 3, 3, never a group of 1.
    expect(g.map((x) => x.length).sort()).toEqual([3, 3, 4]);
  });

  it("makes the number of groups asked for, as equal as possible", () => {
    const g = makeGroups(ids, "count", 4, 7);
    expect(g).toHaveLength(4);
    expect(Math.max(...g.map((x) => x.length)) - Math.min(...g.map((x) => x.length))).toBeLessThanOrEqual(1);
    expect(makeGroups(ids.slice(0, 2), "count", 5, 1)).toHaveLength(2);
  });

  it("is repeatable for a seed and different for another", () => {
    expect(makeGroups(ids, "size", 2, 5)).toEqual(makeGroups(ids, "size", 2, 5));
    expect(makeGroups(ids, "size", 2, 5)).not.toEqual(makeGroups(ids, "size", 2, 6));
  });
});

describe("attendance and retention", () => {
  it("counts late as attended and leaves excused absences out", () => {
    expect(attendanceRate({ present: 6, late: 2, absent: 2, excused: 5 })).toBeCloseTo(0.8);
    expect(attendanceRate({ present: 0, late: 0, absent: 0, excused: 3 })).toBeNull();
  });

  it("finds students past the retention period", () => {
    const s = (id: string, status: "active" | "left", leftOn: string | null) => ({ ...emptyStudent(id), status, leftOn });
    const list = [s("a", "left", "2023-06-30"), s("b", "left", "2025-06-30"), s("c", "active", null), s("d", "left", "2024-12-18")];
    expect(dueForErasure(list, 2, "2026-12-18").map((x) => x.id)).toEqual(["a", "d"]);
    expect(dueForErasure(list, null, "2026-12-18")).toEqual([]);
  });
});

describe("names and rosters", () => {
  it("prefers the preferred name", () => {
    const s = { ...emptyStudent("x"), givenName: "Margarita", preferredName: "Rita", familyName: "Diaz" };
    expect(studentName(s)).toBe("Rita Diaz");
    expect(sortName(s)).toBe("Diaz, Rita");
  });

  it("lists only students still in the course", () => {
    const a = { ...emptyStudent("a"), enrollments: [{ courseId: "c1", enrolledOn: null, leftOn: null }] };
    const b = { ...emptyStudent("b"), enrollments: [{ courseId: "c1", enrolledOn: null, leftOn: "2026-10-01" }] };
    expect(inCourse([a, b], "c1").map((s) => s.id)).toEqual(["a"]);
  });
});
