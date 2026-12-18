import { convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  BookOpen, BookText, FileAudio, FileImage, FileQuestion, FileSpreadsheet, FileText, FileVideo, Globe, Link2, Newspaper, Presentation,
  type LucideIcon,
} from "lucide-react";
import { create } from "zustand";
import { api, errorMessage, isDesktop, type ImportOptions, type ImportProgress, type LibraryImport, type LibraryInfo } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import type { BlobInfo, Resource, ResourceKind } from "@/core/data/types";

export const KINDS: Array<{ id: ResourceKind; label: string; icon: LucideIcon; color: string }> = [
  { id: "document", label: "Document", icon: FileText, color: "#3B82F6" },
  { id: "slides", label: "Slides", icon: Presentation, color: "#F97316" },
  { id: "spreadsheet", label: "Spreadsheet", icon: FileSpreadsheet, color: "#16A34A" },
  { id: "image", label: "Image", icon: FileImage, color: "#A855F7" },
  { id: "audio", label: "Audio", icon: FileAudio, color: "#EC4899" },
  { id: "video", label: "Video", icon: FileVideo, color: "#EF4444" },
  { id: "article", label: "Article", icon: Newspaper, color: "#0EA5E9" },
  { id: "book", label: "Book", icon: BookOpen, color: "#8B5CF6" },
  { id: "chapter", label: "Book chapter", icon: BookText, color: "#6366F1" },
  { id: "webpage", label: "Web page", icon: Globe, color: "#14B8A6" },
  { id: "link", label: "Link", icon: Link2, color: "#64748B" },
  { id: "other", label: "Other", icon: FileQuestion, color: "#94A3B8" },
];
export const kindMeta = (k: ResourceKind) => KINDS.find((x) => x.id === k) ?? KINDS[KINDS.length - 1]!;

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

/** What the preview pane can show inline for a stored file. */
export function previewKind(blob: BlobInfo | null): "image" | "pdf" | "audio" | "video" | "text" | null {
  if (!blob) return null;
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"].includes(blob.ext)) return "image";
  if (blob.ext === "pdf") return "pdf";
  if (["mp3", "wav", "m4a", "ogg", "aac", "flac"].includes(blob.ext)) return "audio";
  if (["mp4", "webm", "m4v", "mov"].includes(blob.ext)) return "video";
  return blob.textStatus === "none" ? null : "text";
}

let info: LibraryInfo | null = null;
/** Where the store keeps files (desktop), fetched once. */
export async function libraryInfo(): Promise<LibraryInfo | null> {
  if (!isDesktop) return null;
  info ??= await api.libraryInfo();
  return info;
}

/** A URL the web view can load a stored file from (images, PDFs, media). */
export function fileUrl(li: LibraryInfo, blob: BlobInfo): string {
  const sep = li.pathSeparator;
  const name = blob.ext ? `${blob.sha256}.${blob.ext}` : blob.sha256;
  return convertFileSrc([li.filesDir, blob.sha256.slice(0, 2), name].join(sep));
}

/** Words to match a resource by: title, authors, journal, tags, notes, file name. */
export function haystack(r: Resource): string {
  const c = r.citation;
  const people = (c?.author ?? []).map((n) => `${n.given ?? ""} ${n.family ?? ""} ${n.literal ?? ""}`).join(" ");
  return [r.title, people, c?.["container-title"], c?.publisher, r.tags.join(" "), r.notes, r.originalName, r.doi, r.url]
    .filter(Boolean).join(" ").toLowerCase();
}

/* ---------------- Imports (they keep running when the page is left) ---------------- */

interface ImportState {
  running: boolean;
  progress: ImportProgress | null;
  report: LibraryImport | null;
  error: string | null;
  start: (mode: "files" | "folder", options: ImportOptions) => Promise<void>;
  cancel: () => void;
  dismiss: () => void;
}

export const useImport = create<ImportState>((set, get) => ({
  running: false,
  progress: null,
  report: null,
  error: null,
  start: async (mode, options) => {
    if (get().running) return;
    set({ running: true, progress: null, report: null, error: null });
    const stop = await listen<ImportProgress>("library://import-progress", (e) => set({ progress: e.payload }));
    try {
      const report = await api.importResources(mode, options);
      if (report) {
        useWorkspace.getState().addImportedResources(report.added);
        set({ report });
      }
    } catch (e) {
      set({ error: errorMessage(e) });
    } finally {
      stop();
      set({ running: false, progress: null });
    }
  },
  cancel: () => void api.cancelImport(),
  dismiss: () => set({ report: null, error: null }),
}));

