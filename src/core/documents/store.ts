import { create } from "zustand";
import { api, errorCode, errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import type { Block, Paper } from "@/core/export/document";
import { showToast } from "@/shell/Toasts";
import { documentsApi, previewRemove } from "./api";
import type { Changes, DocumentFull, DocumentMeta, NewDocument, Slide } from "./types";

/**
 * Documents while the module is open: the list, and the one document being edited. Edits change
 * the open copy at once (with undo) and are saved shortly after the last change, all fields
 * that changed in one save. A save based on an older revision is refused by Rust; the document
 * is then reloaded, so nothing is overwritten without being seen.
 */
type Field = "title" | "themeId" | "paper" | "courseId" | "slides" | "body";
interface Snap { title: string; themeId: string; paper: Paper; courseId: string | null; slides: Slide[]; body: Block[] }

const HISTORY = 100;
const SAVE_DELAY = 400;

interface DocsState {
  list: DocumentMeta[];
  loaded: boolean;
  loading: boolean;
  error: string | null;
  load: (force?: boolean) => Promise<void>;

  doc: DocumentFull | null;
  opening: boolean;
  past: Snap[];
  future: Snap[];
  /** Fields changed since the last save. */
  dirty: Field[];
  saving: boolean;
  open: (id: string) => Promise<void>;
  close: () => Promise<void>;
  /** Apply an edit. Edits with the same `group` close together are one undo step (typing). */
  edit: (patch: Partial<Snap>, group?: string) => void;
  undo: () => void;
  redo: () => void;
  saveNow: () => Promise<void>;
  /** Replace the open document with a fresh copy (after restoring a version). */
  replace: (d: DocumentFull) => void;
  /** Remember where a newly added picture is stored, to show it. */
  noteMedia: (sha256: string, storedExt: string) => void;

  create: (n: NewDocument) => Promise<DocumentFull>;
  duplicate: (id: string) => Promise<DocumentFull>;
  trash: (id: string, title: string) => Promise<void>;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let lastGroup: { key: string; at: number; start: number } | null = null;

const snapOf = (d: DocumentFull): Snap => ({
  title: d.meta.title, themeId: d.meta.themeId, paper: d.meta.paper, courseId: d.meta.courseId, slides: d.slides, body: d.body,
});

function applySnap(d: DocumentFull, s: Partial<Snap>): DocumentFull {
  return {
    ...d,
    meta: {
      ...d.meta,
      ...(s.title !== undefined && { title: s.title }),
      ...(s.themeId !== undefined && { themeId: s.themeId }),
      ...(s.paper !== undefined && { paper: s.paper }),
      ...(s.courseId !== undefined && { courseId: s.courseId }),
      ...(s.slides && { slideCount: s.slides.length }),
    },
    slides: s.slides ?? d.slides,
    body: s.body ?? d.body,
  };
}

function changedFields(a: Snap, b: Partial<Snap>): Field[] {
  return (Object.keys(b) as Field[]).filter((k) => b[k] !== undefined && b[k] !== a[k]);
}

export const useDocuments = create<DocsState>((set, get) => {
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void get().saveNow(), SAVE_DELAY);
  };

  const listEntry = (d: DocumentFull): DocumentMeta => ({ ...d.meta, slideCount: d.slides.length, firstSlide: d.slides[0] });

  return {
    list: [],
    loaded: false,
    loading: false,
    error: null,
    load: async (force = false) => {
      if (get().loading || (get().loaded && !force)) return;
      if (!get().loaded) set({ loading: true, error: null });
      try {
        const list = await documentsApi.list();
        set({ list, loaded: true, loading: false, error: null });
      } catch (e) {
        set({ loading: false, error: errorMessage(e) });
      }
    },

    doc: null,
    opening: false,
    past: [],
    future: [],
    dirty: [],
    saving: false,
    open: async (id) => {
      if (get().doc?.meta.id === id) return;
      await get().close();
      set({ opening: true });
      try {
        const doc = await documentsApi.get(id);
        set({ doc, past: [], future: [], dirty: [], opening: false });
      } catch (e) {
        set({ opening: false });
        showToast({ message: errorMessage(e) });
      }
    },
    close: async () => {
      await get().saveNow();
      lastGroup = null;
      set({ doc: null, past: [], future: [], dirty: [] });
    },

    edit: (patch, group) => {
      const d = get().doc;
      if (!d) return;
      const before = snapOf(d);
      const fields = changedFields(before, patch);
      if (!fields.length) return;
      const t = Date.now();
      // Typing in one box is one undo step while it goes on (a pause or 4 s end the step).
      const coalesce = !!group && lastGroup?.key === group && t - lastGroup.at < 1000 && t - lastGroup.start < 4000;
      lastGroup = group ? { key: group, at: t, start: coalesce ? lastGroup!.start : t } : null;
      set((st) => ({
        doc: applySnap(d, patch),
        past: coalesce ? st.past : [...st.past.slice(-(HISTORY - 1)), before],
        future: [],
        dirty: [...new Set([...st.dirty, ...fields])],
      }));
      schedule();
    },
    undo: () => {
      const { doc, past } = get();
      const prev = past[past.length - 1];
      if (!doc || !prev) return;
      const cur = snapOf(doc);
      lastGroup = null;
      set((st) => ({
        doc: applySnap(doc, prev),
        past: st.past.slice(0, -1),
        future: [cur, ...st.future].slice(0, HISTORY),
        dirty: [...new Set([...st.dirty, ...changedFields(cur, prev)])],
      }));
      schedule();
    },
    redo: () => {
      const { doc, future } = get();
      const next = future[0];
      if (!doc || !next) return;
      const cur = snapOf(doc);
      lastGroup = null;
      set((st) => ({
        doc: applySnap(doc, next),
        past: [...st.past, cur].slice(-HISTORY),
        future: st.future.slice(1),
        dirty: [...new Set([...st.dirty, ...changedFields(cur, next)])],
      }));
      schedule();
    },

    saveNow: async () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      const { doc, dirty, saving } = get();
      if (!doc || !dirty.length) return;
      if (saving) {
        // Saved again once the running save finishes.
        schedule();
        return;
      }
      const changes: Changes = {};
      for (const f of dirty) (changes as Record<Field, unknown>)[f] = f === "title" ? doc.meta.title : f === "themeId" ? doc.meta.themeId : f === "paper" ? doc.meta.paper : f === "courseId" ? doc.meta.courseId : f === "slides" ? doc.slides : doc.body;
      if (changes.title !== undefined && !changes.title.trim()) delete changes.title;
      set({ dirty: [], saving: true });
      try {
        const saved = await track(() => documentsApi.save(doc.meta.id, doc.meta.revision, changes));
        set((st) => {
          if (!st.doc || st.doc.meta.id !== doc.meta.id) return { saving: false };
          const next = { ...st.doc, meta: { ...st.doc.meta, revision: saved.revision, updatedAt: saved.updatedAt } };
          return { saving: false, doc: next, list: st.list.map((m) => (m.id === next.meta.id ? listEntry(next) : m)) };
        });
      } catch (e) {
        set({ saving: false });
        if (errorCode(e) === "conflict") {
          // Someone (another window, a restore) saved first: show theirs, never overwrite it.
          const fresh = await documentsApi.get(doc.meta.id).catch(() => null);
          if (fresh) set({ doc: fresh, past: [], future: [], dirty: [] });
          showToast({ message: errorMessage(e) });
        } else {
          // Keep the edits and try again with the next change.
          set((st) => ({ dirty: [...new Set([...st.dirty, ...dirty])] }));
          showToast({ message: `Not saved: ${errorMessage(e)}` });
        }
      }
      if (get().dirty.length && !timer) schedule();
    },
    replace: (d) => {
      if (timer) clearTimeout(timer);
      timer = null;
      set((st) => ({ doc: d, past: [], future: [], dirty: [], list: st.list.map((m) => (m.id === d.meta.id ? listEntry(d) : m)) }));
    },

    noteMedia: (sha256, storedExt) => {
      const d = get().doc;
      if (d && d.media[sha256] !== storedExt) set({ doc: { ...d, media: { ...d.media, [sha256]: storedExt } } });
    },

    create: async (n) => {
      const d = await track(() => documentsApi.create(n));
      set((st) => ({ list: [listEntry(d), ...st.list] }));
      return d;
    },
    duplicate: async (id) => {
      if (get().doc?.meta.id === id) await get().saveNow();
      const d = await track(() => documentsApi.duplicate(id));
      set((st) => ({ list: [listEntry(d), ...st.list] }));
      return d;
    },
    trash: async (id, title) => {
      if (get().doc?.meta.id === id) await get().close();
      try {
        if (isDesktop) await track(() => api.trash("document", id));
        else previewRemove(id);
      } catch (e) {
        showToast({ message: errorMessage(e) });
        return;
      }
      set((st) => ({ list: st.list.filter((m) => m.id !== id) }));
      showToast({
        message: `Moved “${title}” to the Trash.`,
        ...(isDesktop && {
          action: {
            label: "Undo",
            run: async () => {
              try {
                await track(() => api.trashRestore("document", id));
                await get().load(true);
              } catch (e) {
                showToast({ message: errorMessage(e) });
              }
            },
          },
        }),
      });
    },
  };
});
