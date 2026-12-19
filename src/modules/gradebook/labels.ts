import type { GradeColumn, RosterEntry } from "@/core/gradebook/api";

/** "Family, Preferred-or-given", as grade sheets list students. */
export function studentLabel(s: Pick<RosterEntry, "givenName" | "familyName" | "preferredName">): string {
  const first = s.preferredName || s.givenName;
  return s.familyName ? `${s.familyName}, ${first}` : first;
}

/** A column's name where space is short (chart axes): its short title, or its title cut to 12 characters. */
export function columnLabel(c: Pick<GradeColumn, "shortTitle" | "title">): string {
  if (c.shortTitle) return c.shortTitle;
  const t = [...c.title];
  return t.length > 12 ? `${t.slice(0, 11).join("").trimEnd()}…` : c.title;
}
