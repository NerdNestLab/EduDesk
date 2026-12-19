import { describe, expect, it } from "vitest";
import type { Course, Lesson } from "@/core/data/types";
import { ALL_SECTIONS, entriesIn, entryProblems, emptyEntry, hoursOf, periods, portfolioDocument, reflectionEntry, reflectionsOf } from "./logic";
import type { Entry, TeachingRecord } from "./types";

const entry = (over: Partial<Entry>): Entry => ({
  id: "e", kind: "development", title: "Workshop", startDate: "2026-02-20", endDate: "2026-02-21", organisation: "Centre", hours: 12,
  description: "Hinge questions.", evidence: [], revision: 1, isSample: false, createdAt: "", updatedAt: "",
  ...over,
});

const record: TeachingRecord = {
  from: "2026-01-01", to: "2026-06-30", studentsCounted: true, developmentHours: 12,
  courses: [{ courseId: "c1", code: "BIO 201", name: "Cell Biology", level: "undergraduate", term: "Spring", lessonsPlanned: 20, lessonsTaught: 18, assessments: 3, adaptations: 4, conceptMaps: 1, documents: 2, students: 28 }],
  strategies: [{ strategy: "Word bank", lessons: 3 }],
};

describe("portfolio", () => {
  it("lists periods with the current academic year first", () => {
    const ps = periods("2026-12-18",
      [{ id: "y1", name: "2025–2026", startDate: "2025-08-24", endDate: "2026-05-14" }, { id: "y2", name: "2026–2027", startDate: "2026-08-24", endDate: "2027-05-14" }],
      [{ id: "t1", yearId: "y2", name: "Fall", startDate: "2026-08-24", endDate: "2026-12-18" }]);
    expect(ps[0]!.label).toBe("Academic year 2026–2027");
    expect(ps.map((p) => p.id)).toEqual(["year:y2", "year:y1", "term:t1", "calendar", "last12"]);
    expect(ps.find((p) => p.id === "last12")).toMatchObject({ from: "2025-12-19", to: "2026-12-18" });
  });

  it("keeps entries that overlap the period", () => {
    const es = [
      entry({ id: "a" }),
      entry({ id: "b", startDate: "2025-05-01", endDate: "2025-05-02" }),
      entry({ id: "c", kind: "service", startDate: "2024-01-01", endDate: null }),
      entry({ id: "d", startDate: null, endDate: null }),
      entry({ id: "e", kind: "award", startDate: "2025-12-01", endDate: null }),
    ];
    expect(entriesIn(es, "2026-01-01", "2026-06-30").map((e) => e.id)).toEqual(["a", "c", "d"]);
    expect(hoursOf(es)).toBe(36);
  });

  it("turns a lesson reflection into an entry with the lesson as evidence", () => {
    const lessons = [
      { id: "l1", courseId: "c1", title: "Respiration", date: "2026-02-02T09:00:00Z", sections: { reflection: "  Too fast. " } },
      { id: "l2", courseId: "c1", title: "Cells", date: null, sections: { reflection: "" } },
    ] as unknown as Lesson[];
    const rs = reflectionsOf(lessons, [{ id: "c1", code: "BIO 201", name: "Cell Biology" } as Course]);
    expect(rs).toEqual([{ lessonId: "l1", title: "Respiration", course: "BIO 201 Cell Biology", date: "2026-02-02", text: "Too fast." }]);
    const e = reflectionEntry(rs[0]!);
    expect(e).toMatchObject({ kind: "reflection", title: "Reflection: Respiration", startDate: "2026-02-02", description: "Too fast.", evidence: [{ kind: "lesson", id: "l1" }] });
    expect(entryProblems(emptyEntry())).toEqual(["Give the entry a title."]);
    expect(entryProblems({ ...e, endDate: "2026-01-01", hours: -2 })).toHaveLength(2);
  });

  it("builds the document from the chosen sections", () => {
    const es = [
      entry({ evidence: [{ kind: "lesson", id: "l1", title: "Respiration", course: "BIO 201", available: true }, { kind: "course", id: "c9", title: "Gone", course: null, available: false }] }),
      entry({ id: "r", kind: "reflection", title: "On pacing", hours: null, startDate: "2026-03-01", endDate: null }),
    ];
    const profile = { name: "A. Teacher", role: "Lecturer", institution: "", statement: "I teach by asking." };
    const doc = portfolioDocument(profile, es, record, { from: "2026-01-01", to: "2026-06-30", sections: ALL_SECTIONS }, "a4");
    expect(doc.subtitle).toBe("A. Teacher");
    expect(doc.meta.map(([k]) => k)).toEqual(["Period", "Role"]);
    const text = JSON.stringify(doc.blocks);
    expect(text).toContain("I teach by asking.");
    expect(text).toContain("18 / 20");
    expect(text).toContain("\"28\"");
    expect(text).toContain("Word bank (3)");
    expect(text).toContain("12 hours of professional development");
    expect(text).toContain("Lesson: Respiration (BIO 201)");
    expect(text).not.toContain("Gone");
    const few = portfolioDocument(profile, es, { ...record, studentsCounted: false }, { from: "2026-01-01", to: "2026-06-30", sections: ["record", "reflection"] }, "a4");
    const fewText = JSON.stringify(few.blocks);
    expect(fewText).not.toContain("I teach by asking.");
    expect(fewText).not.toContain("Students");
    expect(fewText).not.toContain("Workshop");
    expect(fewText).toContain("On pacing");
  });
});
