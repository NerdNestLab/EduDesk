import { describe, expect, it } from "vitest";
import { MODULES } from "@/core/modules/registry";
import { addressProblem, downloadState, EMPTY_FILTER, facet, filterEntries, progressLabel } from "./logic";
import type { LibraryEntry } from "./types";

const entry = (over: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id: "bio", kind: "package", title: "Cell Biology", summary: "Cells, respiration and photosynthesis",
  subjects: ["Biology"], levels: ["Grade 10"], language: "en", licence: "CC BY 4.0", author: "Science Department",
  version: "1.0.0", updated: "2026-12-01", tags: ["lab"], file: "bio.edupkg", size: 1000, sha256: "a".repeat(64),
  downloaded: null, ...over,
});

const ENTRIES = [
  entry(),
  entry({ id: "chem", title: "Química básica", summary: "Átomos y enlaces", subjects: ["Chemistry"], levels: ["Grade 9"], tags: [] }),
  entry({ id: "wc", kind: "plugin", title: "Word count", summary: "Counts words in lessons", subjects: [], levels: [], author: "A teacher" }),
  entry({ id: "eco", title: "Ecology", summary: "Food webs", tags: [], subjects: ["biology", "Environment"], levels: ["grade 10", "Grade 11"] }),
];

describe("browsing a library", () => {
  it("filters by words, kind, subject and level", () => {
    const ids = (f: Partial<typeof EMPTY_FILTER>) => filterEntries(ENTRIES, { ...EMPTY_FILTER, ...f }).map((e) => e.id);
    expect(ids({})).toEqual(["bio", "chem", "wc", "eco"]);
    expect(ids({ kind: "plugin" })).toEqual(["wc"]);
    expect(ids({ text: "cells lab" })).toEqual(["bio"]);
    // Accents and case do not matter.
    expect(ids({ text: "QUIMICA atomos" })).toEqual(["chem"]);
    expect(ids({ text: "teacher" })).toEqual(["wc"]);
    expect(ids({ subject: "Biology" })).toEqual(["bio", "eco"]);
    expect(ids({ subject: "Biology", level: "Grade 11" })).toEqual(["eco"]);
    expect(ids({ text: "nothing like this" })).toEqual([]);
  });

  it("lists each subject and level once, sorted", () => {
    expect(facet(ENTRIES, "subjects")).toEqual(["Biology", "Chemistry", "Environment"]);
    expect(facet(ENTRIES, "levels")).toEqual(["Grade 9", "Grade 10", "Grade 11"]);
  });

  it("knows what was downloaded before", () => {
    expect(downloadState(entry())).toBe("new");
    expect(downloadState(entry({ downloaded: { version: "1.0.0", at: "2026-12-02" } }))).toBe("current");
    expect(downloadState(entry({ downloaded: { version: "0.9.0", at: "2026-11-02" } }))).toBe("changed");
  });

  it("shows download progress", () => {
    expect(progressLabel(0, 0)).toBe("Downloading…");
    expect(progressLabel(512, 1024)).toBe("Downloading… 50%");
    expect(progressLabel(2048, 1024)).toBe("Downloading… 100%");
  });
});

describe("library addresses", () => {
  it("accepts what the app can complete, and says what is wrong", () => {
    expect(addressProblem("library.myschool.org/science")).toBeNull();
    expect(addressProblem("https://example.org/lib/index.json")).toBeNull();
    expect(addressProblem("http://127.0.0.1:8000")).toBeNull();
    expect(addressProblem("  ")).toMatch(/Type/);
    expect(addressProblem("ftp://example.org")).toMatch(/https/);
    expect(addressProblem("example.org/my library")).toMatch(/spaces/);
  });
});

describe("the module", () => {
  it("is an optional preview that is off until turned on", () => {
    const m = MODULES.find((x) => x.id === "community")!;
    expect(m.status).toBe("preview");
    expect(m.category).toBe("optional");
    expect(m.enabledByDefault).toBe(false);
    expect(m.permissions).toContain("network");
    expect(m.dependencies).toEqual(["packages"]);
  });
});
