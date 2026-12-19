import type { Course, Lesson } from "@/core/data/types";
import { textBlocks, type Block, type ExportDocument, type Paper } from "@/core/export/document";
import type { AdaptationContent, AdaptationLevel, AdaptedSectionKey, DifferentiateResult } from "./types";

export const LEVELS: Record<AdaptationLevel, { label: string; short: string; hint: string }> = {
  support: { label: "More support", short: "Support", hint: "For students who find this lesson hard: smaller steps, plainer wording, more guidance." },
  extension: { label: "Extension", short: "Extension", hint: "For students ready to go further: deeper, more open tasks." },
  language: { label: "Language support", short: "Language", hint: "For students still learning the language of instruction: vocabulary first, sentence frames, visuals." },
  custom: { label: "Other", short: "Other", hint: "Your own version, for any group." },
};

export const ADAPTED_SECTIONS: Array<{ key: AdaptedSectionKey; title: string }> = [
  { key: "preparation", title: "Preparation & materials" },
  { key: "introduction", title: "Introduction" },
  { key: "content", title: "Lecture content" },
  { key: "activities", title: "Activities" },
  { key: "assessment", title: "Assessment" },
  { key: "homework", title: "Homework" },
];

/** Strategies to tick, by level. Each is added to the adaptation's list; nothing else changes. */
export const STRATEGIES: Record<AdaptationLevel, string[]> = {
  support: [
    "Word bank with pictures",
    "Worked example before practice",
    "Instructions in short numbered steps",
    "Sentence starters for answers",
    "Graphic organiser to fill in",
    "Check for understanding after each step",
    "Fewer questions, same key ideas",
    "Partner or small-group support",
    "Extra time for the main task",
    "Key points summarised on one page",
  ],
  extension: [
    "Open-ended question with no single answer",
    "Independent research with a short report",
    "Compare and evaluate two explanations",
    "Design an experiment or a solution",
    "Connect the topic to another subject",
    "Teach a part of it to the class",
    "Create a model, diagram or concept map",
    "Harder problems with less scaffolding",
  ],
  language: [
    "Key vocabulary taught first, with pictures",
    "Glossary in the students' first language",
    "Sentence frames for speaking and writing",
    "Shorter sentences in written instructions",
    "Visuals and gestures with explanations",
    "Pair with a supportive peer",
    "Show understanding by drawing, sorting or labelling",
    "Read-aloud of written texts",
  ],
  custom: [
    "Alternative activity with the same goal",
    "Alternative way to show learning",
    "Choice of task",
    "Hands-on materials",
    "Movement break",
    "Assistive technology",
  ],
};

export const emptyContent = (): AdaptationContent => ({ objectives: [], components: [], sections: {}, strategies: [], notes: "" });

/** The lesson's teaching content as a starting point (objectives linked to the lesson's own). */
export function fromLesson(lesson: Lesson): AdaptationContent {
  const sections: AdaptationContent["sections"] = {};
  for (const s of ADAPTED_SECTIONS) {
    const t = lesson.sections[s.key]?.trim();
    if (t) sections[s.key] = t;
  }
  return {
    objectives: lesson.objectives.filter((o) => o.text.trim()).map((o) => ({ text: o.text.trim(), bloom: o.bloom, basedOn: o.id })),
    components: lesson.components.filter((c) => c.title.trim()).map((c) => ({ kind: c.kind, title: c.title.trim(), minutes: c.minutes, notes: "" })),
    sections,
    strategies: [],
    notes: "",
  };
}

/** A checked AI draft as adaptation content. Objectives the check could not match become new ones. */
export function fromDraft(d: DifferentiateResult): AdaptationContent {
  return {
    objectives: d.objectives.map((o) => ({ text: o.text, bloom: o.bloom, basedOn: o.basedOnId })),
    components: d.timeline.map((s) => ({ kind: s.kind, title: s.title, minutes: Math.min(600, Math.max(1, Math.round(s.minutes))), notes: "" })),
    sections: { ...d.sections },
    strategies: [...d.strategies],
    notes: d.summary,
  };
}

/** A short fingerprint of the lesson's teaching content, to notice a lesson changed since. */
export function lessonHash(lesson: Lesson): string {
  const src = JSON.stringify([
    lesson.durationMinutes,
    lesson.objectives.map((o) => [o.id, o.text.trim(), o.bloom]),
    lesson.components.map((c) => [c.kind, c.title.trim(), c.minutes]),
    ADAPTED_SECTIONS.map((s) => lesson.sections[s.key]?.trim() ?? ""),
  ]);
  // FNV-1a, 32 bits, twice with different seeds: plenty to notice a change.
  const fnv = (seed: number) => {
    let h = seed >>> 0;
    for (let i = 0; i < src.length; i++) {
      h ^= src.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, "0");
  };
  return fnv(0x811c9dc5) + fnv(0x2f1a5b3d);
}

export interface Readability {
  sentences: number;
  words: number;
  wordsPerSentence: number;
  /** Words of three syllables or more, as a share of all words (0–1). */
  longWords: number;
  /** Flesch–Kincaid grade estimate (English); null for very short texts. */
  grade: number | null;
}

/** Syllables in an English word, estimated from vowel groups. */
export function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return 0;
  if (w.length <= 3) return 1;
  const trimmed = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups?.length ?? 1);
}

/** Simple readability measures of plain text. List lines count as sentences. */
export function readability(text: string): Readability {
  const clean = text.replace(/\r\n?/g, "\n");
  const sentences = clean
    .split(/(?<=[.!?…])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
  const words = clean.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];
  const n = words.length;
  const s = Math.max(1, sentences.length);
  const syl = words.reduce((sum, w) => sum + syllables(w), 0);
  const long = words.filter((w) => syllables(w) >= 3).length;
  const grade = n >= 20 ? Math.max(0, Math.round((0.39 * (n / s) + 11.8 * (syl / Math.max(1, n)) - 15.59) * 10) / 10) : null;
  return {
    sentences: sentences.length,
    words: n,
    wordsPerSentence: n ? Math.round((n / s) * 10) / 10 : 0,
    longWords: n ? Math.round((long / n) * 100) / 100 : 0,
    grade,
  };
}

/** All of an adaptation's or lesson's teaching text, for one readability figure. */
export function allText(sections: Partial<Record<AdaptedSectionKey, string>>, objectives: Array<{ text: string }>): string {
  return [...objectives.map((o) => o.text), ...ADAPTED_SECTIONS.map((s) => sections[s.key] ?? "")].filter((t) => t.trim()).join("\n");
}

export const totalMinutes = (c: AdaptationContent) => c.components.reduce((n, x) => n + x.minutes, 0);

/** Problems worth a look before teaching it: no objectives, timeline length, empty version. */
export function adaptationWarnings(c: AdaptationContent, lesson: Lesson): string[] {
  const out: string[] = [];
  if (!c.objectives.length) out.push("No objectives yet.");
  const missing = lesson.objectives.filter((o) => o.text.trim() && !c.objectives.some((x) => x.basedOn === o.id));
  if (missing.length && c.objectives.length) {
    out.push(`${missing.length} of the lesson's objectives ${missing.length === 1 ? "has" : "have"} no adapted version.`);
  }
  const total = totalMinutes(c);
  if (c.components.length && Math.abs(total - lesson.durationMinutes) > 5) {
    out.push(`The timeline adds up to ${total} minutes; the lesson is ${lesson.durationMinutes} minutes.`);
  }
  if (!Object.values(c.sections).some((t) => t?.trim()) && !c.components.length) out.push("No timeline or sections yet.");
  return out;
}

const KIND_LABEL: Record<string, string> = {
  intro: "Introduction", lecture: "Lecture", activity: "Activity", assessment: "Assessment",
  discussion: "Discussion", break: "Break", homework: "Homework", reflection: "Reflection",
};

/** The adaptation as a printable document (PDF or Word through `export_document`). */
export function adaptationDocument(
  a: { title: string; level: AdaptationLevel; content: AdaptationContent },
  lesson: Lesson,
  ctx: { course?: Course },
  paper: Paper,
): ExportDocument {
  const c = a.content;
  const level = LEVELS[a.level].label;
  // "Extension (Extension)" says nothing twice: name the level only when the title differs.
  const version = a.title.trim().toLowerCase() === level.toLowerCase() ? level : `${a.title} (${level})`;
  const meta: Array<[string, string]> = [["Version", version], ["Duration", `${totalMinutes(c) || lesson.durationMinutes} minutes`]];
  const blocks: Block[] = [];
  if (c.notes.trim()) blocks.push(...textBlocks(c.notes));
  if (c.objectives.length) {
    blocks.push({ type: "heading", level: 1, text: "Learning objectives" });
    blocks.push({ type: "list", ordered: true, items: c.objectives.map((o) => [{ text: o.text }]) });
  }
  if (c.components.length) {
    blocks.push({ type: "heading", level: 1, text: "Timeline" });
    const notes = c.components.some((x) => x.notes.trim());
    blocks.push(
      notes
        ? {
            type: "table",
            header: ["Length", "Type", "Activity", "Notes"],
            rows: c.components.map((x) => [`${x.minutes} min`, KIND_LABEL[x.kind] ?? x.kind, x.title, x.notes]),
            widths: [0.9, 1.3, 3, 2.4],
          }
        : {
            type: "table",
            header: ["Length", "Type", "Activity"],
            rows: c.components.map((x) => [`${x.minutes} min`, KIND_LABEL[x.kind] ?? x.kind, x.title]),
            widths: [0.9, 1.3, 5.4],
          },
    );
  }
  for (const s of ADAPTED_SECTIONS) {
    const t = c.sections[s.key]?.trim();
    if (!t) continue;
    blocks.push({ type: "heading", level: 1, text: s.title });
    blocks.push(...textBlocks(t));
  }
  if (c.strategies.length) {
    blocks.push({ type: "heading", level: 1, text: "Strategies" });
    blocks.push({ type: "list", ordered: false, items: c.strategies.map((s) => [{ text: s }]) });
  }
  return {
    title: lesson.title.trim() || "Untitled lesson",
    subtitle: [ctx.course ? [ctx.course.code, ctx.course.name].filter(Boolean).join(" · ") : "", a.title].filter(Boolean).join(" · "),
    meta,
    blocks,
    paper,
  };
}
