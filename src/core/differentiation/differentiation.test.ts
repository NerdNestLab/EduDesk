import { describe, expect, it } from "vitest";
import type { Lesson } from "@/core/data/types";
import { adaptationDocument, adaptationWarnings, fromDraft, fromLesson, lessonHash, readability, syllables } from "./logic";

const lesson = (): Lesson => ({
  id: "l1", courseId: "c1", unitId: null, chapterId: null, title: "Respiration", date: null, durationMinutes: 50, status: "draft",
  objectives: [
    { id: "o1", text: " Describe the stages ", bloom: "understand" },
    { id: "o2", text: "", bloom: "apply" },
  ],
  components: [{ id: "k1", kind: "lecture", title: "Talk", minutes: 30 }, { id: "k2", kind: "activity", title: "Lab", minutes: 20 }],
  sections: { preparation: "", introduction: "Hook.", content: "Glycolysis first.", activities: "", assessment: "", homework: "", reflection: "Went well." },
  resources: [],
  updatedAt: "2026-01-01T00:00:00Z",
} as Lesson);

describe("adaptations", () => {
  it("starts from a copy of the lesson, leaving out the reflection and empty parts", () => {
    const c = fromLesson(lesson());
    expect(c.objectives).toEqual([{ text: "Describe the stages", bloom: "understand", basedOn: "o1" }]);
    expect(c.components.map((x) => x.minutes)).toEqual([30, 20]);
    expect(c.sections).toEqual({ introduction: "Hook.", content: "Glycolysis first." });
  });

  it("notices a changed lesson, but not a changed reflection", () => {
    const l = lesson();
    const h = lessonHash(l);
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(lessonHash({ ...l, sections: { ...l.sections, reflection: "Other" } })).toBe(h);
    expect(lessonHash({ ...l, sections: { ...l.sections, content: "Changed" } })).not.toBe(h);
    expect(lessonHash({ ...l, durationMinutes: 45 })).not.toBe(h);
  });

  it("turns a checked AI draft into content", () => {
    const c = fromDraft({
      title: "x", summary: "Smaller steps.", lessonMinutes: 50, problems: [],
      objectives: [{ text: "List", bloom: "remember", basedOn: "Describe", basedOnId: "o1" }, { text: "New", bloom: "apply", basedOn: "", basedOnId: null }],
      timeline: [{ kind: "activity", title: "Sort", minutes: 700 }],
      sections: { content: "Short." },
      strategies: ["Word bank"],
    });
    expect(c.objectives.map((o) => o.basedOn)).toEqual(["o1", null]);
    expect(c.components[0]!.minutes).toBe(600);
    expect(c.notes).toBe("Smaller steps.");
  });

  it("warns about missing objectives and timeline length", () => {
    const l = lesson();
    const c = fromLesson(l);
    expect(adaptationWarnings(c, l)).toEqual([]);
    const shorter = { ...c, components: [{ kind: "activity" as const, title: "One", minutes: 20, notes: "" }] };
    expect(adaptationWarnings(shorter, l)[0]).toContain("20 minutes");
    const extra = { ...l, objectives: [...l.objectives, { id: "o3", text: "Compare", bloom: "analyze" as const }] };
    expect(adaptationWarnings(c, extra)[0]).toContain("1 of the lesson's objectives has no adapted version");
  });

  it("exports as a document", () => {
    const l = lesson();
    const doc = adaptationDocument({ title: "More support", level: "support", content: { ...fromLesson(l), strategies: ["Word bank"] } }, l, {}, "a4");
    expect(doc.title).toBe("Respiration");
    expect(doc.subtitle).toBe("More support");
    expect(doc.blocks.filter((b) => b.type === "heading").map((b) => (b as { text: string }).text)).toEqual([
      "Learning objectives", "Timeline", "Introduction", "Lecture content", "Strategies",
    ]);
    expect(doc.meta).toContainEqual(["Version", "More support"]);
    const named = adaptationDocument({ title: "Group B", level: "support", content: fromLesson(l) }, l, {}, "a4");
    expect(named.meta).toContainEqual(["Version", "Group B (More support)"]);
    // A title that is just the level is not repeated, and an empty Notes column is left out.
    const plain = adaptationDocument({ title: "Extension", level: "extension", content: fromLesson(l) }, l, {}, "a4");
    expect(plain.meta).toContainEqual(["Version", "Extension"]);
    const table = plain.blocks.find((b) => b.type === "table") as { header: string[] } | undefined;
    expect(table?.header).toEqual(["Length", "Type", "Activity"]);
  });
});

describe("readability", () => {
  it("counts syllables roughly", () => {
    expect(syllables("cat")).toBe(1);
    expect(syllables("table")).toBe(2);
    expect(syllables("respiration")).toBe(4);
    expect(syllables("mitochondria")).toBeGreaterThanOrEqual(4);
  });

  it("measures plain text", () => {
    const easy = readability("The cat sat. The dog ran. We like the sun. It is hot. The bird can fly. I see a tree. You run fast.");
    expect(easy.sentences).toBe(7);
    expect(easy.wordsPerSentence).toBeLessThan(4);
    const hard = readability(
      "Cellular respiration encompasses glycolysis, oxidative decarboxylation, the tricarboxylic acid cycle and oxidative phosphorylation, " +
      "collectively generating adenosine triphosphate through chemiosmotic mechanisms within mitochondrial membranes.",
    );
    expect(hard.sentences).toBe(1);
    expect(hard.grade!).toBeGreaterThan(easy.grade ?? 0);
    expect(hard.longWords).toBeGreaterThan(0.4);
    expect(readability("Short.").grade).toBeNull();
    expect(readability("- one item\n- two items").sentences).toBe(2);
  });
});
