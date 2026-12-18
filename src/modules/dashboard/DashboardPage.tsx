import clsx from "clsx";
import { ChevronLeft, ChevronRight, EyeOff, LayoutGrid, Maximize2, Plus, RotateCcw, Check } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Button, IconButton, PageHeader } from "@/components/ui";
import { useWorkspace } from "@/core/data/store";
import { DEFAULT_WIDGETS, useUI, type WidgetId, type WidgetLayout } from "@/core/state/ui";
import { localDay } from "@/core/calendar/dates";
import { agenda, isTeaching } from "@/core/calendar/agenda";
import { NewCourseDialog } from "@/modules/courses/NewCourseDialog";
import {
  CoverageWidget, DeadlinesWidget, GradingWidget, PrepWidget, QuickActionsWidget, RecentWidget, TodayWidget, WeekWidget,
} from "./widgets";

const WIDGET_LABELS: Record<WidgetId, string> = {
  today: "Today's classes",
  week: "This week",
  deadlines: "Upcoming deadlines",
  prep: "Preparation progress",
  grading: "Grading",
  recent: "Recent documents",
  coverage: "Curriculum coverage",
  "quick-actions": "Quick actions",
};

const SPAN_CLASS: Record<WidgetLayout["span"], string> = {
  1: "col-span-1",
  2: "lg:col-span-2",
  3: "lg:col-span-2 xl:col-span-3",
};

export function DashboardPage() {
  const widgets = useUI((s) => s.widgets);
  const setWidgets = useUI((s) => s.setWidgets);
  const [customizing, setCustomizing] = useState(false);
  const [newCourse, setNewCourse] = useState(false);
  const events = useWorkspace((s) => s.events);
  const holidays = useWorkspace((s) => s.holidays);
  const lessons = useWorkspace((s) => s.lessons);
  const deadlines = useWorkspace((s) => s.deadlines);

  const teacherName = useUI((s) => s.teacherName);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const today = localDay();
  const classesToday = useMemo(
    () => agenda({ events, holidays, lessons }, today, today).filter((i) => (i.occurrence ? isTeaching(i.occurrence.event.kind) : true)).length,
    [events, holidays, lessons, today],
  );
  const drafts = lessons.filter((l) => l.status === "draft" && l.date).length;
  const open = deadlines.filter((d) => !d.done).length;

  const render = (id: WidgetId): ReactNode => {
    switch (id) {
      case "today": return <TodayWidget />;
      case "week": return <WeekWidget />;
      case "deadlines": return <DeadlinesWidget />;
      case "prep": return <PrepWidget />;
      case "grading": return <GradingWidget />;
      case "recent": return <RecentWidget />;
      case "coverage": return <CoverageWidget />;
      case "quick-actions": return <QuickActionsWidget onNewCourse={() => setNewCourse(true)} />;
    }
  };

  const visible = widgets.filter((w) => w.visible);
  const hidden = widgets.filter((w) => !w.visible);

  const move = (id: WidgetId, dir: -1 | 1) => {
    const vis = visible.map((w) => w.id);
    const i = vis.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= vis.length) return;
    [vis[i], vis[j]] = [vis[j]!, vis[i]!];
    const byId = new Map(widgets.map((w) => [w.id, w]));
    setWidgets([...vis.map((v) => byId.get(v)!), ...hidden]);
  };
  const patch = (id: WidgetId, p: Partial<WidgetLayout>) => setWidgets(widgets.map((w) => (w.id === id ? { ...w, ...p } : w)));

  return (
    <div className="mx-auto max-w-[1500px] px-7 py-6">
      <PageHeader
        eyebrow={new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
        title={teacherName ? `${greeting}, ${teacherName}` : greeting}
        subtitle={`${classesToday} class${classesToday === 1 ? "" : "es"} today · ${drafts} scheduled lesson${drafts === 1 ? "" : "s"} still in draft · ${open} open deadlines`}
        actions={
          customizing ? (
            <>
              <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setWidgets(DEFAULT_WIDGETS)}>Reset layout</Button>
              <Button size="sm" variant="primary" icon={Check} onClick={() => setCustomizing(false)}>Done</Button>
            </>
          ) : (
            <Button size="sm" icon={LayoutGrid} onClick={() => setCustomizing(true)}>Customize</Button>
          )
        }
      />

      {customizing && (
        <div className="ed-fade-in mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-accent/50 bg-accent-soft/50 px-4 py-3 text-[13px]">
          <span className="text-muted">Move, resize or hide widgets. Add:</span>
          {hidden.length === 0 && <span className="text-subtle">all widgets are shown</span>}
          {hidden.map((w) => (
            <Button key={w.id} size="sm" icon={Plus} onClick={() => patch(w.id, { visible: true })}>{WIDGET_LABELS[w.id]}</Button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {visible.map((w, i) => (
          <div key={w.id} className={clsx("relative min-w-0", SPAN_CLASS[w.span], customizing && "rounded-xl ring-2 ring-accent/40 ring-offset-2 ring-offset-app")}>
            {customizing && (
              <div className="absolute right-2 top-2 z-10 flex items-center gap-0.5 rounded-lg border border-line-strong bg-surface-2 p-0.5 shadow-pop">
                <IconButton icon={ChevronLeft} label="Move earlier" disabled={i === 0} onClick={() => move(w.id, -1)} />
                <IconButton icon={ChevronRight} label="Move later" disabled={i === visible.length - 1} onClick={() => move(w.id, 1)} />
                <IconButton icon={Maximize2} label={`Width: ${w.span} column${w.span > 1 ? "s" : ""} (click to change)`} onClick={() => patch(w.id, { span: ((w.span % 3) + 1) as 1 | 2 | 3 })} />
                <IconButton icon={EyeOff} label="Hide widget" onClick={() => patch(w.id, { visible: false })} />
              </div>
            )}
            <div className={clsx("h-full", customizing && "pointer-events-none select-none")}>{render(w.id)}</div>
          </div>
        ))}
      </div>
      {newCourse && <NewCourseDialog onClose={() => setNewCourse(false)} />}
    </div>
  );
}
