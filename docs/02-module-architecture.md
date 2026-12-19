# 02 Module Architecture

> Written before the code, in Milestone 0. File paths here are from the original design; the code's actual layout is in the README (Project layout) and docs/09 (Key files).

## 2.1 Principles

1. One module equals one folder `src/modules/<id>/`, one manifest, and one public API file (`index.ts`). **Modules never import another module's internals.** ESLint (`eslint-plugin-boundaries`) enforces this.
2. **The DB schema is global and linear.** All tables exist whether or not a module is enabled. Enabling or disabling only changes `module_state`. Data preservation is therefore structural, not a promise.
3. Module identity, category, phase and dependencies live in **`catalog/modules.json`**, the single source read by TypeScript (import) and Rust (`include_str!`). UI-only metadata (icon component, routes, widgets) lives in the TS manifest. A unit test asserts that the two agree.

## 2.2 Catalog (shared JSON)

```json
{ "id": "lesson-planner", "category": "optional", "phase": 1, "status": "stable",
  "version": "0.1.0", "requires": ["courses"], "optional": ["calendar","resources","ai-assistant"],
  "defaultEnabled": { "k12": true, "higherEd": true } }
```

## 2.3 Manifest interface (TypeScript)

```ts
// src/core/module-system/types.ts
import type { LucideIcon } from 'lucide-react';
import type { ComponentType, LazyExoticComponent } from 'react';
import type { z } from 'zod';

export type ModuleCategory = 'core' | 'optional' | 'future';
export type ModuleStatus = 'stable' | 'beta' | 'preview' | 'planned';
export type SidebarGroup = 'overview' | 'teaching' | 'classroom' | 'ai' | 'insights' | 'tools' | 'system';

export type Permission =
  | 'data:read' | 'data:write'              // own tables
  | `data:read:${string}`                   // other domain, e.g. 'data:read:courses'
  | 'pii:students'                          // touches identifiable student data
  | 'files:read' | 'files:write'
  | 'ai:invoke'
  | 'net:fetch'                             // e.g. DOI lookup
  | 'export' | 'notifications';

export interface ModuleDependency { id: string; kind: 'required' | 'optional'; minVersion?: string }

export interface DataRequirements {
  tables: string[];          // informational, shown in Module Manager
  storesPII: boolean;
  usesFileStore: boolean;
  network: 'none' | 'optional' | 'required';
}

type Lazy = LazyExoticComponent<ComponentType<any>>;

export interface RouteContribution   { path: string; component: Lazy; title: string }
export interface SidebarContribution { label: string; icon: LucideIcon; path: string; group: SidebarGroup; order: number;
                                       badge?: (ctx: ModuleContext) => Promise<number | null> }
export interface SettingsContribution { id: string; label: string; icon: LucideIcon; order: number; component: Lazy }
export interface DashboardWidgetContribution {
  id: string; title: string; icon: LucideIcon;
  sizes: Array<'s' | 'm' | 'l'>; defaultSize: 's' | 'm' | 'l'; component: Lazy; defaultVisible: boolean;
}
export interface CourseTabContribution { id: string; label: string; icon: LucideIcon; order: number; component: Lazy;
                                         preview?: boolean }   // renders "Preview" badge
export interface CommandContribution {
  id: string; label: string; icon?: LucideIcon; shortcut?: string; section: 'navigate' | 'create' | 'action';
  when?: (s: AppContextState) => boolean; run: (ctx: ModuleContext) => void | Promise<void>;
}
export interface ToolbarActionContribution { id: string; kind: 'new' | 'export'; label: string;
  when: (s: AppContextState) => boolean; run: (ctx: ModuleContext) => void }
export interface SearchProviderContribution { entityTypes: string[]; render: (hit: SearchHit) => React.ReactNode; open: (hit: SearchHit) => void }

export interface ModuleManifest<TConfig = unknown> {
  id: string;                         // must exist in catalog/modules.json
  name: string; description: string; icon: LucideIcon;
  group: SidebarGroup;
  permissions: Permission[];
  data: DataRequirements;
  config?: { schema: z.ZodType<TConfig>; defaults: TConfig; version: number;
             migrate?: (old: unknown, fromVersion: number) => TConfig };
  contributes?: {
    routes?: RouteContribution[]; sidebar?: SidebarContribution[]; settings?: SettingsContribution[];
    dashboardWidgets?: DashboardWidgetContribution[]; courseTabs?: CourseTabContribution[];
    commands?: CommandContribution[]; toolbarActions?: ToolbarActionContribution[];
    searchProviders?: SearchProviderContribution[]; rightPanels?: { id: string; label: string; component: Lazy }[];
  };
  lifecycle?: {
    onFirstEnable?(ctx: ModuleContext): Promise<void>; // idempotent seeding (e.g. default grade categories)
    onActivate?(ctx: ModuleContext): void | (() => void); // subscribe to events; returns disposer
  };
}
// Merged at runtime: catalog entry + manifest = ResolvedModule { ...catalog, ...manifest, state: ModuleRuntimeState }
```

**Rust counterpart** (`crates/core/src/catalog.rs`):

```rust
#[derive(Deserialize, Serialize, specta::Type, Clone)]
pub struct ModuleDescriptor { pub id: String, pub category: Category, pub phase: u8, pub status: Status,
  pub version: String, pub requires: Vec<String>, pub optional: Vec<String>, pub default_enabled: DefaultEnabled }
pub static CATALOG: Lazy<Vec<ModuleDescriptor>> =
    Lazy::new(|| serde_json::from_str(include_str!("../../../../catalog/modules.json")).unwrap());
```

## 2.4 Lifecycle

```
            ┌────────────┐ missing manifest / planned / phase not shipped
 catalog ─► │ UNAVAILABLE│◄──────────────────────────────────────────────┐
            └────────────┘                                               │
            ┌────────────┐ enable (plan ok) ┌─────────┐ route mounted ┌──────────┐
 registered │  DISABLED  │ ───────────────► │ ENABLED │ ─────────────►│  ACTIVE  │
            └────────────┘ ◄─────────────── └─────────┘ ◄─────────────└──────────┘
                              disable (data kept)        unmount (lazy chunks freed)
```

- `onFirstEnable` runs once, recorded in `module_state.data_initialized_at`.
- Core modules (`dashboard`, `courses`, `settings`) cannot be disabled.
- `planned` modules appear in the Module Manager with "Planned · Phase N". Their toggle is disabled and has an explanatory tooltip, so it is not a dead control.

## 2.5 Registry and contribution points

- `src/modules/index.ts` holds a static array of manifests (code-split: manifests are tiny; components are `lazy()`).
- `ModuleRegistry` merges the catalog, manifests and `module_state`, then exposes selectors: `enabledModules()`, `contributions('dashboardWidgets')`, `courseTabs()`, `commands()`.
- Router: `createHashRouter` is built from the enabled modules' `routes`. A route for a disabled module renders a "Module disabled — Enable in Module Manager" screen with a working Enable button, so deep links never 404.
- Sidebar: items grouped by `group`, ordered by `module_state.sidebar_position` (user drag order), then by `order`. The Favorites and Recent sections come from `favorites` and `recent_items`.
- Settings: each module may add a settings page under Settings → Modules → <name>. A JSON-schema form is auto-generated from `config.schema` when there is no custom component.
- Dashboard: the widget catalogue equals the enabled modules' widgets. The layout is stored in `settings['dashboard.layout']`.
- Course tabs: core contributes Overview, Curriculum and Outcomes. `lesson-planner` contributes Lessons, `assessments` Grades, `students` Students, `calendar` Schedule, `resources` Resources.

## 2.6 Dependency resolution and disable warnings

Two-step and server-validated:

```ts
const plan = await data.modules.planChange({ id: 'lesson-planner', enabled: false });
// plan = { toEnable: [], toDisable: ['lesson-planner','lesson-reviewer','substitute-mode'],
//          degraded: [{ id:'dashboard', lost:['Upcoming lessons widget'] }], blocked: null }
// UI: confirmation dialog listing dependents + "Your data is kept and will reappear when re-enabled."
await data.modules.applyPlan(plan);   // Rust re-validates in one transaction
```

Algorithm (Rust, mirrored in TS for instant UI feedback):
- **Enable X**: compute the transitive closure of `requires` (topologically ordered) and add every disabled member to `toEnable`. If any of them is `planned`, the plan is blocked.
- **Disable X**: compute the reverse closure over `requires` edges and add every enabled dependent to `toDisable`. Optional dependents go to `degraded`. If any of them is core, the plan is blocked.
- Cycles are rejected by a unit test over the catalog (Kahn's algorithm).

## 2.7 Data preservation

- Disabling never runs DELETE. Module data stays queryable for exports, packages and backups.
- **"Remove module data"** is a separate, explicit action in Module Details. It is a type-to-confirm dialog that runs a pre-delete backup first, and it is only available for optional modules.
- Module config survives in `module_state.config_json`, versioned and migrated by `config.migrate`.

## 2.8 Inter-module communication

1. **Public API** (`modules/<id>/index.ts`): exported hooks and components, for example `LessonPicker`.
2. **Typed event bus** (in-process, synchronous fan-out):

```ts
export interface DomainEvents {
  'course.created': { courseId: string }; 'course.archived': { courseId: string };
  'curriculum.changed': { courseId: string };
  'lesson.updated': { lessonId: string; courseId: string };
  'lesson.statusChanged': { lessonId: string; from: LessonStatus; to: LessonStatus };
  'module.enabled': { id: string }; 'module.disabled': { id: string };
  'backup.completed': { file: string; kind: BackupKind };
  'ai.proposalAccepted': { proposalId: string; target: EntityRef };
}
```

3. **Contribution points** (§2.5). This is how Assessments adds a Grades tab to Courses without Courses knowing about Assessments.
4. **Shared services** via `ModuleContext`:

```ts
export interface ModuleContext<TConfig = unknown> {
  moduleId: string; config: TConfig; data: DataPort;
  services: { events: EventBus<DomainEvents>; notifications: NotificationService; files: FileService;
    export: ExportService; search: SearchService; navigation: NavigationService; undo: UndoService;
    settings: ScopedSettings; ai?: AiService /* present only if 'ai:invoke' declared and AI enabled */ };
}
```

## 2.9 Module table

| # | id | Name | Category | Phase | Requires | Optional |
|---|---|---|---|---|---|---|
| 1 | `dashboard` | Dashboard | core | 1 | — | all widget providers |
| 2 | `calendar` | Academic Calendar & Scheduling | optional | 2 | courses | lesson-planner |
| 3 | `courses` | Course & Curriculum Management (incl. Master courses, outcomes) | core | 1 | — | — |
| 4 | `lesson-planner` | Lesson Planner | optional (default on) | 1 | courses | calendar, resources, ai-assistant |
| 5 | `ai-assistant` | AI Teaching Assistant | optional | 3 | — | courses, lesson-planner, resources |
| 6 | `resources` | Resource Library & Citations | optional | 2 | — | courses, lesson-planner |
| 7 | `assessments` | Assessments & Grading | optional | 4 | courses | students, outcome-mapper |
| 8 | `students` | Student & Classroom Management | optional | 4 | courses | — |
| 9 | `documents` | Documents & Presentations | optional | 5 | — | lesson-planner, resources, assessments |
| 10 | `analytics` | Analytics & Reports | optional | 6 | courses | assessments, students, calendar |
| 11 | `workspace` | Personal Workspace | optional | 2 | — | courses, lesson-planner |
| 12 | `portfolio` | Teaching Portfolio | optional | 5 | — | analytics, documents, lesson-planner |
| 13 | `research-to-lesson` | Research-to-Lesson | optional | 3 | ai-assistant, resources, lesson-planner | — |
| 14 | `textbook-to-curriculum` | Textbook-to-Curriculum | optional | 3 | ai-assistant, resources, courses | outcome-mapper |
| 15 | `lesson-reviewer` | Lesson Quality Reviewer | optional | 3 | ai-assistant, lesson-planner | outcome-mapper |
| 16 | `auto-planner` | Semester Auto-Planner | optional | 5 | calendar, courses | lesson-planner, ai-assistant |
| 17 | `differentiation` | Differentiated Instruction | optional | 5 | lesson-planner | students, ai-assistant |
| 18 | `outcome-mapper` | Learning Outcome Mapper (frameworks, coverage matrix) | optional | 5 | courses | lesson-planner, assessments |
| 19 | `concept-maps` | Concept Map Builder | optional | 5 | — | courses, ai-assistant |
| 20 | `substitute-mode` | Substitute Teacher Mode | optional | 5 | courses, lesson-planner | students, documents, calendar |
| 21 | `course-packages` | Portable Course Packages | optional | 6 | courses | all content modules |
| 22 | `community` | Community Library (opt-in; libraries added by address, none shipped; signed indexes; download only; ADR 0016) | optional | 6 | course-packages | plugins |
| 23 | `settings` | Settings & Module Manager | core | 1 | — | — |

Sidebar groups:
- Overview: Dashboard, Calendar, Workspace
- Teaching: Courses, Lesson Planner, Resources, Documents
- Classroom: Students, Assessments
- AI: Assistant, Research-to-Lesson, Textbook-to-Curriculum, Lesson Reviewer, Auto-Planner, Differentiation
- Insights: Analytics, Outcome Mapper, Concept Maps, Portfolio
- Tools: Substitute Mode, Packages, Community
- System (pinned bottom): Settings

Onboarding presets:

| Preset | Modules enabled |
|---|---|
| **University** | courses, lesson-planner, resources, ai-assistant, calendar, outcome-mapper |
| **K–12** | adds students, assessments, calendar, differentiation, substitute-mode |

## 2.10 Plugin security model (future third-party, P6+)

| Aspect | Design |
|---|---|
| Format | `.edplugin` zip containing `plugin.json` (manifest using the same contribution schema, restricted), static JS/CSS bundle, ed25519 signature |
| Execution | Each plugin runs in a **sandboxed iframe** (`sandbox="allow-scripts"`, opaque origin, its own CSP, no `allow-same-origin`). No Node, no Rust, no native code. |
| API | `postMessage` RPC to a host **Permission Broker** that exposes a curated API (`courses.read`, `lessons.write`, `ui.notify`, `ai.run`, `storage.kv`). Every call is checked against granted permissions. |
| Permissions | Declared in the manifest and shown at install with plain-language descriptions. `pii:students` and `net:<origin>` require separate explicit grants and can be revoked at any time. |
| Storage | Namespaced KV (`plugin_kv` table), with optional `plg_<id>_*` tables via a declarative schema only (no raw SQL) |
| Trust | Unsigned plugins need "Developer mode". There is a per-plugin audit log of broker calls, rate limits, and a kill switch. |
| Backend extensibility | If needed later, WASM via Extism with capability-scoped host functions. Never dlopen. |

**Built in M15** (ADR 0015, author guide `docs/plugins.md`, review `docs/security/plugin-sandbox-review.md`). As designed above, with these differences:

- A plugin adds one page; it does not contribute to other modules' menus, commands or panels yet.
- Its files are served by the `edplugin` custom protocol with a strict content policy per page, and EduDesk's SDK runs first in every page to remove what a policy cannot block (WebRTC, WebTransport, workers, frames).
- Permissions in M15: `courses:read`, `lessons:read` (student names masked, no private notes or reflections), `lessons:write` (new draft lessons only, unticked by default), `storage` (own key-value store, 5 MB), `notifications`. `ai.run`, `pii:students`, `net:<origin>` and `plg_<id>_*` tables are not offered.
- Trust: verified (a key EduDesk ships; none yet), signed (an unknown key, pinned for updates) or unsigned (Developer mode only). A bad signature is always refused.
- Every file is checked against the size and SHA-256 recorded at install each time it is served.
