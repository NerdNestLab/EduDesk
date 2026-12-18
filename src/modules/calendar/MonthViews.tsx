import clsx from "clsx";
import { Flag, NotebookPen } from "lucide-react";
import { useMemo } from "react";
import type { Course, Deadline, Holiday, Term } from "@/core/data/types";
import { formatClock } from "@/core/util/format";
import { addDays, daysBetween, daysInMonth, formatDay, localDay, startOfWeek, ymd } from "@/core/calendar/dates";
import { itemsOn, type AgendaItem } from "@/core/calendar/agenda";
import { holidayOn } from "@/core/calendar/recurrence";
import { colorFor, drag } from "./meta";
import type { GridHandlers } from "./TimeGrid";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dueDay = (d: Deadline) => localDay(new Date(d.due));

/** The 6×7 grid of days shown for the month containing `date`. */
export function monthGridDays(date: string): string[] {
  const first = `${date.slice(0, 8)}01`;
  const start = startOfWeek(first);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

export function MonthGrid({ date, items, deadlines, holidays, courses, handlers }: {
  date: string; items: AgendaItem[]; deadlines: Deadline[]; holidays: Holiday[]; courses: Course[]; handlers: GridHandlers;
}) {
  const days = monthGridDays(date);
  const month = date.slice(0, 7);
  const today = localDay();
  const MAX = 4;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface">
      <div className="grid grid-cols-7 border-b border-line">
        {WEEKDAYS.map((d) => <div key={d} className="py-1.5 text-center text-[11px] font-medium uppercase tracking-wide text-subtle">{d}</div>)}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
        {days.map((d) => {
          const inMonth = d.startsWith(month);
          const list = itemsOn(items, d);
          const due = deadlines.filter((x) => dueDay(x) === d);
          const off = holidayOn(d, holidays);
          const shown = list.slice(0, Math.max(0, MAX - due.length));
          const more = list.length - shown.length;
          return (
            <div
              key={d}
              className={clsx("relative flex min-h-0 flex-col gap-0.5 overflow-hidden border-b border-l border-line p-1", !inMonth && "bg-surface-2/50", d === today && "bg-accent-soft/30")}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const item = drag.current();
                drag.end();
                if (item?.type === "lesson") handlers.onDropLesson(item.lessonId, d);
                else if (item?.type === "occurrence") handlers.onMoveOccurrence(item.eventId, item.date, d, item.start, item.end);
              }}
              onDoubleClick={(e) => { if (e.target === e.currentTarget) handlers.onCreate(d, "09:00"); }}
            >
              {off && <div className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(135deg,transparent_0_8px,var(--ed-border)_8px_9px)] opacity-40" />}
              <div className="relative flex items-center gap-1">
                <button
                  onClick={() => handlers.onOpenDay(d)}
                  className={clsx("flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[12px] font-semibold tabular-nums hover:bg-hover",
                    d === today ? "bg-accent text-accent-fg hover:bg-accent" : inMonth ? "text-fg" : "text-subtle")}
                  aria-label={`Open ${formatDay(d, { weekday: "long", month: "long", day: "numeric" })}`}
                >
                  {+d.slice(8)}
                </button>
                {off && <span className="truncate text-[10.5px] text-spark">{off.title}</span>}
              </div>
              {due.map((x) => (
                <button key={x.id} onClick={() => handlers.onOpenDeadline(x)} title={`Deadline: ${x.title}`}
                  className={clsx("relative flex items-center gap-1 truncate rounded px-1 text-left text-[11px]", x.done ? "text-subtle line-through" : "text-fg")}>
                  <Flag size={10} className={clsx("shrink-0", x.done ? "text-subtle" : "text-danger")} /> <span className="truncate">{x.title}</span>
                </button>
              ))}
              {shown.map((i) => {
                const color = colorFor(i.courseId, i.occurrence?.event.kind ?? "class", courses);
                const course = courses.find((c) => c.id === i.courseId);
                const multi = i.date !== i.endDate || !i.start;
                return (
                  <button
                    key={i.key}
                    draggable
                    onDragStart={(e) => {
                      if (i.occurrence) drag.start(e, { type: "occurrence", eventId: i.occurrence.event.id, date: i.date, start: i.start, end: i.end, grabMinutes: 0 });
                      else drag.start(e, { type: "lesson", lessonId: i.lesson!.id });
                    }}
                    onDragEnd={() => drag.end()}
                    onClick={() => handlers.onOpenItem(i)}
                    className="relative flex items-center gap-1 truncate rounded px-1 text-left text-[11px] text-fg hover:bg-hover"
                    style={multi ? { background: `${color}2e` } : undefined}
                    title={`${i.title}${i.start ? ` · ${formatClock(i.start)}` : ""}${i.lesson && i.occurrence ? ` · ${i.lesson.title}` : ""}`}
                  >
                    {!multi && (i.occurrence ? <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: color }} /> : <NotebookPen size={10} className="shrink-0" style={{ color }} />)}
                    {i.start && !multi && <span className="shrink-0 tabular-nums text-muted">{formatClock(i.start).replace(/:00(?=\D|$)/, "")}</span>}
                    <span className="truncate">{!i.occurrence && course ? `${course.code} · ${i.title}` : i.title}</span>
                    {i.lesson && i.occurrence && <NotebookPen size={10} className="ml-auto shrink-0 text-muted" />}
                  </button>
                );
              })}
              {more > 0 && (
                <button onClick={() => handlers.onOpenDay(d)} className="relative px-1 text-left text-[11px] font-medium text-muted hover:text-fg">+{more} more</button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** One row per week of a term: week number, then a cell per day with its teaching load and deadlines. */
export function SemesterView({ term, items, deadlines, holidays, courses, onOpenDay }: {
  term: Pick<Term, "name" | "startDate" | "endDate">; items: AgendaItem[]; deadlines: Deadline[]; holidays: Holiday[]; courses: Course[];
  onOpenDay: (d: string) => void;
}) {
  const first = startOfWeek(term.startDate);
  const weeks = Math.ceil((daysBetween(first, term.endDate) + 1) / 7);
  const today = localDay();
  let teachingWeek = 0;
  return (
    <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-line bg-surface">
      <table className="w-full table-fixed border-collapse text-[12px]">
        <thead className="sticky top-0 z-[1] bg-surface">
          <tr className="border-b border-line">
            <th className="w-24 py-1.5 pl-3 text-left text-[11px] font-medium text-subtle">Week</th>
            {WEEKDAYS.map((d) => <th key={d} className="py-1.5 text-[11px] font-medium uppercase tracking-wide text-subtle">{d}</th>)}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: weeks }, (_, w) => {
            const monday = addDays(first, w * 7);
            const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
            const weekdaysOff = days.slice(0, 5).filter((d) => holidayOn(d, holidays)).length;
            const isBreak = weekdaysOff === 5;
            if (!isBreak) teachingWeek += 1;
            return (
              <tr key={monday} className={clsx("border-b border-line/70", days.includes(today) && "bg-accent-soft/30")}>
                <td className="py-1 pl-3 align-top">
                  <div className="font-semibold text-fg">{isBreak ? "Break" : `Week ${teachingWeek}`}</div>
                  <div className="text-[10.5px] text-subtle">{formatDay(monday, { month: "short", day: "numeric" })}</div>
                </td>
                {days.map((d) => {
                  const inTerm = d >= term.startDate && d <= term.endDate;
                  const list = itemsOn(items, d);
                  const off = holidayOn(d, holidays);
                  const due = deadlines.filter((x) => dueDay(x) === d);
                  const byCourse = new Map<string, number>();
                  for (const i of list) {
                    if (!i.start) continue;
                    const color = colorFor(i.courseId, i.occurrence?.event.kind ?? "class", courses);
                    byCourse.set(color, (byCourse.get(color) ?? 0) + 1);
                  }
                  return (
                    <td key={d} className="p-0.5 align-top">
                      <button
                        onClick={() => onOpenDay(d)}
                        className={clsx("relative flex h-14 w-full flex-col items-start gap-0.5 overflow-hidden rounded-md px-1.5 py-1 text-left hover:bg-hover", !inTerm && "opacity-40", d === today && "ring-1 ring-accent")}
                        title={[off?.title, ...list.map((i) => `${i.start ? formatClock(i.start) + " " : ""}${i.title}`), ...due.map((x) => `Deadline: ${x.title}`)].filter(Boolean).join("\n") || undefined}
                      >
                        {off && <span className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(135deg,transparent_0_6px,var(--ed-border)_6px_7px)] opacity-60" />}
                        <span className="relative text-[11px] tabular-nums text-muted">{+d.slice(8)}</span>
                        {off ? (
                          <span className="relative truncate text-[10.5px] text-spark">{off.title}</span>
                        ) : (
                          <span className="relative flex flex-wrap gap-0.5">
                            {[...byCourse.entries()].flatMap(([color, n]) => Array.from({ length: n }, (_, k) => <span key={`${color}${k}`} className="h-1.5 w-3 rounded-full" style={{ background: color }} />))}
                          </span>
                        )}
                        {due.length > 0 && <span className="relative flex items-center gap-0.5 truncate text-[10.5px] text-danger"><Flag size={9} /> {due.length === 1 ? due[0]!.title : `${due.length} deadlines`}</span>}
                      </button>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Twelve small months from `startMonth` (YYYY-MM-01). Days with classes get a dot; holidays are shaded. */
export function YearView({ startMonth, items, deadlines, holidays, onOpenDay, onOpenMonth }: {
  startMonth: string; items: AgendaItem[]; deadlines: Deadline[]; holidays: Holiday[]; onOpenDay: (d: string) => void; onOpenMonth: (d: string) => void;
}) {
  const busy = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) if (i.start) m.set(i.date, (m.get(i.date) ?? 0) + 1);
    return m;
  }, [items]);
  const dueDays = useMemo(() => new Set(deadlines.filter((d) => !d.done).map(dueDay)), [deadlines]);
  const today = localDay();
  const y0 = +startMonth.slice(0, 4), m0 = +startMonth.slice(5, 7);
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 12 }, (_, k) => {
          const year = y0 + Math.floor((m0 - 1 + k) / 12), month = ((m0 - 1 + k) % 12) + 1;
          const first = ymd(year, month, 1);
          const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
          const n = daysInMonth(year, month);
          return (
            <div key={first} className="rounded-xl border border-line bg-surface p-2.5">
              <button onClick={() => onOpenMonth(first)} className="mb-1.5 text-[13px] font-semibold text-fg hover:text-accent">
                {formatDay(first, { month: "long", year: "numeric" })}
              </button>
              <div className="grid grid-cols-7 gap-y-0.5 text-center text-[10.5px]">
                {WEEKDAYS.map((d) => <div key={d} className="text-subtle">{d[0]}</div>)}
                {Array.from({ length: lead }, (_, i) => <div key={`l${i}`} />)}
                {Array.from({ length: n }, (_, i) => {
                  const d = ymd(year, month, i + 1);
                  const off = holidayOn(d, holidays);
                  const count = busy.get(d) ?? 0;
                  return (
                    <button
                      key={d}
                      onClick={() => onOpenDay(d)}
                      title={[off?.title, count ? `${count} scheduled` : "", dueDays.has(d) ? "Deadline" : ""].filter(Boolean).join(" · ") || undefined}
                      className={clsx(
                        "relative mx-auto flex h-6 w-6 flex-col items-center justify-center rounded-full tabular-nums hover:bg-hover",
                        d === today ? "bg-accent font-semibold text-accent-fg hover:bg-accent" : off ? "bg-spark/15 text-spark" : "text-fg",
                        dueDays.has(d) && d !== today && "ring-1 ring-danger/70",
                      )}
                    >
                      {i + 1}
                      {count > 0 && d !== today && <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-accent" />}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-accent" /> Classes or lessons</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-spark/15" /> Holiday or break</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded-full ring-1 ring-danger/70" /> Open deadline</span>
      </div>
    </div>
  );
}
