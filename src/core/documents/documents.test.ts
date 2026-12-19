import { describe, expect, it } from "vitest";
import type { Lesson } from "@/core/data/types";
import cases from "./fit-cases.json";
import { fitScale, indent, lines, INSET_X } from "./fit";
import { deckToHandout, lessonHash, lessonToDeck, lessonToHandout, textParas } from "./generate";
import { LAYOUTS, THEMES, changeLayout, layoutOf, slideTitle, slotDef, slotText } from "./layouts";
import { formatParas, formatRuns, parseParas, parseRuns } from "./markup";
import { addSlide, deleteSlide, duplicateSlide, moveSlide, newSlide, setList, setText } from "./model";
import type { ListStyle, Slide } from "./types";

describe("shrink to fit", () => {
  it("matches the cases shared with Rust", () => {
    expect(cases.cases.length).toBeGreaterThanOrEqual(10);
    for (const c of cases.cases) {
      const def = slotDef(c.layout, c.slot)!;
      const paras = c.paras.map((p) => ({ level: p.level, runs: [{ text: p.text }] }));
      c.paras.forEach((p, i) => {
        const size = def.sizes[p.level]!;
        const avail = def.w - 2 * INSET_X - indent(c.list as ListStyle, p.level);
        expect(lines(p.text, Math.max(avail, size), size), c.name).toBe(c.lines[i]);
      });
      expect(fitScale(def, c.list as ListStyle, paras), c.name).toBe(c.scale);
    }
  });
  it("counts characters, not UTF-16 units", () => {
    expect(lines("😀".repeat(10), 10 * 0.52 * 10, 10)).toBe(1);
  });
});

describe("markup", () => {
  it("reads bold, italic, levels and escapes", () => {
    expect(parseRuns("a **b** *c* ***d***")).toEqual([
      { text: "a " }, { text: "b", bold: true }, { text: " " }, { text: "c", italic: true }, { text: " " }, { text: "d", bold: true, italic: true },
    ]);
    expect(parseRuns("2 \\* 3 = 6 and \\\\")).toEqual([{ text: "2 * 3 = 6 and \\" }]);
    expect(parseRuns("an *open star")).toEqual([{ text: "an *open star" }]);
    expect(parseRuns("x **y")).toEqual([{ text: "x **y" }]);
    const p = parseParas("Top\n\tSub\n    Subsub\n\t\t\t\t\t\tdeep\n\nafter blank\n\n\n");
    expect(p.map((x) => x.level)).toEqual([0, 1, 2, 4, 0, 0]);
    expect(p.map((x) => x.runs.map((r) => r.text).join(""))).toEqual(["Top", "Sub", "Subsub", "deep", "", "after blank"]);
  });
  it("writes what it reads", () => {
    for (const text of ["plain", "**bold** and *it*", "a ***both*** b", "\tlevel *one*", "stars \\* kept", "**a***b*"]) {
      expect(formatParas(parseParas(text))).toBe(text);
    }
    // Runs from elsewhere (an import): spaces stay outside markers, neighbours merge.
    expect(formatRuns([{ text: "Name ", bold: true }, { text: "three", bold: true }, { text: " stages " }])).toBe("**Name three** stages ");
    const runs = [{ text: "x*y" }, { text: " bold ", bold: true }, { text: "it", italic: true }];
    expect(parseRuns(formatRuns(runs))).toEqual([{ text: "x*y " }, { text: "bold", bold: true }, { text: " " }, { text: "it", italic: true }]);
  });
});

describe("layouts and editing", () => {
  it("has the layouts and themes Rust has", () => {
    expect(LAYOUTS.map((l) => l.id)).toEqual(["title", "section", "title_content", "two_content", "comparison", "content_image", "image_caption", "title_only", "quote", "blank"]);
    expect(THEMES).toHaveLength(6);
    expect(layoutOf("nope").id).toBe("blank");
  });

  it("moves content by role when the layout changes", () => {
    let s = newSlide("comparison");
    s = setText(s, "title", "Compare");
    s = setText(s, "head", "Plants");
    s = setText(s, "body", "Chloroplasts\nMitochondria");
    s = setText(s, "head2", "Animals");
    s = setText(s, "body2", "Mitochondria");
    const two = changeLayout(s, "two_content").slide;
    expect(slideTitle(two)).toBe("Compare");
    // Heads have no place of their own: the first goes to the first body, and what is left over
    // ends up in the last text box, so nothing is lost.
    expect(slotText(two.slots.body)).toBe("Plants");
    expect(slotText(two.slots.body2)).toBe("Chloroplasts\nMitochondria\nAnimals\nMitochondria");
    const blank = changeLayout(s, "blank").slide;
    expect(blank.slots).toEqual({});
    expect(blank.notes).toContain("Chloroplasts");
    const img: Slide = { ...newSlide("content_image"), slots: { image: { type: "image", sha256: "a".repeat(64), ext: "png", w: 4, h: 3, alt: "", fit: "contain" } } };
    expect(changeLayout(img, "image_caption").slide.slots.image).toBeDefined();
    expect(changeLayout(img, "title_content").lostPicture).toBe(true);
  });

  it("edits the slide list", () => {
    let slides = [newSlide("title")];
    ({ slides } = addSlide(slides, 0, "title_content"));
    ({ slides } = addSlide(slides, 1, "quote"));
    expect(slides.map((s) => s.layout)).toEqual(["title", "title_content", "quote"]);
    const dup = duplicateSlide(slides, 1);
    expect(dup.slides).toHaveLength(4);
    expect(dup.slides[2]!.id).not.toBe(slides[1]!.id);
    expect(moveSlide(slides, 2, 0).map((s) => s.layout)).toEqual(["quote", "title", "title_content"]);
    expect(deleteSlide(slides, 2)).toMatchObject({ index: 1 });
    expect(new Set(slides.map((s) => s.id)).size).toBe(3);
    let t = setText(slides[1]!, "body", "a\nb");
    expect(t.slots.body).toMatchObject({ type: "text", list: "bullet" });
    t = setList(t, "body", "number");
    expect(t.slots.body).toMatchObject({ list: "number" });
    expect(setText(t, "body", "  ").slots.body).toBeUndefined();
    expect(setText(t, "nope", "x")).toBe(t);
  });
});

const lesson: Lesson = {
  id: "l1", courseId: "c1", unitId: null, chapterId: null, title: "Cellular respiration", date: null, durationMinutes: 50, status: "draft",
  objectives: [{ id: "o1", text: "Name the stages", bloom: "remember" } as Lesson["objectives"][number]],
  components: [{ id: "k1", kind: "lecture", title: "Mini lecture", minutes: 15 } as Lesson["components"][number]],
  sections: {
    preparation: "Print the handout", introduction: "Why do we breathe faster when we run?",
    content: Array.from({ length: 12 }, (_, i) => `- Point ${i + 1} about the mitochondria and the stages of respiration`).join("\n"),
    activities: "1. Label the diagram\n2. Compare with a partner", assessment: "", homework: "Read pages 40–45", reflection: "Went well",
  },
  resources: [], updatedAt: "",
};

describe("lesson → presentation → handout", () => {
  it("drafts a deck from the lesson without losing text", () => {
    const deck = lessonToDeck(lesson);
    const titles = deck.map(slideTitle);
    expect(titles[0]).toBe("Cellular respiration");
    expect(deck[0]!.notes).toBe("Print the handout");
    expect(titles).toContain("Learning objectives");
    expect(titles).toContain("Today");
    expect(titles.filter((t) => t.startsWith("Key ideas")).length).toBeGreaterThan(1);
    expect(titles[titles.length - 1]).toBe("Questions?");
    // Every content point is on a slide, and no box needs to shrink below 80 %.
    const all = deck.flatMap((s) => Object.values(s.slots)).map(slotText).join("\n");
    for (let i = 1; i <= 12; i++) expect(all).toContain(`Point ${i} about`);
    expect(all).not.toContain("Went well");
    for (const s of deck) {
      const body = s.slots.body;
      if (body?.type === "text") expect(fitScaleOf(s)).toBeGreaterThanOrEqual(0.8);
    }
    expect(new Set(deck.map((s) => s.id)).size).toBe(deck.length);
  });

  it("makes handouts", () => {
    const h = lessonToHandout(lesson);
    expect(h[0]).toMatchObject({ type: "paragraph" });
    expect(h).toContainEqual({ type: "heading", level: 1, text: "Activity" });
    expect(h[h.length - 1]).toEqual({ type: "lines", count: 8 });
    const deck = lessonToDeck(lesson);
    deck[1] = { ...deck[1]!, hidden: true };
    const fromDeck = deckToHandout(deck);
    const heads = fromDeck.filter((b) => b.type === "heading").map((b) => (b as { text: string }).text);
    expect(heads).not.toContain("Learning objectives");
    expect(heads[0]).toBe("Cellular respiration");
  });

  it("hashes the lesson to tell when it changed", () => {
    expect(lessonHash(lesson)).toBe(lessonHash({ ...lesson, updatedAt: "later" }));
    expect(lessonHash(lesson)).not.toBe(lessonHash({ ...lesson, title: "Other" }));
    expect(textParas("Para one\n\n- a\n- b")).toHaveLength(3);
  });
});

function fitScaleOf(s: Slide): number {
  const body = s.slots.body;
  const def = slotDef(s.layout, "body")!;
  return body?.type === "text" ? fitScale(def, body.list, body.paras) : 1;
}
