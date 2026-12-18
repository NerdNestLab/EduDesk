import type { Finding, PaperMode, PaperResult, ProposedUnit, QuoteCheck, TextbookResult } from "@/core/ai/api";
import { newId } from "@/core/data/ids";
import type { LessonResource, LessonSections, Objective, TextOrigin } from "@/core/data/types";
import { bloomFor } from "@/modules/lessons/AiProposals";

/** The exact words are in the source (on the cited page or on the page EduDesk found). */
export function isVerified(c: QuoteCheck | null): boolean {
  return !!c && (c.status === "exact" || c.status === "other_page");
}

// ── Research → Lesson ────────────────────────────────────────────────

export type PaperSectionKey = "introduction" | "content" | "activities" | "assessment" | "homework";
export const PAPER_SECTIONS: PaperSectionKey[] = ["introduction", "content", "activities", "assessment", "homework"];

export interface PaperSelection {
  findings: boolean[];
  objectives: boolean[];
  sections: Record<PaperSectionKey, boolean>;
  explanation: boolean;
  questions: boolean;
}

/** Start with what can be trusted: verified findings, every objective and section. */
export function defaultPaperSelection(r: PaperResult): PaperSelection {
  return {
    findings: r.findings.map((f) => isVerified(f.check)),
    objectives: r.objectives.map(() => true),
    sections: Object.fromEntries(PAPER_SECTIONS.map((k) => [k, !!r.sections[k]?.trim()])) as Record<PaperSectionKey, boolean>,
    explanation: !!r.explanation.trim(),
    questions: r.discussionQuestions.length > 0,
  };
}

const FINDING_LABELS: Record<Finding["kind"], string> = {
  question: "Question",
  methods: "Methods",
  results: "Result",
  conclusion: "Conclusion",
  limitation: "Limitation",
};

/**
 * One finding as lesson text. A verified quotation keeps its page (the one EduDesk found it on);
 * a close match asks for a wording check; an unconfirmed one carries no quotation at all.
 */
export function findingLine(f: Finding, pageWord = "p."): string {
  const label = FINDING_LABELS[f.kind] ?? "Finding";
  const quote = f.quote.trim();
  const c = f.check;
  if (quote && c && isVerified(c)) return `• ${label}: ${f.text.trim()} “${quote}” (${pageWord} ${c.foundOn})`;
  if (quote && c?.status === "close") return `• ${label}: ${f.text.trim()} “${quote}” (${pageWord} ${c.foundOn}; check the wording against the source)`;
  return `• ${label}: ${f.text.trim()} [Unverified: check the source]`;
}

export interface LessonDraft {
  title: string;
  objectives: Objective[];
  sections: Partial<LessonSections>;
  sectionOrigins: Partial<Record<keyof LessonSections, TextOrigin>>;
  resources: LessonResource[];
}

/** The lesson the teacher chose to create from a paper analysis. */
export function paperLesson(
  r: PaperResult,
  sel: PaperSelection,
  src: { resourceId: string; locator: string; mode: PaperMode | null; parts: boolean },
): LessonDraft {
  const sections: Partial<LessonSections> = {};
  for (const k of PAPER_SECTIONS) {
    const t = r.sections[k]?.trim();
    if (sel.sections[k] && t) sections[k] = t;
  }
  const findings = r.findings.filter((_, i) => sel.findings[i]);
  const extra: string[] = [];
  if (findings.length) {
    extra.push(`What the authors report (quotations checked against the source):\n${findings.map((f) => findingLine(f, src.parts ? "part" : "p.")).join("\n")}`);
  }
  if (sel.explanation && r.explanation.trim()) {
    extra.push(`Explanation (AI-written, not from the authors):\n${r.explanation.trim()}`);
  }
  if (extra.length) sections.content = [sections.content, ...extra].filter(Boolean).join("\n\n");
  if (sel.questions && r.discussionQuestions.length) {
    const qs = `Discussion questions:\n${r.discussionQuestions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`;
    sections.activities = [sections.activities, qs].filter(Boolean).join("\n\n");
  }
  const origins: LessonDraft["sectionOrigins"] = {};
  for (const k of Object.keys(sections) as Array<keyof LessonSections>) origins[k] = "ai";
  const prefix = src.mode === "journal_club" ? "Journal club: " : src.mode === "case_study" ? "Case study: " : "";
  return {
    title: `${prefix}${r.title.trim() || "Lesson from a paper"}`.slice(0, 200),
    objectives: r.objectives
      .filter((_, i) => sel.objectives[i])
      .map((text) => ({ id: newId("ob"), text, bloom: bloomFor(text), origin: "ai" as TextOrigin })),
    sections,
    sectionOrigins: origins,
    resources: [{ resourceId: src.resourceId, locator: src.locator }],
  };
}

// ── Textbook → Curriculum ────────────────────────────────────────────

export interface TextbookSelection { units: boolean[]; lessons: boolean[][] }

/** Units and lessons with page ranges inside what was sent start selected. */
export function defaultTextbookSelection(r: TextbookResult): TextbookSelection {
  return {
    units: r.units.map((u) => u.pageStatus !== "outside"),
    lessons: r.units.map((u) => u.lessons.map((l) => l.pageStatus !== "outside")),
  };
}

/** "112-118" → "pp. 112–118"; parts → "parts 2–3"; nothing usable → "". */
export function locator(pages: string, status: string, parts: boolean): string {
  if (status !== "ok") return "";
  const nums = pages.match(/\d+/g) ?? [];
  if (nums.length === 0) return "";
  const [a, b] = [nums[0], nums[1] ?? nums[0]];
  if (parts) return a === b ? `part ${a}` : `parts ${a}–${b}`;
  return a === b ? `p. ${a}` : `pp. ${a}–${b}`;
}

export interface PlannedLesson { title: string; objectives: Objective[]; resources: LessonResource[] }
export interface PlannedUnit { title: string; lessons: PlannedLesson[] }

export function textbookPlan(r: TextbookResult, sel: TextbookSelection, resourceId: string, parts: boolean): PlannedUnit[] {
  return r.units
    .map((u: ProposedUnit, i): PlannedUnit | null => {
      if (!sel.units[i]) return null;
      return {
        title: u.title.trim().slice(0, 200),
        lessons: u.lessons
          .filter((_, j) => sel.lessons[i]?.[j])
          .map((l) => {
            const loc = locator(l.pages, l.pageStatus, parts) || locator(u.pages, u.pageStatus, parts);
            return {
              title: l.title.trim().slice(0, 200),
              objectives: l.objectives.map((text) => ({ id: newId("ob"), text, bloom: bloomFor(text), origin: "ai" as TextOrigin })),
              resources: [{ resourceId, locator: loc }],
            };
          }),
      };
    })
    .filter((u): u is PlannedUnit => !!u);
}
