import clsx from "clsx";
import { Repeat, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Field, Toggle, inputClass, textareaClass } from "@/components/ui";
import { newId } from "@/core/data/ids";
import { useWorkspace } from "@/core/data/store";
import type { CalendarEvent, EventKind, ID } from "@/core/data/types";
import { addDays, addMonths, daysBetween, formatDay, isDay, isTime, minutesOf, timeOf, weekdayOf } from "@/core/calendar/dates";
import { describeRule, formatRule, parseRule, sameRule, type Rule } from "@/core/calendar/recurrence";
import type { EventPatch, Scope } from "@/core/calendar/series";
import { applyChange, removeEvent, seriesOf } from "./actions";
import { EVENT_KIND, EVENT_KINDS, teachingCourses } from "./meta";

type RepeatMode = "none" | "daily" | "weekly" | "monthly-day" | "monthly-nth" | "yearly" | "custom";
type EndMode = "never" | "until" | "count";
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export interface EventDraft {
  /** The event being edited (series, single or moved occurrence); absent for a new one. */
  event?: CalendarEvent;
  /** Date of the occurrence that was opened. */
  date: string;
  start?: string | null;
  end?: string | null;
  courseId?: ID | null;
  allDay?: boolean;
}

function readRepeat(rrule: string | null, startDate: string): { mode: RepeatMode; rule: Rule | null } {
  if (!rrule) return { mode: "none", rule: null };
  const { rule, unsupported } = parseRule(rrule);
  if (!rule || unsupported.length) return { mode: "custom", rule };
  if (rule.freq === "DAILY") return { mode: "daily", rule };
  if (rule.freq === "WEEKLY") return { mode: "weekly", rule };
  if (rule.freq === "YEARLY") return { mode: "yearly", rule };
  if (rule.byDay?.length === 1 && rule.byDay[0]!.nth && !rule.byMonthDay) return { mode: "monthly-nth", rule };
  if (!rule.byDay?.length && (!rule.byMonthDay || (rule.byMonthDay.length === 1 && rule.byMonthDay[0] === +startDate.slice(8)))) return { mode: "monthly-day", rule };
  return { mode: "custom", rule };
}

const nthOf = (day: string) => {
  const n = Math.ceil(+day.slice(8) / 7);
  return n >= 5 ? -1 : n;
};

export function EventDialog({ draft, onClose }: { draft: EventDraft; onClose: () => void }) {
  const courses = useWorkspace((s) => s.courses);
  const terms = useWorkspace((s) => s.terms);
  const saveEvents = useWorkspace((s) => s.saveEvents);
  const ev = draft.event;
  const series = ev ? seriesOf(ev) : undefined;
  const isOccurrence = !!ev && (!!ev.rrule || !!ev.seriesId);
  const isException = !!ev?.seriesId;

  // The form shows the occurrence that was opened (its date and times).
  const span = ev ? daysBetween(ev.startDate, ev.endDate) : 0;
  const occDate = ev ? (ev.rrule ? draft.date : ev.startDate) : draft.date;
  const [title, setTitle] = useState(ev?.title ?? "");
  const [courseId, setCourseId] = useState<ID | "">(ev ? ev.courseId ?? "" : draft.courseId ?? "");
  const [kind, setKind] = useState<EventKind>(ev?.kind ?? (draft.courseId ? "class" : "other"));
  const [allDay, setAllDay] = useState(ev ? ev.startTime === null : !!draft.allDay);
  const [date, setDate] = useState(occDate);
  const [endDate, setEndDate] = useState(addDays(occDate, span));
  const course = courses.find((c) => c.id === courseId);
  const defaultLen = course?.sessionMinutes ?? 60;
  const [start, setStart] = useState(ev?.startTime ?? draft.start ?? "09:00");
  const [end, setEnd] = useState(ev?.endTime ?? draft.end ?? timeOf(minutesOf(draft.start ?? "09:00") + defaultLen));
  const [location, setLocation] = useState(ev?.location ?? "");
  const [notes, setNotes] = useState(ev?.notes ?? "");
  const [skipHolidays, setSkipHolidays] = useState(series?.skipHolidays ?? true);

  const initial = readRepeat(series?.rrule ?? null, series?.startDate ?? occDate);
  const [mode, setMode] = useState<RepeatMode>(initial.mode);
  const [interval, setInterval] = useState(initial.rule?.interval ?? 1);
  const [weekdays, setWeekdays] = useState<number[]>(
    initial.rule?.byDay?.length && initial.mode === "weekly" ? initial.rule.byDay.map((d) => d.weekday) : [weekdayOf(occDate)],
  );
  const termOf = course?.termId ? terms.find((t) => t.id === course.termId) : terms.find((t) => t.startDate <= occDate && occDate <= t.endDate);
  const [endMode, setEndMode] = useState<EndMode>(initial.rule?.count ? "count" : initial.rule?.until || initial.mode === "none" ? "until" : "never");
  const [until, setUntil] = useState(initial.rule?.until ?? termOf?.endDate ?? addMonths(occDate, 4));
  const [count, setCount] = useState(initial.rule?.count ?? 10);
  const [scopeFor, setScopeFor] = useState<null | "save" | "delete">(null);

  const rrule = useMemo((): string | null => {
    const endPart = endMode === "count" ? { count: Math.max(1, count) } : endMode === "until" ? { until } : {};
    const n = Math.max(1, interval);
    switch (mode) {
      case "none": return null;
      case "custom": return series?.rrule ?? null;
      case "daily": return formatRule({ freq: "DAILY", interval: n, ...endPart });
      case "weekly": return formatRule({ freq: "WEEKLY", interval: n, byDay: [...new Set(weekdays)].sort().map((weekday) => ({ weekday })), ...endPart });
      case "monthly-day": return formatRule({ freq: "MONTHLY", interval: n, ...endPart });
      case "monthly-nth": return formatRule({ freq: "MONTHLY", interval: n, byDay: [{ weekday: weekdayOf(date), nth: nthOf(date) }], ...endPart });
      case "yearly": return formatRule({ freq: "YEARLY", interval: n, ...endPart });
    }
  }, [mode, interval, weekdays, endMode, until, count, date, series?.rrule]);

  const timesOk = allDay || (isTime(start) && isTime(end) && (endDate > date || end > start));
  const datesOk = isDay(date) && isDay(endDate) && endDate >= date && (mode === "none" || endMode !== "until" || (isDay(until) && until >= date));
  const valid = timesOk && datesOk && (mode !== "weekly" || weekdays.length > 0);
  const effectiveTitle = title.trim() || (course ? `${course.code} · ${EVENT_KIND[kind].label}` : EVENT_KIND[kind].label);

  const fields = (): EventPatch => ({
    title: effectiveTitle, kind, courseId: courseId || null, location: location.trim(), notes,
    startDate: date, endDate, startTime: allDay ? null : start, endTime: allDay ? null : end,
  });
  const ruleChanged = !sameRule(series?.rrule ?? null, rrule, series?.startDate ?? date) || (series?.skipHolidays ?? true) !== skipHolidays;

  const save = (scope?: Scope) => {
    if (!valid) return;
    if (!ev) {
      const created: CalendarEvent = {
        id: newId("ev"), title: effectiveTitle, kind, courseId: courseId || null, location: location.trim(), notes,
        startDate: date, endDate, startTime: allDay ? null : start, endTime: allDay ? null : end,
        rrule, exdates: [], skipHolidays, seriesId: null, recurrenceDate: null, icsUid: null, updatedAt: "",
      };
      saveEvents([created]);
      onClose();
      return;
    }
    if (isException) {
      // A moved occurrence: the change applies to this date only.
      applyChange(ev, ev.startDate, "this", fields());
      onClose();
      return;
    }
    if (!ev.rrule) {
      applyChange(ev, ev.startDate, "all", { ...fields(), rrule, skipHolidays });
      onClose();
      return;
    }
    if (!scope) { setScopeFor("save"); return; }
    const patch: EventPatch = scope === "this" ? fields() : { ...fields(), rrule, skipHolidays };
    applyChange(ev, draft.date, scope, patch);
    onClose();
  };

  const remove = (scope?: Scope) => {
    if (!ev) return;
    if (isOccurrence && !isException && !scope) { setScopeFor("delete"); return; }
    void removeEvent(ev, draft.date, scope ?? "all");
    onClose();
  };

  const scopeQuestion = scopeFor && (
    <div className="mb-4 rounded-xl border border-accent/40 bg-accent-soft/50 p-3">
      <p className="mb-2 text-[13px] font-medium text-fg">
        {scopeFor === "save" ? "Save changes to" : "Remove"} which occurrences of this repeating event?
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={scopeFor === "delete" ? "danger" : "secondary"} disabled={scopeFor === "save" && ruleChanged} onClick={() => (scopeFor === "save" ? save("this") : remove("this"))}>
          Only {formatDay(draft.date)}
        </Button>
        <Button size="sm" variant={scopeFor === "delete" ? "danger" : "secondary"} onClick={() => (scopeFor === "save" ? save("following") : remove("following"))}>
          This and following
        </Button>
        <Button size="sm" variant={scopeFor === "delete" ? "danger" : "primary"} onClick={() => (scopeFor === "save" ? save("all") : remove("all"))}>
          All occurrences
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setScopeFor(null)}>Back</Button>
      </div>
      {scopeFor === "save" && ruleChanged && <p className="mt-2 text-[11px] text-muted">The repeat settings changed, so they apply to a range of occurrences, not a single date.</p>}
    </div>
  );

  return (
    <Dialog
      title={ev ? (isException ? "Edit moved occurrence" : "Edit event") : "New event"}
      onClose={onClose}
      width={600}
      footer={
        <>
          {ev && <Button variant="danger" icon={Trash2} className="mr-auto" onClick={() => remove()}>Delete…</Button>}
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} onClick={() => save()}>{ev ? "Save" : "Create event"}</Button>
        </>
      }
    >
      {scopeQuestion}
      <form className="grid grid-cols-6 gap-x-3 gap-y-3.5" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <div className="col-span-6">
          <Field label="Title">
            <input autoFocus className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={effectiveTitle} />
          </Field>
        </div>
        <div className="col-span-3">
          <Field label="Course">
            <select className={inputClass} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              <option value="">No course</option>
              {teachingCourses(courses).map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="col-span-3">
          <Field label="Type">
            <select className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as EventKind)}>
              {EVENT_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
          </Field>
        </div>

        <div className="col-span-6 flex items-center gap-2 pt-1">
          <Toggle checked={allDay} onChange={setAllDay} label="All day" />
          <span className="text-[13px] text-fg">All day</span>
        </div>
        <div className={allDay ? "col-span-3" : "col-span-2"}>
          <Field label={allDay ? "From" : "Date"}>
            <input type="date" className={inputClass} value={date} onChange={(e) => {
              const v = e.target.value;
              if (!isDay(v)) return;
              setEndDate(addDays(v, Math.max(0, daysBetween(date, endDate))));
              if (mode === "weekly" && weekdays.length === 1) setWeekdays([weekdayOf(v)]);
              setDate(v);
            }} />
          </Field>
        </div>
        {allDay ? (
          <div className="col-span-3">
            <Field label="To"><input type="date" className={inputClass} min={date} value={endDate} onChange={(e) => isDay(e.target.value) && setEndDate(e.target.value)} /></Field>
          </div>
        ) : (
          <>
            <div className="col-span-2">
              <Field label="Starts">
                <input type="time" className={inputClass} value={start} onChange={(e) => {
                  const v = e.target.value;
                  if (isTime(v) && isTime(start) && isTime(end)) setEnd(timeOf(minutesOf(v) + Math.max(5, minutesOf(end) - minutesOf(start))));
                  setStart(v);
                }} />
              </Field>
            </div>
            <div className="col-span-2">
              <Field label="Ends"><input type="time" className={clsx(inputClass, !timesOk && "border-danger")} value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
            </div>
          </>
        )}

        {!isException && (
          <div className="col-span-6 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Repeat size={14} className="text-subtle" />
              <select className={clsx(inputClass, "w-auto")} value={mode} onChange={(e) => setMode(e.target.value as RepeatMode)} aria-label="Repeat">
                <option value="none">Does not repeat</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly-day">Monthly on day {+date.slice(8)}</option>
                <option value="monthly-nth">Monthly on the {nthOf(date) === -1 ? "last" : ["", "1st", "2nd", "3rd", "4th"][nthOf(date)]} {WD[weekdayOf(date) - 1]}</option>
                <option value="yearly">Yearly on {formatDay(date, { month: "short", day: "numeric" })}</option>
                {mode === "custom" && <option value="custom">Custom (from an imported file)</option>}
              </select>
              {mode !== "none" && mode !== "custom" && (
                <label className="flex items-center gap-1.5 text-[13px] text-muted">
                  every
                  <input type="number" min={1} max={52} className={clsx(inputClass, "w-14")} value={interval} onChange={(e) => setInterval(Math.max(1, Number(e.target.value) || 1))} />
                  {{ daily: "day(s)", weekly: "week(s)", "monthly-day": "month(s)", "monthly-nth": "month(s)", yearly: "year(s)" }[mode]}
                </label>
              )}
            </div>
            {mode === "weekly" && (
              <div className="mt-2.5 flex gap-1.5">
                {WD.map((d, i) => (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={weekdays.includes(i + 1)}
                    onClick={() => setWeekdays((w) => (w.includes(i + 1) ? w.filter((x) => x !== i + 1) : [...w, i + 1]))}
                    className={clsx("h-7 w-10 rounded-lg border text-xs font-medium", weekdays.includes(i + 1) ? "border-accent bg-accent text-accent-fg" : "border-line text-muted hover:bg-hover")}
                  >
                    {d}
                  </button>
                ))}
              </div>
            )}
            {mode === "custom" && series?.rrule && (
              <p className="mt-2 text-xs text-muted">{parseRule(series.rrule).rule ? describeRule(parseRule(series.rrule).rule!, series.startDate) : series.rrule}</p>
            )}
            {mode !== "none" && mode !== "custom" && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[13px] text-muted">
                Ends
                <select className={clsx(inputClass, "w-auto")} value={endMode} onChange={(e) => setEndMode(e.target.value as EndMode)} aria-label="Ends">
                  <option value="until">on</option>
                  <option value="count">after</option>
                  <option value="never">never</option>
                </select>
                {endMode === "until" && (
                  <>
                    <input type="date" className={clsx(inputClass, "w-auto")} min={date} value={until} onChange={(e) => setUntil(e.target.value)} />
                    {termOf && until !== termOf.endDate && (
                      <Button size="sm" variant="ghost" onClick={() => setUntil(termOf.endDate)}>End of {termOf.name}</Button>
                    )}
                  </>
                )}
                {endMode === "count" && (
                  <>
                    <input type="number" min={1} max={500} className={clsx(inputClass, "w-16")} value={count} onChange={(e) => setCount(Math.max(1, Number(e.target.value) || 1))} />
                    times
                  </>
                )}
              </div>
            )}
            {mode !== "none" && (
              <label className="mt-2.5 flex items-center gap-2 text-[13px] text-fg">
                <Toggle checked={skipHolidays} onChange={setSkipHolidays} label="Skip holidays" />
                Skip holidays, breaks and no-class days
              </label>
            )}
            {rrule && mode !== "custom" && (
              <p className="mt-2 text-[11px] text-subtle">{describeRule(parseRule(rrule).rule!, date)}</p>
            )}
          </div>
        )}
        {isException && series && (
          <p className="col-span-6 text-xs text-muted">
            This occurrence of “{series.title}” was moved from {formatDay(ev!.recurrenceDate!)}. Changes here apply to this date only.
          </p>
        )}

        <div className="col-span-6"><Field label="Location"><input className={inputClass} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Room, building or link" /></Field></div>
        <div className="col-span-6"><Field label="Notes"><textarea rows={2} className={textareaClass} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field></div>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
