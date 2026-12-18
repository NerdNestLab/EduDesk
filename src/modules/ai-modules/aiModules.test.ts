import { describe, expect, it } from "vitest";
import type { Finding, PaperResult, TextbookResult } from "@/core/ai/api";
import type { Lesson } from "@/core/data/types";
import { defaultPaperSelection, defaultTextbookSelection, findingLine, locator, paperLesson, textbookPlan } from "./apply";
import { isMeasurable, reviewLesson, reviewScore } from "./reviewChecks";
import { findQuote } from "./shared";

const finding = (status: NonNullable<Finding["check"]>["status"] | null, foundOn: string | null = "722"): Finding => ({
  kind: "results",
  text: "Antigens intermixed within forty minutes.",
  quote: "the two sets of antigens were completely intermixed",
  page: "721",
  check: status ? { status, foundOn } : null,
});

const paper: PaperResult = {
  title: "Membrane proteins move",
  summary: "s",
  findings: [finding("exact"), finding("other_page"), finding("close"), finding("not_found", null)],
  explanation: "Proteins float in the bilayer like boats.",
  objectives: ["Explain lateral diffusion", "Evaluate the cell-fusion evidence"],
  sections: { introduction: "Show two cells fusing.", content: "Walk through the experiment.", activities: "", homework: "Read the paper." },
  discussionQuestions: ["Why use two species?", "What would cold do?"],
};

describe("Research → Lesson", () => {
  it("selects only findings whose words were found in the source", () => {
    const sel = defaultPaperSelection(paper);
    expect(sel.findings).toEqual([true, true, false, false]);
    expect(sel.sections).toMatchObject({ introduction: true, content: true, activities: false, homework: true });
  });

  it("cites the page where the words were found, never an unverified quotation", () => {
    expect(findingLine(finding("other_page"))).toBe("• Result: Antigens intermixed within forty minutes. “the two sets of antigens were completely intermixed” (p. 722)");
    expect(findingLine(finding("close"))).toContain("check the wording");
    const unverified = findingLine(finding("not_found", null));
    expect(unverified).toContain("[Unverified: check the source]");
    expect(unverified).not.toContain("“");
  });

  it("builds the lesson from what the teacher kept, labelled as AI", () => {
    const sel = defaultPaperSelection(paper);
    sel.objectives[1] = false;
    sel.findings[3] = true; // the teacher keeps an unverified one: it stays marked
    const l = paperLesson(paper, sel, { resourceId: "r1", locator: "pp. 721–724", mode: "journal_club", parts: false });
    expect(l.title).toBe("Journal club: Membrane proteins move");
    expect(l.objectives.map((o) => [o.text, o.origin, o.bloom])).toEqual([["Explain lateral diffusion", "ai", "understand"]]);
    expect(l.sections.introduction).toBe("Show two cells fusing.");
    expect(l.sections.content).toContain("Walk through the experiment.");
    expect(l.sections.content).toContain("(p. 722)");
    expect(l.sections.content).toContain("[Unverified: check the source]");
    expect(l.sections.content).toContain("Explanation (AI-written, not from the authors)");
    expect(l.sections.activities).toBe("Discussion questions:\n1. Why use two species?\n2. What would cold do?");
    expect(l.sectionOrigins).toEqual({ introduction: "ai", content: "ai", activities: "ai", homework: "ai" });
    expect(l.resources).toEqual([{ resourceId: "r1", locator: "pp. 721–724" }]);
  });
});

describe("Textbook → Curriculum", () => {
  const book: TextbookResult = {
    units: [
      {
        title: "Cells", pages: "2-3", summary: "", concepts: [], conceptChecks: [], pageStatus: "ok",
        lessons: [
          { title: "Membranes", pages: "2-2", objectives: ["Describe the membrane"], pageStatus: "ok" },
          { title: "Elsewhere", pages: "90", objectives: [], pageStatus: "outside" },
          { title: "No pages", pages: "", objectives: [], pageStatus: "missing" },
        ],
      },
      { title: "Invented", pages: "400-410", summary: "", concepts: [], conceptChecks: [], pageStatus: "outside", lessons: [] },
    ],
  };

  it("leaves out ranges outside the pages sent, and cites lesson or unit pages", () => {
    const sel = defaultTextbookSelection(book);
    expect(sel).toEqual({ units: [true, false], lessons: [[true, false, true], []] });
    const plan = textbookPlan(book, sel, "r9", false);
    expect(plan).toHaveLength(1);
    expect(plan[0]!.lessons.map((l) => [l.title, l.resources[0]!.locator])).toEqual([["Membranes", "p. 2"], ["No pages", "pp. 2–3"]]);
    expect(plan[0]!.lessons[0]!.objectives[0]).toMatchObject({ text: "Describe the membrane", origin: "ai" });
  });

  it("formats locators", () => {
    expect(locator("112-118", "ok", false)).toBe("pp. 112–118");
    expect(locator("pp. 5", "ok", false)).toBe("p. 5");
    expect(locator("2-3", "ok", true)).toBe("parts 2–3");
    expect(locator("2-3", "outside", false)).toBe("");
  });
});

const lesson = (patch: Partial<Lesson> = {}): Lesson => ({
  id: "l1", courseId: "c1", unitId: null, chapterId: null, title: "Osmosis", date: null, durationMinutes: 50, status: "draft",
  objectives: [
    { id: "o1", text: "Explain osmosis in plant cells", bloom: "understand" },
    { id: "o2", text: "Calculate water potential", bloom: "apply" },
  ],
  components: [
    { id: "c1", kind: "intro", title: "Warm-up", minutes: 5 },
    { id: "c2", kind: "activity", title: "Potato osmosis lab", minutes: 30 },
    { id: "c3", kind: "assessment", title: "Exit ticket", minutes: 10 },
  ],
  sections: {
    preparation: "", introduction: "Show wilted lettuce.", content: "Water moves across membranes by osmosis.",
    activities: "Measure potato mass in salt solutions and calculate water potential.", assessment: "Exit ticket.", homework: "", reflection: "",
  },
  resources: [],
  updatedAt: "",
  ...patch,
});

describe("Lesson Reviewer checks", () => {
  it("knows measurable objectives", () => {
    expect(isMeasurable("Explain osmosis")).toBe(true);
    expect(isMeasurable("Students will be able to calculate water potential")).toBe(true);
    expect(isMeasurable("Sketch a membrane")).toBe(true);
    expect(isMeasurable("Understand osmosis")).toBe(false);
    expect(isMeasurable("Know the parts of a cell")).toBe(false);
    expect(isMeasurable("Be aware of safety")).toBe(false);
  });

  it("passes a well-planned lesson", () => {
    const checks = reviewLesson(lesson());
    expect(checks.filter((c) => c.level !== "good").map((c) => c.id)).toEqual([]);
    expect(reviewScore(checks)).toBe(100);
  });

  it("finds the usual problems", () => {
    const checks = reviewLesson(lesson({
      objectives: [
        { id: "o1", text: "Understand osmosis", bloom: "understand" },
        { id: "o2", text: "Define diffusion", bloom: "remember" },
        { id: "o3", text: "List photosynthesis pigments", bloom: "remember" },
      ],
      components: [{ id: "c1", kind: "lecture", title: "Talk", minutes: 60 }],
      sections: { preparation: "", introduction: "", content: "Osmosis and diffusion.", activities: "", assessment: "", homework: "", reflection: "" },
    }));
    const byId = Object.fromEntries(checks.map((c) => [c.id, c])) as Record<string, (typeof checks)[number]>;
    expect(byId["obj-measurable"]!.level).toBe("improve");
    expect(byId["obj-bloom"]!.level).toBe("improve");
    expect(byId["time-over"]!.title).toBe("Timeline runs 10 min over");
    expect(byId["time-lecture"]).toBeDefined();
    expect(byId.assess!.level).toBe("missing");
    expect(byId.align!.detail).toContain("List photosynthesis pigments");
    expect(byId["content-empty"]!.title).toBe("Empty: introduction, activities");
    expect(reviewScore(checks)).toBeLessThan(50);
  });

  it("asks for objectives and a timeline when there are none", () => {
    const ids = reviewLesson(lesson({ objectives: [], components: [] })).filter((c) => c.level === "missing").map((c) => c.id);
    expect(ids).toEqual(["obj-none", "time-none"]);
  });
});

describe("quotation marking", () => {
  it("finds the words despite line breaks, hyphen spacing and case", () => {
    const text = "Within forty minutes the two sets of\nantigens were COMPLETELY intermixed over the surface.";
    const at = findQuote(text, "the two sets of antigens were completely intermixed");
    expect(at && text.slice(at[0], at[1])).toBe("the two sets of\nantigens were COMPLETELY intermixed");
    expect(findQuote(text, "nothing like this at all here")).toBeNull();
  });
});
