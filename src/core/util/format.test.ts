import { describe, expect, it } from "vitest";
import { formatDate, parseIso } from "./format";

describe("dates without a time", () => {
  // West of Greenwich, new Date("2026-12-18") is still the 17th; a bare date must stay the 18th.
  it("are read as that day in local time", () => {
    const d = parseIso("2026-12-18");
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 11, 18, 0]);
    expect(formatDate("2026-12-18", { day: "numeric" })).toBe("18");
  });

  it("leave date-times alone", () => {
    expect(parseIso("2026-12-18T10:30:00Z").getTime()).toBe(Date.UTC(2026, 11, 18, 10, 30));
  });
});
