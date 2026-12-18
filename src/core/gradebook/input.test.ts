import { describe, expect, it } from "vitest";
import { formatCell, parseCellInput, parseTSV, toTSV } from "./input";

const value = (text: string, max = 20) => {
  const p = parseCellInput(text, max);
  if (p.kind !== "value") throw new Error(p.message);
  return p;
};

describe("cell input", () => {
  it("reads points, fractions and percentages against the column maximum", () => {
    expect(value("8").points).toBe(8);
    expect(value(" 8.5 ").points).toBe(8.5);
    expect(value("8,5").points).toBe(8.5);
    expect(value("17/20", 10).points).toBe(8.5);
    expect(value("85%").points).toBe(17);
    expect(value("1,000", 1000).points).toBe(1000);
    expect(value("2/3", 10).points).toBe(6.6667);
  });

  it("reads excused, missing, empty and late marks", () => {
    expect(value("EX")).toMatchObject({ points: null, status: "excused", late: null });
    expect(value("exc").status).toBe("excused");
    expect(value("m")).toMatchObject({ points: null, status: "missing" });
    expect(value("Missing").status).toBe("missing");
    expect(value("")).toMatchObject({ points: null, status: "", late: null });
    expect(value("8L")).toMatchObject({ points: 8, late: true });
    expect(value("m l")).toMatchObject({ status: "missing", late: true });
  });

  it("refuses what is not a score, and typos above twice the maximum", () => {
    expect(parseCellInput("abc", 10).kind).toBe("error");
    expect(parseCellInput("-3", 10).kind).toBe("error");
    expect(parseCellInput("5/0", 10).kind).toBe("error");
    const p = parseCellInput("85", 10);
    expect(p.kind === "error" && p.message).toContain("twice the maximum");
    expect(parseCellInput("20", 10).kind).toBe("value");
  });

  it("shows cells the way they are typed, so copy and paste round-trip", () => {
    for (const v of [{ points: 8.5, status: "" as const }, { points: null, status: "excused" as const }, { points: null, status: "missing" as const }]) {
      const back = value(formatCell(v), 10);
      expect({ points: back.points, status: back.status }).toEqual(v);
    }
    expect(formatCell({ points: 6.66666, status: "" })).toBe("6.67");
    expect(formatCell(undefined)).toBe("");
  });
});

describe("spreadsheet clipboard", () => {
  it("reads what Excel copies", () => {
    expect(parseTSV("8\t9\r\n7\t\r\n")).toEqual([["8", "9"], ["7", ""]]);
    expect(parseTSV("single")).toEqual([["single"]]);
    expect(parseTSV('"a\tb"\t"say ""hi"""\n"two\nlines"\tx')).toEqual([["a\tb", 'say "hi"'], ["two\nlines", "x"]]);
  });

  it("writes what it reads", () => {
    const rows = [["8", "EX"], ["M", "a\tb"]];
    expect(parseTSV(toTSV(rows))).toEqual(rows);
  });
});
