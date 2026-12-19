import { useShallow } from "zustand/react/shallow";
import clsx from "clsx";
import {
  BadgeCheck,
  BookOpen, ClipboardCheck, Copy, FileDown, FileText, Lightbulb, MessageSquareQuote, NotebookPen, Package, Plus,
  Redo2, Search, SlidersHorizontal, Sparkles, Star, Target, Trash2, Undo2, Users, Presentation, House,
} from "lucide-react";
import { moveToTrash } from "@/core/data/trash";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Card, EmptyState, IconButton, inputClass, inputCls, textareaClass } from "@/components/ui";
import { useWorkspace } from "@/core/data/store";
import type { BloomLevel, Lesson, LessonSections, LessonStatus } from "@/core/data/types";
import { newId } from "@/core/data/ids";
import { useToolbarContext } from "@/core/state/toolbar";
import { useUI } from "@/core/state/ui";
import { formatDate } from "@/core/util/format";
import { STATUS_META } from "@/modules/dashboard/widgets";
import { showToast } from "@/shell/Toasts";
import { ExportLessonDialog } from "./ExportLessonDialog";
import { NewDocumentDialog } from "@/modules/documents/NewDocumentDialog";
import { LessonReferences } from "./LessonReferences";
import { LessonTimeline } from "./LessonTimeline";
import { LinkedWorkspaceCard } from "@/modules/workspace/LinkedWorkspaceCard";
import { applyTemplate } from "@/core/data/lessonTemplates";
import { OriginBadge, ProposalCard, useAiAvailable, useDraftWithAi, useLessonProposals } from "./AiProposals";

export function LessonPlannerPage() {
  const lessonId = useUI((s) => s.route.params?.lessonId);
  return (
    <div className="flex h-full min-h-0">
      <LessonList activeId={lessonId} />
      <div className="min-w-0 flex-1 overflow-y-auto">
        {lessonId ? <LessonEditor key={lessonId} lessonId={lessonId} /> : <NoLessonSelected />}
      </div>
    </div>
  );
}

/* ---------------- List ---------------- */
function LessonList({ activeId }: { activeId?: string }) {
  const lessons = useWorkspace((s) => s.lessons);
  const courses = useWorkspace((s) => s.courses);
  const navigate = useUI((s) => s.navigate);
  const [courseFilter, setCourseFilter] = useState<string>("all");
  const [q, setQ] = useState("");

  const visibleCourses = courses.filter((c) => !c.archived);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return lessons
      .filter((l) => visibleCourses.some((c) => c.id === l.courseId))
      .filter((l) => courseFilter === "all" || l.courseId === courseFilter)
      .filter((l) => !s || l.title.toLowerCase().includes(s))
      .sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  }, [lessons, courseFilter, q, visibleCourses]);

  const today = new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
  const groups = [
    { label: "Upcoming", items: filtered.filter((l) => l.date && l.date >= today) },
    { label: "Unscheduled", items: filtered.filter((l) => !l.date) },
    { label: "Past", items: filtered.filter((l) => l.date && l.date < today).reverse() },
  ].filter((g) => g.items.length);

  return (
    <aside className="flex w-76 shrink-0 flex-col border-r border-line bg-sidebar/50">
      <div className="space-y-2 border-b border-line p-3">
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-subtle" />
          <input className={inputCls("pl-8")} placeholder="Filter lessons…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter lessons" />
        </div>
        <select className={inputClass} value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)} aria-label="Course">
          <option value="all">All courses</option>
          {visibleCourses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
        </select>
      </div>
      <div className="flex-1 overflow-y-auto p-2">
        {groups.length === 0 && <p className="p-4 text-center text-[13px] text-muted">No lessons match.</p>}
        {groups.map((g) => (
          <div key={g.label} className="mb-3">
            <div className="px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-subtle">{g.label} · {g.items.length}</div>
            {g.items.map((l) => {
              const c = courses.find((x) => x.id === l.courseId);
              return (
                <button
                  key={l.id}
                  onClick={() => navigate("lessons", { lessonId: l.id })}
                  className={clsx(
                    "mb-0.5 flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left",
                    activeId === l.id ? "bg-accent-soft" : "hover:bg-hover",
                  )}
                >
                  <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: c?.color }} />
                  <div className="min-w-0 flex-1">
                    <div className={clsx("truncate text-[13px]", activeId === l.id ? "font-medium text-fg" : "text-fg")}>{l.title}</div>
                    <div className="flex items-center gap-1.5 text-[11px] text-subtle">
                      {c?.code} · {l.date ? formatDate(l.date, { month: "short", day: "numeric" }) : "no date"}
                    </div>
                  </div>
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" title={STATUS_META[l.status].label} style={{ background: STATUS_META[l.status].color }} />
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </aside>
  );
}

function NoLessonSelected() {
  const navigate = useUI((s) => s.navigate);
  const lessons = useWorkspace((s) => s.lessons);
  const next = lessons.filter((l) => l.status !== "taught" && l.date).sort((a, b) => a.date!.localeCompare(b.date!))[0];
  return (
    <div className="flex h-full items-center justify-center p-8">
      <EmptyState icon={NotebookPen} title="Select a lesson to plan"
        action={next && <Button variant="primary" onClick={() => navigate("lessons", { lessonId: next.id })}>Open next lesson: {next.title}</Button>}>
        Pick a lesson from the list, or create one with the New button in the toolbar.
      </EmptyState>
    </div>
  );
}

/* ---------------- Editor ---------------- */
const BLOOM: Array<{ id: BloomLevel; label: string; color: string }> = [
  { id: "remember", label: "Remember", color: "#64748B" },
  { id: "understand", label: "Understand", color: "#3B82F6" },
  { id: "apply", label: "Apply", color: "#14B8A6" },
  { id: "analyze", label: "Analyze", color: "#A855F7" },
  { id: "evaluate", label: "Evaluate", color: "#F59E0B" },
  { id: "create", label: "Create", color: "#EC4899" },
];

const SECTIONS: Array<{ key: keyof LessonSections; label: string; icon: typeof BookOpen; placeholder: string }> = [
  { key: "preparation", label: "Preparation & materials", icon: Package, placeholder: "Materials, textbook pages, papers, equipment, media…" },
  { key: "introduction", label: "Introduction", icon: Lightbulb, placeholder: "Warm-up, opening question, knowledge activation…" },
  { key: "content", label: "Lecture content", icon: Presentation, placeholder: "Key concepts, explanations, examples, terminology…" },
  { key: "activities", label: "Activities", icon: Users, placeholder: "Group work, case study, problem-based or inquiry activity…" },
  { key: "assessment", label: "Assessment", icon: ClipboardCheck, placeholder: "Formative checks, quiz, exit ticket…" },
  { key: "homework", label: "Homework", icon: House, placeholder: "Reading, exercises, preparation for next class…" },
  { key: "reflection", label: "Reflection (after class)", icon: MessageSquareQuote, placeholder: "What worked, what didn't, topics to revisit…" },
];

function useLessonHistory(lesson: Lesson | undefined, apply: (l: Lesson) => void) {
  const past = useRef<Lesson[]>([]);
  const future = useRef<Lesson[]>([]);
  const lastKey = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  const [, force] = useState(0);

  const record = useCallback((key: string) => {
    if (!lesson) return;
    const now = Date.now();
    // Coalesce rapid edits to the same field (typing) into one undo step.
    if (lastKey.current.key !== key || now - lastKey.current.at > 900) {
      past.current.push(lesson);
      if (past.current.length > 100) past.current.shift();
      future.current = [];
      force((n) => n + 1);
    }
    lastKey.current = { key, at: now };
  }, [lesson]);

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev || !lesson) return;
    future.current.push(lesson);
    lastKey.current = { key: "", at: 0 };
    apply(prev);
    force((n) => n + 1);
  }, [lesson, apply]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next || !lesson) return;
    past.current.push(lesson);
    lastKey.current = { key: "", at: 0 };
    apply(next);
    force((n) => n + 1);
  }, [lesson, apply]);

  return { record, undo, redo, canUndo: past.current.length > 0, canRedo: future.current.length > 0 };
}

function LessonEditor({ lessonId }: { lessonId: string }) {
  const lesson = useWorkspace((s) => s.lessons.find((l) => l.id === lessonId));
  const course = useWorkspace((s) => s.courses.find((c) => c.id === lesson?.courseId));
  const units = useWorkspace(useShallow((s) => s.units.filter((u) => u.courseId === lesson?.courseId)));
  const updateLesson = useWorkspace((s) => s.updateLesson);
  const duplicateLesson = useWorkspace((s) => s.duplicateLesson);
  const navigate = useUI((s) => s.navigate);
  const pushRecent = useUI((s) => s.pushRecent);
  const favorites = useUI((s) => s.favorites);
  const toggleFavorite = useUI((s) => s.toggleFavorite);
  const libraryOn = useUI((s) => s.enabledModules.includes("library"));
  const [exporting, setExporting] = useState(false);
  const reviewerOn = useUI((s) => s.enabledModules.includes("quality-reviewer"));
  const documentsOn = useUI((s) => s.enabledModules.includes("documents"));
  const differentiationOn = useUI((s) => s.enabledModules.includes("differentiation"));
  const [making, setMaking] = useState<"presentation" | "handout" | null>(null);
  // Where the cursor was last in the lesson text: citations are inserted there.
  const caret = useRef<{ key: keyof LessonSections; start: number; end: number }>({ key: "content", start: -1, end: -1 });
  const [citeKey, setCiteKey] = useState<keyof LessonSections>("content");
  const remember = (key: keyof LessonSections, el: HTMLTextAreaElement) => {
    caret.current = { key, start: el.selectionStart, end: el.selectionEnd };
    if (key !== citeKey) setCiteKey(key);
  };

  const apply = useCallback((l: Lesson) => updateLesson(l.id, l), [updateLesson]);
  const history = useLessonHistory(lesson, apply);

  const edit = (key: string, patch: Partial<Lesson>) => {
    history.record(key);
    updateLesson(lessonId, patch);
  };
  const aiOn = useAiAvailable();
  const { proposals, refresh: refreshProposals } = useLessonProposals(lessonId);
  const draft = useDraftWithAi();

  useEffect(() => {
    if (lesson) pushRecent({ kind: "lesson", id: lesson.id, title: lesson.title, color: course?.color });
  }, [lesson?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const fav = favorites.some((f) => f.kind === "lesson" && f.id === lessonId);

  useToolbarContext(
    {
      crumbs: lesson && course ? [
        { label: course.code, onClick: () => navigate("courses", { courseId: course.id }) },
        { label: lesson.title || "Untitled lesson" },
      ] : [],
      actions: lesson ? [
        { id: "undo", label: "Undo", icon: Undo2, shortcut: "Ctrl Z", disabled: !history.canUndo, onClick: history.undo },
        { id: "redo", label: "Redo", icon: Redo2, shortcut: "Ctrl Y", disabled: !history.canRedo, onClick: history.redo },
        { id: "dup", label: "Duplicate lesson", icon: Copy, onClick: () => { const d = duplicateLesson(lessonId); if (d) navigate("lessons", { lessonId: d.id }); } },
        { id: "trash", label: "Move lesson to Trash", icon: Trash2, onClick: () => void moveToTrash("lesson", lessonId) },
        { id: "fav", label: fav ? "Remove from favorites" : "Add to favorites", icon: Star, onClick: () => toggleFavorite({ kind: "lesson", id: lessonId, title: lesson.title, color: course?.color }) },
        { id: "export", label: "Export as PDF or Word", icon: FileDown, onClick: () => setExporting(true) },
        ...(documentsOn ? [
          { id: "deck", label: "Create presentation", icon: Presentation, onClick: () => setMaking("presentation") },
          { id: "handout", label: "Create handout", icon: FileText, onClick: () => setMaking("handout") },
        ] : []),
        ...(reviewerOn ? [{ id: "review", label: "Review this lesson", icon: BadgeCheck, onClick: () => navigate("quality-reviewer", { lessonId }) }] : []),
        ...(differentiationOn ? [{ id: "adapt", label: "Adaptations for other levels", icon: SlidersHorizontal, onClick: () => navigate("differentiation", { lessonId }) }] : []),
      ] : [],
    },
    [lesson?.title, course?.code, history.canUndo, history.canRedo, fav, history.undo, history.redo, reviewerOn, documentsOn, differentiationOn],
  );

  // Ctrl+Z / Ctrl+Y outside text fields (text fields keep their native undo).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable]")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) history.redo(); else history.undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); history.redo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [history]);

  if (!lesson || !course) {
    return <div className="p-8"><EmptyState icon={FileText} title="Lesson not found" /></div>;
  }

  const cite = (text: string) => {
    const { key, start, end } = caret.current;
    const value = lesson.sections[key];
    const at = start < 0 ? value.length : start;
    const to = start < 0 ? value.length : end;
    const before = value.slice(0, at);
    const pad = before && !/\s$/.test(before) ? " " : "";
    const next = `${before}${pad}${text}${value.slice(to)}`;
    edit(`sec-${key}`, { sections: { ...lesson.sections, [key]: next } });
    caret.current = { key, start: at + pad.length + text.length, end: at + pad.length + text.length };
    showToast({ message: `Cited ${text} in ${SECTIONS.find((x) => x.key === key)?.label}.` });
  };

  return (
    <div className="mx-auto max-w-[1100px] px-7 py-6">
      {/* Header */}
      <div className="mb-5">
        <div className="mb-2 flex items-center gap-2 text-xs">
          <button onClick={() => navigate("courses", { courseId: course.id })} className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 font-medium hover:border-line-strong" style={{ color: course.color }}>
            <span className="h-2 w-2 rounded-full" style={{ background: course.color }} /> {course.code} · {course.name}
          </button>
          {course.isMaster && <Badge tone="accent">Master library</Badge>}
        </div>
        <input
          value={lesson.title}
          onChange={(e) => edit("title", { title: e.target.value })}
          aria-label="Lesson title"
          placeholder="Lesson title"
          className="w-full rounded-lg border border-transparent bg-transparent px-1 -ml-1 text-[24px] font-semibold tracking-tight text-fg outline-none hover:border-line focus:border-accent"
        />
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-muted">
            Date
            <input type="date" className={inputCls("w-40")} value={lesson.date ? lesson.date.slice(0, 10) : ""}
              onChange={(e) => edit("date", { date: e.target.value ? new Date(`${e.target.value}T09:00:00`).toISOString() : null })} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">
            Class duration
            <div className="flex items-center gap-1.5">
              <input type="number" min={5} max={600} className={inputCls("w-20")} value={lesson.durationMinutes}
                onChange={(e) => edit("duration", { durationMinutes: Math.max(5, Number(e.target.value) || 5) })} />
              <span className="text-subtle">min</span>
            </div>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted">
            Unit
            <select className={inputCls("w-56")} value={lesson.unitId ?? ""} onChange={(e) => edit("unit", { unitId: e.target.value || null, chapterId: null })}>
              <option value="">No unit</option>
              {units.map((u) => <option key={u.id} value={u.id}>{u.title}</option>)}
            </select>
          </label>
          <div className="flex flex-col gap-1 text-xs text-muted">
            Status
            <div className="flex h-8.5 items-center rounded-lg border border-line bg-input p-0.5">
              {(["draft", "ready", "taught"] as LessonStatus[]).map((s) => (
                <button key={s} onClick={() => edit("status", { status: s })}
                  className={clsx("h-7 rounded-md px-3 text-xs font-medium", lesson.status === s ? "bg-surface-2 text-fg shadow-sm" : "text-muted hover:text-fg")}>
                  <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full align-middle" style={{ background: STATUS_META[s].color }} />
                  {STATUS_META[s].label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        <LessonTimeline
          components={lesson.components}
          duration={lesson.durationMinutes}
          onChange={(components) => edit("components", { components })}
          onApplyTemplate={(t) => edit("template", applyTemplate(lesson, t))}
        />

        <Card title="Learning objectives" icon={Target} actions={
          <span className="flex items-center gap-2">
            <span className="text-[11px] text-subtle">Bloom's taxonomy</span>
            {aiOn && (
              <Button size="sm" variant="ghost" icon={Sparkles}
                onClick={() => draft(lesson, { type: "lesson_objectives", lessonId: lesson.id }, `Suggest 3 to 5 measurable learning objectives for "${lesson.title}".`)}>
                Suggest
              </Button>
            )}
          </span>
        }>
          {lesson.objectives.length === 0 && <p className="mb-2 text-[13px] text-muted">Add measurable objectives: what should students be able to do by the end of the class?</p>}
          <ul className="space-y-1.5">
            {lesson.objectives.map((o, i) => {
              const b = BLOOM.find((x) => x.id === o.bloom)!;
              return (
                <li key={o.id} className="group flex items-center gap-2">
                  <span className="w-5 text-right text-xs tabular-nums text-subtle">{i + 1}.</span>
                  <select
                    aria-label="Bloom level"
                    value={o.bloom}
                    onChange={(e) => edit(`obj-b-${o.id}`, { objectives: lesson.objectives.map((x) => (x.id === o.id ? { ...x, bloom: e.target.value as BloomLevel } : x)) })}
                    className="h-7 w-28 shrink-0 rounded-full border-0 px-2.5 text-xs font-medium outline-none"
                    style={{ background: `${b.color}22`, color: b.color }}
                  >
                    {BLOOM.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
                  </select>
                  <input
                    aria-label="Objective"
                    value={o.text}
                    onChange={(e) => edit(`obj-t-${o.id}`, { objectives: lesson.objectives.map((x) => (x.id === o.id ? { ...x, text: e.target.value, origin: x.origin ? "ai_edited" : undefined } : x)) })}
                    placeholder="Students will be able to…"
                    className="h-8 min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 text-[13px] text-fg outline-none hover:border-line focus:border-accent"
                  />
                  {course && course.outcomes.length > 0 && (
                    <select
                      aria-label="Course outcome"
                      title={course.outcomes.find((x) => x.id === o.outcomeId)?.text ?? "Which course outcome this objective works towards"}
                      value={o.outcomeId && course.outcomes.some((x) => x.id === o.outcomeId) ? o.outcomeId : ""}
                      onChange={(e) => edit(`obj-o-${o.id}`, { objectives: lesson.objectives.map((x) => (x.id === o.id ? { ...x, outcomeId: e.target.value || undefined } : x)) })}
                      className="h-7 w-24 shrink-0 rounded-md border border-line bg-transparent px-1.5 text-xs text-muted outline-none focus:border-accent"
                    >
                      <option value="">Outcome…</option>
                      {course.outcomes.map((x, k) => <option key={x.id} value={x.id}>{x.code || `Outcome ${k + 1}`}</option>)}
                    </select>
                  )}
                  {o.origin && <Sparkles size={12} className="shrink-0 text-spark" aria-label={o.origin === "ai" ? "AI draft" : "AI-assisted"} />}
                  <IconButton icon={Trash2} label="Remove objective" className="h-7 w-7 opacity-0 group-hover:opacity-100 hover:text-danger"
                    onClick={() => edit("objectives", { objectives: lesson.objectives.filter((x) => x.id !== o.id) })} />
                </li>
              );
            })}
          </ul>
          <Button size="sm" variant="ghost" icon={Plus} className="mt-2"
            onClick={() => edit("objectives", { objectives: [...lesson.objectives, { id: newId("ob"), text: "", bloom: "understand" }] })}>
            Add objective
          </Button>
          {proposals.filter((p) => p.target.type === "lesson_objectives").map((p) => (
            <ProposalCard key={p.id} proposal={p} lesson={lesson} label="Learning objectives" edit={edit} onDecided={refreshProposals} />
          ))}
        </Card>

        {libraryOn && (
          <LessonReferences
            courseId={lesson.courseId}
            items={lesson.resources}
            onChange={(resources) => edit("resources", { resources })}
            onCite={cite}
            citeTarget={SECTIONS.find((x) => x.key === citeKey)?.label ?? "the lesson"}
          />
        )}

        <LinkedWorkspaceCard about={{ kind: "lesson", id: lesson.id }} />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {SECTIONS.map((s) => (
            <Card key={s.key} title={s.label} icon={s.icon} className={s.key === "content" ? "lg:col-span-2" : undefined} actions={
              <span className="flex items-center gap-1.5">
                <OriginBadge origin={lesson.sectionOrigins?.[s.key]} />
                {aiOn && s.key !== "reflection" && (
                  <IconButton icon={Sparkles} label={`Draft ${s.label.toLowerCase()} with AI`} className="h-7 w-7"
                    onClick={() => draft(lesson, { type: "lesson_section", lessonId: lesson.id, part: s.key }, `Draft the "${s.label}" section for this lesson.`)} />
                )}
              </span>
            }>
              <textarea
                aria-label={s.label}
                className={textareaClass}
                rows={s.key === "content" ? 6 : 4}
                value={lesson.sections[s.key]}
                placeholder={s.placeholder}
                onChange={(e) => {
                  const origin = lesson.sectionOrigins?.[s.key];
                  edit(`sec-${s.key}`, {
                    sections: { ...lesson.sections, [s.key]: e.target.value },
                    ...(origin === "ai" ? { sectionOrigins: { ...lesson.sectionOrigins, [s.key]: "ai_edited" as const } } : {}),
                  });
                  remember(s.key, e.target);
                }}
                onSelect={(e) => remember(s.key, e.currentTarget)}
                onFocus={(e) => remember(s.key, e.currentTarget)}
              />
              {proposals.filter((p) => p.target.type === "lesson_section" && p.target.part === s.key).map((p) => (
                <ProposalCard key={p.id} proposal={p} lesson={lesson} label={s.label} edit={edit} onDecided={refreshProposals} />
              ))}
            </Card>
          ))}
        </div>
      </div>
      {exporting && <ExportLessonDialog lesson={lesson} onClose={() => setExporting(false)} />}
      {making && <NewDocumentDialog kind={making} courseId={lesson.courseId} lessonId={lesson.id} onClose={() => setMaking(null)} onCreated={(d) => navigate("documents", { id: d.meta.id })} />}
    </div>
  );
}
