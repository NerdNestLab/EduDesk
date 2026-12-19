import type { PackagePreview } from "@/core/packages/types";
import type { PluginPreview } from "@/core/plugins/types";

/** Mirrors src-tauri/src/community/mod.rs. */

export type EntryKind = "package" | "plugin";

export interface LibraryEntry {
  id: string;
  kind: EntryKind;
  title: string;
  summary: string;
  subjects: string[];
  levels: string[];
  language: string;
  licence: string;
  author: string;
  version: string;
  updated: string;
  tags: string[];
  file: string;
  size: number;
  sha256: string;
  /** Set when it was downloaded on this computer before. */
  downloaded: { version: string; at: string } | null;
}

export interface Library {
  id: string;
  address: string;
  name: string;
  description: string;
  homepage: string | null;
  /** The pinned signing key's fingerprint. */
  fingerprint: string;
  /** The index's own time. */
  updated: string;
  fetchedAt: string;
  addedAt: string;
  entries: LibraryEntry[];
  /** Set when the stored index can no longer be read; refresh it. */
  problem: string | null;
}

/** What adding a library would add; nothing is stored yet. */
export interface LibraryPreview {
  address: string;
  name: string;
  description: string;
  homepage: string | null;
  publicKey: string;
  fingerprint: string;
  updated: string;
  packages: number;
  plugins: number;
  /** The id of this library when it is in the list already. */
  already: string | null;
}

/** A download, checked and ready for the usual preview. */
export type Got =
  | { kind: "package"; preview: PackagePreview }
  | { kind: "plugin"; preview: PluginPreview };

export interface Progress {
  entryId: string;
  received: number;
  total: number;
}

export interface EntryFilter {
  text: string;
  kind: EntryKind | "all";
  subject: string;
  level: string;
}
