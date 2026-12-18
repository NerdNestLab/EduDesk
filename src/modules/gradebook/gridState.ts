import { create } from "zustand";

/**
 * Where the cursor is in the grade grid. Kept apart from the grades so that moving around
 * re-renders only the selection outline and the editor, never the cells.
 * Rows and columns are indexes into the students and grade columns shown.
 */
export interface GridSel { ar: number; ac: number; fr: number; fc: number }

export interface Editing {
  /** The text to start with: a typed character, or the cell's value (F2, Enter, double-click). */
  text: string;
  /** Started by typing: arrow keys finish the edit and move, as in a spreadsheet. */
  quick: boolean;
}

interface GridUi {
  sel: GridSel;
  editing: Editing | null;
  setSel: (sel: GridSel) => void;
  edit: (e: Editing | null) => void;
}

export const useGridUi = create<GridUi>((set) => ({
  sel: { ar: 0, ac: 0, fr: 0, fc: 0 },
  editing: null,
  setSel: (sel) => set({ sel }),
  edit: (editing) => set({ editing }),
}));

export function bounds(s: GridSel) {
  return { r0: Math.min(s.ar, s.fr), r1: Math.max(s.ar, s.fr), c0: Math.min(s.ac, s.fc), c1: Math.max(s.ac, s.fc) };
}

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
