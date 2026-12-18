import { describe, expect, it } from "vitest";
import { LESSON_TEMPLATES, applyTemplate, templateComponents } from "./lessonTemplates";
import type { LessonSections, LessonTemplate } from "./types";

describe("lesson templates", () => {
  it("each template's shares add up to the whole class", () => {
    for (const t of LESSON_TEMPLATES) {
      const sum = t.parts.reduce((a, p) => a + p.share, 0);
      expect(sum, t.id).toBeCloseTo(1, 6);
    }
  });

  it.each([30, 45, 50, 75, 90, 110, 180])("fills a %i-minute class exactly", (minutes) => {
    for (const t of LESSON_TEMPLATES) {
      const parts = templateComponents(t, minutes);
      expect(parts.reduce((a, p) => a + p.minutes, 0), `${t.id} @ ${minutes}`).toBe(minutes);
      expect(parts.every((p) => p.minutes >= 1 && Number.isInteger(p.minutes))).toBe(true);
    }
  });

  it("keeps every part even in a very short class, with fresh ids", () => {
    const t = LESSON_TEMPLATES.find((x) => x.id === "active-lecture")!;
    const parts = templateComponents(t, 3);
    expect(parts).toHaveLength(t.parts.length);
    expect(parts.every((p) => p.minutes >= 1)).toBe(true);
    expect(new Set(parts.map((p) => p.id)).size).toBe(parts.length);
  });

  it("follows the template's proportions", () => {
    const lab = templateComponents(LESSON_TEMPLATES.find((x) => x.id === "lab")!, 100);
    expect(lab.map((p) => p.minutes)).toEqual([12, 10, 55, 15, 8]);
  });

  it("fills only empty sections and objectives when a template is used", () => {
    const empty: LessonSections = { preparation: "", introduction: "", content: "", activities: "", assessment: "", homework: "", reflection: "" };
    const t: LessonTemplate = {
      id: "t", name: "Lab", description: "", position: 0, updatedAt: "",
      parts: [{ kind: "activity", title: "Lab work", share: 0.75 }, { kind: "assessment", title: "Quiz", share: 0.25 }],
      sections: { preparation: "Goggles", homework: "Lab report" },
      objectives: ["Measure enzyme activity"],
    };
    const lesson = { durationMinutes: 40, sections: { ...empty, homework: "Read ch. 4" }, objectives: [] };
    const out = applyTemplate(lesson, t);
    expect(out.components.map((c) => c.minutes)).toEqual([30, 10]);
    expect(out.sections.preparation).toBe("Goggles");
    expect(out.sections.homework).toBe("Read ch. 4");
    expect(out.objectives.map((o) => o.text)).toEqual(["Measure enzyme activity"]);

    const mine = [{ id: "o1", text: "Explain osmosis", bloom: "understand" as const }];
    expect(applyTemplate({ ...lesson, objectives: mine }, t).objectives).toBe(mine);
  });
});
