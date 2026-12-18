import { emptyText, layoutOf } from "./layouts";
import { parseParas } from "./markup";
import type { ImageSlot, ListStyle, Slide, Slot } from "./types";

/**
 * Pure edits of a deck's slide list. Each returns a new list (the store keeps the old one for
 * undo). Slides get their id here, so a slide keeps it from the first keystroke on; Rust keeps
 * any id it is given.
 */
export function newId(): string {
  const r = crypto.getRandomValues(new Uint32Array(2));
  return `sld_${Date.now().toString(16)}${r[0]!.toString(16)}${r[1]!.toString(16)}`;
}

export function newSlide(layout: string): Slide {
  return { id: newId(), layout: layoutOf(layout).id, slots: {}, notes: "", hidden: false };
}

export function addSlide(slides: Slide[], after: number, layout: string): { slides: Slide[]; index: number } {
  const at = Math.min(Math.max(after + 1, 0), slides.length);
  return { slides: [...slides.slice(0, at), newSlide(layout), ...slides.slice(at)], index: at };
}

export function duplicateSlide(slides: Slide[], index: number): { slides: Slide[]; index: number } {
  const s = slides[index];
  if (!s) return { slides, index };
  const copy: Slide = { ...structuredClone(s), id: newId() };
  return { slides: [...slides.slice(0, index + 1), copy, ...slides.slice(index + 1)], index: index + 1 };
}

export function deleteSlide(slides: Slide[], index: number): { slides: Slide[]; index: number } {
  if (!slides[index]) return { slides, index };
  const next = slides.filter((_, i) => i !== index);
  return { slides: next, index: Math.min(index, next.length - 1) };
}

/** Move the slide at `from` so it ends up at position `to` (in the list without it). */
export function moveSlide(slides: Slide[], from: number, to: number): Slide[] {
  if (from === to || !slides[from]) return slides;
  const next = [...slides];
  const [s] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, s!);
  return next;
}

export function updateSlide(slides: Slide[], index: number, fn: (s: Slide) => Slide): Slide[] {
  return slides.map((s, i) => (i === index ? fn(s) : s));
}

export function withSlot(slide: Slide, name: string, slot: Slot | null): Slide {
  const slots = { ...slide.slots };
  if (slot) slots[name] = slot;
  else delete slots[name];
  return { ...slide, slots };
}

/** Set a text box from what the teacher typed (see markup.ts). Empty text empties the box. */
export function setText(slide: Slide, name: string, typed: string): Slide {
  const def = layoutOf(slide.layout).slots.find((s) => s.name === name);
  if (!def || def.kind !== "text") return slide;
  const cur = slide.slots[name];
  const list: ListStyle = cur?.type === "text" ? cur.list : def.list;
  const paras = parseParas(typed);
  return withSlot(slide, name, paras.length ? { type: "text", list, paras } : null);
}

export function setList(slide: Slide, name: string, list: ListStyle): Slide {
  const def = layoutOf(slide.layout).slots.find((s) => s.name === name);
  if (!def || def.kind !== "text") return slide;
  const cur = slide.slots[name];
  const base = cur?.type === "text" ? cur : emptyText(def);
  return withSlot(slide, name, { ...base, list });
}

export function setImage(slide: Slide, name: string, image: Omit<ImageSlot, "type" | "alt" | "fit"> & Partial<ImageSlot>): Slide {
  const cur = slide.slots[name];
  const keep = cur?.type === "image" ? { alt: cur.alt, fit: cur.fit } : { alt: "", fit: "contain" as const };
  return withSlot(slide, name, { type: "image", ...keep, ...image });
}

/** Text of every slide's boxes, for search and for "is it empty". */
export function isEmptySlide(s: Slide): boolean {
  return Object.keys(s.slots).length === 0 && !s.notes.trim();
}
