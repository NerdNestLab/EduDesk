import { describe, expect, it } from "vitest";
import type { Lesson, Resource } from "@/core/data/types";
import { DEFAULT_LESSON_EXPORT, defaultPaper, lessonDocument, safeFileName, textBlocks } from "./document";

const lesson: Lesson = {
  id: "l1", courseId: "c1", unitId: null, chapterId: null, title: "Membranes", date: "2027-01-18T09:00:00",
  durationMinutes: 50, status: "draft", updatedAt: "",
  objectives: [{ id: "o1", text: "Explain fluidity", bloom: "understand" }, { id: "o2", text: "  ", bloom: "apply" }],
  components: [
    { id: "c1", kind: "intro", title: "Warm-up", minutes: 10 },
    { id: "c2", kind: "lecture", title: "Model", minutes: 55 },
  ],
  sections: { preparation: "", introduction: "Ask why oil and water separate.", content: "", activities: "", assessment: "", homework: "", reflection: "Went well." },
  resources: [{ resourceId: "r1", locator: "p. 720" }, { resourceId: "gone", locator: "" }],
};
const resource: Resource = {
  id: "r1", title: "Fluid mosaic", kind: "article", courseId: null, blob: null, originalName: null, url: null, doi: null,
  citation: { type: "article-journal", title: "The fluid mosaic model of the structure of cell membranes", author: [{ family: "Singer", given: "S. J." }], issued: { "date-parts": [[1972]] }, "container-title": "Science" },
  notes: "", tags: [], collectionIds: [], createdAt: "", updatedAt: "",
};

describe("lesson documents", () => {
  it("holds objectives, timeline, chosen sections and references", () => {
    const doc = lessonDocument(lesson, { resources: [resource], locale: "en-US" }, { ...DEFAULT_LESSON_EXPORT, paper: "a4" });
    const kinds = doc.blocks.map((b) => (b.type === "heading" ? b.text : b.type));
    expect(kinds).toEqual(["Learning objectives", "list", "Timeline", "table", "Introduction", "paragraph", "References", "paragraph"]);
    const objectives = doc.blocks[1];
    expect(objectives?.type === "list" && objectives.items).toEqual([[{ text: "Explain fluidity" }]]);
    const table = doc.blocks[3];
    expect(table?.type === "table" && table.rows).toEqual([["0–10", "10 min", "Introduction", "Warm-up"], ["10–1:05", "55 min", "Lecture", "Model"]]);
    const ref = doc.blocks[7];
    expect(ref?.type === "paragraph" && ref.runs.some((r) => r.italic && r.text.includes("Science"))).toBe(true);
    expect(doc.meta).toEqual([["Date", "Monday, January 18, 2027, 9:00 AM"], ["Duration", "50 minutes"]]);
  });

  it("leaves the after-class reflection out unless chosen, and MLA calls the list Works Cited", () => {
    const doc = lessonDocument(lesson, { resources: [resource] }, { ...DEFAULT_LESSON_EXPORT, sections: ["reflection"], style: "mla", paper: "a4" });
    expect(doc.blocks.some((b) => b.type === "heading" && b.text === "Reflection (after class)")).toBe(true);
    expect(doc.blocks.some((b) => b.type === "heading" && b.text === "Works Cited")).toBe(true);
    expect(lessonDocument(lesson, { resources: [resource] }, { ...DEFAULT_LESSON_EXPORT, paper: "a4" }).blocks
      .some((b) => b.type === "heading" && b.text.startsWith("Reflection"))).toBe(false);
  });
});

describe("plain text to blocks", () => {
  it("finds paragraphs and lists", () => {
    expect(textBlocks("First line\nsame paragraph\n\n- one\n- two\n  continued\n1. a\n2) b\nAfter")).toEqual([
      { type: "paragraph", runs: [{ text: "First line same paragraph" }] },
      { type: "list", ordered: false, items: [[{ text: "one" }], [{ text: "two" }, { text: " continued" }]] },
      { type: "list", ordered: true, items: [[{ text: "a" }], [{ text: "b" }]] },
      { type: "paragraph", runs: [{ text: "After" }] },
    ]);
  });
});

describe("helpers", () => {
  it("chooses paper by region and makes safe file names", () => {
    expect(defaultPaper("en-US")).toBe("us-letter");
    expect(defaultPaper("en-PH")).toBe("us-letter");
    expect(defaultPaper("de-DE")).toBe("a4");
    expect(defaultPaper("en")).toBe("a4");
    expect(safeFileName('BIO 201: "Cells"/Membranes?. ', "pdf")).toBe("BIO 201 Cells Membranes.pdf");
    expect(safeFileName("  ", "docx")).toBe("EduDesk export.docx");
  });
});
