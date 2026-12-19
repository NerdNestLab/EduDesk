import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import type { Paper } from "@/core/export/document";
import { autoLayout, makeNode, newId } from "./graph";
import type { MapExportFormat, MapFull, MapInput, MapMeta } from "./types";

/** Typed wrappers around src-tauri/src/concept_maps/commands.rs. */
const desktop = {
  list: (courseId?: string | null) => invoke<MapMeta[]>("concept_maps_list", { courseId: courseId ?? null }),
  get: (id: string) => invoke<MapFull>("concept_map_get", { id }),
  create: (map: MapInput) => invoke<MapFull>("concept_map_create", { map }),
  save: (id: string, baseRevision: number, map: MapInput) => invoke<MapFull>("concept_map_save", { id, baseRevision, map }),
  duplicate: (id: string) => invoke<MapFull>("concept_map_duplicate", { id }),
  /** A sample map for the sample course; 0 when there is none or it already has one. */
  addSamples: () => invoke<number>("concept_maps_add_samples"),
  /** Ask where to save, then write; null when cancelled. */
  exportMap: (e: { format: MapExportFormat; title: string; svg: string; png?: Uint8Array; paper?: Paper; defaultName: string }) =>
    invoke<{ name: string; path: string } | null>("concept_map_export", {
      export: { ...e, png: e.png ? Array.from(e.png) : null, paper: e.paper ?? null },
    }),
};

// ───────────── browser preview: kept in memory (nothing is saved) ─────────────

const maps = new Map<string, MapFull & { deleted?: boolean }>();
const now = () => new Date().toISOString();

function check(input: MapInput): MapInput {
  const title = input.title.trim();
  if (!title) throw { code: "validation", message: "a concept map needs a title" };
  const ids = new Set(input.nodes.map((n) => n.id));
  if (ids.size !== input.nodes.length) throw { code: "validation", message: "every concept needs its own id" };
  if (input.nodes.some((n) => !n.label.trim())) throw { code: "validation", message: "every concept needs a name" };
  for (const e of input.edges) {
    if (e.fromId === e.toId) throw { code: "validation", message: "a concept cannot link to itself" };
    if (!ids.has(e.fromId) || !ids.has(e.toId)) throw { code: "validation", message: "a link must join two concepts of the map" };
  }
  return { ...structuredClone(input), title, nodes: input.nodes.map((n) => ({ ...n, label: n.label.trim() })) };
}

const meta = ({ nodes, edges: _e, deleted: _d, ...m }: MapFull & { deleted?: boolean }): MapMeta => ({ ...m, nodeCount: nodes.length });

const preview: typeof desktop = {
  list: async (courseId) =>
    [...maps.values()].filter((m) => !m.deleted && (!courseId || m.courseId === courseId)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(meta),
  get: async (id) => {
    const m = maps.get(id);
    if (!m || m.deleted) throw { code: "not_found", message: "that concept map no longer exists" };
    const { deleted: _d, ...full } = m;
    return structuredClone({ ...full, nodeCount: m.nodes.length });
  },
  create: async (input) => {
    const m = check(input);
    const full: MapFull = { ...m, id: `map_${Date.now().toString(16)}${Math.random().toString(16).slice(2, 8)}`, revision: 1, isSample: false, nodeCount: m.nodes.length, createdAt: now(), updatedAt: now() };
    maps.set(full.id, full);
    return structuredClone(full);
  },
  save: async (id, base, input) => {
    const old = maps.get(id);
    if (!old || old.deleted) throw { code: "not_found", message: "that concept map no longer exists" };
    if (old.revision !== base) throw { code: "conflict", message: "This map was changed elsewhere. It has been reloaded; make your change again." };
    const m = check(input);
    const full: MapFull = { ...old, ...m, revision: old.revision + 1, nodeCount: m.nodes.length, updatedAt: now() };
    maps.set(id, full);
    return structuredClone(full);
  },
  duplicate: async (id) => {
    const src = await preview.get(id);
    const ids = new Map(src.nodes.map((n) => [n.id, newId("cn")]));
    return preview.create({
      title: `${src.title} (copy)`, description: src.description, courseId: src.courseId, curriculumNodeId: src.curriculumNodeId,
      nodes: src.nodes.map((n) => ({ ...n, id: ids.get(n.id)! })),
      edges: src.edges.map((e) => ({ ...e, id: newId("ce"), fromId: ids.get(e.fromId)!, toId: ids.get(e.toId)! })),
    });
  },
  addSamples: async () => {
    const course = useWorkspace.getState().courses.find((c) => !c.archived && !c.isMaster);
    if (!course || [...maps.values()].some((m) => m.courseId === course.id)) return 0;
    const m = await preview.create({ ...sampleMap(), courseId: course.id });
    maps.set(m.id, { ...maps.get(m.id)!, isSample: true });
    return 1;
  },
  exportMap: async () => {
    throw { code: "unavailable", message: "Saving files needs the desktop app." };
  },
};

/** The sample map (the desktop app has the same one in src-tauri/src/concept_maps/samples.rs). */
export function sampleMap(): MapInput {
  const n = (label: string, kind: "concept" | "example" | "question", description = "") => ({ ...makeNode({ x: 0, y: 0 }, label, kind), description });
  const resp = n("Cellular respiration", "concept", "How cells release energy stored in glucose.");
  const glyc = n("Glycolysis", "concept", "In the cytoplasm; needs no oxygen.");
  const krebs = n("Krebs cycle", "concept", "In the mitochondrial matrix.");
  const etc = n("Electron transport chain", "concept", "On the inner mitochondrial membrane.");
  const pyr = n("Pyruvate", "example");
  const nadh = n("NADH and FADH2", "example");
  const atp = n("ATP", "concept", "The cell's energy currency.");
  const o2 = n("Oxygen", "example", "The final electron acceptor.");
  const q = n("Why does a cell without oxygen make so little ATP?", "question");
  const e = (a: { id: string }, b: { id: string }, label: string) => ({ id: newId("ce"), fromId: a.id, toId: b.id, label, directed: true });
  const nodes = [resp, glyc, krebs, etc, pyr, nadh, atp, o2, q];
  const edges = [
    e(resp, glyc, "starts with"), e(resp, krebs, "continues in"), e(resp, etc, "ends in"), e(glyc, pyr, "produces"), e(pyr, krebs, "feeds"),
    e(krebs, nadh, "produces"), e(nadh, etc, "carry electrons to"), e(etc, atp, "makes most of the"), e(o2, etc, "is needed by"),
  ];
  return { title: "Cellular respiration", description: "Sample map: how the stages of respiration connect.", courseId: null, curriculumNodeId: null, nodes: autoLayout(nodes, edges), edges };
}

export const conceptMapsApi = isDesktop ? desktop : preview;

/** Browser preview: move a map to the (pretend) Trash, and back. */
export function previewTrashMap(id: string, deleted: boolean) {
  const m = maps.get(id);
  if (m) m.deleted = deleted;
}
