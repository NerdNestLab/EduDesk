import type { ModuleManifest, SidebarGroup } from "./types";

/**
 * Built-in module registry. Order here is the default sidebar order.
 * The Rust side will mirror ids in the `module_state` table (Milestone 1).
 */
export const MODULES: ModuleManifest[] = [
  {
    id: "dashboard", name: "Dashboard", icon: "LayoutDashboard", version: "1.0.0",
    description: "Your day at a glance: classes, deadlines, preparation progress and quick actions.",
    category: "core", group: "home", phase: 1, status: "preview", dependencies: [],
    permissions: ["db"], dataOwned: ["dashboard_layout"], enabledByDefault: true,
    capabilities: ["Customizable widgets (add, hide, reorder, resize)", "Today's classes and weekly schedule", "Deadlines, grading queue and preparation progress", "Quick actions toolbar"],
  },
  {
    id: "calendar", name: "Academic Calendar", shortName: "Calendar", icon: "CalendarDays", version: "1.0.0",
    description: "Academic years, terms, class schedules, exams, holidays and recurring events.",
    category: "optional", group: "planning", phase: 2, status: "preview", dependencies: ["courses"],
    permissions: ["db", "files"], dataOwned: ["academic_years", "terms", "calendar_events", "holidays"], enabledByDefault: true,
    capabilities: ["Day, week, month, semester and year views", "Repeating events with per-date changes; drag lessons and classes", "Colour-coded courses, holidays, breaks and deadlines", "ICS import and export (Google Calendar, Outlook, Apple Calendar)", "Later: two-way Google / Outlook sync and automatic schedules (Auto-Planner)"],
  },
  {
    id: "courses", name: "Courses & Curriculum", shortName: "Courses", icon: "GraduationCap", version: "1.0.0",
    description: "Courses, master course library, units, chapters, topics and curriculum coverage.",
    category: "core", group: "planning", phase: 1, status: "preview", dependencies: [],
    permissions: ["db"], dataOwned: ["courses", "units", "chapters", "topics", "outcomes"], enabledByDefault: true,
    capabilities: ["Academic Year → Semester → Course → Unit → Chapter → Topic → Lesson", "Master course: build once, copy or move into any course", "Duplicate, archive and reuse course structures", "Curriculum coverage and outcome mapping"],
  },
  {
    id: "lessons", name: "Lesson Planner", shortName: "Lessons", icon: "NotebookPen", version: "1.0.0",
    description: "Structured lesson editor with objectives, activities, assessment and a visual timeline.",
    category: "core", group: "planning", phase: 1, status: "preview", dependencies: ["courses"],
    permissions: ["db", "files"], dataOwned: ["lessons", "lesson_components", "lesson_objectives", "lesson_templates"], enabledByDefault: true,
    capabilities: ["Objectives with Bloom's taxonomy levels", "Visual lesson timeline with over-time warnings", "Reusable templates and lesson sequences", "PDF and DOCX export"],
  },
  {
    id: "auto-planner", name: "Semester Auto-Planner", shortName: "Auto-Planner", icon: "CalendarClock", version: "1.0.0",
    description: "Plans a course's lessons into its classes for the term: holidays skipped, exam days kept free, taught and locked lessons left in place.",
    category: "optional", group: "planning", phase: 5, status: "preview", dependencies: ["calendar", "courses"],
    permissions: ["db"], dataOwned: ["planner_settings"], enabledByDefault: false,
    capabilities: [
      "Uses the course's classes in the calendar (or chosen weekdays), skipping holidays and breaks",
      "Keeps exam days free; taught and locked lessons stay where they are",
      "Three plans to compare: in order, catch-up classes after units, review before exams",
      "Move lessons by hand, see what does not fit, then apply all changes with one Undo",
    ],
  },
  {
    id: "outcomes", name: "Learning Outcome Mapper", shortName: "Outcomes", icon: "Network", version: "1.0.0",
    description: "Connect standards, course outcomes, lesson objectives and assessment questions, and find the gaps.",
    category: "optional", group: "planning", phase: 5, status: "preview", dependencies: ["courses"],
    permissions: ["db", "files"], dataOwned: ["standards_frameworks", "standards", "outcome_standards"], enabledByDefault: false,
    capabilities: [
      "Edit course outcomes; link lesson objectives and standards to them",
      "Coverage matrix: outcomes by unit, with assessment questions and standards",
      "Finds outcomes not taught or not assessed, objectives with no outcome, repeated objectives, standards not met",
      "Standards frameworks pasted or opened from CSV; report as CSV, PDF or Word",
    ],
  },
  {
    id: "library", name: "Resource Library", shortName: "Library", icon: "Library", version: "1.0.0",
    description: "Textbooks, papers, slides, media and links — with citation metadata like a reference manager.",
    category: "optional", group: "teaching", phase: 2, status: "preview", dependencies: [],
    permissions: ["db", "files", "network"],
    dataOwned: ["resources", "file_blobs", "tags", "resource_tags", "collections", "collection_items", "lesson_resources"], enabledByDefault: true,
    capabilities: [
      "Add files and whole folders; each file is stored once, duplicates are spotted",
      "Courses, collections and tags; search titles, authors and the text inside PDFs, Word and PowerPoint files",
      "Paste a DOI or web address to fill in the citation (looked up only when you ask)",
      "APA 7 and MLA 9 references; cite resources in lessons with page numbers",
    ],
  },
  {
    id: "students", name: "Students & Classroom", shortName: "Students", icon: "Users", version: "1.0.0",
    description: "Class lists, attendance, groups and participation — kept on this computer, out of AI requests and exports.",
    category: "optional", group: "teaching", phase: 4, status: "preview", dependencies: ["courses"],
    permissions: ["db", "student-records"], dataOwned: ["students", "enrollments", "attendance_sessions", "attendance_records", "student_groups", "participation"], enabledByDefault: false,
    capabilities: ["Class list import from CSV, Excel or OpenDocument, with a preview", "Attendance registers and participation in every course", "Random groups you can adjust and keep", "Optional passphrase lock, retention reminders and erasure that reaches backups"],
  },
  {
    id: "assessments", name: "Assessments & Grading", shortName: "Assessments", icon: "ClipboardCheck", version: "1.0.0",
    description: "Question bank, exams with randomised versions, rubrics and printable papers, and a gradebook in every course.",
    category: "optional", group: "teaching", phase: 4, status: "preview", dependencies: ["courses"],
    permissions: ["db", "student-records"], dataOwned: ["questions", "assessments", "rubrics", "grade_settings", "grade_categories", "grade_columns", "grade_scores", "grade_rubric_scores"], enabledByDefault: true,
    capabilities: [
      "Question bank: seven question types, tags, outcomes, import from Moodle's GIFT format",
      "Quizzes and exams with parts and random pools; versions A, B, C with answer keys",
      "Rubrics with levels, weighted criteria and outcome links",
      "Papers and keys as PDF or Word; AI drafts of questions and rubrics, checked before you add them",
      "Gradebook in every course: weighted categories, drop-lowest, a spreadsheet-fast grade sheet, dashboards, CSV and Excel export",
    ],
  },
  {
    id: "substitute", name: "Substitute Teacher Mode", shortName: "Substitute", icon: "UserRoundCheck", version: "1.0.0",
    description: "A day's plan for whoever covers your classes: the classes from your calendar, your instructions and lessons, and school information, without exposing unnecessary student data.",
    category: "optional", group: "teaching", phase: 5, status: "preview", dependencies: ["lessons", "calendar"],
    permissions: ["db", "files"], dataOwned: ["substitute_packets", "substitute_info"], enabledByDefault: false,
    capabilities: [
      "Pick a day: its classes come from the calendar with the lesson planned in each",
      "Instructions per class, a note, other duties, and work for spare time",
      "School information written once (routines, emergencies, who to ask), ticked per packet",
      "Class lists only if you ask: names as you choose, no student numbers or e-mails, support notes only when ticked",
      "PDF or Word; a copy for another day in one step",
    ],
  },
  {
    id: "documents", name: "Documents & Presentations", shortName: "Documents", icon: "Presentation", version: "1.0.0",
    description: "Slide decks that open in PowerPoint, handouts and worksheets — from your lessons or from scratch.",
    category: "optional", group: "create", phase: 5, status: "preview", dependencies: ["lessons"],
    permissions: ["db", "files"], dataOwned: ["documents", "slides", "document_versions", "document_media"], enabledByDefault: true,
    capabilities: [
      "Lesson → presentation → handout, drafted from the lesson without AI",
      "Slide editor: 10 layouts, 6 themes, pictures, speaker notes, hidden slides, present full-screen",
      "PowerPoint (.pptx) export that opens in PowerPoint, Google Slides and Keynote; import of .pptx files with a report of what changed",
      "PDF slides, 6-up handouts and speaker notes; handouts and worksheets as PDF or Word",
      "Saved versions and the Trash",
    ],
  },
  {
    id: "concept-maps", name: "Concept Map Builder", shortName: "Concept Maps", icon: "Workflow", version: "1.0.0",
    description: "Draw how the ideas of a topic connect: concepts, labelled links, outcomes and references. Start empty or from a course plan.",
    category: "optional", group: "create", phase: 5, status: "preview", dependencies: ["courses"],
    permissions: ["db", "files"], dataOwned: ["concept_maps", "concept_nodes", "concept_edges"], enabledByDefault: false,
    capabilities: [
      "Concepts, examples, questions and notes, joined by labelled links",
      "Drag, pan, zoom, tidy layout, Undo and Redo, keyboard support",
      "Link concepts to course outcomes and library references",
      "Start from a course's units, chapters and lessons; export as SVG, PNG or PDF",
    ],
  },
  {
    id: "differentiation", name: "Differentiated Instruction", shortName: "Differentiation", icon: "SlidersHorizontal", version: "1.0.0",
    description: "Separate, editable versions of a lesson for more support, an extension or language support. The original lesson is never changed.",
    category: "optional", group: "create", phase: 5, status: "preview", dependencies: ["lessons"],
    permissions: ["db", "ai"], dataOwned: ["lesson_adaptations", "ai_analyses (differentiate)"], enabledByDefault: false,
    capabilities: [
      "Start from a copy of the lesson; a strategy library for each level",
      "Readability figures and a side-by-side comparison with the lesson",
      "Notices when the lesson changed since",
      "Optional AI draft from the lesson only (no student data), checked before you add it",
      "Export as PDF or Word",
    ],
  },
  {
    id: "ai-assistant", name: "AI Teaching Assistant", shortName: "AI Assistant", icon: "Sparkles", version: "1.0.0",
    description: "Optional, provider-independent assistant: Claude, OpenAI, Gemini, local models or custom.",
    category: "optional", group: "ai", phase: 3, status: "preview", dependencies: [],
    permissions: ["ai", "network"], dataOwned: ["ai_profiles", "ai_routes", "ai_usage", "ai_proposals", "ai_private_terms"], enabledByDefault: true,
    capabilities: ["Context-aware: knows the course and lesson", "Per-task provider and model routing with fallback", "Shows what will be sent; private names replaced", "Suggestions labelled and inserted only when you accept them", "Student records never sent to internet providers"],
    navHidden: true,
  },
  {
    id: "research-to-lesson", name: "Research-to-Lesson", shortName: "Research → Lesson", icon: "FlaskConical", version: "1.0.0",
    description: "Turn scientific papers into lessons, journal-club guides and case studies.",
    category: "optional", group: "ai", phase: 3, status: "preview", dependencies: ["ai-assistant", "library"],
    permissions: ["ai", "files", "db"], dataOwned: ["ai_analyses (paper)", "resource_pages"], enabledByDefault: false,
    capabilities: ["Question, methods, results and conclusions, each with a quotation", "Every quotation checked against the PDF page it cites", "Authors' findings kept apart from the AI explanation", "Lesson plan, journal-club guide or case study, created only when you choose"],
  },
  {
    id: "textbook-to-curriculum", name: "Textbook-to-Curriculum", shortName: "Textbook → Curriculum", icon: "BookOpenText", version: "1.0.0",
    description: "Propose units, sequences and lessons from a textbook — you approve every change.",
    category: "optional", group: "ai", phase: 3, status: "preview", dependencies: ["ai-assistant", "library", "courses"],
    permissions: ["ai", "files", "db"], dataOwned: ["ai_analyses (textbook)", "resource_pages"], enabledByDefault: false,
    capabilities: ["Chapters found in the file, one click to pick their pages", "Units and class sessions with page ranges", "Page ranges and key concepts checked against the book", "You tick what to create; nothing existing changes"],
  },
  {
    id: "quality-reviewer", name: "Lesson Quality Reviewer", shortName: "Quality Review", icon: "BadgeCheck", version: "1.0.0",
    description: "Constructive review of objectives, alignment, timing and engagement.",
    category: "optional", group: "ai", phase: 3, status: "preview", dependencies: ["lessons"],
    permissions: ["ai", "db"], dataOwned: ["ai_analyses (review)"], enabledByDefault: false,
    capabilities: ["Instant checks on this computer: measurability, Bloom's balance, timing, assessment, alignment", "Optional AI review with concrete suggestions", "Recommendations only: a rewording applies when you accept it, and can be undone"],
  },
  {
    id: "analytics", name: "Analytics & Reports", shortName: "Analytics", icon: "ChartColumn", version: "1.0.0",
    description: "Preparation, curriculum coverage, teaching time, grades, attendance and term comparisons.",
    category: "optional", group: "insights", phase: 6, status: "preview", dependencies: ["courses"],
    permissions: ["db", "files"], dataOwned: ["saved_reports"], enabledByDefault: false,
    capabilities: [
      "Lesson preparation and outcomes taught and assessed, per course",
      "Class time from your calendar, holidays skipped",
      "Grade and attendance figures: counts and averages, never a student's name",
      "The same course compared across terms",
      "Saved reports, counted again each time you open them",
      "Export to PDF, Word and Excel",
    ],
  },
  {
    id: "portfolio", name: "Teaching Portfolio", shortName: "Portfolio", icon: "Award", version: "1.0.0",
    description: "Collect your teaching record and generate professional portfolio documents.",
    category: "optional", group: "insights", phase: 5, status: "preview", dependencies: ["courses"],
    permissions: ["db", "files"], dataOwned: ["portfolio_profile", "portfolio_entries", "portfolio_evidence"], enabledByDefault: false,
    capabilities: [
      "Teaching record for any period: courses, lessons taught, assessments, adapted lessons, strategies",
      "Professional development with hours, service, awards, publications and reflections",
      "Evidence linked to your courses, lessons, library, documents, concept maps and assessments",
      "Reflections taken from your lessons in one step",
      "Portfolio as PDF or Word with the sections you choose; never a student's name",
    ],
  },
  {
    id: "workspace", name: "Personal Workspace", shortName: "Workspace", icon: "StickyNote", version: "1.0.0",
    description: "Notes, research ideas, to-dos and checklists — linked to courses and lessons.",
    category: "optional", group: "workspace", phase: 2, status: "preview", dependencies: [],
    permissions: ["db"], dataOwned: ["notes", "todos", "entity_links"], enabledByDefault: true,
    capabilities: ["Notes linked to courses, units, lessons, readings, deadlines and events", "To-dos with due dates, also on each lesson and course", "Notes are searchable and go to the Trash"],
  },
  {
    id: "packages", name: "Course Packages", shortName: "Packages", icon: "PackageOpen", version: "1.0.0",
    description: "Share a whole course as one .edupkg file, and import courses from colleagues.",
    category: "optional", group: "workspace", phase: 6, status: "preview", dependencies: ["courses"],
    permissions: ["db", "files"], dataOwned: ["package_imports"], enabledByDefault: false,
    capabilities: [
      "A course with its lessons, library files, assessments, documents, maps and adapted lessons",
      "Never students, grades or attendance; student names in text replaced",
      "Every file checked and a preview before anything is added",
      "Imports become new courses; replacing an earlier import sends it to the Trash",
      "No account or cloud required",
    ],
  },
  {
    id: "community", name: "Community Library", shortName: "Community", icon: "Globe", version: "1.0.0",
    description: "Browse course packages and plugins from libraries your school or colleagues host, and bring them in.",
    category: "optional", group: "workspace", phase: 6, status: "preview", dependencies: ["packages"],
    permissions: ["db", "files", "network"], dataOwned: ["community_libraries", "community_downloads"], enabledByDefault: false,
    capabilities: [
      "Add a library by its address; EduDesk comes with none",
      "Every library is signed: its key is shown when you add it and checked on every refresh",
      "Downloads must match the library's signed size and checksum",
      "Packages and plugins get the same checks and preview as a file you open yourself",
      "Goes online only when you add, refresh or download; sends nothing about you",
    ],
  },
  {
    id: "plugins", name: "Plugins", icon: "Puzzle", version: "1.0.0",
    description: "Add tools made by others. Each runs sealed off, with no internet, and sees only what you allow.",
    category: "optional", group: "workspace", phase: 6, status: "preview", dependencies: [],
    permissions: ["db", "files"], dataOwned: ["plugins", "plugin_kv", "plugin_audit"], enabledByDefault: false,
    capabilities: [
      "Install .edplugin files; see what each asks for before anything is added",
      "Each plugin runs in a sandboxed frame: no internet, no access to the rest of EduDesk",
      "Permissions you can withdraw at any time; never students, grades or attendance",
      "An activity log of every request, limits on how often, and a switch that turns all plugins off",
      "Signed plugins; unsigned ones only in Developer mode",
    ],
  },
  {
    id: "module-manager", name: "Module Manager", shortName: "Modules", icon: "Blocks", version: "1.0.0",
    description: "Enable, disable and arrange the modules in your workspace.",
    category: "core", group: "system", phase: 1, status: "preview", dependencies: [],
    permissions: ["db"], dataOwned: ["module_state"], enabledByDefault: true,
    capabilities: ["Enable / disable without losing data", "Dependency warnings", "Reorder the sidebar"],
  },
  {
    id: "settings", name: "Settings", icon: "Settings", version: "1.0.0",
    description: "Appearance, AI providers, storage, backups, privacy and shortcuts.",
    category: "core", group: "system", phase: 1, status: "preview", dependencies: [],
    permissions: ["db", "files"], dataOwned: ["settings"], enabledByDefault: true,
    capabilities: ["Themes and sidebar", "AI provider keys in the OS keychain", "Backups and restore", "Privacy controls"],
  },
];

export const MODULE_MAP: Record<string, ModuleManifest> = Object.fromEntries(MODULES.map((m) => [m.id, m]));

export function getModule(id: string): ModuleManifest | undefined {
  return MODULE_MAP[id];
}

export const GROUP_LABELS: Record<SidebarGroup, string> = {
  home: "Home",
  planning: "Planning",
  teaching: "Teaching",
  create: "Create",
  ai: "AI tools",
  insights: "Insights",
  workspace: "Workspace",
  system: "System",
};

export const GROUP_ORDER: SidebarGroup[] = ["home", "planning", "teaching", "create", "ai", "insights", "workspace", "system"];

/** Enabled modules that depend on `id` (used to warn before disabling). */
export function dependentsOf(id: string, enabled: Set<string>): ModuleManifest[] {
  return MODULES.filter((m) => enabled.has(m.id) && m.dependencies.includes(id));
}

/** Dependencies of `id` that are currently disabled. */
export function missingDependencies(id: string, enabled: Set<string>): ModuleManifest[] {
  const m = MODULE_MAP[id];
  if (!m) return [];
  return m.dependencies.filter((d) => !enabled.has(d)).map((d) => MODULE_MAP[d]).filter((x): x is ModuleManifest => !!x);
}
