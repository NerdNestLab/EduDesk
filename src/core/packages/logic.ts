import type { Course, Lesson } from "@/core/data/types";
import type { Counts, ImportChoices, PackageOptions, PackagePreview } from "./types";

/**
 * Course Packages (Milestone 14, ADR 0014), the pure part: what a package can hold, how its
 * contents are described, and the warnings and choices of an import. Reading and writing the
 * `.edupkg` file is Rust's (src-tauri/src/packages).
 */

export const DEFAULT_OPTIONS: PackageOptions = {
  library: true, assessments: true, documents: true, conceptMaps: true, adaptations: true, standards: true, gradebook: false, datesAndNotes: false,
};

export const OPTION_ORDER: Array<keyof PackageOptions> = ["library", "assessments", "documents", "conceptMaps", "adaptations", "standards", "gradebook", "datesAndNotes"];

export const OPTION_LABEL: Record<keyof PackageOptions, { label: string; hint: string }> = {
  library: { label: "Library items and their files", hint: "What the lessons cite, the course's own items, items pinned on concept maps." },
  assessments: { label: "Questions, quizzes and rubrics", hint: "Earlier printed versions stay here." },
  documents: { label: "Documents and presentations", hint: "With their pictures." },
  conceptMaps: { label: "Concept maps", hint: "" },
  adaptations: { label: "Adapted lessons", hint: "Support, extension and other versions." },
  standards: { label: "Standards the outcomes meet", hint: "Only those standards, with their framework's name." },
  gradebook: { label: "Gradebook set-up", hint: "Categories, weights and columns. Never marks." },
  datesAndNotes: { label: "Lesson dates, status, notes and reflections", hint: "Off for a colleague: these are about your own class." },
};

/** Table names, as a teacher would say them, in the order they are listed. Link tables are not shown. */
const COUNT_LABEL: Array<[string, string, string]> = [
  ["outcomes", "learning outcome", "learning outcomes"],
  ["lessons", "lesson", "lessons"],
  ["lesson_objectives", "objective", "objectives"],
  ["resources", "library item", "library items"],
  ["file_blobs", "file", "files"],
  ["standards", "standard", "standards"],
  ["questions", "question", "questions"],
  ["assessments", "quiz or exam", "quizzes and exams"],
  ["rubrics", "rubric", "rubrics"],
  ["documents", "document", "documents"],
  ["slides", "slide", "slides"],
  ["concept_maps", "concept map", "concept maps"],
  ["lesson_adaptations", "adapted lesson", "adapted lessons"],
  ["grade_categories", "grade category", "grade categories"],
  ["grade_columns", "gradebook column", "gradebook columns"],
];

/** Units and chapters are curriculum nodes that are not lessons. */
export function describeCounts(counts: Counts): Array<{ key: string; n: number; label: string }> {
  const out: Array<{ key: string; n: number; label: string }> = [];
  const nodes = counts.curriculum_nodes ?? 0;
  const lessons = counts.lessons ?? 0;
  if (nodes - lessons > 0) out.push({ key: "units", n: nodes - lessons, label: nodes - lessons === 1 ? "unit or chapter" : "units and chapters" });
  for (const [key, one, many] of COUNT_LABEL) {
    const n = counts[key] ?? 0;
    if (n > 0) out.push({ key, n, label: n === 1 ? one : many });
  }
  return out;
}

export function countsLine(counts: Counts): string {
  return describeCounts(counts).map((c) => `${c.n} ${c.label}`).join(", ") || "an empty course";
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export interface Warning { tone: "info" | "warning"; text: string }

/** What the teacher should know before importing. */
export function previewNotes(p: PackagePreview): Warning[] {
  const out: Warning[] = [];
  if (p.samePackageImportedAt) out.push({ tone: "warning", text: `This very file was imported before (${new Date(p.samePackageImportedAt).toLocaleDateString()}). Importing it again adds another copy unless you replace the earlier one.` });
  if (p.originalHere) out.push({ tone: "info", text: `It was made from "${p.originalHere}", which is on this computer. The import is a separate copy; the original is not changed.` });
  if (p.libraryMatches > 0) out.push({ tone: "info", text: `${p.libraryMatches} library item${p.libraryMatches === 1 ? " has" : "s have"} the same file as one here.` });
  if (p.frameworksMatching.length) out.push({ tone: "info", text: `Standards frameworks with the same name are already here: ${p.frameworksMatching.join(", ")}.` });
  if (p.sharedQuestions > 0) out.push({ tone: "info", text: `${p.sharedQuestions} question${p.sharedQuestions === 1 ? "" : "s"} from the shared bank come with it (used in its quizzes).` });
  if (p.options.datesAndNotes) out.push({ tone: "info", text: "It holds lesson dates, status, teacher notes and reflections." });
  return out;
}

export function defaultChoices(p: PackagePreview, terms: Array<{ id: string; startDate: string; endDate: string }>, today: string): ImportChoices {
  // The current term, else none (a master course).
  const term = terms.find((t) => t.startDate <= today && today <= t.endDate);
  return { termId: p.source.isMaster ? null : (term?.id ?? null), name: null, replaceImportId: null, reuseLibrary: true, reuseFrameworks: true };
}

/** Why the import cannot go ahead yet (empty when it can). */
export function choiceProblems(c: ImportChoices, p: PackagePreview, confirmedReplace: boolean): string[] {
  const out: string[] = [];
  if (c.name != null && c.name.trim().length > 200) out.push("The course name is too long.");
  if (c.replaceImportId) {
    const prev = p.previous.find((x) => x.importId === c.replaceImportId);
    if (!prev) out.push("The course to replace is no longer here.");
    else if (!confirmedReplace) out.push(`Confirm that "${prev.courseName}" goes to the Trash.`);
  }
  return out;
}

/** What a package of the course would hold, counted from the workspace (browser preview). */
export function previewCounts(course: Course, units: number, chapters: number, lessons: Lesson[], o: PackageOptions): Counts {
  const ls = lessons.filter((l) => l.courseId === course.id);
  const counts: Counts = {
    courses: 1,
    outcomes: course.outcomes.length,
    curriculum_nodes: units + chapters + ls.length,
    lessons: ls.length,
    lesson_objectives: ls.reduce((n, l) => n + l.objectives.length, 0),
  };
  if (o.library) counts.resources = new Set(ls.flatMap((l) => l.resources.map((r) => r.resourceId))).size;
  return Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
}
