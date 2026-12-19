import { describe, expect, it } from "vitest";
import type { Course, Lesson } from "@/core/data/types";
import { choiceProblems, countsLine, DEFAULT_OPTIONS, defaultChoices, describeCounts, formatBytes, previewCounts, previewNotes } from "./logic";
import type { PackagePreview } from "./types";

const preview = (over: Partial<PackagePreview> = {}): PackagePreview => ({
  fileName: "Cell Biology.edupkg", packageId: "pkg_1", title: "BIO 201 Cell Biology", createdAt: "2026-12-01T10:00:00Z", appVersion: "0.1.0",
  source: { courseId: "c1", code: "BIO 201", name: "Cell Biology", isMaster: false }, options: DEFAULT_OPTIONS,
  counts: { courses: 1, curriculum_nodes: 5, lessons: 3, outcomes: 1, file_blobs: 2, resource_tags: 4 }, files: 2, totalBytes: 2048,
  filesPresent: 0, libraryMatches: 0, frameworksMatching: [], sharedQuestions: 0, previous: [], originalHere: null, samePackageImportedAt: null, ...over,
});

describe("course packages", () => {
  it("describes counts in a teacher's words, link tables left out", () => {
    expect(describeCounts(preview().counts).map((c) => `${c.n} ${c.label}`)).toEqual(["2 units and chapters", "1 learning outcome", "3 lessons", "2 files"]);
    expect(countsLine({ courses: 1 })).toBe("an empty course");
    expect(countsLine({ curriculum_nodes: 1, lessons: 0 })).toBe("1 unit or chapter");
    expect([formatBytes(10), formatBytes(2048), formatBytes(5 * 1024 * 1024)]).toEqual(["10 B", "2 KB", "5.0 MB"]);
  });

  it("warns about re-imports and matches, quietly otherwise", () => {
    expect(previewNotes(preview())).toEqual([]);
    const notes = previewNotes(preview({ samePackageImportedAt: "2026-12-02T08:00:00Z", originalHere: "Cell Biology", libraryMatches: 1, frameworksMatching: ["NGSS"], sharedQuestions: 2 }));
    expect(notes.map((n) => n.tone)).toEqual(["warning", "info", "info", "info", "info"]);
    expect(notes[0]!.text).toContain(new Date("2026-12-02T08:00:00Z").toLocaleDateString());
    expect(notes[2]!.text).toBe("1 library item has the same file as one here.");
  });

  it("chooses the current term, and asks before replacing", () => {
    const terms = [{ id: "t1", startDate: "2026-09-01", endDate: "2026-12-20" }];
    expect(defaultChoices(preview(), terms, "2026-12-18").termId).toBe("t1");
    expect(defaultChoices(preview(), terms, "2027-01-05").termId).toBeNull();
    expect(defaultChoices(preview({ source: { courseId: "m", code: "", name: "Master", isMaster: true } }), terms, "2026-12-18").termId).toBeNull();

    const p = preview({ previous: [{ importId: "imp1", courseId: "c9", courseName: "Cell Biology", importedAt: "2026-11-01", changedSince: 3 }] });
    const c = { ...defaultChoices(p, [], "2026-12-18"), replaceImportId: "imp1" };
    expect(choiceProblems(c, p, false)).toEqual(['Confirm that "Cell Biology" goes to the Trash.']);
    expect(choiceProblems(c, p, true)).toEqual([]);
    expect(choiceProblems({ ...c, replaceImportId: "gone" }, p, true)).toEqual(["The course to replace is no longer here."]);
    expect(choiceProblems({ ...c, replaceImportId: null, name: "x".repeat(201) }, p, false)).toEqual(["The course name is too long."]);
  });

  it("counts a course from the workspace for the browser preview", () => {
    const course = { id: "c1", outcomes: [{ id: "o", code: "", text: "x" }] } as Course;
    const l = (id: string, courseId: string, res: string[]) =>
      ({ id, courseId, objectives: [{ id: `${id}o`, text: "t", bloom: "apply" }], resources: res.map((r) => ({ resourceId: r, locator: "" })) }) as unknown as Lesson;
    const ls = [l("a", "c1", ["r1", "r2"]), l("b", "c1", ["r1"]), l("z", "c2", ["r9"])];
    expect(previewCounts(course, 1, 2, ls, DEFAULT_OPTIONS)).toEqual({ courses: 1, outcomes: 1, curriculum_nodes: 5, lessons: 2, lesson_objectives: 2, resources: 2 });
    expect(previewCounts(course, 0, 0, ls, { ...DEFAULT_OPTIONS, library: false })).not.toHaveProperty("resources");
  });
});
