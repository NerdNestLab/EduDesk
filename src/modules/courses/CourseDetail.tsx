import { useShallow } from "zustand/react/shallow";
import clsx from "clsx";
import {
  Archive, ArchiveRestore, BookCopy, BookMarked, ChevronDown, ChevronRight, ClipboardCheck, Copy, FilePlus2, FileText, Layers,
  LayoutList, ListTree, Plus, Star, Target, Library, Users,
Trash2, } from "lucide-react";
import { moveToTrash } from "@/core/data/trash";
import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, Card, EmptyState, IconButton, Progress, Tabs, inputClass } from "@/components/ui";
import { useWorkspace } from "@/core/data/store";
import type { Course, Lesson, Unit } from "@/core/data/types";
import { useToolbarContext } from "@/core/state/toolbar";
import { useIsEnabled, useUI } from "@/core/state/ui";
import { formatDate } from "@/core/util/format";
import { STATUS_META } from "@/modules/dashboard/widgets";
import { LEVEL_LABEL } from "./CoursesPage";
import { GradesTab } from "./GradesTab";
import { ResourcesTab } from "./ResourcesTab";
import { CourseStudentsTab } from "@/modules/students/CourseStudentsTab";
import { LinkedWorkspaceCard } from "@/modules/workspace/LinkedWorkspaceCard";

type TabId = "overview" | "curriculum" | "lessons" | "resources" | "students" | "grades";

export function CourseDetail({ courseId }: { courseId: string }) {
  const course = useWorkspace((s) => s.courses.find((c) => c.id === courseId));
  const navigate = useUI((s) => s.navigate);
  const params = useUI((s) => s.route.params);
  const pushRecent = useUI((s) => s.pushRecent);
  const gradesEnabled = useIsEnabled("assessments");
  const libraryEnabled = useIsEnabled("library");
  const studentsEnabled = useIsEnabled("students");
  const [tab, setTab] = useState<TabId>((params?.tab as TabId) ?? (course?.isMaster ? "curriculum" : "overview"));

  useEffect(() => {
    if (course) pushRecent({ kind: "course", id: course.id, title: `${course.code} · ${course.name}`, color: course.color });
  }, [course?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useToolbarContext(
    { crumbs: course ? [{ label: "All courses", onClick: () => navigate("courses") }, { label: course.code }] : [] },
    [course?.code],
  );

  if (!course) {
    return (
      <div className="p-8">
        <EmptyState icon={Layers} title="Course not found" action={<Button onClick={() => navigate("courses")}>Back to courses</Button>} />
      </div>
    );
  }

  const tabs: Array<{ id: TabId; label: string; icon: typeof Layers }> = [
    { id: "overview", label: "Overview", icon: LayoutList },
    { id: "curriculum", label: "Curriculum", icon: ListTree },
    { id: "lessons", label: "Lessons", icon: FileText },
    ...(libraryEnabled ? [{ id: "resources" as const, label: "Resources", icon: Library }] : []),
    ...(studentsEnabled && !course.isMaster ? [{ id: "students" as const, label: "Students", icon: Users }] : []),
    ...(gradesEnabled && !course.isMaster ? [{ id: "grades" as const, label: "Grades", icon: ClipboardCheck }] : []),
  ];

  return (
    <div className="mx-auto max-w-[1400px] px-7 py-6">
      <CourseHeader course={course} />
      <div className="mb-5">
        <Tabs tabs={tabs} value={tab} onChange={setTab} />
      </div>
      {tab === "overview" && <OverviewTab course={course} />}
      {tab === "curriculum" && <CurriculumTab course={course} />}
      {tab === "lessons" && <LessonsTab course={course} />}
      {tab === "resources" && libraryEnabled && <ResourcesTab course={course} />}
      {tab === "students" && studentsEnabled && !course.isMaster && <CourseStudentsTab course={course} />}
      {tab === "grades" && <GradesTab course={course} />}
    </div>
  );
}

function CourseHeader({ course: c }: { course: Course }) {
  const terms = useWorkspace((s) => s.terms);
  const duplicate = useWorkspace((s) => s.duplicateCourse);
  const setArchived = useWorkspace((s) => s.setCourseArchived);
  const createLesson = useWorkspace((s) => s.createLesson);
  const navigate = useUI((s) => s.navigate);
  const favorites = useUI((s) => s.favorites);
  const toggleFavorite = useUI((s) => s.toggleFavorite);
  const fav = favorites.some((f) => f.kind === "course" && f.id === c.id);
  const term = terms.find((t) => t.id === c.termId);

  return (
    <div className="mb-5 flex flex-wrap items-center gap-4">
      <span className="flex h-13 w-13 shrink-0 items-center justify-center rounded-xl text-white" style={{ background: c.color }}>
        {c.isMaster ? <Library size={24} /> : <span className="text-[13px] font-bold">{c.code.split(" ")[0]}</span>}
      </span>
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-xs font-medium text-muted">
          <span style={{ color: c.color }}>{c.code}</span>
          {term && <span>· {term.name}</span>}
          {c.isMaster && <Badge tone="accent">Master course</Badge>}
          {c.archived && <Badge tone="warning">Archived</Badge>}
        </div>
        <h1 className="truncate text-[22px] font-semibold tracking-tight">{c.name}</h1>
      </div>
      <div className="ml-auto flex items-center gap-1.5">
        <IconButton icon={Star} label={fav ? "Remove from favorites" : "Add to favorites"} active={fav}
          onClick={() => toggleFavorite({ kind: "course", id: c.id, title: `${c.code} · ${c.name}`, color: c.color })} />
        {!c.isMaster && (
          <>
            <Button size="sm" icon={Copy} onClick={() => { const d = duplicate(c.id); if (d) navigate("courses", { courseId: d.id }); }}>Duplicate</Button>
            <Button size="sm" icon={c.archived ? ArchiveRestore : Archive} onClick={() => setArchived(c.id, !c.archived)}>{c.archived ? "Restore" : "Archive"}</Button>
          </>
        )}
        <IconButton icon={Trash2} label="Move course to Trash" onClick={() => void moveToTrash("course", c.id)} />
        <Button size="sm" variant="primary" icon={FilePlus2} onClick={() => { const l = createLesson({ courseId: c.id, title: "Untitled lesson" }); navigate("lessons", { lessonId: l.id }); }}>
          New lesson
        </Button>
      </div>
    </div>
  );
}

/* ---------------- Overview ---------------- */
function OverviewTab({ course: c }: { course: Course }) {
  const mapperOn = useIsEnabled("outcomes");
  const lessons = useWorkspace(useShallow((s) => s.lessons.filter((l) => l.courseId === c.id)));
  const units = useWorkspace(useShallow((s) => s.units.filter((u) => u.courseId === c.id)));
  const prepared = lessons.filter((l) => l.status !== "draft").length;
  const next = lessons.filter((l) => l.date && new Date(l.date) >= new Date(new Date().setHours(0, 0, 0, 0))).sort((a, b) => a.date!.localeCompare(b.date!))[0];
  const navigate = useUI((s) => s.navigate);

  const stats = [
    { label: "Units", value: units.length },
    { label: "Lessons", value: lessons.length },
    { label: "Prepared", value: `${lessons.length ? Math.round((prepared / lessons.length) * 100) : 0}%` },
    { label: "Taught", value: lessons.filter((l) => l.status === "taught").length },
  ];

  const details: Array<[string, string | null | undefined]> = [
    ["Level", LEVEL_LABEL[c.level]],
    ["Credits", c.credits?.toString()],
    ["Class size", c.classSize?.toString()],
    ["Meets", c.meetingPattern],
    ["Session length", `${c.sessionMinutes} minutes`],
    ["Room", c.room],
    ["Textbook", c.textbook],
  ];

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <div className="space-y-4 xl:col-span-2">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="rounded-xl border border-line bg-surface p-4">
              <div className="text-xs text-muted">{s.label}</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{s.value}</div>
            </div>
          ))}
        </div>
        <Card title="Description" icon={BookMarked}>
          <p className="text-[13px] leading-relaxed text-muted">{c.description || "Add a description of the course."}</p>
        </Card>
        <Card title="Course learning outcomes" icon={Target} actions={mapperOn
          ? <Button size="sm" variant="ghost" onClick={() => navigate("outcomes", { courseId: c.id, tab: c.outcomes.length ? "coverage" : "outcomes" })}>{c.outcomes.length ? "Coverage" : "Add outcomes"}</Button>
          : <span className="text-[11px] text-subtle">Edit them in the Outcome Mapper module</span>}>
          {c.outcomes.length === 0 ? (
            <p className="text-[13px] text-muted">No outcomes defined yet.</p>
          ) : (
            <ul className="space-y-2">
              {c.outcomes.map((o) => (
                <li key={o.id} className="flex gap-3 text-[13px]">
                  <Badge tone="accent" className="shrink-0">{o.code}</Badge>
                  <span className="text-fg">{o.text}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <div className="space-y-4">
        <Card title="Next lesson" icon={FileText}>
          {next ? (
            <button onClick={() => navigate("lessons", { lessonId: next.id })} className="w-full rounded-lg border border-line p-3 text-left hover:border-accent/50">
              <div className="text-xs text-muted">{formatDate(next.date)}</div>
              <div className="text-[13px] font-medium">{next.title}</div>
              <Badge tone={STATUS_META[next.status].tone} className="mt-2">{STATUS_META[next.status].label}</Badge>
            </button>
          ) : (
            <p className="text-[13px] text-muted">No upcoming lesson scheduled.</p>
          )}
        </Card>
        <Card title="Course details" icon={Layers}>
          <dl className="space-y-2 text-[13px]">
            {details.filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className="flex gap-3">
                <dt className="w-28 shrink-0 text-muted">{k}</dt>
                <dd className="text-fg">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <LinkedWorkspaceCard about={{ kind: "course", id: c.id }} />
      </div>
    </div>
  );
}

/* ---------------- Curriculum ---------------- */
function CurriculumTab({ course: c }: { course: Course }) {
  const units = useWorkspace((s) => s.units);
  const chapters = useWorkspace((s) => s.chapters);
  const lessons = useWorkspace((s) => s.lessons);
  const createUnit = useWorkspace((s) => s.createUnit);
  const createLesson = useWorkspace((s) => s.createLesson);
  const navigate = useUI((s) => s.navigate);
  const focus = useUI((s) => s.route.params?.focus);
  const [newUnit, setNewUnit] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [copyUnit, setCopyUnit] = useState<Unit | null>(null);

  const courseUnits = useMemo(() => units.filter((u) => u.courseId === c.id).sort((a, b) => a.position - b.position), [units, c.id]);

  const toggle = (id: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const LessonRow = ({ l, indent }: { l: Lesson; indent: number }) => (
    <button
      onClick={() => navigate("lessons", { lessonId: l.id })}
      className="flex w-full items-center gap-2.5 rounded-lg py-1.5 pr-2 text-left text-[13px] hover:bg-hover"
      style={{ paddingLeft: indent }}
    >
      <FileText size={14} className="shrink-0 text-subtle" />
      <span className="truncate text-fg">{l.title}</span>
      <span className="ml-auto shrink-0 text-[11px] text-subtle">{l.date ? formatDate(l.date, { month: "short", day: "numeric" }) : ""}</span>
      <Badge tone={STATUS_META[l.status].tone} className="shrink-0">{STATUS_META[l.status].label}</Badge>
    </button>
  );

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_300px]">
      <div className="space-y-3">
        {c.isMaster && (
          <div className="flex items-center gap-3 rounded-xl border border-accent/30 bg-accent-soft px-4 py-3 text-[13px] text-muted">
            <BookCopy size={18} className="shrink-0 text-accent" />
            Units built here can be copied into any course with <b className="text-fg">Copy to course</b>. Copies are independent: editing one never changes the other.
          </div>
        )}
        {courseUnits.length === 0 && (
          <EmptyState icon={ListTree} title="No units yet">Start by adding the first unit of this course below.</EmptyState>
        )}
        {courseUnits.map((u, i) => {
          const unitLessons = lessons.filter((l) => l.unitId === u.id);
          const chs = chapters.filter((ch) => ch.unitId === u.id).sort((a, b) => a.position - b.position);
          const loose = unitLessons.filter((l) => !l.chapterId || !chs.some((ch) => ch.id === l.chapterId));
          const taught = unitLessons.filter((l) => l.status === "taught").length;
          const isOpen = !collapsed.has(u.id);
          return (
            <section key={u.id} className={clsx("rounded-xl border bg-surface", focus === u.id ? "border-accent" : "border-line")}>
              <header className="flex items-center gap-2 px-3 py-2.5">
                <button onClick={() => toggle(u.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={isOpen}>
                  {isOpen ? <ChevronDown size={16} className="text-subtle" /> : <ChevronRight size={16} className="text-subtle" />}
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-subtle">Unit {i + 1}</span>
                  <span className="truncate text-[14px] font-semibold text-fg">{u.title}</span>
                </button>
                <div className="hidden w-36 items-center gap-2 md:flex">
                  <Progress value={unitLessons.length ? (taught / unitLessons.length) * 100 : 0} color={c.color} />
                  <span className="shrink-0 text-[11px] tabular-nums text-subtle">{taught}/{unitLessons.length}</span>
                </div>
                <IconButton icon={Plus} label="Add lesson to this unit" onClick={() => { const l = createLesson({ courseId: c.id, unitId: u.id, title: "Untitled lesson" }); navigate("lessons", { lessonId: l.id }); }} />
                <Button size="sm" variant="ghost" icon={BookCopy} onClick={() => setCopyUnit(u)}>Copy to course</Button>
                <IconButton icon={Trash2} label="Move unit to Trash" onClick={() => void moveToTrash("unit", u.id)} />
              </header>
              {isOpen && (
                <div className="border-t border-line px-2 py-2">
                  {chs.map((ch) => (
                    <div key={ch.id} className="mb-1">
                      <div className="group/ch flex items-center gap-2 py-0.5 pl-6 pr-1 text-[13px] font-medium text-muted">
                        <BookMarked size={14} className="text-subtle" /> {ch.title}
                        <span className="ml-auto opacity-0 group-hover/ch:opacity-100 focus-within:opacity-100">
                          <IconButton icon={Trash2} label="Move chapter to Trash" onClick={() => void moveToTrash("chapter", ch.id)} />
                        </span>
                      </div>
                      {unitLessons.filter((l) => l.chapterId === ch.id).map((l) => <LessonRow key={l.id} l={l} indent={46} />)}
                    </div>
                  ))}
                  {loose.map((l) => <LessonRow key={l.id} l={l} indent={24} />)}
                  {unitLessons.length === 0 && chs.length === 0 && <p className="py-2 pl-6 text-[13px] text-subtle">Empty unit — add a lesson with +.</p>}
                </div>
              )}
            </section>
          );
        })}
        <form
          className="flex gap-2"
          onSubmit={(e) => { e.preventDefault(); if (newUnit.trim()) { createUnit(c.id, newUnit.trim()); setNewUnit(""); } }}
        >
          <input className={inputClass} value={newUnit} onChange={(e) => setNewUnit(e.target.value)} placeholder="New unit title…" aria-label="New unit title" />
          <Button type="submit" icon={Plus} disabled={!newUnit.trim()}>Add unit</Button>
        </form>
      </div>
      <aside className="space-y-4">
        <Card title="Hierarchy" icon={ListTree}>
          <ol className="space-y-1.5 text-[12.5px] text-muted">
            {["Academic year", "Semester", "Course", "Unit", "Chapter", "Topic", "Lesson"].map((x, i) => (
              <li key={x} className="flex items-center gap-2" style={{ paddingLeft: i * 8 }}>
                <span className="h-1.5 w-1.5 rounded-full bg-accent" /> {x}
              </li>
            ))}
          </ol>
        </Card>
        <Card title="Coverage" icon={Target}>
          <CoverageSummary courseId={c.id} />
        </Card>
      </aside>
      {copyUnit && <CopyUnitDialog unit={copyUnit} sourceCourse={c} onClose={() => setCopyUnit(null)} />}
    </div>
  );
}

function CoverageSummary({ courseId }: { courseId: string }) {
  const lessons = useWorkspace(useShallow((s) => s.lessons.filter((l) => l.courseId === courseId)));
  const counts = (["taught", "ready", "draft"] as const).map((s) => ({ s, n: lessons.filter((l) => l.status === s).length }));
  return (
    <div className="space-y-2">
      <div className="flex h-2.5 overflow-hidden rounded-full bg-surface-2">
        {counts.map(({ s, n }) => (
          <div key={s} style={{ width: `${lessons.length ? (n / lessons.length) * 100 : 0}%`, background: STATUS_META[s].color }} />
        ))}
      </div>
      <ul className="space-y-1 text-[12.5px]">
        {counts.map(({ s, n }) => (
          <li key={s} className="flex items-center gap-2 text-muted">
            <span className="h-2 w-2 rounded-sm" style={{ background: STATUS_META[s].color }} /> {STATUS_META[s].label}
            <span className="ml-auto tabular-nums text-fg">{n}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CopyUnitDialog({ unit, sourceCourse, onClose }: { unit: Unit; sourceCourse: Course; onClose: () => void }) {
  const courses = useWorkspace(useShallow((s) => s.courses.filter((c) => !c.archived && c.id !== sourceCourse.id)));
  const copyUnitToCourse = useWorkspace((s) => s.copyUnitToCourse);
  const lessonCount = useWorkspace((s) => s.lessons.filter((l) => l.unitId === unit.id).length);
  const navigate = useUI((s) => s.navigate);
  const [target, setTarget] = useState(courses[0]?.id ?? "");
  return (
    <Dialog
      title="Copy unit to another course"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={BookCopy} disabled={!target} onClick={() => {
            const u = copyUnitToCourse(unit.id, target);
            onClose();
            if (u) navigate("courses", { courseId: target, tab: "curriculum", focus: u.id });
          }}>Copy unit</Button>
        </>
      }
    >
      <p className="mb-4 text-[13px] text-muted">
        <b className="text-fg">{unit.title}</b> with its chapters and {lessonCount} lesson{lessonCount === 1 ? "" : "s"} will be copied. Copied lessons start as drafts without dates. Nothing in the target course is overwritten.
      </p>
      <div className="space-y-1.5">
        {courses.map((c) => (
          <label key={c.id} className={clsx("flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-[13px]", target === c.id ? "border-accent bg-accent-soft" : "border-line hover:bg-hover")}>
            <input type="radio" name="target" className="accent-[var(--ed-accent)]" checked={target === c.id} onChange={() => setTarget(c.id)} />
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: c.color }} />
            <span className="font-medium">{c.code}</span>
            <span className="truncate text-muted">{c.name}</span>
            {c.isMaster && <Badge tone="accent" className="ml-auto">Master</Badge>}
          </label>
        ))}
      </div>
    </Dialog>
  );
}

/* ---------------- Lessons list ---------------- */
function LessonsTab({ course: c }: { course: Course }) {
  const lessons = useWorkspace(useShallow((s) => s.lessons.filter((l) => l.courseId === c.id)));
  const units = useWorkspace((s) => s.units);
  const navigate = useUI((s) => s.navigate);
  const sorted = [...lessons].sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999"));
  if (!lessons.length) return <EmptyState icon={FileText} title="No lessons yet">Create a lesson from the curriculum tab or the New button.</EmptyState>;
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface">
      <table className="w-full text-[13px]">
        <thead className="border-b border-line bg-surface-2/50 text-left text-xs text-muted">
          <tr>
            <th className="px-4 py-2.5 font-medium">Lesson</th>
            <th className="px-4 py-2.5 font-medium">Unit</th>
            <th className="px-4 py-2.5 font-medium">Date</th>
            <th className="px-4 py-2.5 font-medium">Planned</th>
            <th className="px-4 py-2.5 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((l) => {
            const planned = l.components.reduce((a, b) => a + b.minutes, 0);
            return (
              <tr key={l.id} onClick={() => navigate("lessons", { lessonId: l.id })} className="cursor-pointer border-b border-line last:border-0 hover:bg-hover">
                <td className="px-4 py-2.5 font-medium text-fg">{l.title}</td>
                <td className="px-4 py-2.5 text-muted">{units.find((u) => u.id === l.unitId)?.title ?? "—"}</td>
                <td className="px-4 py-2.5 text-muted">{formatDate(l.date)}</td>
                <td className={clsx("px-4 py-2.5 tabular-nums", planned > l.durationMinutes ? "text-warning" : "text-muted")}>{planned}/{l.durationMinutes} min</td>
                <td className="px-4 py-2.5"><Badge tone={STATUS_META[l.status].tone}>{STATUS_META[l.status].label}</Badge></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
