import type { ComponentKind, Course, Lesson, LessonSections, Resource } from "@/core/data/types";
import { bibliography, citationOf, type CiteStyle } from "@/core/library/cite";

/**
 * A document described as plain blocks. Rust renders it as Word or PDF (`export_document`).
 * Text stays text: nothing here is markup.
 */
export interface Run { text: string; bold?: boolean; italic?: boolean }
export type Block =
  | { type: "heading"; level: 1 | 2; text: string }
  | { type: "paragraph"; runs: Run[] }
  /** `letters`: an ordered list numbered A., B., C. (answer options). */
  | { type: "list"; ordered: boolean; letters?: boolean; items: Run[][] }
  | { type: "table"; header: string[]; rows: string[][]; widths?: number[] }
  /** Ruled lines to write an answer on. */
  | { type: "lines"; count: number }
  | { type: "pageBreak" };
export type Paper = "a4" | "us-letter";
export interface ExportDocument {
  title: string;
  subtitle?: string;
  meta: Array<[string, string]>;
  blocks: Block[];
  paper: Paper;
}
export type ExportFormat = "pdf" | "docx";

/** US Letter where it is the usual paper size, A4 elsewhere. */
export function defaultPaper(locale = typeof navigator === "undefined" ? "en-US" : navigator.language): Paper {
  const region = locale.split(/[-_]/)[1]?.toUpperCase();
  return region && ["US", "CA", "MX", "PH", "CL", "CO", "VE", "GT", "CR", "PA", "DO", "PR", "SV", "NI", "HN", "BZ"].includes(region)
    ? "us-letter"
    : "a4";
}

/**
 * Plain lesson text as blocks: blank lines separate paragraphs, lines starting with "-", "*"
 * or "•" become bullet lists and "1." or "1)" numbered lists. Single line breaks inside a
 * paragraph are kept as spaces.
 */
export function textBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: Run[][] } | null = null;
  const flushPara = () => {
    if (para.length) blocks.push({ type: "paragraph", runs: [{ text: para.join(" ") }] });
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push({ type: "list", ...list });
    list = null;
  };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\d{1,3}[.)]\s+(.*)$/.exec(line);
    if (!line) {
      flushPara();
      flushList();
    } else if (bullet || numbered) {
      flushPara();
      const ordered = !!numbered;
      if (list && list.ordered !== ordered) flushList();
      list ??= { ordered, items: [] };
      list.items.push([{ text: (bullet ?? numbered)![1]! }]);
    } else if (list && /^\s{2,}/.test(raw)) {
      // An indented line continues the list item above it.
      list.items[list.items.length - 1]!.push({ text: ` ${line}` });
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();
  return blocks;
}

const COMPONENT_LABEL: Record<ComponentKind, string> = {
  intro: "Introduction", lecture: "Lecture", activity: "Activity", assessment: "Assessment",
  discussion: "Discussion", break: "Break", homework: "Homework", reflection: "Reflection",
};

export const SECTION_TITLES: Array<{ key: keyof LessonSections; title: string }> = [
  { key: "preparation", title: "Preparation & materials" },
  { key: "introduction", title: "Introduction" },
  { key: "content", title: "Lecture content" },
  { key: "activities", title: "Activities" },
  { key: "assessment", title: "Assessment" },
  { key: "homework", title: "Homework" },
  { key: "reflection", title: "Reflection (after class)" },
];

export interface LessonExportOptions {
  objectives: boolean;
  timeline: boolean;
  /** Section keys to include (empty sections are always left out). */
  sections: Array<keyof LessonSections>;
  references: boolean;
  style: CiteStyle;
  paper: Paper;
}

export const DEFAULT_LESSON_EXPORT: Omit<LessonExportOptions, "paper"> = {
  objectives: true,
  timeline: true,
  // The after-class reflection is the teacher's own; it is left out unless chosen.
  sections: ["preparation", "introduction", "content", "activities", "assessment", "homework"],
  references: true,
  style: "apa",
};

const clock = (m: number) => `${Math.floor(m / 60) > 0 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}` : `${m}`}`;

/** The lesson as a printable document. */
export function lessonDocument(
  lesson: Lesson,
  ctx: { course?: Course; unitTitle?: string; resources: Resource[]; locale?: string },
  opts: LessonExportOptions,
): ExportDocument {
  const meta: Array<[string, string]> = [];
  if (ctx.unitTitle) meta.push(["Unit", ctx.unitTitle]);
  if (lesson.date) {
    const d = new Date(lesson.date);
    const day = d.toLocaleDateString(ctx.locale, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    const hasTime = d.getHours() !== 0 || d.getMinutes() !== 0;
    meta.push(["Date", hasTime ? `${day}, ${d.toLocaleTimeString(ctx.locale, { hour: "numeric", minute: "2-digit" })}` : day]);
  }
  meta.push(["Duration", `${lesson.durationMinutes} minutes`]);

  const blocks: Block[] = [];
  const objectives = lesson.objectives.filter((o) => o.text.trim());
  if (opts.objectives && objectives.length) {
    blocks.push({ type: "heading", level: 1, text: "Learning objectives" });
    blocks.push({ type: "list", ordered: true, items: objectives.map((o) => [{ text: o.text.trim() }]) });
  }
  if (opts.timeline && lesson.components.length) {
    blocks.push({ type: "heading", level: 1, text: "Timeline" });
    let at = 0;
    const rows = lesson.components.map((c) => {
      const row = [`${clock(at)}–${clock(at + c.minutes)}`, `${c.minutes} min`, COMPONENT_LABEL[c.kind], c.title];
      at += c.minutes;
      return row;
    });
    blocks.push({ type: "table", header: ["Time", "Length", "Type", "Activity"], rows, widths: [1.1, 0.9, 1.3, 4] });
  }
  for (const s of SECTION_TITLES) {
    const text = lesson.sections[s.key]?.trim();
    if (!opts.sections.includes(s.key) || !text) continue;
    blocks.push({ type: "heading", level: 1, text: s.title });
    blocks.push(...textBlocks(text));
  }
  const cited = lesson.resources
    .map((x) => ctx.resources.find((r) => r.id === x.resourceId))
    .filter((r): r is Resource => !!r);
  if (opts.references && cited.length) {
    blocks.push({ type: "heading", level: 1, text: opts.style === "mla" ? "Works Cited" : "References" });
    for (const ref of bibliography(cited.map(citationOf), opts.style)) {
      blocks.push({ type: "paragraph", runs: ref.map((seg) => ({ text: seg.text, italic: seg.italic })) });
    }
  }
  return {
    title: lesson.title.trim() || "Untitled lesson",
    subtitle: ctx.course ? [ctx.course.code, ctx.course.name].filter(Boolean).join(" · ") : undefined,
    meta,
    blocks,
    paper: opts.paper,
  };
}

/** A file name without characters Windows, macOS or Linux refuse. */
export function safeFileName(name: string, ext: string): string {
  const base = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().replace(/[. ]+$/, "").slice(0, 120);
  return `${base || "EduDesk export"}.${ext}`;
}
