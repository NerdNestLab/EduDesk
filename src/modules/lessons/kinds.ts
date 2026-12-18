import type { ComponentKind } from "@/core/data/types";

/** Timeline part kinds: their names and colours. */
export const KIND_META: Record<ComponentKind, { label: string; color: string }> = {
  intro: { label: "Introduction", color: "#06B6D4" },
  lecture: { label: "Lecture", color: "#3B82F6" },
  activity: { label: "Activity", color: "#22C55E" },
  discussion: { label: "Discussion", color: "#A855F7" },
  assessment: { label: "Assessment", color: "#F59E0B" },
  break: { label: "Break", color: "#64748B" },
  homework: { label: "Homework", color: "#EC4899" },
  reflection: { label: "Reflection", color: "#14B8A6" },
};
