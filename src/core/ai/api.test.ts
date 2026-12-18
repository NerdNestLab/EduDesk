import { describe, expect, it } from "vitest";
import { bloomFor, objectiveLines } from "@/modules/lessons/AiProposals";
import { formatCost, rehydrate } from "./api";

describe("rehydrate", () => {
  it("puts the real names back, leaving unknown placeholders alone", () => {
    const map = { "[NAME_1]": "María José", "[NAME_10]": "Tom Chen", "[EMAIL_1]": "a@b.org" };
    expect(rehydrate("Pair [NAME_1] with [NAME_10]; mail [EMAIL_1] or [NAME_3].", map))
      .toBe("Pair María José with Tom Chen; mail a@b.org or [NAME_3].");
  });
});

describe("objective suggestions", () => {
  it("strips bullets, numbering and headings", () => {
    expect(objectiveLines("Objectives:\n1. Explain osmosis\n- **Compare** diffusion and osmosis\n• Design a test\n\n")).toEqual([
      "Explain osmosis",
      "Compare diffusion and osmosis",
      "Design a test",
    ]);
  });
  it("guesses the Bloom level from the verb", () => {
    expect(bloomFor("Explain osmosis")).toBe("understand");
    expect(bloomFor("Students will be able to design an experiment")).toBe("create");
    expect(bloomFor("Compare two models")).toBe("analyze");
    expect(bloomFor("Something vague")).toBe("understand");
  });
});

describe("formatCost", () => {
  it("formats estimates", () => {
    expect(formatCost(null)).toBe("—");
    expect(formatCost(0)).toBe("$0");
    expect(formatCost(0.004)).toBe("<$0.01");
    expect(formatCost(1.234)).toBe("$1.23");
  });
});
