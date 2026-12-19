import type { Chapter, Course, Lesson, Unit } from "@/core/data/types";
import type { MapEdge, MapNode, NodeKind } from "./types";

/**
 * Concept map geometry and editing, kept pure so it can be tested: node sizes from wrapped
 * labels, where links meet a node's border, a layered auto-layout, a map from the course plan,
 * and the SVG drawing used for export (the editor draws the same shapes).
 */

export const KIND_STYLE: Record<NodeKind, { label: string; fill: string; stroke: string; text: string; dashed?: boolean; radius: number }> = {
  concept: { label: "Concept", fill: "#EEF2FF", stroke: "#6366F1", text: "#1E1B4B", radius: 10 },
  example: { label: "Example", fill: "#ECFDF5", stroke: "#10B981", text: "#064E3B", radius: 4 },
  question: { label: "Question", fill: "#FFFBEB", stroke: "#F59E0B", text: "#78350F", radius: 18 },
  note: { label: "Note", fill: "#F8FAFC", stroke: "#94A3B8", text: "#334155", dashed: true, radius: 2 },
};

/** Colours to choose from in the inspector ("" = the kind's own). */
export const SWATCHES = ["", "#EF4444", "#F97316", "#EAB308", "#22C55E", "#06B6D4", "#3B82F6", "#8B5CF6", "#EC4899", "#64748B"];

export const FONT = "Arial, Helvetica, sans-serif";
const LINE = 16;
const CHAR = 7;
const MAX_CHARS = 22;
const MAX_LINES = 4;

/** A label in at most four lines of about 22 characters. */
export function wrapLabel(label: string): string[] {
  const words = label.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (let w of words) {
    while (w.length > MAX_CHARS) {
      if (line) { lines.push(line); line = ""; }
      lines.push(w.slice(0, MAX_CHARS - 1) + "-");
      w = w.slice(MAX_CHARS - 1);
    }
    if (!line) line = w;
    else if (line.length + 1 + w.length <= MAX_CHARS) line += ` ${w}`;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  if (lines.length > MAX_LINES) {
    const kept = lines.slice(0, MAX_LINES);
    kept[MAX_LINES - 1] = `${kept[MAX_LINES - 1]!.slice(0, MAX_CHARS - 1)}…`;
    return kept;
  }
  return lines.length ? lines : [""];
}

export interface Size { w: number; h: number }

export function nodeSize(n: Pick<MapNode, "label">): Size {
  const lines = wrapLabel(n.label);
  const longest = Math.max(...lines.map((l) => l.length));
  return { w: Math.min(200, Math.max(90, longest * CHAR + 28)), h: lines.length * LINE + 20 };
}

/** Where the line from the centre of a box of size `s` at `c` towards `to` leaves the box. */
export function borderPoint(c: { x: number; y: number }, s: Size, to: { x: number; y: number }): { x: number; y: number } {
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  if (dx === 0 && dy === 0) return { ...c };
  const tx = dx === 0 ? Infinity : (s.w / 2 + 2) / Math.abs(dx);
  const ty = dy === 0 ? Infinity : (s.h / 2 + 2) / Math.abs(dy);
  const t = Math.min(tx, ty);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

/** The two ends of a link, on the borders of its nodes. */
export function edgeEnds(a: MapNode, b: MapNode): { x1: number; y1: number; x2: number; y2: number } {
  const p = borderPoint(a, nodeSize(a), b);
  const q = borderPoint(b, nodeSize(b), a);
  return { x1: p.x, y1: p.y, x2: q.x, y2: q.y };
}

export function newId(prefix: "cn" | "ce"): string {
  const r = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
  return `${prefix}-${r}`;
}

export function makeNode(at: { x: number; y: number }, label = "New concept", kind: NodeKind = "concept"): MapNode {
  return { id: newId("cn"), label, description: "", kind, color: "", x: Math.round(at.x), y: Math.round(at.y), outcomeId: null, resourceIds: [] };
}

/** A new link, or why there cannot be one. */
export function connect(nodes: MapNode[], edges: MapEdge[], fromId: string, toId: string, label = ""): { edge: MapEdge } | { error: string } {
  if (fromId === toId) return { error: "A concept cannot link to itself." };
  if (!nodes.some((n) => n.id === fromId) || !nodes.some((n) => n.id === toId)) return { error: "Choose two concepts of this map." };
  if (edges.some((e) => e.fromId === fromId && e.toId === toId)) return { error: "These concepts are already linked." };
  return { edge: { id: newId("ce"), fromId, toId, label, directed: true } };
}

/** Remove concepts (with their links) and links. */
export function removeItems(nodes: MapNode[], edges: MapEdge[], nodeIds: Set<string>, edgeIds: Set<string>): { nodes: MapNode[]; edges: MapEdge[] } {
  return {
    nodes: nodes.filter((n) => !nodeIds.has(n.id)),
    edges: edges.filter((e) => !edgeIds.has(e.id) && !nodeIds.has(e.fromId) && !nodeIds.has(e.toId)),
  };
}

const ROW = 150;
const GAP = 40;
const MARGIN = 80;

/**
 * Lay the map out in rows: concepts nobody links to on top, each concept one row below the
 * first concept that links to it, and in each row in the order of the concepts above them.
 * The same map always gets the same layout.
 */
export function autoLayout(nodes: MapNode[], edges: MapEdge[]): MapNode[] {
  if (!nodes.length) return [];
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const out = new Map<string, string[]>();
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    if (!index.has(e.fromId) || !index.has(e.toId)) continue;
    out.set(e.fromId, [...(out.get(e.fromId) ?? []), e.toId]);
    indeg.set(e.toId, (indeg.get(e.toId) ?? 0) + 1);
  }
  const layer = new Map<string, number>();
  const bfs = (starts: string[]) => {
    const queue = [...starts];
    for (const s of starts) layer.set(s, 0);
    while (queue.length) {
      const u = queue.shift()!;
      for (const v of out.get(u) ?? []) {
        if (!layer.has(v)) {
          layer.set(v, layer.get(u)! + 1);
          queue.push(v);
        }
      }
    }
  };
  bfs(nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id));
  for (const n of nodes) if (!layer.has(n.id)) bfs([n.id]); // a cycle with no way in
  const rows: string[][] = [];
  for (const n of nodes) {
    const l = layer.get(n.id)!;
    (rows[l] ??= []).push(n.id);
  }
  const order = new Map<string, number>();
  rows.forEach((row, l) => {
    if (l > 0) {
      const parents = (id: string) =>
        edges.filter((e) => e.toId === id && layer.get(e.fromId) === l - 1).map((e) => order.get(e.fromId) ?? 0);
      const key = new Map(row.map((id) => {
        const p = parents(id);
        return [id, p.length ? p.reduce((a, b) => a + b, 0) / p.length : Infinity];
      }));
      row.sort((a, b) => key.get(a)! - key.get(b)! || index.get(a)! - index.get(b)!);
    }
    row.forEach((id, i) => order.set(id, i));
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const placed = new Map<string, { x: number; y: number }>();
  rows.forEach((row, l) => {
    const widths = row.map((id) => nodeSize(byId.get(id)!).w);
    const total = widths.reduce((a, b) => a + b, 0) + GAP * (row.length - 1);
    let x = -total / 2;
    row.forEach((id, i) => {
      placed.set(id, { x: x + widths[i]! / 2, y: l * ROW });
      x += widths[i]! + GAP;
    });
  });
  const minX = Math.min(...nodes.map((n) => placed.get(n.id)!.x - nodeSize(n).w / 2));
  return nodes.map((n) => {
    const p = placed.get(n.id)!;
    return { ...n, x: Math.round(p.x - minX + MARGIN), y: Math.round(p.y + MARGIN) };
  });
}

/** A map of a course's plan: the course, its units and chapters, and (optionally) its lessons. */
export function fromCoursePlan(
  course: Course,
  plan: { units: Unit[]; chapters: Chapter[]; lessons: Lesson[] },
  opts: { lessons: boolean },
): { nodes: MapNode[]; edges: MapEdge[] } {
  const nodes: MapNode[] = [];
  const edges: MapEdge[] = [];
  const add = (label: string, kind: NodeKind, parent: string | null, description = "") => {
    const n = { ...makeNode({ x: 0, y: 0 }, label.trim() || "Untitled", kind), description };
    nodes.push(n);
    if (parent) edges.push({ id: newId("ce"), fromId: parent, toId: n.id, label: "includes", directed: true });
    return n.id;
  };
  const root = add([course.code, course.name].filter((s) => s.trim()).join(" ") || "Course", "concept", null, course.description);
  const units = plan.units.filter((u) => u.courseId === course.id).sort((a, b) => a.position - b.position);
  const lessons = opts.lessons
    ? plan.lessons.filter((l) => l.courseId === course.id).sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || a.title.localeCompare(b.title))
    : [];
  const unitNode = new Map<string, string>();
  const chapterNode = new Map<string, string>();
  for (const u of units) {
    const id = add(u.title, "concept", root);
    unitNode.set(u.id, id);
    for (const ch of plan.chapters.filter((c) => c.unitId === u.id).sort((a, b) => a.position - b.position)) {
      chapterNode.set(ch.id, add(ch.title, "concept", id));
    }
  }
  for (const l of lessons) {
    const parent = (l.chapterId && chapterNode.get(l.chapterId)) || (l.unitId && unitNode.get(l.unitId)) || root;
    add(l.title, "example", parent);
  }
  // A map holds at most 500 concepts.
  const keep = nodes.slice(0, 500);
  const ids = new Set(keep.map((n) => n.id));
  const kept = edges.filter((e) => ids.has(e.fromId) && ids.has(e.toId));
  return { nodes: autoLayout(keep, kept), edges: kept };
}

/** Bounds of the drawing, with room for the borders. */
export function bounds(nodes: MapNode[]): { x: number; y: number; w: number; h: number } {
  if (!nodes.length) return { x: 0, y: 0, w: 400, h: 300 };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of nodes) {
    const s = nodeSize(n);
    x0 = Math.min(x0, n.x - s.w / 2);
    y0 = Math.min(y0, n.y - s.h / 2);
    x1 = Math.max(x1, n.x + s.w / 2);
    y1 = Math.max(y1, n.y + s.h / 2);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function nodeColors(n: Pick<MapNode, "kind" | "color">): { fill: string; stroke: string; text: string; fillOpacity: number } {
  const k = KIND_STYLE[n.kind] ?? KIND_STYLE.concept;
  return n.color ? { fill: n.color, stroke: n.color, text: "#111827", fillOpacity: 0.14 } : { fill: k.fill, stroke: k.stroke, text: k.text, fillOpacity: 1 };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A link label's box: about 6 px a character. */
export const labelWidth = (label: string) => Math.min(220, label.length * 6 + 10);

/** The map as a standalone SVG picture (for SVG, PNG and PDF export). */
export function mapSvg(map: { title: string; nodes: MapNode[]; edges: MapEdge[] }): { svg: string; width: number; height: number } {
  const pad = 30;
  const b = bounds(map.nodes);
  const width = Math.ceil(b.w + pad * 2);
  const height = Math.ceil(b.h + pad * 2);
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${b.x - pad} ${b.y - pad} ${width} ${height}" font-family="${FONT}">`);
  parts.push(`<title>${esc(map.title)}</title>`);
  parts.push(`<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#475569"/></marker></defs>`);
  parts.push(`<rect x="${b.x - pad}" y="${b.y - pad}" width="${width}" height="${height}" fill="#FFFFFF"/>`);
  for (const e of map.edges) {
    const a = byId.get(e.fromId);
    const c = byId.get(e.toId);
    if (!a || !c) continue;
    const p = edgeEnds(a, c);
    parts.push(`<line x1="${r(p.x1)}" y1="${r(p.y1)}" x2="${r(p.x2)}" y2="${r(p.y2)}" stroke="#475569" stroke-width="1.5"${e.directed ? ` marker-end="url(#arrow)"` : ""}/>`);
    if (e.label.trim()) {
      const mx = (p.x1 + p.x2) / 2;
      const my = (p.y1 + p.y2) / 2;
      const w = labelWidth(e.label);
      parts.push(`<rect x="${r(mx - w / 2)}" y="${r(my - 9)}" width="${w}" height="18" rx="4" fill="#FFFFFF"/>`);
      parts.push(`<text x="${r(mx)}" y="${r(my + 4)}" font-size="11" fill="#334155" text-anchor="middle" font-style="italic">${esc(e.label)}</text>`);
    }
  }
  for (const n of map.nodes) {
    const s = nodeSize(n);
    const k = KIND_STYLE[n.kind] ?? KIND_STYLE.concept;
    const c = nodeColors(n);
    parts.push(
      `<rect x="${r(n.x - s.w / 2)}" y="${r(n.y - s.h / 2)}" width="${s.w}" height="${s.h}" rx="${k.radius}" fill="${c.fill}" fill-opacity="${c.fillOpacity}" stroke="${c.stroke}" stroke-width="1.5"${k.dashed ? ` stroke-dasharray="5 3"` : ""}/>`,
    );
    const lines = wrapLabel(n.label);
    const top = n.y - ((lines.length - 1) * LINE) / 2 + 5;
    lines.forEach((line, i) => {
      parts.push(`<text x="${r(n.x)}" y="${r(top + i * LINE)}" font-size="13" fill="${c.text}" text-anchor="middle"${n.kind === "concept" ? ` font-weight="bold"` : ""}>${esc(line)}</text>`);
    });
  }
  parts.push("</svg>");
  return { svg: parts.join(""), width, height };
}

const r = (n: number) => Math.round(n * 10) / 10;

/** The SVG drawn on a canvas, as PNG bytes (scale 2 for a sharp picture). */
export async function svgToPng(svg: string, width: number, height: number, scale = 2): Promise<Uint8Array> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.decoding = "sync";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("The picture could not be drawn."));
      img.src = url;
    });
    const max = 8000;
    const k = Math.min(scale, max / width, max / height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * k));
    canvas.height = Math.max(1, Math.round(height * k));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("The picture could not be drawn.");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("The picture could not be drawn.");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}
