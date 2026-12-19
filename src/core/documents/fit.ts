import type { ListStyle, Para, SlotDef } from "./types";

/**
 * Shrink-to-fit: how much a text box's font must shrink so its text fits. The same estimate
 * runs in Rust (src-tauri/src/documents/fit.rs) for the PDF and the PowerPoint file, so the
 * editor shows what the exports will show. Both are checked against fit-cases.json.
 */
export const SCALES = [1, 0.9, 0.8, 0.7, 0.6] as const;
export const INSET_X = 7.2;
export const INSET_Y = 3.6;
export const CHAR_W = 0.52;
export const LINE = 1.2;
export const SPACE_BEFORE = 0.3;
export const LEVEL_INDENT = 36;
export const MARKER_INDENT = 27;

export function indent(list: ListStyle, level: number): number {
  return (list === "none" ? 0 : MARKER_INDENT) + Math.min(level, 4) * LEVEL_INDENT;
}

/** Lines a paragraph takes at this width, wrapping at spaces. Counts code points, as Rust does. */
export function lines(text: string, avail: number, size: number): number {
  const capacity = Math.max(1, Math.floor(avail / (size * CHAR_W)));
  let n = 1;
  let cur = 0;
  let first = true;
  for (const word of text.split(" ")) {
    const len = Array.from(word).length;
    if (first) {
      cur = len;
      first = false;
    } else if (cur + 1 + len <= capacity) {
      cur += 1 + len;
    } else {
      n += 1;
      cur = len;
    }
    while (cur > capacity) {
      n += 1;
      cur -= capacity;
    }
  }
  return n;
}

const text = (p: Para) => p.runs.map((r) => r.text).join("");

export function height(def: SlotDef, list: ListStyle, paras: Para[], scale: number): number {
  let h = 0;
  paras.forEach((p, i) => {
    const level = Math.min(p.level, 4);
    const size = def.sizes[level]! * scale;
    const avail = def.w - 2 * INSET_X - indent(list, p.level);
    h += lines(text(p), Math.max(avail, size), size) * size * LINE;
    if (i > 0) h += size * SPACE_BEFORE;
  });
  return h;
}

export function fitScale(def: SlotDef, list: ListStyle, paras: Para[]): number {
  const avail = def.h - 2 * INSET_Y;
  for (const s of SCALES) if (height(def, list, paras, s) <= avail) return s;
  return SCALES[SCALES.length - 1]!;
}
