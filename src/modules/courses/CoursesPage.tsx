import { useShallow } from "zustand/react/shallow";
import clsx from "clsx";
import { Archive, ArchiveRestore, BookCopy, Copy, FolderPlus, GraduationCap, Library, Star, Trash2, Users, Clock } from "lucide-react";
import { moveToTrash } from "@/core/data/trash";
import { useState } from "react";
import { Badge, Button, EmptyState, IconButton, PageHeader, Progress, Tabs } from "@/components/ui";
import { useWorkspace } from "@/core/data/store";
import type { Course } from "@/core/data/types";
import { useUI } from "@/core/state/ui";
import { NewCourseDialog } from "./NewCourseDialog";
import { CourseDetail } from "./CourseDetail";

export const LEVEL_LABEL: Record<Course["level"], string> = {
  k12: "K–12", undergraduate: "Undergraduate", graduate: "Graduate", professional: "Professional",
};

export function CoursesPage() {
  const courseId = useUI((s) => s.route.params?.courseId);
  return courseId ? <CourseDetail key={courseId} courseId={courseId} /> : <CourseList />;
}

function CourseList() {
  const courses = useWorkspace((s) => s.courses);
  const terms = useWorkspace((s) => s.terms);
  const lessons = useWorkspace((s) => s.lessons);
  const units = useWorkspace((s) => s.units);
  const navigate = useUI((s) => s.navigate);
  const [filter, setFilter] = useState<"active" | "archived">("active");
  const [newOpen, setNewOpen] = useState(false);

  const master = courses.find((c) => c.isMaster);
  const list = courses.filter((c) => !c.isMaster && (filter === "archived" ? c.archived : !c.archived));
  const byTerm = [...terms.map((t) => ({ id: t.id, name: t.name })), { id: "none", name: "No term" }]
    .map((t) => ({ ...t, courses: list.filter((c) => (c.termId ?? "none") === t.id) }))
    .filter((g) => g.courses.length);

  return (
    <div className="mx-auto max-w-[1400px] px-7 py-6">
      <PageHeader
        title="Courses"
        subtitle="Academic year 2026–2027 · organize courses, units, chapters, topics and lessons"
        actions={<Button variant="primary" icon={FolderPlus} onClick={() => setNewOpen(true)}>New course</Button>}
      />

      {master && filter === "active" && (
        <button
          onClick={() => navigate("courses", { courseId: master.id })}
          className="group mb-6 flex w-full items-center gap-4 rounded-xl border border-line bg-gradient-to-r from-accent-soft to-transparent p-4 text-left hover:border-accent/50"
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-fg">
            <Library size={22} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-[15px] font-semibold text-fg">{master.name}</span>
              <Badge tone="accent">Master course</Badge>
            </div>
            <p className="text-[13px] text-muted">
              {master.description} · {units.filter((u) => u.courseId === master.id).length} units · {lessons.filter((l) => l.courseId === master.id).length} lessons
            </p>
          </div>
          <span className="flex items-center gap-1.5 text-[13px] font-medium text-accent">
            <BookCopy size={16} /> Open library
          </span>
        </button>
      )}

      <div className="mb-5">
        <Tabs
          value={filter}
          onChange={setFilter}
          tabs={[
            { id: "active", label: "Active", count: courses.filter((c) => !c.isMaster && !c.archived).length },
            { id: "archived", label: "Archived", count: courses.filter((c) => c.archived).length },
          ]}
        />
      </div>

      {byTerm.length === 0 ? (
        <EmptyState icon={GraduationCap} title={filter === "archived" ? "No archived courses" : "No courses yet"}
          action={filter === "active" ? <Button variant="primary" icon={FolderPlus} onClick={() => setNewOpen(true)}>Create your first course</Button> : undefined}>
          Archived courses keep all their units, lessons and materials, and can be restored at any time.
        </EmptyState>
      ) : (
        byTerm.map((g) => (
          <section key={g.id} className="mb-7">
            <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle">{g.name}</h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
              {g.courses.map((c) => <CourseCard key={c.id} course={c} />)}
            </div>
          </section>
        ))
      )}
      {newOpen && <NewCourseDialog onClose={() => setNewOpen(false)} />}
    </div>
  );
}

function CourseCard({ course: c }: { course: Course }) {
  const lessons = useWorkspace(useShallow((s) => s.lessons.filter((l) => l.courseId === c.id)));
  const unitCount = useWorkspace((s) => s.units.filter((u) => u.courseId === c.id).length);
  const duplicate = useWorkspace((s) => s.duplicateCourse);
  const setArchived = useWorkspace((s) => s.setCourseArchived);
  const navigate = useUI((s) => s.navigate);
  const favorites = useUI((s) => s.favorites);
  const toggleFavorite = useUI((s) => s.toggleFavorite);
  const fav = favorites.some((f) => f.kind === "course" && f.id === c.id);
  const prepared = lessons.filter((l) => l.status !== "draft").length;
  const taught = lessons.filter((l) => l.status === "taught").length;

  return (
    <article className={clsx("group relative overflow-hidden rounded-xl border border-line bg-surface transition-colors hover:border-line-strong", c.archived && "opacity-75")}>
      <div className="h-1.5" style={{ background: c.color }} />
      <div className="p-4">
        <div className="flex items-start gap-3">
          <button onClick={() => navigate("courses", { courseId: c.id })} className="min-w-0 flex-1 text-left">
            <div className="text-xs font-semibold tracking-wide" style={{ color: c.color }}>{c.code}</div>
            <h3 className="truncate text-[15px] font-semibold text-fg">{c.name}</h3>
          </button>
          <div className="flex items-center opacity-70 group-hover:opacity-100">
            <IconButton icon={Star} label={fav ? "Remove from favorites" : "Add to favorites"} active={fav}
              onClick={() => toggleFavorite({ kind: "course", id: c.id, title: `${c.code} · ${c.name}`, color: c.color })} />
            <IconButton icon={Copy} label="Duplicate course structure" onClick={() => { const d = duplicate(c.id); if (d) navigate("courses", { courseId: d.id }); }} />
            <IconButton icon={c.archived ? ArchiveRestore : Archive} label={c.archived ? "Restore course" : "Archive course"} onClick={() => setArchived(c.id, !c.archived)} />
            <IconButton icon={Trash2} label="Move course to Trash" onClick={() => void moveToTrash("course", c.id)} />
          </div>
        </div>
        <p className="mt-1 line-clamp-2 min-h-9 text-[13px] text-muted">{c.description || "No description yet."}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Badge>{LEVEL_LABEL[c.level]}</Badge>
          {c.credits != null && <Badge>{c.credits} credits</Badge>}
          {c.classSize != null && <Badge><Users size={11} /> {c.classSize}</Badge>}
          {c.meetingPattern && <Badge><Clock size={11} /> {c.meetingPattern} · {c.sessionMinutes}m</Badge>}
        </div>
        <div className="mt-4">
          <div className="mb-1.5 flex justify-between text-xs text-muted">
            <span>{unitCount} units · {lessons.length} lessons</span>
            <span className="tabular-nums">{taught} taught · {prepared} prepared</span>
          </div>
          <Progress value={lessons.length ? (prepared / lessons.length) * 100 : 0} color={c.color} />
        </div>
      </div>
    </article>
  );
}
