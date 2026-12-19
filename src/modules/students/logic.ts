import type { AttendanceStatus, Counts, Student, StudentInput } from "@/core/students/api";

// ───────────────────────────── class list columns ─────────────────────────────

export type RosterField = keyof StudentInput | "fullName";

/** Header words that name each field, compared without case, accents and punctuation. */
const HEADERS: Record<RosterField, string[]> = {
  givenName: ["first name", "firstname", "given name", "given", "forename", "first", "nombre", "prenom", "vorname"],
  familyName: ["last name", "lastname", "surname", "family name", "family", "last", "apellido", "apellidos", "nom", "nachname"],
  fullName: ["name", "student", "student name", "full name", "learner", "pupil", "nombre completo"],
  preferredName: ["preferred name", "preferred", "nickname", "known as", "goes by"],
  pronouns: ["pronouns", "pronoun"],
  studentNumber: ["student number", "student id", "id", "student no", "number", "matriculation", "matricula", "admission number", "roll number", "id number"],
  email: ["email", "e mail", "email address", "student email", "mail", "correo"],
  guardianName: ["guardian", "guardian name", "parent", "parent name", "parent guardian"],
  guardianContact: ["guardian contact", "parent contact", "parent email", "guardian email", "parent phone", "guardian phone", "emergency contact"],
  notes: ["notes", "note", "comments", "comment"],
};

export const FIELD_LABEL: Record<RosterField, string> = {
  givenName: "First name", familyName: "Last name", fullName: "Full name", preferredName: "Preferred name",
  pronouns: "Pronouns", studentNumber: "Student number", email: "E-mail", guardianName: "Guardian",
  guardianContact: "Guardian contact", notes: "Notes",
};

const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Which column holds which field; `-1` when absent. A file needs a first name or a full name. */
export function detectColumns(header: string[]): Record<RosterField, number> {
  const out = Object.fromEntries(Object.keys(HEADERS).map((k) => [k, -1])) as Record<RosterField, number>;
  const taken = new Set<number>();
  // Most specific headings first, so "Parent email" is the guardian's contact, not the student's e-mail.
  const order: RosterField[] = ["guardianContact", "guardianName", "preferredName", "givenName", "familyName", "studentNumber", "email", "pronouns", "notes", "fullName"];
  for (const field of order) {
    const names = HEADERS[field];
    const i = header.findIndex((h, idx) => !taken.has(idx) && names.includes(norm(h)));
    if (i >= 0) {
      out[field] = i;
      taken.add(i);
    }
  }
  return out;
}

/** "López, María" → ["María", "López"]; "María José López" → ["María José", "López"]. */
export function splitFullName(full: string): [string, string] {
  const s = full.trim().replace(/\s+/g, " ");
  if (!s) return ["", ""];
  if (s.includes(",")) {
    const [last, first] = s.split(",", 2) as [string, string];
    return [first.trim(), last.trim()];
  }
  const parts = s.split(" ");
  if (parts.length === 1) return [s, ""];
  return [parts.slice(0, -1).join(" "), parts[parts.length - 1]!];
}

export interface RosterPlan {
  rows: StudentInput[];
  columns: Record<RosterField, number>;
  error: string | null;
}

/** Turn a sheet (first row = headings) into student rows. Empty rows are dropped. */
export function planRoster(table: string[][]): RosterPlan {
  const [header, ...body] = table;
  const columns = detectColumns(header ?? []);
  const plan: RosterPlan = { rows: [], columns, error: null };
  if (!header || body.length === 0) return { ...plan, error: "The file has no rows under its heading line." };
  if (columns.givenName < 0 && columns.fullName < 0) {
    return { ...plan, error: "No name column was found. The first line must name the columns, e.g. First name, Last name, Student ID." };
  }
  if (body.length > 5000) return { ...plan, error: "The file has more than 5,000 rows; split it into smaller files." };
  for (const r of body) {
    const get = (f: RosterField) => (columns[f] >= 0 ? (r[columns[f]] ?? "").trim() : "");
    if (r.every((c) => !c.trim())) continue;
    let given = get("givenName");
    let family = get("familyName");
    if (!given && columns.fullName >= 0) [given, family] = splitFullName(get("fullName"));
    plan.rows.push({
      givenName: given, familyName: family, preferredName: get("preferredName"), pronouns: get("pronouns"),
      studentNumber: get("studentNumber"), email: get("email"), guardianName: get("guardianName"),
      guardianContact: get("guardianContact"), notes: get("notes"),
    });
  }
  return plan;
}

// ───────────────────────────── groups ─────────────────────────────

/** A seeded shuffle, so tests (and "Shuffle again") are predictable for a given seed. */
export function shuffle<T>(items: T[], seed: number): T[] {
  const out = [...items];
  let s = seed >>> 0 || 1;
  const rand = () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Random groups. `by: "size"` makes groups of about `n` students (the last ones a little larger
 * rather than one group of leftovers); `by: "count"` makes `n` groups as equal as possible.
 */
export function makeGroups(ids: string[], by: "size" | "count", n: number, seed: number): string[][] {
  if (ids.length === 0 || n < 1) return [];
  const count = by === "count" ? Math.min(n, ids.length) : Math.max(1, Math.floor(ids.length / n));
  const mixed = shuffle(ids, seed);
  const groups: string[][] = Array.from({ length: count }, () => []);
  mixed.forEach((id, i) => groups[i % count]!.push(id));
  return groups;
}

// ───────────────────────────── attendance ─────────────────────────────

export const STATUS_META: Record<AttendanceStatus, { label: string; short: string; tone: "success" | "danger" | "warning" | "info" }> = {
  present: { label: "Present", short: "P", tone: "success" },
  absent: { label: "Absent", short: "A", tone: "danger" },
  late: { label: "Late", short: "L", tone: "warning" },
  excused: { label: "Excused", short: "E", tone: "info" },
};

/** Share of registers attended (present or late), ignoring excused absences; null with none. */
export function attendanceRate(c: Counts): number | null {
  const counted = c.present + c.late + c.absent;
  return counted === 0 ? null : (c.present + c.late) / counted;
}

// ───────────────────────────── retention ─────────────────────────────

/** Students who left more than `years` years before `today` (YYYY-MM-DD): due for erasure. */
export function dueForErasure(students: Student[], years: number | null, today: string): Student[] {
  if (!years) return [];
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const cutoff = `${String(y - years).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return students.filter((s) => s.status === "left" && s.leftOn !== null && s.leftOn <= cutoff);
}

export const RETENTION_CHOICES: Array<{ years: number | null; label: string }> = [
  { years: null, label: "Keep until I erase them" },
  { years: 1, label: "1 year after they leave" },
  { years: 2, label: "2 years after they leave" },
  { years: 3, label: "3 years after they leave" },
  { years: 5, label: "5 years after they leave" },
  { years: 7, label: "7 years after they leave" },
];
