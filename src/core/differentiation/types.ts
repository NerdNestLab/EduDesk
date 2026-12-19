import type { BloomLevel, ComponentKind, LessonSections } from "@/core/data/types";

/** Who an adaptation is for (src-tauri/src/differentiation, ADR 0012). */
export type AdaptationLevel = "support" | "extension" | "language" | "custom";
export type AdaptationSource = "manual" | "lesson" | "ai" | "sample";
/** The lesson sections an adaptation can have (the after-class reflection stays the teacher's own). */
export type AdaptedSectionKey = Exclude<keyof LessonSections, "reflection">;

export interface AdaptedObjective {
  text: string;
  bloom: BloomLevel;
  /** The lesson objective this one adapts, or null for a new one. */
  basedOn: string | null;
}

export interface AdaptedComponent { kind: ComponentKind; title: string; minutes: number; notes: string }

export interface AdaptationContent {
  objectives: AdaptedObjective[];
  components: AdaptedComponent[];
  sections: Partial<Record<AdaptedSectionKey, string>>;
  strategies: string[];
  /** Who this version is for, in the teacher's words. */
  notes: string;
}

export interface AdaptationMeta {
  id: string;
  lessonId: string;
  lessonTitle: string;
  courseId: string;
  level: AdaptationLevel;
  title: string;
  source: AdaptationSource;
  /** `lessonHash` of the lesson when the adaptation was made or last marked up to date. */
  lessonHash: string;
  revision: number;
  isSample: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Adaptation extends AdaptationMeta { content: AdaptationContent }

export interface NewAdaptation {
  lessonId: string;
  level: AdaptationLevel;
  title: string;
  content: AdaptationContent;
  source: AdaptationSource;
  lessonHash: string;
}

export interface AdaptationPatch {
  level?: AdaptationLevel;
  title?: string;
  content?: AdaptationContent;
  lessonHash?: string;
}

/** An AI draft (analysis kind `differentiate`), as checked by src-tauri/src/ai/differentiate.rs. */
export interface DifferentiateResult {
  title: string;
  summary: string;
  objectives: Array<{ text: string; bloom: BloomLevel; basedOn: string; basedOnId: string | null }>;
  timeline: Array<{ kind: ComponentKind; title: string; minutes: number }>;
  sections: Partial<Record<AdaptedSectionKey, string>>;
  strategies: string[];
  /** What EduDesk's check found (objectives not matched, timeline length). */
  problems: string[];
  lessonMinutes: number;
}
