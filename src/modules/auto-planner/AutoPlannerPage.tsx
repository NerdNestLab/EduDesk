import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import clsx from "clsx";
import {
  AlertTriangle, CalendarClock, CalendarPlus, Check, Clock, GraduationCap, Lock, LockOpen, MoveRight, RotateCcw, Undo2,
} from "lucide-react";
import { Badge, Button, EmptyState, IconButton, PageHeader, Toggle, inputCls } from "@/components/ui";
import { Dialog } from "@/components/Dialog";
import { useWorkspace } from "@/core/data/store";
import { errorMessage } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import type { Course, Lesson } from "@/core/data/types";
import { formatDay, isDay, isTime, localDay } from "@/core/calendar/dates";
import { lessonDay, lessonTime } from "@/core/calendar/agenda";
import { useUI } from "@/core/state/ui";
import { showToast } from "@/shell/Toasts";
import { planningApi } from "@/core/planning/api";
import {
  DEFAULT_SETTINGS, STRATEGIES, classSessions, examDays, lessonsInOrder, makePlans, planRange,
  type Plan, type PlannerSettings, type Row, type Strategy,
} from "@/core/planning/planner";

const KEY = "edudesk.plannerCourse";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function usePlannerCourses(): Course[] {
  const courses = useWorkspace((s) => s.courses);
  return useMemo(() => courses.filter((c) => !c.archived && !c.isMaster).sort((a, b) => a.code.localeCompare(b.code)), [courses]);
}

export function AutoPlannerPage() {
  const params = useUI((s) => s.route.params);
  const courses = usePlannerCourses();
  const [courseId, setCourseId] = useState(() => params?.courseId ?? localStorage.getItem(KEY) ?? "");
  useEffect(() => { if (params?.courseId) setCourseId(params.courseId); }, [params?.courseId]);
  const course = courses.find((c) => c.id === courseId) ?? courses[0];
  const choose = (id: string) => { setCourseId(id); localStorage.setItem(KEY, id); };

  return (
    <div className="mx-auto max-w-[1400px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Semester Auto-Planner"
        subtitle="Plans your lessons into the course's classes: holidays skipped, exam days kept free, taught and locked lessons left where they are. Compare three plans, adjust, then apply."
        actions={courses.length > 0 && (
          <select className={inputCls("w-72")} value={course?.id ?? ""} onChange={(e) => choose(e.target.value)} aria-label="Course">
            {courses.map((c) => <option key={c.id} value={c.id}>{[c.code, c.name].filter(Boolean).join(" · ")}</option>)}
          </select>
        )}
      />
      {!course ? (
        <EmptyState icon={CalendarClock} title="No courses to plan">Create a course with lessons first (master courses have no dates).</EmptyState>
      ) : (
        <CoursePlanner key={course.id} course={course} />
      )}
    </div>
  );
}

function CoursePlanner({ course }: { course: Course }) {
  const { terms, events, holidays, deadlines, units, chapters, lessons: allLessons } = useWorkspace(useShallow((s) => ({
    terms: s.terms, events: s.events, holidays: s.holidays, deadlines: s.deadlines, units: s.units, chapters: s.chapters, lessons: s.lessons,
  })));
  const navigate = useUI((s) => s.navigate);
  const [settings, setSettings] = useState<PlannerSettings | null>(null);
  const [moved, setMoved] = useState<Map<string, string>>(new Map());
  const [chosen, setChosen] = useState<Strategy>("sequence");
  const [confirm, setConfirm] = useState(false);
  const today = localDay();

  useEffect(() => {
    let live = true;
    planningApi.plannerSettings(course.id).then(
      (s) => { if (live) { setSettings(s); if (s.strategy) setChosen(s.strategy); } },
      (e) => { if (live) { setSettings(DEFAULT_SETTINGS); showToast({ message: errorMessage(e) }); } },
    );
    return () => { live = false; };
  }, [course.id]);

  const save = (next: PlannerSettings) => {
    setSettings(next);
    // While a date is typed the last day can briefly fall before the first: the page copes
    // (planRange), but only a consistent range is kept.
    if (next.from && next.to && next.to < next.from) return;
    track(() => planningApi.savePlannerSettings(course.id, next)).catch((e) => showToast({ message: errorMessage(e) }));
  };

  const lessons = useMemo(() => lessonsInOrder(course.id, allLessons, units, chapters), [course.id, allLessons, units, chapters]);
  const data = useMemo(() => {
    if (!settings) return null;
    const range = planRange(course, terms, settings, today);
    const src = classSessions(course, events, holidays, range, settings);
    const exams = examDays(course, events, deadlines, holidays, range);
    const lessonIds = new Set(lessons.map((l) => l.id));
    const locked = new Set(settings.locked.filter((id) => lessonIds.has(id)));
    const plans = makePlans({ lessons, sessions: src.sessions, exams, range, locked, moved, keepExamDaysFree: settings.keepExamDaysFree });
    return { range, src, exams, plans };
  }, [settings, course, terms, events, holidays, deadlines, lessons, moved, today]);

  if (!settings || !data) return <p className="text-[13px] text-subtle">Loading…</p>;
  const { range, src, plans } = data;
  const plan = plans.find((p) => p.strategy === chosen) ?? plans[0]!;
  const byId = new Map(lessons.map((l) => [l.id, l]));
  const unitTitle = (l: Lesson) => units.find((u) => u.id === l.unitId)?.title ?? "";
  const locked = new Set(settings.locked);

  const toggleLock = (l: Lesson) => {
    const next = locked.has(l.id) ? settings.locked.filter((x) => x !== l.id) : [...settings.locked, l.id];
    save({ ...settings, locked: next });
  };

  const apply = () => {
    const ws = useWorkspace.getState();
    const before = plan.changes.map((c) => ({ id: c.lessonId, date: c.from }));
    for (const c of plan.changes) ws.updateLesson(c.lessonId, { date: c.to });
    // Lessons placed by hand stay where they were put.
    const prevSettings = settings;
    const nextLocked = [...new Set([...settings.locked, ...[...moved.keys()].filter((id) => plan.changes.some((c) => c.lessonId === id && c.to))])];
    save({ ...settings, locked: nextLocked, strategy: plan.strategy });
    setMoved(new Map());
    setConfirm(false);
    showToast({
      message: `${plan.changes.length} lesson${plan.changes.length === 1 ? "" : "s"} rescheduled.`,
      action: {
        label: "Undo",
        run: () => {
          const w = useWorkspace.getState();
          for (const b of before) w.updateLesson(b.id, { date: b.date });
          save(prevSettings);
        },
      },
    });
  };

  return (
    <div className="space-y-4">
      <SettingsBar course={course} settings={settings} range={range} source={src.source} classes={src.sessions.length} onChange={save} />

      {lessons.length === 0 ? (
        <EmptyState icon={GraduationCap} title="This course has no lessons yet"
          action={<Button size="sm" onClick={() => navigate("courses", { courseId: course.id })}>Open the course</Button>}>
          Add units and lessons in the course's curriculum, then plan them here.
        </EmptyState>
      ) : src.source === "none" ? (
        <EmptyState icon={CalendarPlus} title="No classes to plan into"
          action={<Button size="sm" icon={CalendarPlus} onClick={() => navigate("calendar")}>Open the calendar</Button>}>
          The calendar has no classes for {course.code || course.name} between {formatDay(range.from)} and {formatDay(range.to)}. Add the course's
          weekly classes in the calendar, or choose class days above.
        </EmptyState>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Plans">
            {plans.map((p) => <PlanCard key={p.strategy} plan={p} total={lessons.length} selected={p.strategy === plan.strategy} onSelect={() => setChosen(p.strategy)} />)}
          </div>

          <Notices plan={plan} byId={byId} range={range} />

          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-semibold">{STRATEGIES.find((s) => s.id === plan.strategy)!.label}: class by class</h2>
            {moved.size > 0 && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setMoved(new Map())}>Undo hand moves ({moved.size})</Button>}
            <span className="ml-auto" />
            <Button variant="primary" icon={Check} disabled={plan.changes.length === 0} onClick={() => setConfirm(true)}>
              {plan.changes.length ? `Apply ${plan.changes.length} change${plan.changes.length === 1 ? "" : "s"}` : "No changes"}
            </Button>
          </div>

          <PlanTable
            plan={plan} byId={byId} unitTitle={unitTitle} locked={locked} moved={moved}
            onLock={toggleLock}
            onMove={(lessonId, key) => setMoved((m) => new Map(m).set(lessonId, key))}
            onUnmove={(lessonId) => setMoved((m) => { const n = new Map(m); n.delete(lessonId); return n; })}
          />
        </>
      )}

      {confirm && <ApplyDialog plan={plan} byId={byId} onCancel={() => setConfirm(false)} onApply={apply} />}
    </div>
  );
}

/** A date box that only passes on complete dates: while a date is typed part by part the box
 *  reports an empty value, which must not reset it to the term date mid-typing. */
function DayInput({ value, onCommit, label }: { value: string; onCommit: (v: string) => void; label: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input
      type="date"
      className={inputCls("w-40")}
      value={draft}
      aria-label={label}
      onChange={(e) => {
        setDraft(e.target.value);
        if (isDay(e.target.value) && e.target.value !== value) onCommit(e.target.value);
      }}
      onBlur={() => { if (!isDay(draft)) setDraft(value); }}
    />
  );
}

function SettingsBar({ course, settings, range, source, classes, onChange }: {
  course: Course; settings: PlannerSettings; range: { from: string; to: string }; source: string; classes: number; onChange: (s: PlannerSettings) => void;
}) {
  const [time, setTime] = useState(settings.time ?? "09:00");
  const setDay = (field: "from" | "to", v: string) => onChange({ ...settings, [field]: v });
  const showDays = source !== "calendar";
  return (
    <div className="flex flex-wrap items-end gap-4 rounded-xl border border-line bg-surface px-4 py-3">
      <label className="text-[12px] text-muted">
        <span className="mb-1 block">First day</span>
        <DayInput value={settings.from ?? range.from} onCommit={(v) => setDay("from", v)} label="First day" />
      </label>
      <label className="text-[12px] text-muted">
        <span className="mb-1 block">Last day</span>
        <DayInput value={settings.to ?? range.to} onCommit={(v) => setDay("to", v)} label="Last day" />
      </label>
      {(settings.from || settings.to) && (
        <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => onChange({ ...settings, from: null, to: null })}>Term dates</Button>
      )}
      <div className="pb-1.5">
        <Toggle checked={settings.keepExamDaysFree} onChange={(v) => onChange({ ...settings, keepExamDaysFree: v })} label="Keep exam days free" />
      </div>
      {showDays && (
        <div className="text-[12px] text-muted">
          <span className="mb-1 block">Class days (the calendar has no classes for this course)</span>
          <div className="flex items-center gap-1">
            {WEEKDAYS.map((d, i) => {
              const on = settings.weekdays.includes(i + 1);
              return (
                <button key={d} type="button" aria-pressed={on}
                  onClick={() => onChange({ ...settings, weekdays: on ? settings.weekdays.filter((x) => x !== i + 1) : [...settings.weekdays, i + 1].sort() })}
                  className={clsx("h-8 rounded-lg border px-2.5 text-[12px] font-medium", on ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:bg-hover")}>
                  {d}
                </button>
              );
            })}
            <input type="time" className={inputCls("ml-2 w-28")} value={time} aria-label="Class time"
              onChange={(e) => setTime(e.target.value)}
              onBlur={() => isTime(time) && time !== settings.time && onChange({ ...settings, time })} />
          </div>
        </div>
      )}
      <p className="ml-auto pb-1.5 text-[12px] text-subtle">
        {classes} class{classes === 1 ? "" : "es"} of {course.sessionMinutes} min{source === "calendar" ? " in the calendar" : source === "weekdays" ? " on the chosen days" : ""}
      </p>
    </div>
  );
}

function PlanCard({ plan, total, selected, onSelect }: { plan: Plan; total: number; selected: boolean; onSelect: () => void }) {
  const meta = STRATEGIES.find((s) => s.id === plan.strategy)!;
  const planned = total - plan.overflow.length;
  return (
    <button type="button" role="radio" aria-checked={selected} onClick={onSelect}
      className={clsx("rounded-xl border bg-surface p-4 text-left transition-colors", selected ? "border-accent ring-2 ring-accent/30" : "border-line hover:border-accent/50")}>
      <div className="flex items-center gap-2">
        <span className="text-[14px] font-semibold">{meta.label}</span>
        {selected && <Check size={15} className="text-accent" />}
      </div>
      <p className="mt-0.5 text-[12px] text-subtle">{meta.hint}</p>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[12.5px]">
        <dt className="text-muted">Lessons planned</dt>
        <dd className={clsx("text-right tabular-nums", plan.overflow.length && "font-semibold text-danger")}>{planned} of {total}</dd>
        <dt className="text-muted">Last lesson</dt>
        <dd className="text-right">{plan.lastDay ? formatDay(plan.lastDay) : "—"}</dd>
        <dt className="text-muted">{plan.strategy === "exam-review" ? "Review classes" : plan.strategy === "unit-buffers" ? "Catch-up classes" : "Spare classes"}</dt>
        <dd className="text-right tabular-nums">{plan.strategy === "exam-review" ? plan.reviews : plan.strategy === "unit-buffers" ? plan.buffers : plan.spare}</dd>
        {plan.strategy !== "sequence" && <><dt className="text-muted">Spare at the end</dt><dd className="text-right tabular-nums">{plan.spare}</dd></>}
        <dt className="text-muted">Lessons that move</dt>
        <dd className="text-right tabular-nums">{plan.changes.length}</dd>
      </dl>
    </button>
  );
}

function Notices({ plan, byId, range }: { plan: Plan; byId: Map<string, Lesson>; range: { from: string } }) {
  const names = (ids: string[]) => ids.map((id) => byId.get(id)?.title || "Untitled lesson").join(", ");
  const items: Array<{ tone: "danger" | "warning" | "info"; text: string }> = [];
  if (plan.overflow.length) items.push({ tone: "danger", text: `No class left for ${plan.overflow.length} lesson${plan.overflow.length === 1 ? "" : "s"} (${names(plan.overflow)}). Applying clears their dates; add classes, extend the last day, or merge lessons.` });
  if (plan.replanned.length) items.push({ tone: "info", text: `${plan.replanned.length} lesson${plan.replanned.length === 1 ? " is" : "s are"} dated before ${formatDay(range.from)} but not marked taught (${names(plan.replanned)}); they are planned again. Mark them taught, or lock them, to keep their dates.` });
  if (plan.overLong.length) items.push({ tone: "warning", text: `Longer than their class: ${names(plan.overLong)}.` });
  if (plan.outOfOrder.length) items.push({ tone: "warning", text: `Out of curriculum order because of locked, taught or moved lessons: ${names(plan.outOfOrder)}.` });
  if (plan.onExamDay.length) items.push({ tone: "warning", text: `On an exam day: ${names(plan.onExamDay)}.` });
  if (plan.keptElsewhere.length) items.push({ tone: "info", text: `Kept on a day without a class: ${names(plan.keptElsewhere)}.` });
  if (!items.length) return null;
  return (
    <ul className="space-y-1.5">
      {items.map((n) => (
        <li key={n.text} className={clsx("flex items-start gap-2 rounded-lg border px-3 py-2 text-[12.5px]",
          n.tone === "danger" ? "border-danger/40 bg-danger/5" : n.tone === "warning" ? "border-warning/40 bg-warning/5" : "border-line bg-surface")}>
          <AlertTriangle size={14} className={clsx("mt-0.5 shrink-0", n.tone === "danger" ? "text-danger" : n.tone === "warning" ? "text-warning" : "text-subtle")} />
          <span>{n.text}</span>
        </li>
      ))}
    </ul>
  );
}

const GAP_LABEL = { buffer: "Catch-up class", review: "Review before the exam", spare: "Spare class" } as const;

function PlanTable({ plan, byId, unitTitle, locked, moved, onLock, onMove, onUnmove }: {
  plan: Plan; byId: Map<string, Lesson>; unitTitle: (l: Lesson) => string; locked: Set<string>; moved: Map<string, string>;
  onLock: (l: Lesson) => void; onMove: (lessonId: string, key: string) => void; onUnmove: (lessonId: string) => void;
}) {
  const changes = new Map(plan.changes.map((c) => [c.lessonId, c]));
  const freeRows = plan.rows.filter((r): r is Extract<Row, { kind: "gap" }> => r.kind === "gap");
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface">
      <table className="w-full text-[13px]">
        <thead className="border-b border-line bg-surface-2 text-left text-[11px] uppercase tracking-wider text-subtle">
          <tr>
            <th className="w-44 px-4 py-2 font-semibold">Class</th>
            <th className="px-4 py-2 font-semibold">Lesson</th>
            <th className="w-48 px-4 py-2 font-semibold">Was</th>
            <th className="w-64 px-4 py-2 font-semibold"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {plan.rows.map((r) => {
            const when = (
              <td className="whitespace-nowrap px-4 py-2 tabular-nums">
                {formatDay(r.session.day)} <span className="text-subtle">{r.session.start}</span>
              </td>
            );
            if (r.kind !== "lesson") {
              return (
                <tr key={r.session.key} className="border-b border-line last:border-0 bg-surface-2/60 text-muted">
                  {when}
                  <td className="px-4 py-2 italic" colSpan={3}>
                    {r.kind === "exam" ? <span className="inline-flex items-center gap-1.5"><GraduationCap size={14} /> Exam: {r.title}</span> : GAP_LABEL[r.reason]}
                  </td>
                </tr>
              );
            }
            const l = byId.get(r.lessonId)!;
            const ch = changes.get(l.id);
            const isMoved = moved.has(l.id);
            return (
              <tr key={r.session.key} className="border-b border-line last:border-0">
                {when}
                <td className="px-4 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-fg">{l.title || "Untitled lesson"}</span>
                    {unitTitle(l) && <span className="text-[11.5px] text-subtle">{unitTitle(l)}</span>}
                    {r.keep === "taught" && <Badge tone="success">Taught</Badge>}
                    {r.keep === "locked" && <Badge><Lock size={11} />Locked</Badge>}
                    {r.keep === "moved" && <Badge tone="accent">Moved by you</Badge>}
                    {plan.overLong.includes(l.id) && <Badge tone="warning"><Clock size={11} />{l.durationMinutes} min</Badge>}
                    {plan.outOfOrder.includes(l.id) && <Badge tone="warning">Out of order</Badge>}
                  </div>
                </td>
                <td className="px-4 py-2 text-[12px] text-muted">
                  {ch ? (ch.from ? `${formatDay(lessonDay(l)!)} ${lessonTime(l)}` : "No date") : <span className="text-subtle">Unchanged</span>}
                </td>
                <td className="px-4 py-2">
                  {r.keep !== "taught" && (
                    <div className="flex items-center justify-end gap-1">
                      {isMoved ? (
                        <Button size="sm" variant="ghost" icon={Undo2} onClick={() => onUnmove(l.id)}>Undo move</Button>
                      ) : r.keep !== "locked" && freeRows.length > 0 && (
                        <select className={inputCls("h-8 w-40 text-[12px]")} value="" aria-label={`Move ${l.title || "lesson"} to another class`}
                          onChange={(e) => e.target.value && onMove(l.id, e.target.value)}>
                          <option value="">Move to…</option>
                          {freeRows.map((g) => <option key={g.session.key} value={g.session.key}>{formatDay(g.session.day)} {g.session.start}</option>)}
                        </select>
                      )}
                      {!isMoved && (
                        <IconButton icon={locked.has(l.id) ? LockOpen : Lock}
                          label={locked.has(l.id) ? "Unlock: let the planner move this lesson" : l.date ? "Lock: keep this lesson's current date" : "Lock (needs a date first)"}
                          onClick={() => l.date && onLock(l)} />
                      )}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
          {plan.overflow.map((id) => {
            const l = byId.get(id)!;
            return (
              <tr key={id} className="border-b border-line last:border-0 bg-danger/5">
                <td className="px-4 py-2 text-[12px] font-semibold text-danger">No class left</td>
                <td className="px-4 py-2 font-medium">{l.title || "Untitled lesson"}</td>
                <td className="px-4 py-2 text-[12px] text-muted">{l.date ? `${formatDay(lessonDay(l)!)} ${lessonTime(l)}` : "No date"}</td>
                <td />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ApplyDialog({ plan, byId, onCancel, onApply }: { plan: Plan; byId: Map<string, Lesson>; onCancel: () => void; onApply: () => void }) {
  const cleared = plan.changes.filter((c) => !c.to);
  const show = plan.changes.slice(0, 12);
  return (
    <Dialog title="Apply this plan?" onClose={onCancel} width={560}
      footer={<><Button variant="ghost" onClick={onCancel}>Cancel</Button><Button variant="primary" icon={Check} onClick={onApply}>Apply</Button></>}>
      <p className="text-[13px] text-muted">
        {plan.changes.length - cleared.length} lesson{plan.changes.length - cleared.length === 1 ? " gets" : "s get"} a new date
        {cleared.length ? `, and ${cleared.length} lose${cleared.length === 1 ? "s its date" : " their dates"} (no class left)` : ""}. Nothing else changes, and you can undo it.
      </p>
      <ul className="mt-3 space-y-1 text-[12.5px]">
        {show.map((c) => {
          const l = byId.get(c.lessonId)!;
          return (
            <li key={c.lessonId} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{l.title || "Untitled lesson"}</span>
              <span className="text-subtle">{c.from ? formatDay(lessonDay(l)!) : "no date"}</span>
              <MoveRight size={13} className="text-subtle" />
              <span className={c.to ? "" : "text-danger"}>{c.to ? formatDay(localDay(new Date(c.to))) : "no date"}</span>
            </li>
          );
        })}
        {plan.changes.length > show.length && <li className="text-subtle">…and {plan.changes.length - show.length} more.</li>}
      </ul>
    </Dialog>
  );
}
