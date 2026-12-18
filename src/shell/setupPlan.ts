import { MODULES } from "@/core/modules/registry";
import type { TeachingLevel } from "@/core/state/ui";

/** Pure helpers behind the first-run setup screen (Onboarding.tsx). */

/** Optional modules suggested for each level, on top of the defaults. */
const PRESETS: Record<TeachingLevel, string[]> = {
  primary: ["students", "substitute", "differentiation", "concept-maps"],
  secondary: ["students", "substitute", "differentiation", "outcomes", "auto-planner"],
  university: ["outcomes", "research-to-lesson", "textbook-to-curriculum", "portfolio"],
  other: [],
};

export const OPTIONAL_MODULES = MODULES.filter((m) => m.category === "optional");
const CORE = MODULES.filter((m) => m.category === "core").map((m) => m.id);

export function presetFor(level: TeachingLevel): Set<string> {
  return new Set([...OPTIONAL_MODULES.filter((m) => m.enabledByDefault).map((m) => m.id), ...PRESETS[level]]);
}

/** Add whatever the chosen modules depend on. */
export function withDependencies(ids: Set<string>): string[] {
  const out = new Set([...CORE, ...ids]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const id of [...out]) {
      for (const dep of MODULES.find((m) => m.id === id)?.dependencies ?? []) {
        if (!out.has(dep)) { out.add(dep); grew = true; }
      }
    }
  }
  return MODULES.map((m) => m.id).filter((id) => out.has(id));
}

export type Structure = "semesters" | "trimesters" | "quarters" | "none";
export const STRUCTURES: Array<{ id: Structure; label: string; count: number; name: (i: number) => string }> = [
  { id: "semesters", label: "2 semesters", count: 2, name: (i) => `Semester ${i}` },
  { id: "trimesters", label: "3 terms", count: 3, name: (i) => `Term ${i}` },
  { id: "quarters", label: "4 quarters", count: 4, name: (i) => `Quarter ${i}` },
  { id: "none", label: "No terms", count: 0, name: () => "" },
];

// Calendar dates are handled in UTC so daylight-saving changes never shift a day.
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const parse = (s: string) => Date.parse(`${s}T00:00:00Z`);

/** Split a date range into `count` back-to-back parts. */
export function splitTerms(start: string, end: string, s: Structure) {
  const def = STRUCTURES.find((x) => x.id === s)!;
  const a = parse(start);
  const b = parse(end);
  if (!def.count || !(b > a)) return [];
  const day = 86_400_000;
  const total = Math.round((b - a) / day) + 1;
  return Array.from({ length: def.count }, (_, i) => {
    const from = a + Math.round((total * i) / def.count) * day;
    const to = a + (Math.round((total * (i + 1)) / def.count) - 1) * day;
    return { name: def.name(i + 1), startDate: iso(from), endDate: iso(to) };
  });
}

export function defaultYear(now = new Date()) {
  // Northern-hemisphere default (Sept–June); dates are editable.
  const startYear = now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1;
  return { name: `${startYear}–${startYear + 1}`, startDate: `${startYear}-09-01`, endDate: `${startYear + 1}-06-30` };
}

