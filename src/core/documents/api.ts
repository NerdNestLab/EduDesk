import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "@/core/data/backend";
import type {
  Changes, DocumentFull, DocumentMeta, ExportRequest, ImportResult, NewDocument, Saved, StoredImage, VersionInfo,
} from "./types";

/** Typed wrappers around src-tauri/src/documents/commands.rs. */
const desktop = {
  list: () => invoke<DocumentMeta[]>("documents_list"),
  get: (id: string) => invoke<DocumentFull>("document_get", { id }),
  create: (document: NewDocument) => invoke<DocumentFull>("document_create", { document }),
  save: (id: string, baseRevision: number, changes: Changes) => invoke<Saved>("document_save", { id, baseRevision, changes }),
  duplicate: (id: string) => invoke<DocumentFull>("document_duplicate", { id }),
  versions: (id: string) => invoke<VersionInfo[]>("document_versions", { id }),
  saveVersion: (id: string, label: string) => invoke<VersionInfo>("document_version_save", { id, label }),
  restoreVersion: (id: string, versionId: string) => invoke<DocumentFull>("document_version_restore", { id, versionId }),
  deleteVersion: (id: string, versionId: string) => invoke<void>("document_version_delete", { id, versionId }),
  addSamples: () => invoke<number>("documents_add_samples"),
  pickImage: () => invoke<StoredImage | null>("document_image_pick"),
  addImage: (bytes: number[]) => invoke<StoredImage>("document_image_add", { bytes }),
  imageFromResource: (resourceId: string) => invoke<StoredImage>("document_image_from_resource", { resourceId }),
  importPptx: (courseId: string | null) => invoke<ImportResult | null>("document_import_pptx", { courseId }),
  openOriginal: (id: string) => invoke<void>("document_open_original", { id }),
  export: (id: string, request: ExportRequest) => invoke<{ name: string; path: string } | null>("document_export", { id, request }),
};

// ───────────── browser preview: documents live in memory (nothing is saved) ─────────────

const mem = new Map<string, DocumentFull>();
let memVersions: Record<string, Array<VersionInfo & { snap: DocumentFull }>> = {};
const now = () => new Date().toISOString();
const metaOf = (d: DocumentFull): DocumentMeta => ({ ...d.meta, slideCount: d.slides.length, firstSlide: d.slides[0] });
const found = (id: string) => {
  const d = mem.get(id);
  if (!d) throw { code: "not_found", message: "that document no longer exists" };
  return d;
};
const unavailable = () => Promise.reject({ code: "unavailable", message: "This works in the desktop app." });

const preview: typeof desktop = {
  list: async () => [...mem.values()].map(metaOf).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
  get: async (id) => structuredClone(found(id)),
  create: async (n) => {
    const id = `doc_${Date.now().toString(16)}${Math.random().toString(16).slice(2, 8)}`;
    const d: DocumentFull = {
      meta: {
        id, courseId: n.courseId ?? null, lessonId: n.lessonId ?? null, kind: n.kind, title: n.title.trim(), themeId: n.themeId ?? "clean",
        paper: n.paper ?? "a4", source: n.source ?? "manual", sourceName: "", hasOriginal: false, sourceHash: n.sourceHash ?? "",
        slideCount: 0, revision: 1, isSample: false, createdAt: now(), updatedAt: now(),
      },
      slides: n.kind === "presentation" ? (n.slides ?? []) : [],
      body: n.body ?? [],
      media: {},
    };
    mem.set(id, d);
    return structuredClone(d);
  },
  save: async (id, base, ch) => {
    const d = found(id);
    if (d.meta.revision !== base) throw { code: "conflict", message: "This document was changed elsewhere. It has been reloaded." };
    if (ch.title !== undefined) d.meta.title = ch.title.trim() || d.meta.title;
    if (ch.themeId !== undefined) d.meta.themeId = ch.themeId;
    if (ch.paper !== undefined) d.meta.paper = ch.paper;
    if (ch.courseId !== undefined) d.meta.courseId = ch.courseId;
    if (ch.slides) d.slides = structuredClone(ch.slides);
    if (ch.body) d.body = structuredClone(ch.body);
    d.meta.revision += 1;
    d.meta.updatedAt = now();
    return { revision: d.meta.revision, updatedAt: d.meta.updatedAt, slideIds: [] };
  },
  duplicate: async (id) => {
    const d = found(id);
    return preview.create({ ...d.meta, title: `${d.meta.title} (copy)`, slides: structuredClone(d.slides), body: structuredClone(d.body) });
  },
  versions: async (id) => (memVersions[id] ?? []).map(({ snap: _s, ...v }) => v),
  saveVersion: async (id, label) => {
    const d = found(id);
    const v = { id: `ver_${Date.now()}`, label: label.trim() || "Saved version", reason: "manual" as const, createdAt: now(), slideCount: d.slides.length, snap: structuredClone(d) };
    memVersions = { ...memVersions, [id]: [v, ...(memVersions[id] ?? [])] };
    const { snap: _s, ...info } = v;
    return info;
  },
  restoreVersion: async (id, versionId) => {
    const v = (memVersions[id] ?? []).find((x) => x.id === versionId);
    if (!v) throw { code: "not_found", message: "that version no longer exists" };
    const d = found(id);
    const before = { id: `ver_${Date.now()}`, label: "Before restoring a version", reason: "before_restore" as const, createdAt: now(), slideCount: d.slides.length, snap: structuredClone(d) };
    memVersions = { ...memVersions, [id]: [before, ...(memVersions[id] ?? [])] };
    const restored: DocumentFull = { ...structuredClone(v.snap), meta: { ...d.meta, title: v.snap.meta.title, themeId: v.snap.meta.themeId, revision: d.meta.revision + 1, updatedAt: now() } };
    mem.set(id, restored);
    return structuredClone(restored);
  },
  deleteVersion: async (id, versionId) => {
    memVersions = { ...memVersions, [id]: (memVersions[id] ?? []).filter((v) => v.id !== versionId) };
  },
  addSamples: async () => 0,
  pickImage: unavailable,
  addImage: unavailable,
  imageFromResource: unavailable,
  importPptx: unavailable,
  openOriginal: unavailable,
  export: unavailable,
};

/** Forget a document in the browser preview (the Trash is desktop-only). */
export function previewRemove(id: string) {
  mem.delete(id);
}

export const documentsApi = isDesktop ? desktop : preview;
