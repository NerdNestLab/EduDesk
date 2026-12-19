import type { Course, Lesson, LessonSections } from "@/core/data/types";
import { textBlocks, type Block, type Run } from "@/core/export/document";
import { fitScale } from "./fit";
import { layoutOf, paraText, slideTitle } from "./layouts";
import { newSlide } from "./model";
import type { Para, Slide, Slot, TextSlot } from "./types";

/**
 * Lesson → presentation → handout, without AI: deterministic, so the same lesson always gives
 * the same draft and nothing is invented. The teacher edits the result.
 */

/** A short hash of the lesson parts a document is made from, to tell when the lesson changed. */
export function lessonHash(lesson: Lesson): string {
  const s = JSON.stringify([lesson.title, lesson.objectives.map((o) => o.text), lesson.components.map((c) => [c.title, c.minutes]), lesson.sections]);
  // cyrb53
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

const plain = (level: number, text: string): Para => ({ level, runs: [{ text }] });
const textSlot = (list: TextSlot["list"], paras: Para[]): Slot => ({ type: "text", list, paras });

function slideWith(layout: string, slots: Record<string, Slot>, notes = ""): Slide {
  return { ...newSlide(layout), slots, notes };
}

/** Lesson text as slide paragraphs: list items become bullets, paragraphs stay paragraphs. */
export function textParas(text: string): Para[] {
  const out: Para[] = [];
  for (const b of textBlocks(text)) {
    if (b.type === "paragraph") out.push({ level: 0, runs: b.runs });
    else if (b.type === "list") for (const item of b.items) out.push({ level: 0, runs: item });
  }
  return out;
}

/** Content slides for a section, split so each fits without shrinking below 80 %. */
function sectionSlides(title: string, paras: Para[]): Slide[] {
  const body = layoutOf("title_content").slots.find((s) => s.name === "body")!;
  const chunks: Para[][] = [];
  let cur: Para[] = [];
  for (const p of paras) {
    const next = [...cur, p];
    if (cur.length && (next.length > 7 || fitScale(body, "bullet", next) < 0.8)) {
      chunks.push(cur);
      cur = [p];
    } else {
      cur = next;
    }
  }
  if (cur.length) chunks.push(cur);
  return chunks.map((c, i) =>
    slideWith("title_content", {
      title: textSlot("none", [plain(0, chunks.length > 1 ? `${title} (${i + 1}/${chunks.length})` : title)]),
      body: textSlot("bullet", c),
    }),
  );
}

const SLIDE_SECTIONS: Array<{ key: keyof LessonSections; title: string }> = [
  { key: "introduction", title: "Introduction" },
  { key: "content", title: "Key ideas" },
  { key: "activities", title: "Activity" },
  { key: "assessment", title: "Check your understanding" },
  { key: "homework", title: "Homework" },
];

export function lessonToDeck(lesson: Lesson, course?: Course): Slide[] {
  const slides: Slide[] = [];
  const title = lesson.title.trim() || "Untitled lesson";
  const sub = [course ? [course.code, course.name].filter(Boolean).join(" · ") : "", lesson.date ? new Date(lesson.date).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : ""]
    .filter(Boolean)
    .join(" — ");
  // Preparation is for the teacher: it goes in the first slide's notes.
  slides.push(slideWith("title", {
    title: textSlot("none", [plain(0, title)]),
    ...(sub && { subtitle: textSlot("none", [plain(0, sub)]) }),
  }, lesson.sections.preparation?.trim() ?? ""));
  const objectives = lesson.objectives.map((o) => o.text.trim()).filter(Boolean);
  if (objectives.length) {
    slides.push(...sectionSlides("Learning objectives", objectives.map((t) => plain(0, t))).map((s) => ({
      ...s, slots: { ...s.slots, body: { ...(s.slots.body as TextSlot), list: "number" as const } },
    })));
  }
  if (lesson.components.length) {
    slides.push(...sectionSlides("Today", lesson.components.map((c) => plain(0, `${c.title || c.kind} (${c.minutes} min)`))));
  }
  for (const s of SLIDE_SECTIONS) {
    const text = lesson.sections[s.key]?.trim();
    if (text) slides.push(...sectionSlides(s.title, textParas(text)));
  }
  slides.push(slideWith("section", { title: textSlot("none", [plain(0, "Questions?")]) }));
  return slides;
}

const blockRuns = (paras: Para[]): Run[][] => paras.map((p) => (p.level > 0 ? [{ text: `${"– ".repeat(p.level)}` }, ...p.runs] : p.runs));

export function nameLine(): Block {
  return { type: "paragraph", runs: [{ text: "Name: ______________________________    Date: ______________" }] };
}

/** A student handout from the lesson: objectives, the content and activities, space for notes. */
export function lessonToHandout(lesson: Lesson): Block[] {
  const blocks: Block[] = [nameLine()];
  const objectives = lesson.objectives.map((o) => o.text.trim()).filter(Boolean);
  if (objectives.length) {
    blocks.push({ type: "heading", level: 1, text: "Today you will" });
    blocks.push({ type: "list", ordered: true, items: objectives.map((t) => [{ text: t }]) });
  }
  for (const s of [{ key: "content" as const, title: "Key ideas" }, { key: "activities" as const, title: "Activity" }, { key: "homework" as const, title: "Homework" }]) {
    const text = lesson.sections[s.key]?.trim();
    if (!text) continue;
    blocks.push({ type: "heading", level: 1, text: s.title });
    blocks.push(...textBlocks(text));
    if (s.key === "activities") blocks.push({ type: "lines", count: 6 });
  }
  blocks.push({ type: "heading", level: 1, text: "Notes" });
  blocks.push({ type: "lines", count: 8 });
  return blocks;
}

/** A note-taking handout from a deck: each shown slide's title and points, with lines to write on. */
export function deckToHandout(slides: Slide[]): Block[] {
  const blocks: Block[] = [nameLine()];
  slides.filter((s) => !s.hidden).forEach((s, i) => {
    const def = layoutOf(s.layout);
    const title = slideTitle(s) || `Slide ${i + 1}`;
    blocks.push({ type: "heading", level: 2, text: title });
    for (const d of def.slots) {
      const slot = s.slots[d.name];
      if (d.role === "title" || slot?.type !== "text" || !slot.paras.some((p) => paraText(p).trim())) continue;
      const paras = slot.paras.filter((p) => paraText(p).trim());
      if (d.role === "head") blocks.push({ type: "paragraph", runs: [{ text: paras.map(paraText).join(" "), bold: true }] });
      else if (slot.list === "none") for (const p of paras) blocks.push({ type: "paragraph", runs: p.runs });
      else blocks.push({ type: "list", ordered: slot.list === "number", items: blockRuns(paras) });
    }
    blocks.push({ type: "lines", count: 3 });
  });
  return blocks;
}
