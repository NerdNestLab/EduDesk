import type { EntryFilter, LibraryEntry } from "./types";

export const EMPTY_FILTER: EntryFilter = { text: "", kind: "all", subject: "", level: "" };

export const KIND_LABEL: Record<LibraryEntry["kind"], string> = {
  package: "Course package",
  plugin: "Plugin",
};

/** Lowercase, without accents, for matching. */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Entries that match every part of the filter; the text matches all of its words, anywhere. */
export function filterEntries(entries: LibraryEntry[], f: EntryFilter): LibraryEntry[] {
  const words = fold(f.text).split(/\s+/).filter(Boolean);
  const subject = fold(f.subject);
  const level = fold(f.level);
  return entries.filter((e) => {
    if (f.kind !== "all" && e.kind !== f.kind) return false;
    if (subject && !e.subjects.some((s) => fold(s) === subject)) return false;
    if (level && !e.levels.some((l) => fold(l) === level)) return false;
    if (!words.length) return true;
    const hay = fold([e.title, e.summary, e.author, e.licence, ...e.subjects, ...e.levels, ...e.tags].join(" "));
    return words.every((w) => hay.includes(w));
  });
}

/** The distinct values of a list field, sorted, for the filter menus (first spelling wins). */
export function facet(entries: LibraryEntry[], field: "subjects" | "levels"): string[] {
  const seen = new Map<string, string>();
  for (const e of entries) for (const v of e[field]) if (!seen.has(fold(v))) seen.set(fold(v), v);
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
}

/** What the teacher has of an entry: never got it, has this version, or an older one. */
export function downloadState(e: LibraryEntry): "new" | "current" | "changed" {
  if (!e.downloaded) return "new";
  return e.downloaded.version === e.version ? "current" : "changed";
}

/** "Downloading… 40%" while it arrives. */
export function progressLabel(received: number, total: number): string {
  if (!total) return "Downloading…";
  return `Downloading… ${Math.min(100, Math.floor((received / total) * 100))}%`;
}

/** A library address as typed: trimmed; the app adds https:// and index.json when missing. */
export function addressProblem(input: string): string | null {
  const t = input.trim();
  if (!t) return "Type the library's address.";
  if (/\s/.test(t)) return "An address has no spaces.";
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(t)?.[1]?.toLowerCase();
  if (scheme && scheme !== "https" && scheme !== "http") return "A library address starts with https://.";
  return null;
}
