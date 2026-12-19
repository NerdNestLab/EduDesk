# 07 UI/UX Design Specification

> Written before the code, in Milestone 0. File paths here are from the original design; the code's actual layout is in the README (Project layout) and docs/09 (Key files).

## 7.1 Brand

**Name**: EduDesk. **Personality**: calm, competent, trustworthy. "A well-organized desk", not "edtech candy".

**Logo: concept D, chosen by the user on 2026-12-18.** A teacher's desk with a glowing laptop, a pencil and a check mark, on concept B's navy-blue gradient (`#132447` → `#0B1428`). It was redrawn as a vector from the user's reference image (`brand/reference/user-logo-desk-laptop.jpg`); `brand/logo-d-preview.html` compares the two.

| Use | File |
|---|---|
| Master icon (source of every app icon) | `brand/edudesk-icon.svg` (identical to `brand/concepts/concept-d-desk-laptop.svg`) |
| In-app mark (sidebar, About) | `LogoMark` in `src/components/Logo.tsx`, kept in sync with the master icon |
| Favicon for the browser preview | `public/edudesk-icon.svg` |
| Desktop icons (ico, icns, png) | `src-tauri/icons/`, generated with `npx tauri icon brand/edudesk-icon.svg` |

Concepts A (desk, book and spark), B (rising pages) and C (checked book) stay in `brand/concepts/` for reference (`brand/logo-concepts.html`). To change the logo, replace `brand/edudesk-icon.svg` and `LogoMark`, copy the SVG to `public/`, then re-run `npx tauri icon`.

**Wordmark**: "Edu" in Inter 600 using `fg-primary`, plus "Desk" in Inter 700 using `accent-text` (#60A5FA on dark, #1D4ED8 on light), tracking −0.01em. App icons are generated with `npx tauri icon` from a 1024 px source.

## 7.2 Color tokens

| Token | Dark (default) | Light | Use |
|---|---|---|---|
| `bg-base` | `#0B1220` | `#F4F6FB` | Window background |
| `bg-sidebar` | `#0E1628` | `#EEF2F8` | Sidebar |
| `surface-1` | `#111B2E` | `#FFFFFF` | Workspace, cards |
| `surface-2` | `#16223A` | `#FFFFFF` (+shadow) | Popovers, menus, dialogs |
| `surface-3` | `#1C2A46` | `#F1F4F9` | Hover, inputs, table stripes |
| `surface-selected` | `#1A2F55` | `#E8F0FE` | Selected rows/items |
| `border-subtle` | `#1F2C47` | `#E3E8F0` | Dividers |
| `border-default` | `#2A3A5C` | `#D3DAE6` | Inputs, cards |
| `border-strong` | `#3A4D75` | `#B6C1D3` | Focused containers |
| `fg-primary` | `#E6EDF7` | `#0F172A` | Body text |
| `fg-secondary` | `#A9B6CC` | `#475569` | Secondary text |
| `fg-muted` | `#7586A3` | `#64748B` | Hints, meta (large/meta only) |
| `fg-disabled` | `#4F5E7A` | `#94A3B8` | Disabled |
| `primary` (solid bg) | `#2563EB` | `#2563EB` | Primary buttons (white text 5.2:1) |
| `primary-hover` | `#3B82F6` | `#1D4ED8` | — |
| `primary-pressed` | `#1D4ED8` | `#1E40AF` | — |
| `primary-subtle` | `#15284A` | `#E8F0FE` | Selected nav, info chips |
| `accent-text` | `#60A5FA` | `#1D4ED8` | Links, active icons |
| `focus-ring` | `#60A5FA` | `#2563EB` | 2 px ring + 2 px offset |
| `success` / text | `#22C55E` / `#4ADE80` | `#16A34A` / `#15803D` | — |
| `warning` / text | `#F59E0B` / `#FBBF24` | `#D97706` / `#B45309` | Over-time warning |
| `danger` / text | `#EF4444` / `#F87171` | `#DC2626` / `#B91C1C` | — |
| `info` / text | `#0EA5E9` / `#38BDF8` | `#0284C7` / `#0369A1` | — |
| `ai` / text | `#8B5CF6` / `#A78BFA` | `#7C3AED` / `#6D28D9` | AI badge and AI panel accents |

**Course palette** (chip/stripe uses the solid value; tinted backgrounds use the solid at 14% alpha on dark and 10% on light; each color always appears with the course name):

| key | blue | indigo | violet | pink | red | orange | amber | green | teal | cyan | slate |
|---|---|---|---|---|---|---|---|---|---|---|---|
| hex | `#3B82F6` | `#6366F1` | `#8B5CF6` | `#EC4899` | `#EF4444` | `#F97316` | `#F59E0B` | `#22C55E` | `#14B8A6` | `#06B6D4` | `#64748B` |

**Tailwind v4 wiring** (`design-system/tokens.css`):

```css
@import "tailwindcss";
@custom-variant dark (&:where([data-theme=dark], [data-theme=dark] *));
:root, [data-theme="light"] { --ed-bg-base:#F4F6FB; --ed-surface-1:#FFFFFF; /* … */ }
[data-theme="dark"]          { --ed-bg-base:#0B1220; --ed-surface-1:#111B2E; /* … */ }
@theme inline {
  --color-bg-base: var(--ed-bg-base);  --color-surface-1: var(--ed-surface-1);
  --color-fg-primary: var(--ed-fg-primary);  --color-primary: var(--ed-primary); /* … */
  --font-sans: "Inter Variable", system-ui, sans-serif;
  --font-mono: "JetBrains Mono Variable", ui-monospace, monospace;
}
```

Theme modes are Dark (default), Light and System. The mode is applied as `data-theme` on `<html>` before first paint (inline bootstrap reads a cached value) to avoid a flash.

## 7.3 Typography

Inter Variable for UI and JetBrains Mono Variable for codes, times and IDs. Both are **bundled via `@fontsource-variable`**, with no CDN, so they work offline. Tabular numerals (`font-variant-numeric: tabular-nums`) are used in tables, the timeline and grades.

| Token | Size / line height | Weight | Use |
|---|---|---|---|
| `text-2xs` | 11/16 | 500 | Badges, status bar |
| `text-xs` | 12/16 | 400–500 | Meta, captions |
| `text-sm` | 13/20 | 400 | Dense UI, tables, sidebar |
| `text-base` | 14/22 | 400 | **Default body** |
| `text-md` | 16/24 | 500 | Card titles, editor body |
| `text-lg` | 18/26 | 600 | Section headings |
| `text-xl` | 20/28 | 600 | Page titles |
| `text-2xl` | 24/32 | 650 | Dashboard greeting |
| `text-3xl` | 30/38 | 700 | Onboarding |

## 7.4 Spacing, radii, elevation, motion

- **Spacing**: 4 px base (`1`=4, `2`=8, `3`=12, `4`=16, `5`=20, `6`=24, `8`=32, `10`=40, `12`=48). Page padding is 24, card padding 16, dense lists 6 px vertical.
- **Radii**: `sm` 4 (chips), `md` 6 (inputs, buttons), `lg` 8 (cards), `xl` 12 (dialogs, panels), `2xl` 16 (dashboard widgets), `full`.
- **Elevation**:

| Level | Dark | Light |
|---|---|---|
| 0 | flat with border | flat with border |
| 1 (card) | `0 1px 2px rgb(0 0 0 / .4)` + border | `0 1px 2px rgb(15 23 42 / .06)` + border |
| 2 (popover) | `0 8px 24px rgb(0 0 0 / .45)` | `0 8px 24px rgb(15 23 42 / .12)` |
| 3 (dialog) | `0 16px 48px rgb(0 0 0 / .55)` | `0 16px 48px rgb(15 23 42 / .18)` |

- **Motion**: 120 ms (hover), 180 ms (popover, panel), 240 ms (dialog, sidebar collapse), using `cubic-bezier(.2,.8,.2,1)`. All motion is disabled under `prefers-reduced-motion`.
- **Density**: a Comfortable/Compact setting scales row heights (36 → 30 px).

## 7.5 Layout

```
┌──────────┬────────────────────────────────────────────────────────────┬──────────┐
│ SIDEBAR  │ TOOLBAR 48px: ☰ ‹ › Breadcrumbs | [⌕ Search… Ctrl K] | New▾ ↶ ↷ Export▾ ●Saved | ✦AI 🔔 ◐ 👤 │
│ 248px    ├────────────────────────────────────────────────────────────┤ RIGHT    │
│ (64 col.)│                                                            │ PANEL    │
│ Logo     │                   MAIN WORKSPACE                           │ 360px    │
│ Dashboard│        (page header + content; max-w 1280 for forms)       │ (320–480,│
│ ─Favs    │                                                            │ resizable│
│ ─Groups  │                                                            │  AI /    │
│ ─Recent  │                                                            │  details)│
│ Settings │                                                            │          │
├──────────┴────────────────────────────────────────────────────────────┴──────────┤
│ STATUS BAR 24px: ● Local DB · Last backup 09:30 · Offline-ready · AI: Claude · Jobs │
└──────────────────────────────────────────────────────────────────────────────────┘
```

| Region | Dimension |
|---|---|
| Sidebar | 248 px expanded (resizable 200–320), 64 px collapsed (icons + tooltips), auto-collapses below 1100 px window width |
| Toolbar | 48 px |
| Right panel | 360 px default, 320–480, overlay mode below 1280 px |
| Status bar | 24 px |
| Minimum window | 1024 × 680 |
| Course detail header | 112 px with a 4 px course-color top stripe |

Panels use `react-resizable-panels`, and their sizes persist in settings. Native window decorations are used in P1; a custom title bar is an open decision.

## 7.6 Key screens (M0 targets)

1. **Dashboard**:
   - Greeting and date, then a 12-column widget grid with widget sizes S=4, M=6, L=12 columns.
   - Widgets: Today's Classes (from `course_meetings`), Upcoming Lessons (next 7 days), Preparation Progress (stacked bar per course of draft/ready/taught, Recharts), Recently Opened, Quick Actions, Deadlines (lessons without a ready status that are within 3 days).
   - "Customize" mode allows drag reordering, resizing and hiding of widgets.
2. **Courses**:
   - Left: term switcher. Main: course cards grouped by term with a color stripe, code, meeting pattern and progress.
   - A separate **Master Courses** section (distinct icon and dashed border) and an **Archived** filter.
   - Card context menu: Open, Duplicate…, Archive, Favorite, Move to Trash.
3. **Course detail**: header (color stripe, code, title, term, meetings, prep progress) plus **tabs from contributions**:
   - Overview (description, stats, outcomes summary, upcoming lessons)
   - **Curriculum** (keyboard-accessible tree with unit/chapter/topic/lesson icons, drag-and-drop reordering and nesting, inline rename, context menu "Copy to course…/Move to course…", and a **"Build from Master"** split view: master tree on the left, this course on the right, drag across to copy)
   - Lessons (table: date, title, status, duration, objectives count)
   - Outcomes (list plus a coverage mini-matrix of outcomes × units)
   - **Grades** (Preview badge in M0: spreadsheet-style grid with sticky student column, category headers and weighted average column, plus an auto dashboard with a distribution histogram, average by item and an at-risk count)
4. **Lesson Planner**:
   - Header: breadcrumb (Course › Unit › Topic), title, status pill, date, planned minutes, template, Export menu (enabled in M2).
   - Left: section outline (anchor navigation, drag reorder, add section).
   - Center: section cards, each with a TipTap editor; the Objectives card uses Bloom-level chips with colors plus labels.
   - **Bottom timeline dock**: proportional horizontal segments colored by component kind, with the total versus planned duration ("52 / 50 min"). When over time, the overflow segment gets an amber striped pattern and a warning banner reading "Over by 2 min — trim Discussion?". Segment edges can be dragged (1-min snap, arrow keys ±1, Shift ±5), and each segment can be clicked to edit.
5. **Module Manager** (Settings → Modules):
   - Search and filters (All, Enabled, Core, Optional, Future, by Phase).
   - Cards show icon, name, version, status badge (Stable/Beta/Preview/Planned · Phase N), a short description, and a toggle. Core modules show a locked toggle with a tooltip.
   - The details sheet covers dependencies (with state), dependents, permissions in plain language, data requirements (stores student PII? network?), the config form and data footprint.
   - The "Sidebar order" tab is a drag list. The disable dialog lists cascading dependents and states that data is kept.
6. **Settings**: Appearance (theme, density, sidebar behavior), Profile and Teaching Context (K–12 / Higher-Ed / both, institution, default lesson length), Modules, Data & Backups (location, schedule, list/restore; desktop only), Privacy, AI Providers (P3), Keyboard Shortcuts, About (version, license, credits, open log folder).

## 7.7 Component inventory

Button (primary/secondary/ghost/danger, sm/md), IconButton (always with tooltip and aria-label), Input, Textarea, Select, Combobox, DatePicker, TimeInput, Switch, Checkbox, Radio, SegmentedControl, Tabs, Dialog, ConfirmDialog (type-to-confirm variant), Sheet (side drawer), Popover, Tooltip, Menu, ContextMenu, CommandPalette, Toast, NotificationCenter, Card, Widget frame, Badge, Chip (course color, Bloom level), Kbd, Avatar, Progress (bar/ring), Skeleton, EmptyState (icon, title, text, primary action), ErrorState (retry, copy details), TreeView (WAI-ARIA tree), DataTable (sortable, sticky header, virtualized), GradeGrid, Timeline, Splitter, PageHeader, Breadcrumbs, ColorSwatchPicker, IconPicker, AIBadge, SaveStatus, StatusBar item.

Primitives come from Radix (`radix-ui`), styled with Tailwind using the shadcn pattern (the code is copied into the repo, not a runtime dependency).

## 7.8 Interaction patterns

- **Autosave everywhere** (debounced at 600 ms, with a draft written at 1.5 s). The toolbar SaveStatus shows "Saving…", "Saved" or "Offline draft". Ctrl+S forces a flush.
- **Destructive actions**: Trash plus an undo toast ("Moved to Trash · Undo"). Permanent deletion requires a confirmation dialog, and bulk or student data uses type-to-confirm.
- **Undo/redo**: TipTap history inside editors; outside them, a command stack for structural operations (move, reorder, rename, delete, copy).
- **Inline rename** with F2 or double-click. Context menus mirror the toolbar actions.
- **States**: skeletons after 200 ms; every list has an empty state with a primary action; errors are local to the region they affect.
- **AI content**: purple "AI" badge; proposals appear as a diff with Insert/Replace/Discard.
- **Unavailable features**: shown as status cards that name the phase, never as dead buttons.

## 7.9 Accessibility (WCAG 2.2 AA)

- Text contrast ≥ 4.5:1, UI and graphics ≥ 3:1 (palette chosen for this; muted text is used only at ≥ 13 px for non-essential meta).
- A visible focus ring on every interactive element. Full keyboard operation, including tree, timeline and dnd-kit keyboard sensors.
- Target size ≥ 24 px (32 px default). Color is never the only signal (status uses an icon and text; course color sits beside the name).
- ARIA landmarks: `nav` sidebar, `banner` toolbar, `main`, `complementary` panel. Live regions for toasts and save status.
- `prefers-reduced-motion` respected; app zoom from 80% to 200% works without layout breakage.
- Automated `@axe-core/playwright` checks in CI, plus manual NVDA (Windows) and VoiceOver passes per milestone.
- i18n-ready from day one (react-i18next; English first, Spanish next).

## 7.10 Keyboard shortcuts

Ctrl is Cmd on macOS.

| Shortcut | Action |
|---|---|
| Ctrl+K | Command palette / global search |
| Ctrl+N | New (contextual: course, lesson, node) |
| Ctrl+Shift+N | New course |
| Ctrl+O | Open (quick switcher, filtered to courses/lessons) |
| Ctrl+S | Save now (flush) |
| Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y on Windows) | Undo / Redo |
| Ctrl+E | Export current item |
| Ctrl+B | Toggle sidebar |
| Ctrl+J | Toggle right panel / AI assistant |
| Ctrl+, | Settings |
| Ctrl+Shift+M | Module Manager |
| Ctrl+1 … Ctrl+9 | Jump to the Nth sidebar item |
| Alt+← / Alt+→ | Back / Forward |
| Ctrl+Shift+L | Toggle light/dark |
| F2 | Rename selection |
| Delete | Move selection to Trash |
| Ctrl+D | Duplicate selection |
| Ctrl+. | Focus mode (hide sidebar and panel) |
| ? or F1 | Shortcut help overlay |
| Esc | Close overlay / cancel |
