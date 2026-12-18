import layoutFile from "./layouts.json";
import themeFile from "./themes.json";
import type { LayoutDef, Para, Slide, Slot, SlotDef, TextSlot, Theme } from "./types";

/** The slide stage, in points (16:9). */
export const STAGE_W = 960;
export const STAGE_H = 540;

export const LAYOUTS = layoutFile.layouts as unknown as LayoutDef[];
export const THEMES = themeFile.themes as Theme[];

export function layoutOf(id: string): LayoutDef {
  return LAYOUTS.find((l) => l.id === id) ?? LAYOUTS.find((l) => l.id === "blank")!;
}

export function themeOf(id: string): Theme {
  return THEMES.find((t) => t.id === id) ?? THEMES[0]!;
}

export function slotDef(layout: string, name: string): SlotDef | undefined {
  return layoutOf(layout).slots.find((s) => s.name === name);
}

export function paraText(p: Para): string {
  return p.runs.map((r) => r.text).join("");
}

export function slotText(s: Slot | undefined): string {
  return s?.type === "text" ? s.paras.map(paraText).join("\n") : "";
}

/** The slide's title text (for the sorter, outlines and handouts). */
export function slideTitle(s: Slide): string {
  const def = layoutOf(s.layout).slots.find((x) => x.role === "title");
  return def ? slotText(s.slots[def.name]).replace(/\n/g, " ").trim() : "";
}

export function emptyText(def: SlotDef): TextSlot {
  return { type: "text", list: def.list, paras: [] };
}

/**
 * The slide on another layout. Text moves by role: the title to the title, headings to headings,
 * bodies to bodies in order, the picture to the picture. Text with nowhere to go is added to the
 * last text box, or to the speaker notes when the new layout has no text box; a picture with
 * nowhere to go is dropped (`lostPicture`), so the editor can say so.
 */
export function changeLayout(slide: Slide, to: string): { slide: Slide; lostPicture: boolean } {
  const from = layoutOf(slide.layout);
  const target = layoutOf(to);
  const slots: Record<string, Slot> = {};
  const free = [...target.slots];
  const take = (pred: (d: SlotDef) => boolean) => {
    const i = free.findIndex(pred);
    return i < 0 ? undefined : free.splice(i, 1)[0];
  };
  const leftover: Para[] = [];
  let lostPicture = false;
  for (const def of from.slots) {
    const content = slide.slots[def.name];
    if (!content) continue;
    if (content.type === "image") {
      const dest = take((d) => d.kind === "image");
      if (dest) slots[dest.name] = content;
      else lostPicture = true;
      continue;
    }
    const role = def.role === "head" ? "head" : def.role;
    const dest =
      take((d) => d.kind === "text" && d.role === role) ??
      (role === "head" ? take((d) => d.kind === "text" && d.role === "body") : undefined) ??
      (role === "body" ? take((d) => d.kind === "text" && d.role === "head") : undefined);
    if (dest) slots[dest.name] = { ...content, list: content.paras.length > 1 || dest.role !== "head" ? content.list : "none" };
    else leftover.push(...content.paras);
  }
  let notes = slide.notes;
  if (leftover.length) {
    const lastText = [...target.slots].reverse().find((d) => d.kind === "text" && d.role !== "title");
    if (lastText) {
      const cur = slots[lastText.name];
      const base = cur?.type === "text" ? cur : emptyText(lastText);
      slots[lastText.name] = { ...base, paras: [...base.paras, ...leftover] };
    } else {
      const extra = leftover.map(paraText).join("\n");
      notes = notes.trim() ? `${notes}\n${extra}` : extra;
    }
  }
  return { slide: { ...slide, layout: target.id, slots, notes }, lostPicture };
}
