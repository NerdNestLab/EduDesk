import clsx from "clsx";
import {
  CalendarPlus, ChevronLeft, ChevronRight, FileDown, FileUp, Flag, GripVertical, NotebookPen, Palmtree, PanelRightClose, PanelRightOpen,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button, IconButton, inputClass, inputCls, PageHeader } from "@/components/ui";
import { useWorkspace } from "@/core/data/store";
import type { Deadline, ID, Term } from "@/core/data/types";
import { useUI } from "@/core/state/ui";
import { addDays, addMonths, daysBetween, formatDay, isDay, localDay, startOfWeek } from "@/core/calendar/dates";
import { agenda, type AgendaItem } from "@/core/calendar/agenda";
import { DeadlineDialog } from "./DeadlineDialog";
import { EventDialog, type EventDraft } from "./EventDialog";
import { ExportDialog, ImportDialog, useIcsPicker } from "./IcsDialogs";
import { MonthGrid, SemesterView, YearView, monthGridDays } from "./MonthViews";
import { TermsHolidaysDialog } from "./TermsHolidaysDialog";
import { TimeGrid, useDeadlinesIn, type GridHandlers } from "./TimeGrid";
import { applyChange, scheduleLesson, unscheduleLesson } from "./actions";
import { drag, teachingCourses, VIEWS, type CalendarView } from "./meta";

const isView = (v: unknown): v is CalendarView => VIEWS.some((x) => x.id === v);

/** The term shown in semester view: the one containing `date`, else the next, else the last. */
function termFor(terms: Term[], date: string): Term | undefined {
  const sorted = [...terms].sort((a, b) => a.startDate.localeCompare(b.startDate));
  return sorted.find((t) => t.startDate <= date && date <= t.endDate) ?? sorted.find((t) => t.startDate > date) ?? sorted[sorted.length - 1];
}

export function CalendarPage() {
  const params = useUI((s) => s.route.params);
  const navigate = useUI((s) => s.navigate);
  const ws = useWorkspace();
  const [view, setView] = useState<CalendarView>(isView(params?.view) ? params.view : "week");
  const [date, setDate] = useState(isDay(params?.date) ? params.date : localDay());
  const [termId, setTermId] = useState<ID | "">("");
  const [panel, setPanel] = useState(true);
  const [eventDraft, setEventDraft] = useState<EventDraft | null>(null);
  const [deadline, setDeadline] = useState<{ deadline?: Deadline; date?: string } | null>(null);
  const [termsDialog, setTermsDialog] = useState<null | "holidays" | "terms">(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState<{ name: string; text: string } | null>(null);
  const picker = useIcsPicker((name, text) => setImporting({ name, text }));

  // Follow links from elsewhere (Dashboard → Calendar on a given day).
  useEffect(() => {
    if (isView(params?.view)) setView(params.view);
    if (isDay(params?.date)) setDate(params.date);
  }, [params?.view, params?.date]);

  const term = (termId && ws.terms.find((t) => t.id === termId)) || termFor(ws.terms, date);
  const year = ws.years.find((y) => y.startDate <= date && date <= y.endDate);
  const yearStart = year ? `${year.startDate.slice(0, 7)}-01` : `${date.slice(0, 4)}-01-01`;

  const range = useMemo((): [string, string] => {
    switch (view) {
      case "day": return [date, date];
      case "week": { const m = startOfWeek(date); return [m, addDays(m, 6)]; }
      case "month": { const d = monthGridDays(date); return [d[0]!, d[41]!]; }
      case "semester": return term ? [startOfWeek(term.startDate), addDays(term.endDate, 7)] : [startOfWeek(date), addDays(startOfWeek(date), 7 * 16)];
      case "year": return [yearStart, addDays(addMonths(yearStart, 12), -1)];
    }
  }, [view, date, term, yearStart]);

  const items = useMemo(
    () => agenda({ events: ws.events, holidays: ws.holidays, lessons: ws.lessons }, range[0], range[1]),
    [ws.events, ws.holidays, ws.lessons, range],
  );
  const deadlines = useDeadlinesIn(range[0], range[1]);

  const step = (dir: -1 | 1) => {
    if (view === "day") setDate(addDays(date, dir));
    else if (view === "week") setDate(addDays(date, 7 * dir));
    else if (view === "month") setDate(addMonths(date, dir));
    else if (view === "semester") {
      const sorted = [...ws.terms].sort((a, b) => a.startDate.localeCompare(b.startDate));
      const i = term ? sorted.findIndex((t) => t.id === term.id) : -1;
      const next = sorted[i + dir];
      if (next) { setTermId(next.id); setDate(next.startDate); } else setDate(addMonths(date, 4 * dir));
    } else setDate(addMonths(date, 12 * dir));
  };
  const goToday = () => { setDate(localDay()); setTermId(""); };
  const openDay = (d: string) => { setDate(d); setView("day"); };

  const title = (() => {
    switch (view) {
      case "day": return formatDay(date, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
      case "week": {
        const m = startOfWeek(date), s = addDays(m, 6);
        return m.slice(0, 7) === s.slice(0, 7)
          ? `${formatDay(m, { month: "long", day: "numeric" })} – ${+s.slice(8)}, ${s.slice(0, 4)}`
          : `${formatDay(m, { month: "short", day: "numeric" })} – ${formatDay(s, { month: "short", day: "numeric", year: "numeric" })}`;
      }
      case "month": return formatDay(date, { month: "long", year: "numeric" });
      case "semester": return term
        ? `${formatDay(term.startDate, { month: "short", day: "numeric" })} – ${formatDay(term.endDate, { month: "short", day: "numeric", year: "numeric" })}`
        : "Next 16 weeks";
      case "year": return year ? `Academic year ${year.name}` : date.slice(0, 4);
    }
  })();

  const handlers: GridHandlers = {
    onOpenItem: (i: AgendaItem) => {
      if (i.occurrence) setEventDraft({ event: i.occurrence.event, date: i.date });
      else if (i.lesson) navigate("lessons", { lessonId: i.lesson.id });
    },
    onCreate: (d, start) => setEventDraft({ date: d, start, allDay: start === null }),
    onDropLesson: (id, d, time) => scheduleLesson(id, d, time),
    onMoveOccurrence: (eventId, from, to, start, end) => {
      const ev = ws.events.find((e) => e.id === eventId);
      if (!ev) return;
      const same = from === to && start === ev.startTime && end === ev.endTime;
      if (same) return;
      const span = Math.max(0, daysBetween(ev.startDate, ev.endDate));
      const patch = { startDate: to, endDate: addDays(to, span), startTime: start, endTime: end };
      // Moving one class moves just that occurrence; the event dialog offers the series-wide options.
      applyChange(ev, from, "this", patch, ev.rrule ? `Moved the ${formatDay(from)} occurrence. Open it to change the whole series.` : "Event moved.");
    },
    onOpenDeadline: (d) => setDeadline({ deadline: d }),
    onOpenDay: openDay,
  };

  const showPanel = panel && (view === "day" || view === "week" || view === "month");

  return (
    <div className="flex h-full flex-col px-7 py-6">
      <PageHeader
        title="Calendar"
        subtitle="Classes, lessons, deadlines and holidays. Drag a lesson onto a day or a class to schedule it."
        actions={
          <>
            <Button icon={Palmtree} onClick={() => setTermsDialog("holidays")}>Terms & holidays</Button>
            <Button icon={FileUp} onClick={() => void picker.pick()}>Import</Button>
            <Button icon={FileDown} onClick={() => setExporting(true)}>Export</Button>
            <Button icon={Flag} onClick={() => setDeadline({ date: view === "day" ? date : undefined })}>Deadline</Button>
            <Button variant="primary" icon={CalendarPlus} onClick={() => setEventDraft({ date: view === "day" || view === "week" ? date : localDay(), start: "09:00" })}>New event</Button>
          </>
        }
      />
      {picker.element}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-lg border border-line bg-surface-2 p-0.5" role="tablist" aria-label="Calendar view">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              role="tab"
              aria-selected={view === v.id}
              onClick={() => setView(v.id)}
              className={clsx("h-7 rounded-md px-3 text-[13px] font-medium", view === v.id ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg")}
            >
              {v.label}
            </button>
          ))}
        </div>
        <Button size="sm" onClick={goToday}>Today</Button>
        <IconButton icon={ChevronLeft} label="Previous" onClick={() => step(-1)} />
        <IconButton icon={ChevronRight} label="Next" onClick={() => step(1)} />
        <h2 className="ml-1 text-[15px] font-semibold text-fg">{title}</h2>
        {view === "semester" && ws.terms.length > 0 && (
          <select className={inputCls("ml-2 w-auto")} aria-label="Term" value={term?.id ?? ""} onChange={(e) => { setTermId(e.target.value); const t = ws.terms.find((x) => x.id === e.target.value); if (t) setDate(t.startDate); }}>
            {[...ws.terms].sort((a, b) => a.startDate.localeCompare(b.startDate)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        {view === "semester" && ws.terms.length === 0 && (
          <Button size="sm" variant="ghost" onClick={() => setTermsDialog("terms")}>Add your terms</Button>
        )}
        {(view === "day" || view === "week" || view === "month") && (
          <IconButton className="ml-auto" icon={panel ? PanelRightClose : PanelRightOpen} label={panel ? "Hide lessons" : "Show lessons to schedule"} onClick={() => setPanel(!panel)} />
        )}
      </div>

      <div className="flex min-h-0 flex-1 gap-3">
        {(view === "day" || view === "week") && (
          <TimeGrid
            days={view === "day" ? [date] : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(date), i))}
            items={items}
            deadlines={deadlines}
            holidays={ws.holidays}
            courses={ws.courses}
            handlers={handlers}
          />
        )}
        {view === "month" && <MonthGrid date={date} items={items} deadlines={deadlines} holidays={ws.holidays} courses={ws.courses} handlers={handlers} />}
        {view === "semester" && (
          <SemesterView
            term={term ?? { name: "Next 16 weeks", startDate: startOfWeek(date), endDate: addDays(startOfWeek(date), 7 * 16 - 1) }}
            items={items} deadlines={deadlines} holidays={ws.holidays} courses={ws.courses} onOpenDay={openDay}
          />
        )}
        {view === "year" && (
          <YearView startMonth={yearStart} items={items} deadlines={deadlines} holidays={ws.holidays} onOpenDay={openDay}
            onOpenMonth={(d) => { setDate(d); setView("month"); }} />
        )}
        {showPanel && <LessonsPanel date={date} />}
      </div>

      {eventDraft && <EventDialog key={`${eventDraft.event?.id ?? "new"}${eventDraft.date}`} draft={eventDraft} onClose={() => setEventDraft(null)} />}
      {deadline && <DeadlineDialog deadline={deadline.deadline} date={deadline.date} onClose={() => setDeadline(null)} />}
      {termsDialog && <TermsHolidaysDialog initialTab={termsDialog} onClose={() => setTermsDialog(null)} />}
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
      {importing && <ImportDialog fileName={importing.name} text={importing.text} onClose={() => setImporting(null)} />}
    </div>
  );
}

/** Lessons without a date, ready to drag onto the calendar. Dropping a scheduled lesson here unschedules it. */
function LessonsPanel({ date }: { date: string }) {
  const lessons = useWorkspace((s) => s.lessons);
  const courses = useWorkspace((s) => s.courses);
  const units = useWorkspace((s) => s.units);
  const navigate = useUI((s) => s.navigate);
  const teaching = teachingCourses(courses);
  const [courseId, setCourseId] = useState<ID | "">("");
  const [over, setOver] = useState(false);
  const open = lessons.filter((l) => !l.date && teaching.some((c) => c.id === l.courseId) && (!courseId || l.courseId === courseId));
  const unitTitle = (id: ID | null) => (id ? units.find((u) => u.id === id)?.title : undefined);

  return (
    <aside
      className={clsx("flex w-64 shrink-0 flex-col overflow-hidden rounded-xl border bg-surface", over ? "border-accent ring-2 ring-accent/25" : "border-line")}
      onDragOver={(e) => { if (drag.current()?.type === "lesson") { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const item = drag.current();
        drag.end();
        if (item?.type === "lesson") unscheduleLesson(item.lessonId);
      }}
    >
      <div className="border-b border-line p-3">
        <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-fg"><NotebookPen size={14} className="text-accent" /> Lessons to schedule</div>
        <select className={inputClass} aria-label="Course" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
          <option value="">All courses</option>
          {teaching.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
        </select>
      </div>
      <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {open.length === 0 && (
          <li className="px-2 py-6 text-center text-xs text-muted">
            Every lesson has a date. Drop a lesson here to take it off the calendar.
          </li>
        )}
        {open.map((l) => {
          const c = courses.find((x) => x.id === l.courseId);
          return (
            <li
              key={l.id}
              draggable
              onDragStart={(e) => drag.start(e, { type: "lesson", lessonId: l.id })}
              onDragEnd={() => drag.end()}
              className="group flex cursor-grab items-start gap-1.5 rounded-lg border border-line bg-surface-2/60 px-2 py-1.5 hover:border-line-strong active:cursor-grabbing"
            >
              <GripVertical size={13} className="mt-0.5 shrink-0 text-subtle" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium text-fg">{l.title || "Untitled lesson"}</div>
                <div className="flex items-center gap-1 truncate text-[11px] text-muted">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: c?.color }} />
                  {c?.code}{unitTitle(l.unitId) ? ` · ${unitTitle(l.unitId)}` : ""} · {l.durationMinutes} min
                </div>
              </div>
              <button
                className="hidden shrink-0 rounded px-1 text-[11px] text-accent hover:bg-accent-soft group-hover:block"
                onClick={() => scheduleLesson(l.id, date)}
                title={`Schedule on ${formatDay(date)}`}
              >
                {formatDay(date, { month: "short", day: "numeric" })}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-line px-3 py-2 text-[11px] text-subtle">
        Drop on a class to teach it in that class. <button className="text-accent hover:underline" onClick={() => navigate("lessons")}>All lessons</button>
      </div>
    </aside>
  );
}


