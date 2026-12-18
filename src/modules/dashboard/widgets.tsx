import { useShallow } from "zustand/react/shallow";
import clsx from "clsx";
import {
  ArrowRight, CalendarCheck2, CheckCircle2, Circle, ClipboardList, Coffee, FileSpreadsheet, FileText, FileType2, MapPin,
  NotebookPen, Palmtree, PieChart as PieIcon, Presentation, Search, Sparkles, StickyNote, Target, Timer, Zap, FolderPlus, BookCopy,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip as RTooltip } from "recharts";
import { Badge, Button, Card, EmptyState, Progress } from "@/components/ui";
import { useMasterCourseId, useWorkspace } from "@/core/data/store";
import { isDesktop } from "@/core/data/backend";
import { gradebookApi, type CourseAverage } from "@/core/gradebook/api";
import { useStudents } from "@/core/students/store";
import type { DeadlineKind, LessonStatus, RecentDocument } from "@/core/data/types";
import { daysFromToday, formatClock, minutesBetween, relativeDay, relativeTime } from "@/core/util/format";
import { addDays, formatDay, localDay, localTime, minutesOf, startOfWeek } from "@/core/calendar/dates";
import { agenda, itemsOn, type AgendaItem } from "@/core/calendar/agenda";
import { holidayOn } from "@/core/calendar/recurrence";
import { useUI } from "@/core/state/ui";

export const STATUS_META: Record<LessonStatus, { label: string; tone: "neutral" | "accent" | "success"; color: string }> = {
  draft: { label: "Draft", tone: "neutral", color: "#64748B" },
  ready: { label: "Ready", tone: "accent", color: "#3B82F6" },
  taught: { label: "Taught", tone: "success", color: "#22C55E" },
};

/* ---------------- Today's classes ---------------- */
/** Today's agenda, or, when today is empty, the next day within a week that has something. */
function useNextAgenda(): { day: string; items: AgendaItem[] } {
  const events = useWorkspace((s) => s.events);
  const holidays = useWorkspace((s) => s.holidays);
  const lessons = useWorkspace((s) => s.lessons);
  return useMemo(() => {
    const today = localDay();
    const items = agenda({ events, holidays, lessons }, today, addDays(today, 7));
    const todays = itemsOn(items, today);
    if (todays.length) return { day: today, items: todays };
    const next = items.find((i) => i.date > today);
    return next ? { day: next.date, items: itemsOn(items, next.date) } : { day: today, items: [] };
  }, [events, holidays, lessons]);
}

export function TodayWidget() {
  const courses = useWorkspace((s) => s.courses);
  const holidays = useWorkspace((s) => s.holidays);
  const navigate = useUI((s) => s.navigate);
  const { day, items } = useNextAgenda();
  const today = localDay();
  const isToday = day === today;
  const nowHM = localTime(new Date());
  const holiday = holidayOn(today, holidays);

  return (
    <Card
      title={isToday ? "Today's classes" : `Next: ${formatDay(day, { weekday: "long", month: "short", day: "numeric" })}`}
      icon={CalendarCheck2}
      actions={
        <div className="flex items-center gap-1.5">
          <Badge tone="neutral">{items.length} {items.length === 1 ? "item" : "items"}</Badge>
          <Button size="sm" variant="ghost" icon={ArrowRight} onClick={() => navigate("calendar", { view: "day", date: day })}>Calendar</Button>
        </div>
      }
    >
      {holiday && isToday && (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-spark/10 px-3 py-2 text-xs text-fg">
          <Palmtree size={13} className="text-spark" /> {holiday.title}: repeating classes are off today.
        </div>
      )}
      {items.length === 0 ? (
        <EmptyState icon={Coffee} title="Nothing scheduled this week">Add classes in the Calendar, or give lessons a date.</EmptyState>
      ) : (
        <ol className="relative space-y-1.5">
          {items.map((e) => {
            const course = courses.find((c) => c.id === e.courseId);
            const lesson = e.lesson;
            const live = isToday && e.start !== null && e.end !== null && nowHM >= e.start && nowHM < e.end;
            const past = isToday && e.end !== null && nowHM >= e.end;
            return (
              <li
                key={e.key}
                className={clsx(
                  "group flex items-center gap-3 rounded-lg border px-3 py-2.5 transition-colors",
                  live ? "border-accent/50 bg-accent-soft" : "border-transparent hover:bg-hover",
                  past && "opacity-60",
                )}
              >
                <div className="w-17 shrink-0 text-right">
                  {e.start && e.end ? (
                    <>
                      <div className="text-[13px] font-semibold tabular-nums text-fg">{formatClock(e.start)}</div>
                      <div className="text-[11px] tabular-nums text-subtle">{minutesBetween(e.start, e.end)} min</div>
                    </>
                  ) : (
                    <div className="text-[12px] font-medium text-muted">All day</div>
                  )}
                </div>
                <span className="h-9 w-1 shrink-0 rounded-full" style={{ background: course?.color ?? "var(--ed-text-subtle)" }} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-fg">{e.title}</span>
                    {live && <Badge tone="accent">Now</Badge>}
                    {!e.occurrence && <Badge tone="neutral">Lesson</Badge>}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted">
                    {e.location && (
                      <span className="inline-flex items-center gap-1"><MapPin size={11} /> {e.location}</span>
                    )}
                    {lesson && e.occurrence && <span className="truncate">· {lesson.title || "Untitled lesson"}</span>}
                  </div>
                </div>
                {lesson ? (
                  <>
                    <Badge tone={STATUS_META[lesson.status].tone}>{STATUS_META[lesson.status].label}</Badge>
                    <Button size="sm" variant="ghost" icon={ArrowRight} onClick={() => navigate("lessons", { lessonId: lesson.id })}>Open</Button>
                  </>
                ) : course ? (
                  <Button size="sm" variant="ghost" onClick={() => navigate("courses", { courseId: course.id })}>Course</Button>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

/* ---------------- Week schedule ---------------- */
const START_H = 8;
const END_H = 17;

export function WeekWidget() {
  const events = useWorkspace((s) => s.events);
  const holidays = useWorkspace((s) => s.holidays);
  const lessons = useWorkspace((s) => s.lessons);
  const courses = useWorkspace((s) => s.courses);
  const navigate = useUI((s) => s.navigate);
  const today = localDay();
  const monday = startOfWeek(today);
  const items = useMemo(() => agenda({ events, holidays, lessons }, monday, addDays(monday, 6)), [events, holidays, lessons, monday]);
  const timed = items.filter((i) => i.start && i.end && i.date === i.endDate);
  const weekend = timed.some((i) => i.date >= addDays(monday, 5));
  const days = Array.from({ length: weekend ? 7 : 5 }, (_, i) => addDays(monday, i));
  const startH = Math.min(START_H, ...timed.map((i) => Math.floor(minutesOf(i.start!) / 60)));
  const endH = Math.max(END_H, ...timed.map((i) => Math.ceil(minutesOf(i.end!) / 60)));
  const hours = Array.from({ length: endH - startH + 1 }, (_, i) => startH + i);
  const pxPerMin = 0.62;
  const height = (endH - startH) * 60 * pxPerMin;

  return (
    <Card
      title="This week"
      icon={CalendarCheck2}
      actions={<Button size="sm" variant="ghost" icon={ArrowRight} onClick={() => navigate("calendar", { view: "week", date: today })}>Calendar</Button>}
    >
      <div className="flex">
        <div className="relative w-12 shrink-0" style={{ height: height + 24 }}>
          {hours.map((h) => (
            <div key={h} className="absolute right-2 -translate-y-1/2 text-[10.5px] tabular-nums text-subtle" style={{ top: 24 + (h - startH) * 60 * pxPerMin }}>
              {formatClock(`${String(h).padStart(2, "0")}:00`).replace(":00", "")}
            </div>
          ))}
        </div>
        <div className={clsx("grid flex-1 gap-1.5", weekend ? "grid-cols-7" : "grid-cols-5")}>
          {days.map((d) => {
            const isToday = d === today;
            const off = holidayOn(d, holidays);
            return (
              <div key={d} className="min-w-0">
                <div className={clsx("mb-1 flex h-5 items-center justify-center gap-1 text-[11px] font-medium", isToday ? "text-accent" : "text-muted")}>
                  {formatDay(d, { weekday: "short" })}{" "}
                  <span className={clsx("tabular-nums", isToday && "rounded-full bg-accent px-1.5 text-accent-fg")}>{+d.slice(8)}</span>
                </div>
                <div
                  className={clsx("relative rounded-lg border", isToday ? "border-accent/40 bg-accent-soft/40" : "border-line bg-surface-2/40")}
                  style={{ height }}
                  title={off ? off.title : undefined}
                >
                  {off && <div className="absolute inset-0 rounded-lg bg-[repeating-linear-gradient(135deg,transparent_0_6px,var(--ed-border)_6px_7px)] opacity-60" />}
                  {hours.slice(1, -1).map((h) => (
                    <div key={h} className="absolute inset-x-0 border-t border-line/60" style={{ top: (h - startH) * 60 * pxPerMin }} />
                  ))}
                  {timed.filter((e) => e.date === d).map((e) => {
                    const c = courses.find((x) => x.id === e.courseId);
                    const top = (minutesOf(e.start!) - startH * 60) * pxPerMin;
                    const h = minutesBetween(e.start!, e.end!) * pxPerMin;
                    const color = c?.color ?? "#64748B";
                    return (
                      <div
                        key={e.key}
                        title={`${e.title} · ${formatClock(e.start!)}–${formatClock(e.end!)}${e.location ? ` · ${e.location}` : ""}${e.lesson ? ` · ${e.lesson.title}` : ""}`}
                        className="absolute inset-x-1 overflow-hidden rounded-md border-l-[3px] px-1.5 py-1"
                        style={{ top, height: Math.max(h - 2, 18), background: `${color}22`, borderColor: color }}
                      >
                        <div className="truncate text-[11px] font-semibold leading-tight text-fg">{c?.code ?? e.title}</div>
                        {h > 30 && <div className="truncate text-[10px] leading-tight text-muted">{e.lesson?.title ?? (c ? e.title.split("· ")[1] ?? e.title : e.location)}</div>}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}

/* ---------------- Deadlines ---------------- */
const KIND_META: Record<DeadlineKind, { label: string; tone: "danger" | "warning" | "info" | "spark" }> = {
  exam: { label: "Exam", tone: "danger" },
  assignment: { label: "Assignment", tone: "info" },
  grading: { label: "Grading", tone: "warning" },
  presentation: { label: "Presentation", tone: "spark" },
  other: { label: "Other", tone: "info" },
};

export function DeadlinesWidget() {
  const deadlines = useWorkspace((s) => s.deadlines);
  const courses = useWorkspace((s) => s.courses);
  const toggle = useWorkspace((s) => s.toggleDeadline);
  const list = [...deadlines].sort((a, b) => Number(a.done) - Number(b.done) || a.due.localeCompare(b.due)).slice(0, 6);
  return (
    <Card title="Upcoming deadlines" icon={Target}>
      <ul className="space-y-0.5">
        {list.map((d) => {
          const c = courses.find((x) => x.id === d.courseId);
          const days = daysFromToday(d.due);
          return (
            <li key={d.id} className="flex items-start gap-2.5 rounded-lg px-1.5 py-2 hover:bg-hover">
              <button onClick={() => toggle(d.id)} aria-label={d.done ? "Mark as not done" : "Mark as done"} className="mt-0.5 text-subtle hover:text-accent">
                {d.done ? <CheckCircle2 size={16} className="text-success" /> : <Circle size={16} />}
              </button>
              <div className="min-w-0 flex-1">
                <div className={clsx("truncate text-[13px]", d.done ? "text-subtle line-through" : "text-fg")}>{d.title}</div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: c?.color }} />
                  {c?.code}
                  <Badge tone={KIND_META[d.kind].tone} className="ml-0.5 py-0">{KIND_META[d.kind].label}</Badge>
                </div>
              </div>
              <span className={clsx("shrink-0 text-[11px] font-medium", !d.done && days <= 1 ? "text-warning" : "text-subtle")}>{relativeDay(d.due)}</span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/* ---------------- Preparation progress ---------------- */
export function PrepWidget() {
  const courses = useWorkspace((s) => s.courses);
  const lessons = useWorkspace((s) => s.lessons);
  const navigate = useUI((s) => s.navigate);
  const rows = courses
    .filter((c) => !c.archived && !c.isMaster)
    .map((c) => {
      const ls = lessons.filter((l) => l.courseId === c.id);
      const prepared = ls.filter((l) => l.status !== "draft").length;
      return { c, total: ls.length, prepared, pct: ls.length ? (prepared / ls.length) * 100 : 0 };
    });
  return (
    <Card title="Preparation progress" icon={NotebookPen}>
      <ul className="space-y-3.5">
        {rows.map(({ c, total, prepared, pct }) => (
          <li key={c.id}>
            <button className="w-full text-left" onClick={() => navigate("courses", { courseId: c.id })}>
              <div className="mb-1.5 flex items-center justify-between text-[13px]">
                <span className="truncate font-medium text-fg">{c.code} <span className="font-normal text-muted">· {c.name}</span></span>
                <span className="shrink-0 pl-2 text-xs tabular-nums text-muted">{prepared}/{total}</span>
              </div>
              <Progress value={pct} color={c.color} />
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/* ---------------- Lesson status donut ---------------- */
export function CoverageWidget() {
  const lessons = useWorkspace((s) => s.lessons);
  const courses = useWorkspace((s) => s.courses);
  const data = useMemo(() => {
    const active = new Set(courses.filter((c) => !c.archived && !c.isMaster).map((c) => c.id));
    const ls = lessons.filter((l) => active.has(l.courseId));
    return (["taught", "ready", "draft"] as LessonStatus[]).map((s) => ({ name: STATUS_META[s].label, value: ls.filter((l) => l.status === s).length, color: STATUS_META[s].color }));
  }, [lessons, courses]);
  const total = data.reduce((a, b) => a + b.value, 0);
  const taught = data[0]?.value ?? 0;
  return (
    <Card title="Curriculum coverage" icon={PieIcon}>
      <div className="flex items-center gap-4">
        <div className="relative h-32 w-32 shrink-0">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={data} dataKey="value" innerRadius={42} outerRadius={60} paddingAngle={3} stroke="none" startAngle={90} endAngle={-270}>
                {data.map((d) => <Cell key={d.name} fill={d.color} />)}
              </Pie>
              <RTooltip
                contentStyle={{ background: "var(--ed-bg-surface-2)", border: "1px solid var(--ed-border-strong)", borderRadius: 8, fontSize: 12 }}
                itemStyle={{ color: "var(--ed-text)" }}
              />
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-xl font-semibold tabular-nums">{total ? Math.round((taught / total) * 100) : 0}%</span>
            <span className="text-[10px] text-subtle">taught</span>
          </div>
        </div>
        <ul className="space-y-2 text-[13px]">
          {data.map((d) => (
            <li key={d.name} className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: d.color }} />
              <span className="text-muted">{d.name}</span>
              <span className="ml-auto pl-3 font-medium tabular-nums">{d.value}</span>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}

/* ---------------- Grading ---------------- */
/** Class averages from the gradebook (desktop only; nothing while EduDesk is locked). */
function useClassAverages(): CourseAverage[] {
  const locked = useStudents((s) => s.lock.locked);
  const [averages, setAverages] = useState<CourseAverage[]>([]);
  useEffect(() => {
    if (!isDesktop || locked) { setAverages([]); return; }
    let live = true;
    gradebookApi.averages().then((a) => { if (live) setAverages(a); }).catch(() => undefined);
    return () => { live = false; };
  }, [locked]);
  return averages;
}

export function GradingWidget() {
  const deadlines = useWorkspace(useShallow((s) => s.deadlines.filter((d) => d.kind === "grading" && !d.done)));
  const courses = useWorkspace((s) => s.courses);
  const navigate = useUI((s) => s.navigate);
  const averages = useClassAverages();

  return (
    <Card title="Grading" icon={ClipboardList} actions={<Badge tone="warning">{deadlines.length} to grade</Badge>}>
      <ul className="mb-3 space-y-1">
        {deadlines.map((d) => {
          const c = courses.find((x) => x.id === d.courseId);
          return (
            <li key={d.id} className="flex items-center gap-2 text-[13px]">
              <Timer size={14} className="text-warning" />
              <span className="truncate">{d.title}</span>
              <span className="ml-auto shrink-0 text-[11px] text-subtle">{c?.code} · {relativeDay(d.due)}</span>
            </li>
          );
        })}
      </ul>
      <div className="grid grid-cols-2 gap-2">
        {averages.slice(0, 2).map((a) => {
          const c = courses.find((x) => x.id === a.courseId);
          if (!c) return null;
          return (
            <button key={a.courseId} onClick={() => navigate("courses", { courseId: a.courseId, tab: "grades" })} className="rounded-lg border border-line bg-surface-2/60 p-2.5 text-left hover:border-line-strong">
              <div className="text-[11px] text-muted">{c.code} average</div>
              <div className="text-lg font-semibold tabular-nums" style={{ color: c.color }}>{a.average.toFixed(1)}%</div>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

/* ---------------- Recent documents ---------------- */
const DOC_ICON: Record<RecentDocument["kind"], { icon: typeof FileText; color: string }> = {
  docx: { icon: FileText, color: "#3B82F6" },
  pptx: { icon: Presentation, color: "#F97316" },
  pdf: { icon: FileType2, color: "#EF4444" },
  xlsx: { icon: FileSpreadsheet, color: "#22C55E" },
  note: { icon: StickyNote, color: "#EAB308" },
};

export function RecentWidget() {
  const docs = useWorkspace((s) => s.recentDocs);
  const courses = useWorkspace((s) => s.courses);
  const recent = useUI((s) => s.recent);
  const navigate = useUI((s) => s.navigate);
  if (isDesktop) {
    // Documents arrive with the Resource Library; until then show the courses and lessons you opened.
    return (
      <Card title="Recently opened" icon={FileText}>
        {recent.length === 0 ? (
          <p className="px-2 py-3 text-[13px] text-muted">Courses and lessons you open will appear here.</p>
        ) : (
          <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {recent.map((r) => (
              <li key={`${r.kind}:${r.id}`}>
                <button
                  onClick={() => navigate(r.kind === "course" ? "courses" : "lessons", r.kind === "course" ? { courseId: r.id } : { lessonId: r.id })}
                  className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-hover"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg" style={{ background: `${r.color ?? "#3B82F6"}1f`, color: r.color ?? "#3B82F6" }}>
                    {r.kind === "course" ? <BookCopy size={16} /> : <NotebookPen size={16} />}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] text-fg">{r.title}</div>
                    <div className="text-[11px] text-subtle">{r.kind === "course" ? "Course" : "Lesson"} · {relativeTime(new Date(r.at).toISOString())}</div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    );
  }
  return (
    <Card title="Recent documents" icon={FileText} actions={<span className="text-[11px] text-subtle">Opens with the Resource Library (phase 2)</span>}>
      <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
        {docs.map((d) => {
          const meta = DOC_ICON[d.kind];
          const c = courses.find((x) => x.id === d.courseId);
          return (
            <li key={d.id} className="flex items-center gap-3 rounded-lg px-2 py-2 hover:bg-hover">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg" style={{ background: `${meta.color}1f`, color: meta.color }}>
                <meta.icon size={16} />
              </span>
              <div className="min-w-0">
                <div className="truncate text-[13px] text-fg">{d.title}</div>
                <div className="text-[11px] text-subtle">{c ? `${c.code} · ` : ""}{relativeTime(d.openedAt)}</div>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/* ---------------- Quick actions ---------------- */
export function QuickActionsWidget({ onNewCourse }: { onNewCourse: () => void }) {
  const navigate = useUI((s) => s.navigate);
  const setCommandOpen = useUI((s) => s.setCommandOpen);
  const setRightPanel = useUI((s) => s.setRightPanel);
  const aiEnabled = useUI((s) => s.enabledModules.includes("ai-assistant"));
  const masterId = useMasterCourseId();
  const actions = [
    { label: "Lesson planner", icon: NotebookPen, run: () => navigate("lessons") },
    { label: "New course", icon: FolderPlus, run: onNewCourse },
    ...(masterId ? [{ label: "Master course", icon: BookCopy, run: () => navigate("courses", { courseId: masterId }) }] : []),
    { label: "Search", icon: Search, run: () => setCommandOpen(true) },
    ...(aiEnabled ? [{ label: "Ask AI", icon: Sparkles, run: () => setRightPanel(true) }] : []),
  ];
  return (
    <Card title="Quick actions" icon={Zap}>
      <div className="grid grid-cols-2 gap-2">
        {actions.map((a) => (
          <button key={a.label} onClick={a.run} className="flex items-center gap-2 rounded-lg border border-line bg-surface-2/60 px-3 py-2.5 text-[13px] text-fg hover:border-accent/50 hover:bg-accent-soft">
            <a.icon size={16} className="text-accent" /> {a.label}
          </button>
        ))}
      </div>
    </Card>
  );
}
