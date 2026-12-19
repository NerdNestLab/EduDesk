/** Concept maps (src-tauri/src/concept_maps, ADR 0012). */
export type NodeKind = "concept" | "example" | "question" | "note";

export interface MapNode {
  id: string;
  label: string;
  description: string;
  kind: NodeKind;
  /** `#RRGGBB`, or "" for the kind's colour. */
  color: string;
  x: number;
  y: number;
  outcomeId: string | null;
  resourceIds: string[];
}

export interface MapEdge {
  id: string;
  fromId: string;
  toId: string;
  /** The linking phrase ("is made of", "leads to"). */
  label: string;
  directed: boolean;
}

export interface MapMeta {
  id: string;
  courseId: string | null;
  curriculumNodeId: string | null;
  title: string;
  description: string;
  revision: number;
  isSample: boolean;
  nodeCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MapFull extends MapMeta { nodes: MapNode[]; edges: MapEdge[] }

export interface MapInput {
  title: string;
  description: string;
  courseId: string | null;
  curriculumNodeId: string | null;
  nodes: MapNode[];
  edges: MapEdge[];
}

export type MapExportFormat = "svg" | "png" | "pdf";
