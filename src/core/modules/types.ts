import type { IconName } from "@/components/Icon";

/** core = always on; optional = teacher may toggle; future = planned extension, not yet toggleable. */
export type ModuleCategory = "core" | "optional" | "future";

/** Where the module stands in the build. `preview` = interface built in Milestone 0. */
export type ModuleBuildStatus = "preview" | "planned";

/** Sidebar group a module contributes its navigation entry to. */
export type SidebarGroup =
  | "home"
  | "planning"
  | "teaching"
  | "create"
  | "ai"
  | "insights"
  | "workspace"
  | "system";

export interface ModuleManifest {
  /** Stable id, used in routes, DB `module_state.module_id` and package manifests. */
  id: string;
  name: string;
  shortName?: string;
  description: string;
  icon: IconName;
  version: string;
  category: ModuleCategory;
  group: SidebarGroup;
  /** Roadmap phase (1–6) in which the module becomes functional. */
  phase: number;
  status: ModuleBuildStatus;
  /** Module ids this module needs enabled to work. */
  dependencies: string[];
  /** Permissions the module will request from shared services. */
  permissions: Array<"db" | "files" | "ai" | "network" | "student-records" | "notifications">;
  /** Tables / data the module owns — preserved when the module is disabled. */
  dataOwned: string[];
  /** Planned capabilities, shown on the module's info page. */
  capabilities: string[];
  /** Default enabled state for a new install. */
  enabledByDefault: boolean;
  /** Hidden from navigation (e.g. the AI assistant lives in the right panel). */
  navHidden?: boolean;
}
