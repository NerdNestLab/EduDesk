import { describe, expect, it } from "vitest";
import { LESSON_TEMPLATES, templateComponents } from "./lessonTemplates";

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
});
