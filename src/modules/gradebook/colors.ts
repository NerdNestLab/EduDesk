import type { Band, GradeCategory } from "@/core/gradebook/api";

const CATEGORY = ["#6366F1", "#0EA5E9", "#14B8A6", "#F59E0B", "#EC4899", "#8B5CF6", "#84CC16", "#F97316"];
const BANDS = ["#22C55E", "#3B82F6", "#06B6D4", "#F59E0B", "#EF4444"];

export function categoryColor(k: Pick<GradeCategory, "color">, index: number): string {
  return k.color || CATEGORY[index % CATEGORY.length]!;
}

/** Best band green, lowest red, the ones between spread over blue, cyan and amber. */
export function bandColor(scale: Band[], label: string): string {
  const sorted = [...scale].sort((a, b) => b.min - a.min);
  const i = sorted.findIndex((b) => b.label === label);
  if (i < 0) return "var(--ed-text-muted)";
  if (sorted.length === 1) return BANDS[0]!;
  if (i === sorted.length - 1) return BANDS[4]!;
  if (i === 0) return BANDS[0]!;
  const middle = BANDS.slice(1, 4);
  return middle[Math.min(middle.length - 1, Math.floor(((i - 1) / Math.max(1, sorted.length - 2)) * middle.length))]!;
}
