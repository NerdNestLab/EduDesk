import clsx from "clsx";
import { Flag, NotebookPen, Palmtree } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useWorkspace } from "@/core/data/store";
import type { Course, Deadline, Holiday } from "@/core/data/types";
import { formatClock } from "@/core/util/format";
import { formatDay, localDay, localTime, minutesOf, timeOf } from "@/core/calendar/dates";
import { itemsOn, type AgendaItem } from "@/core/calendar/agenda";
import { holidayOn } from "@/core/calendar/recurrence";
import { colorFor, drag } from "./meta";

const HOUR_PX = 48;
const PX_PER_MIN = HOUR_PX / 60;
const SNAP = 15;

export interface GridHandlers {
  onOpenItem: (item: AgendaItem) => void;
  onCreate: (date: string, start: string | null) => void;
  onDropLesson: (lessonId: string, date: string, time?: string) => void;
  onMoveOccurrence: (eventId: string, fromDate: string, toDate: string, start: string | null, end: string | null) => void;
  onOpenDeadline: (d: Deadline) => void;
  onOpenDay: (date: string) => void;
}

/** Lay overlapping timed items side by side: each gets a lane and the lane count of its cluster. */
function lanes(items: AgendaItem[]): Map<string, { lane: number; of: number }> {
  const out = new Map<string, { lane: number; of: number }>();
  const sorted = [...items].sort((a, b) => a.start!.localeCompare(b.start!) || b.end!.localeCompare(a.end!));
  let cluster: AgendaItem[] = [];
  let clusterEnd = "";
  let laneEnds: string[] = [];
  const close = () => { for (const i of cluster) out.get(i.key)!.of = laneEnds.length; cluster = []; laneEnds = []; };
  for (const it of sorted) {
    if (cluster.length && it.start! >= clusterEnd) close();
    let lane = laneEnds.findIndex((e) => e <= it.start!);
    if (lane === -1) { lane = laneEnds.length; laneEnds.push(it.end!); } else laneEnds[lane] = it.end!;
    out.set(it.key, { lane, of: 1 });
    cluster.push(it);
    clusterEnd = cluster.length === 1 ? it.end! : (it.end! > clusterEnd ? it.end! : clusterEnd);
  }
  close();
  return out;
}

export function TimeGrid({ days, items, deadlines, holidays, courses, handlers }: {
  days: string[]; items: AgendaItem[]; deadlines: Deadline[]; holidays: Holiday[]; courses: Course[]; handlers: GridHandlers;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  const [dropAt, setDropAt] = useState<{ date: string; minutes: number } | null>(null);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);

  const timed = items.filter((i) => i.start && i.end && i.date === i.endDate);
  const allDay = items.filter((i) => !(i.start && i.end && i.date === i.endDate));
  const firstHour = Math.min(7, ...timed.map((i) => Math.floor(minutesOf(i.start!) / 60)));
  const lastHour = Math.max(21, ...timed.map((i) => Math.ceil(minutesOf(i.end!) / 60)));
  const hours = Array.from({ length: lastHour - firstHour }, (_, i) => firstHour + i);
  const height = hours.length * HOUR_PX;
  const today = localDay(now);

  // Open scrolled to the morning (or the first item).
  useEffect(() => {
    const first = timed.length ? Math.min(...timed.map((i) => minutesOf(i.start!))) : 8 * 60;
    scroller.current?.scrollTo({ top: Math.max(0, (Math.min(first, 8 * 60) - firstHour * 60 - 30) * PX_PER_MIN) });
    // only when the visible range changes
  }, [days[0], days.length]);

  const minutesAt = (e: React.DragEvent | React.MouseEvent, el: HTMLElement) => {
    const y = e.clientY - el.getBoundingClientRect().top;
    return Math.max(0, Math.min(Math.round((y / PX_PER_MIN) / SNAP) * SNAP + firstHour * 60, 24 * 60 - SNAP));
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>, date: string) => {
    e.preventDefault();
    setDropAt(null);
    const item = drag.current();
    drag.end();
    if (!item) return;
    const m = minutesAt(e, e.currentTarget);
    if (item.type === "lesson") {
      // Dropped on a class of the same course: take the class's start time.
      handlers.onDropLesson(item.lessonId, date, timeOf(m));
    } else {
      const startMin = m - item.grabMinutes;
      const len = item.start && item.end ? minutesOf(item.end) - minutesOf(item.start) : 60;
      const s = Math.max(0, Math.round(startMin / SNAP) * SNAP);
      handlers.onMoveOccurrence(item.eventId, item.date, date, timeOf(s), timeOf(Math.min(s + len, 24 * 60 - 1)));
    }
  };

  const cols = `56px repeat(${days.length}, minmax(0, 1fr))`;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-line bg-surface">
      {/* Day headers */}
      <div className="grid border-b border-line" style={{ gridTemplateColumns: cols }}>
        <div />
        {days.map((d) => {
          const isToday = d === today;
          const off = holidayOn(d, holidays);
          return (
            <button key={d} onClick={() => handlers.onOpenDay(d)} className="flex flex-col items-center gap-0.5 border-l border-line py-1.5 hover:bg-hover">
              <span className={clsx("text-[11px] font-medium uppercase tracking-wide", isToday ? "text-accent" : "text-subtle")}>{formatDay(d, { weekday: "short" })}</span>
              <span className={clsx("flex h-7 min-w-7 items-center justify-center rounded-full px-1 text-[15px] font-semibold tabular-nums", isToday ? "bg-accent text-accent-fg" : "text-fg")}>{+d.slice(8)}</span>
              {off && <span className="max-w-full truncate px-1 text-[10.5px] text-spark"><Palmtree size={10} className="mr-0.5 inline" />{off.title}</span>}
            </button>
          );
        })}
      </div>

      {/* All-day row: all-day / multi-day events and deadlines */}
      <div className="grid border-b border-line" style={{ gridTemplateColumns: cols }}>
        <div className="flex items-start justify-end px-1.5 pt-1.5 text-[10px] text-subtle">all day</div>
        {days.map((d) => {
          const list = itemsOn(allDay, d);
          const due = deadlines.filter((x) => localDay(new Date(x.due)) === d);
          return (
            <div
              key={d}
              className="min-h-8 space-y-0.5 border-l border-line p-1"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const item = drag.current();
                drag.end();
                if (item?.type === "lesson") handlers.onDropLesson(item.lessonId, d);
                else if (item?.type === "occurrence") handlers.onMoveOccurrence(item.eventId, item.date, d, item.start, item.end);
              }}
              onDoubleClick={() => handlers.onCreate(d, null)}
            >
              {list.map((i) => {
                const color = colorFor(i.courseId, i.occurrence?.event.kind ?? "class", courses);
                return (
                  <button
                    key={i.key}
                    draggable={!!i.occurrence}
                    onDragStart={(e) => i.occurrence && drag.start(e, { type: "occurrence", eventId: i.occurrence.event.id, date: i.date, start: null, end: null, grabMinutes: 0 })}
                    onDragEnd={() => drag.end()}
                    onClick={() => handlers.onOpenItem(i)}
                    className="block w-full truncate rounded-md px-1.5 py-0.5 text-left text-[11px] font-medium text-fg"
                    style={{ background: `${color}2e`, borderLeft: `3px solid ${color}` }}
                    title={i.title}
                  >
                    {i.title}
                  </button>
                );
              })}
              {due.map((x) => {
                const c = courses.find((k) => k.id === x.courseId);
                return (
                  <button key={x.id} onClick={() => handlers.onOpenDeadline(x)} title={`Deadline: ${x.title}`}
                    className={clsx("flex w-full items-center gap-1 truncate rounded-md border border-dashed px-1.5 py-0.5 text-left text-[11px]", x.done ? "border-line text-subtle line-through" : "border-danger/50 text-fg")}>
                    <Flag size={10} className={x.done ? "text-subtle" : "text-danger"} style={c && !x.done ? { color: c.color } : undefined} />
                    <span className="truncate">{x.title}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Timed grid */}
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid" style={{ gridTemplateColumns: cols, height }}>
          <div className="relative">
            {hours.map((h, i) => i > 0 && (
              <div key={h} className="absolute right-1.5 -translate-y-1/2 text-[10.5px] tabular-nums text-subtle" style={{ top: i * HOUR_PX }}>
                {formatClock(`${String(h).padStart(2, "0")}:00`)}
              </div>
            ))}
          </div>
          {days.map((d) => {
            const dayItems = timed.filter((i) => i.date === d);
            const layout = lanes(dayItems);
            const off = holidayOn(d, holidays);
            return (
              <div
                key={d}
                role="grid"
                aria-label={formatDay(d, { weekday: "long", month: "long", day: "numeric" })}
                className={clsx("relative border-l border-line", d === today && "bg-accent-soft/25")}
                onDragOver={(e) => { e.preventDefault(); setDropAt({ date: d, minutes: minutesAt(e, e.currentTarget) }); }}
                onDragLeave={() => setDropAt(null)}
                onDrop={(e) => onDrop(e, d)}
                onClick={(e) => { if (e.target === e.currentTarget) handlers.onCreate(d, timeOf(Math.floor(minutesAt(e, e.currentTarget) / 30) * 30)); }}
              >
                {off && <div className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(135deg,transparent_0_8px,var(--ed-border)_8px_9px)] opacity-50" />}
                {hours.map((h, i) => i > 0 && <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-line/70" style={{ top: i * HOUR_PX }} />)}
                {dropAt?.date === d && (
                  <div className="pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded bg-accent" style={{ top: (dropAt.minutes - firstHour * 60) * PX_PER_MIN }}>
                    <span className="absolute -top-2.5 left-0 rounded bg-accent px-1 text-[10px] text-accent-fg">{formatClock(timeOf(dropAt.minutes))}</span>
                  </div>
                )}
                {dayItems.map((i) => {
                  const pos = layout.get(i.key)!;
                  const top = (minutesOf(i.start!) - firstHour * 60) * PX_PER_MIN;
                  const h = Math.max((minutesOf(i.end!) - minutesOf(i.start!)) * PX_PER_MIN - 2, 18);
                  const lessonOnly = !i.occurrence;
                  const color = colorFor(i.courseId, i.occurrence?.event.kind ?? "class", courses);
                  const course = courses.find((c) => c.id === i.courseId);
                  return (
                    <button
                      key={i.key}
                      draggable
                      onDragStart={(e) => {
                        const grab = Math.round((e.clientY - e.currentTarget.getBoundingClientRect().top) / PX_PER_MIN);
                        if (i.occurrence) drag.start(e, { type: "occurrence", eventId: i.occurrence.event.id, date: i.date, start: i.start, end: i.end, grabMinutes: grab });
                        else drag.start(e, { type: "lesson", lessonId: i.lesson!.id });
                      }}
                      onDragEnd={() => { drag.end(); setDropAt(null); }}
                      onClick={() => handlers.onOpenItem(i)}
                      className={clsx(
                        "absolute z-[1] overflow-hidden rounded-md px-1.5 py-1 text-left shadow-sm transition-shadow hover:z-[2] hover:shadow-md",
                        lessonOnly ? "border border-dashed bg-surface" : "border-l-[3px]",
                      )}
                      style={{
                        top, height: h,
                        left: `calc(${(pos.lane / pos.of) * 100}% + 2px)`, width: `calc(${100 / pos.of}% - 4px)`,
                        background: lessonOnly ? undefined : `${color}26`, borderColor: color,
                      }}
                      title={`${i.title}${i.start ? ` · ${formatClock(i.start)}–${formatClock(i.end!)}` : ""}${i.location ? ` · ${i.location}` : ""}${i.lesson && i.occurrence ? `\nLesson: ${i.lesson.title}` : ""}`}
                    >
                      <div className="flex items-center gap-1 truncate text-[11.5px] font-semibold leading-tight text-fg">
                        {lessonOnly && <NotebookPen size={11} className="shrink-0" style={{ color }} />}
                        <span className="truncate">{lessonOnly && course ? `${course.code} · ${i.title}` : i.title}</span>
                      </div>
                      {h > 28 && (
                        <div className="truncate text-[10.5px] leading-tight text-muted">
                          {formatClock(i.start!)}{i.location ? ` · ${i.location}` : ""}
                        </div>
                      )}
                      {h > 44 && i.lesson && i.occurrence && (
                        <div className="mt-0.5 flex items-center gap-1 truncate text-[10.5px] font-medium leading-tight" style={{ color }}>
                          <NotebookPen size={10} className="shrink-0" /> <span className="truncate">{i.lesson.title || "Untitled lesson"}</span>
                        </div>
                      )}
                    </button>
                  );
                })}
                {d === today && (
                  <div className="pointer-events-none absolute inset-x-0 z-[3] border-t-2 border-danger" style={{ top: (minutesOf(localTime(now)) - firstHour * 60) * PX_PER_MIN }}>
                    <span className="absolute -left-1 -top-[5px] h-2 w-2 rounded-full bg-danger" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function useDeadlinesIn(from: string, to: string): Deadline[] {
  const deadlines = useWorkspace((s) => s.deadlines);
  return useMemo(() => deadlines.filter((d) => { const day = localDay(new Date(d.due)); return day >= from && day <= to; }), [deadlines, from, to]);
}
