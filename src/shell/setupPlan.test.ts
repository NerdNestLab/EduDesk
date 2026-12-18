import { describe, expect, it } from "vitest";
import { MODULES } from "@/core/modules/registry";
import { defaultYear, presetFor, splitTerms, withDependencies } from "./setupPlan";

describe("splitTerms", () => {
  it("splits a year into back-to-back terms that cover it exactly", () => {
    const terms = splitTerms("2026-09-01", "2027-06-30", "quarters");
    expect(terms.map((t) => t.name)).toEqual(["Quarter 1", "Quarter 2", "Quarter 3", "Quarter 4"]);
    expect(terms[0]?.startDate).toBe("2026-09-01");
    expect(terms[3]?.endDate).toBe("2027-06-30");
    terms.slice(1).forEach((t, i) => {
      const prevEnd = Date.parse(`${terms[i]?.endDate}T00:00:00Z`);
      expect(Date.parse(`${t.startDate}T00:00:00Z`) - prevEnd).toBe(86_400_000); // next day, no gap or overlap
    });
  });

  it("is not shifted by daylight-saving changes", () => {
    // Both semesters straddle a DST change in most time zones that have one.
    expect(splitTerms("2026-03-01", "2026-12-31", "semesters")).toEqual([
      { name: "Semester 1", startDate: "2026-03-01", endDate: "2026-07-31" },
      { name: "Semester 2", startDate: "2026-08-01", endDate: "2026-12-31" },
    ]);
  });

  it("returns no terms for 'none' or an invalid range", () => {
    expect(splitTerms("2026-09-01", "2027-06-30", "none")).toEqual([]);
    expect(splitTerms("2027-06-30", "2026-09-01", "semesters")).toEqual([]);
    expect(splitTerms("", "2026-09-01", "semesters")).toEqual([]);
  });
});

describe("modules", () => {
  it("always includes core modules and every dependency of a chosen module", () => {
    const ids = withDependencies(new Set(["research-to-lesson"]));
    for (const m of MODULES.filter((x) => x.category === "core")) expect(ids).toContain(m.id);
    const deps = (id: string) => MODULES.find((m) => m.id === id)?.dependencies ?? [];
    for (const id of ids) for (const d of deps(id)) expect(ids).toContain(d);
    expect(ids).toEqual(expect.arrayContaining(["ai-assistant", "library"]));
  });

  it("presets only name modules that exist and can be toggled", () => {
    const optional = new Set(MODULES.filter((m) => m.category === "optional").map((m) => m.id));
    for (const level of ["primary", "secondary", "university", "other"] as const) {
      for (const id of presetFor(level)) expect(optional.has(id), `${level}: ${id}`).toBe(true);
    }
  });
});

describe("defaultYear", () => {
  it("starts in the current school year", () => {
    expect(defaultYear(new Date(2026, 11, 18)).name).toBe("2026–2027");
    expect(defaultYear(new Date(2027, 2, 1)).name).toBe("2026–2027");
    expect(defaultYear(new Date(2027, 7, 20)).startDate).toBe("2027-09-01");
  });
});
