import type { Block, Paper, Run } from "@/core/export/document";

/** Mirrors src-tauri/src/documents (Milestone 10). */
export type DocKind = "presentation" | "handout" | "worksheet" | "printable";
export type DocSource = "manual" | "lesson" | "import" | "sample" | "deck";
export type ListStyle = "bullet" | "number" | "none";

export interface Para { level: number; runs: Run[] }
export interface TextSlot { type: "text"; list: ListStyle; paras: Para[] }
export interface ImageSlot { type: "image"; sha256: string; ext: "png" | "jpg" | "gif"; w: number; h: number; alt: string; fit: "contain" | "cover" }
export type Slot = TextSlot | ImageSlot;

export interface Slide {
  /** Empty for a slide not saved yet; Rust gives it an id. */
  id: string;
  layout: string;
  slots: Record<string, Slot>;
  notes: string;
  hidden: boolean;
}

export interface DocumentMeta {
  id: string;
  courseId: string | null;
  lessonId: string | null;
  kind: DocKind;
  title: string;
  themeId: string;
  paper: Paper;
  source: DocSource;
  sourceName: string;
  hasOriginal: boolean;
  /** A hash of the lesson text the document was made from. */
  sourceHash: string;
  slideCount: number;
  revision: number;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
  firstSlide?: Slide;
}

export interface DocumentFull {
  meta: DocumentMeta;
  slides: Slide[];
  body: Block[];
  /** sha256 → extension of the stored file (to show pictures). */
  media: Record<string, string>;
}

export interface NewDocument {
  kind: DocKind;
  title: string;
  courseId?: string | null;
  lessonId?: string | null;
  themeId?: string;
  paper?: Paper;
  source?: DocSource;
  sourceHash?: string;
  slides?: Slide[];
  body?: Block[];
}

export interface Changes {
  title?: string;
  themeId?: string;
  paper?: Paper;
  courseId?: string | null;
  slides?: Slide[];
  body?: Block[];
}

export interface Saved { revision: number; updatedAt: string; slideIds: string[] }
export interface VersionInfo { id: string; label: string; reason: "manual" | "before_restore"; createdAt: string; slideCount: number }
export interface StoredImage { sha256: string; ext: ImageSlot["ext"]; storedExt: string; w: number; h: number }

export type ReportKind =
  | "text_boxes_merged" | "table_flattened" | "image_dropped" | "chart_dropped" | "smartart_dropped"
  | "media_dropped" | "shape_dropped" | "formatting_simplified" | "animations_ignored" | "master_replaced"
  | "aspect_converted" | "notes_trimmed";
export interface ReportItem { kind: ReportKind; slides: number[] }
export interface ImportResult { document: DocumentFull; report: ReportItem[] }

export type PdfMode = "slides" | "handout" | "notes";
export interface ExportRequest {
  format: "pptx" | "pdf";
  pdfMode?: PdfMode;
  includeHidden: boolean;
  includeNotes: boolean;
  hideStudents: boolean;
  defaultName: string;
}

// ───────────── layouts and themes (src/core/documents/*.json, shared with Rust) ─────────────

export interface SlotDef {
  name: string;
  kind: "text" | "image";
  ph: string;
  idx: number;
  x: number; y: number; w: number; h: number;
  /** Font size (pt) for list levels 0–4. */
  sizes: [number, number, number, number, number];
  anchor: "t" | "ctr" | "b";
  align: "l" | "ctr" | "r";
  bold?: boolean;
  italic?: boolean;
  list: ListStyle;
  role: "title" | "body" | "head" | "image";
  muted?: boolean;
  accent?: boolean;
}
export interface LayoutDef { id: string; name: string; pptType: string; slots: SlotDef[] }
export interface Theme {
  id: string; name: string; dark: boolean;
  background: string; text: string; heading: string; accent: string; muted: string;
  headingFont: string; bodyFont: string;
}
