import { describe, expect, it } from "vitest";
import type { Paper, PaperQuestion, Rubric, Version } from "./api";
import {
  answerSummary, assessmentTotals, blankAssessment, blankQuestion, blankRubric, changeKind, newItem, parseGift, poolMatches,
  rubricMax, versionsDocument,
} from "./model";

describe("blank questions", () => {
  it("come with the parts their kind needs", () => {
    expect(blankQuestion("single", "c1").body.options.filter((o) => o.correct)).toHaveLength(1);
    expect(blankQuestion("true_false", null).body.answer).toBe(true);
    expect(blankQuestion("essay", null).points).toBe(10);
    expect(blankQuestion("matching", null).body.pairs).toHaveLength(3);
  });

  it("keep the stem and options when the kind changes", () => {
    const q = { ...blankQuestion("multiple", "c1"), stem: "Which are organelles?" };
    q.body.options = q.body.options.map((o, i) => ({ ...o, text: `o${i}`, correct: i > 0 }));
    const single = changeKind(q, "single");
    expect(single.stem).toBe("Which are organelles?");
    expect(single.body.options.map((o) => o.text)).toEqual(["o0", "o1", "o2", "o3"]);
    expect(single.body.options.filter((o) => o.correct).map((o) => o.text)).toEqual(["o1"]);
    expect(changeKind(q, "essay").points).toBe(10);
  });

  it("summarise their answer", () => {
    const n = blankQuestion("numeric", null);
    n.body.value = 4;
    n.body.tolerance = 0.5;
    n.body.unit = "mol";
    expect(answerSummary(n)).toBe("4 ± 0.5 mol");
    expect(answerSummary({ ...blankQuestion("true_false", null), body: { ...n.body, answer: false } })).toBe("False");
  });
});

describe("pools and totals", () => {
  const q = (id: string, courseId: string | null, tags: string[], points = 1) => ({ ...blankQuestion("single", courseId), id, tags, points });
  const bank = [q("a", "c1", ["Cells"]), q("b", "c1", ["energy"]), q("c", null, ["cells"], 2), q("d", "c2", ["cells"])];

  it("match like the desktop app does: course or shared, any tag, any case", () => {
    const pool = { count: 2, tags: ["CELLS"], kinds: [], difficulties: [], includeShared: true };
    expect(poolMatches(pool, "c1", bank, new Set()).map((x) => x.id)).toEqual(["a", "c"]);
    expect(poolMatches({ ...pool, includeShared: false }, "c1", bank, new Set()).map((x) => x.id)).toEqual(["a"]);
    expect(poolMatches(pool, "c1", bank, new Set(["a"])).map((x) => x.id)).toEqual(["c"]);
  });

  it("count questions and points, and say when a pool is short", () => {
    const a = blankAssessment("c1");
    const pool = newItem("pool");
    pool.title = "Cells";
    pool.pool = { count: 3, tags: ["cells"], kinds: [], difficulties: [], includeShared: true };
    a.items = [newItem("section"), newItem("question", "b"), pool];
    const t = assessmentTotals(a, bank);
    expect(t.count).toBe(4);
    expect(t.points).toBe(1 + 3 * 1.5);
    expect(t.short).toEqual(["Cells: 2 of 3 questions available"]);
  });

  it("give a rubric's highest score from its top level and weights", () => {
    const r = blankRubric(null);
    r.criteria[0]!.weight = 2;
    expect(rubricMax(r)).toBe(4 * 4);
  });
});

describe("GIFT import", () => {
  const gift = `
// A comment line
$CATEGORY: $course$/Biology/Cells

::Organelle::Which organelle makes ATP? {
  =Mitochondrion # Right
  ~Ribosome
  ~Nucleus
}

The cell membrane is made of a lipid bilayer. {T}

Which are found in plant cells? {
  ~%50%Chloroplast
  ~%50%Cell wall
  ~%-100%Centriole
}

Name the energy currency of the cell. {=ATP =adenosine triphosphate}

How many chromosomes does a human body cell have? {#46:0}

Water boils at {#99..101} degrees Celsius at sea level.

Match the organelle to its job. {
  =Ribosome -> protein synthesis
  =Lysosome -> digestion
}

Explain osmosis in your own words. {}

This one has no answers at all.
`;

  it("reads every supported kind and says which it could not read", () => {
    const { questions, problems } = parseGift(gift, "c1");
    expect(questions.map((q) => q.kind)).toEqual(["single", "true_false", "multiple", "short", "numeric", "numeric", "matching", "essay"]);
    expect(problems).toEqual(["Question 9: no answer part in { } was found."]);
    const [mc, tf, multi, short, num, range, match, essay] = questions;
    expect(mc!.stem).toBe("Which organelle makes ATP?");
    expect(mc!.tags).toEqual(["Organelle", "Cells"]);
    expect(mc!.body.options.map((o) => [o.text, o.correct])).toEqual([["Mitochondrion", true], ["Ribosome", false], ["Nucleus", false]]);
    expect(tf!.body.answer).toBe(true);
    expect(multi!.body.options.filter((o) => o.correct).map((o) => o.text)).toEqual(["Chloroplast", "Cell wall"]);
    expect(short!.body.answers).toEqual(["ATP", "adenosine triphosphate"]);
    expect([num!.body.value, num!.body.tolerance]).toEqual([46, 0]);
    expect([range!.body.value, range!.body.tolerance]).toEqual([100, 1]);
    expect(range!.stem).toBe("Water boils at _____ degrees Celsius at sea level.");
    expect(match!.body.pairs).toEqual([{ left: "Ribosome", right: "protein synthesis" }, { left: "Lysosome", right: "digestion" }]);
    expect(essay!.stem).toBe("Explain osmosis in your own words.");
    expect(questions.every((q) => q.origin === "imported" && q.courseId === "c1")).toBe(true);
  });

  it("keeps escaped characters as text", () => {
    const { questions } = parseGift("What is 2 \\= 2 \\{true\\}? {=yes ~no}", null);
    expect(questions[0]!.stem).toBe("What is 2 = 2 {true}?");
  });
});

describe("printing", () => {
  const pq = (number: number, kind: PaperQuestion["kind"], extra: Partial<PaperQuestion> = {}): PaperQuestion => ({
    number, questionId: `q${number}`, questionUpdatedAt: "", kind, stem: `Stem ${number}`, points: 1, options: [], left: [], right: [],
    lines: 0, unit: "", key: "", guidance: "", explanation: "", rubricId: null, ...extra,
  });
  const paper = (label: string): Paper => ({
    label, title: "Cells quiz", kind: "quiz", instructions: "Answer every question.", durationMinutes: 20, questionCount: 4, totalPoints: 13,
    sections: [
      { title: "", body: "", questions: [pq(1, "single", { options: ["A1", "B1"], key: "B" }), pq(2, "numeric", { unit: "mol", key: "4 mol" })] },
      { title: "Part B", body: "", questions: [pq(3, "matching", { left: ["x", "y"], right: ["2", "1"], key: "1 B, 2 A" }), pq(4, "essay", { points: 10, lines: 6, rubricId: "r1", guidance: "Two points." })] },
    ],
  });
  const version = (label: string): Version => ({ id: label, assessmentId: "a", label, createdAt: "", stale: false, paper: paper(label) });
  const rubrics = [{ ...blankRubric(null), id: "r1", title: "Essay rubric" } as Rubric];

  it("lays out a paper with lettered options, answer lines and a matching table", () => {
    const doc = versionsDocument([version("A")], { courseLabel: "BIO 201", rubrics }, { content: "paper", paper: "a4", nameLine: true, showPoints: true });
    expect(doc.subtitle).toBe("Quiz · Version A");
    expect(doc.meta).toContainEqual(["Time", "20 minutes"]);
    const types = doc.blocks.map((b) => b.type);
    expect(types).toContain("lines");
    expect(types).not.toContain("pageBreak");
    expect(doc.blocks).toContainEqual({ type: "list", ordered: true, letters: true, items: [[{ text: "A1" }], [{ text: "B1" }]] });
    expect(doc.blocks).toContainEqual(expect.objectContaining({ type: "table", rows: [["1", "x", "", "A", "2"], ["2", "y", "", "B", "1"]] }));
    expect(JSON.stringify(doc.blocks)).not.toContain("4 mol");
  });

  it("puts each version and each key on its own pages", () => {
    const doc = versionsDocument([version("A"), version("B")], { courseLabel: "BIO 201", rubrics }, { content: "both", paper: "us-letter", nameLine: false, showPoints: false });
    expect(doc.blocks.filter((b) => b.type === "pageBreak")).toHaveLength(3);
    const headings = doc.blocks.filter((b) => b.type === "heading" && b.level === 1).map((b) => (b as { text: string }).text);
    expect(headings).toEqual(["Version A", "Version B", "Answer key · Version A", "Answer key · Version B"]);
    const key = doc.blocks.find((b) => b.type === "table" && b.header[0] === "#") as { rows: string[][] };
    expect(key.rows).toEqual([["1", "B", "1"], ["2", "4 mol", "1"], ["3", "1 B, 2 A", "1"], ["4", "Rubric: Essay rubric", "10"]]);
    expect(doc.blocks[0]).not.toEqual({ type: "pageBreak" });
  });
});
