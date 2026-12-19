import clsx from "clsx";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, IconButton, Tabs, inputClass } from "@/components/ui";
import { newId } from "@/core/data/ids";
import { useWorkspace } from "@/core/data/store";
import { moveToTrash } from "@/core/data/trash";
import type { AcademicYear, Holiday, HolidayKind, Term } from "@/core/data/types";
import { daysBetween, formatDay, isDay } from "@/core/calendar/dates";
import { HOLIDAY_KIND, HOLIDAY_KINDS } from "./meta";

const range = (a: string, b: string) =>
  a === b ? formatDay(a, { weekday: "short", month: "short", day: "numeric", year: "numeric" })
    : `${formatDay(a, { month: "short", day: "numeric", ...(a.slice(0, 4) !== b.slice(0, 4) ? { year: "numeric" } : {}) })} – ${formatDay(b, { month: "short", day: "numeric", year: "numeric" })}`;

/** Academic years and terms (the semester view), and holidays, breaks and no-class days. */
export function TermsHolidaysDialog({ onClose, initialTab = "holidays" }: { onClose: () => void; initialTab?: "holidays" | "terms" }) {
  const [tab, setTab] = useState<"holidays" | "terms">(initialTab);
  const holidays = useWorkspace((s) => s.holidays);
  const terms = useWorkspace((s) => s.terms);
  return (
    <Dialog title="Terms and holidays" onClose={onClose} width={640} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
      <div className="-mt-2 mb-4">
        <Tabs
          tabs={[{ id: "holidays", label: "Holidays and breaks", count: holidays.length }, { id: "terms", label: "Years and terms", count: terms.length }]}
          value={tab}
          onChange={setTab}
        />
      </div>
      {tab === "holidays" ? <Holidays /> : <Terms />}
    </Dialog>
  );
}

function Holidays() {
  const holidays = useWorkspace((s) => s.holidays);
  const saveHolidays = useWorkspace((s) => s.saveHolidays);
  const [edit, setEdit] = useState<Holiday | null>(null);
  const blank = (): Holiday => ({ id: newId("hd"), title: "", startDate: "", endDate: "", kind: "holiday", icsUid: null });
  const sorted = [...holidays].sort((a, b) => a.startDate.localeCompare(b.startDate));

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">Repeating classes skip these days (each event can opt out). They are shaded in every calendar view.</p>
      {edit ? (
        <HolidayForm value={edit} onCancel={() => setEdit(null)} onSave={(h) => { saveHolidays([h]); setEdit(null); }} />
      ) : (
        <Button size="sm" icon={Plus} onClick={() => setEdit(blank())}>Add holiday or break</Button>
      )}
      {sorted.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[13px] text-muted">
          No holidays yet. Add them here, or import your school's calendar (.ics) and mark all-day events as holidays.
        </p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {sorted.map((h) => (
            <li key={h.id} className="flex items-center gap-3 px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-fg">{h.title}</div>
                <div className="text-[11px] text-muted">
                  {HOLIDAY_KIND[h.kind]} · {range(h.startDate, h.endDate)}
                  {h.endDate > h.startDate && ` · ${daysBetween(h.startDate, h.endDate) + 1} days`}
                </div>
              </div>
              <IconButton icon={Pencil} label={`Edit ${h.title}`} onClick={() => setEdit(h)} />
              <IconButton icon={Trash2} label={`Move ${h.title} to Trash`} onClick={() => void moveToTrash("holiday", h.id)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HolidayForm({ value, onSave, onCancel }: { value: Holiday; onSave: (h: Holiday) => void; onCancel: () => void }) {
  const [h, setH] = useState(value);
  const valid = h.title.trim() && isDay(h.startDate) && isDay(h.endDate) && h.endDate >= h.startDate;
  return (
    <form
      className="grid grid-cols-6 items-end gap-2 rounded-xl border border-accent/40 bg-accent-soft/30 p-3"
      onSubmit={(e) => { e.preventDefault(); if (valid) onSave({ ...h, title: h.title.trim() }); }}
    >
      <label className="col-span-4 flex flex-col gap-1 text-xs text-muted">Name
        <input autoFocus className={inputClass} value={h.title} onChange={(e) => setH({ ...h, title: e.target.value })} placeholder="Thanksgiving break" />
      </label>
      <label className="col-span-2 flex flex-col gap-1 text-xs text-muted">Type
        <select className={inputClass} value={h.kind} onChange={(e) => setH({ ...h, kind: e.target.value as HolidayKind })}>
          {HOLIDAY_KINDS.map((k) => <option key={k.id} value={k.id} title={k.hint}>{k.label}</option>)}
        </select>
      </label>
      <label className="col-span-2 flex flex-col gap-1 text-xs text-muted">From
        <input type="date" className={inputClass} value={h.startDate} onChange={(e) => setH({ ...h, startDate: e.target.value, endDate: h.endDate && h.endDate >= e.target.value ? h.endDate : e.target.value })} />
      </label>
      <label className="col-span-2 flex flex-col gap-1 text-xs text-muted">To (inclusive)
        <input type="date" className={inputClass} min={h.startDate} value={h.endDate} onChange={(e) => setH({ ...h, endDate: e.target.value })} />
      </label>
      <div className="col-span-2 flex justify-end gap-1.5">
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" variant="primary" disabled={!valid} type="submit">Save</Button>
      </div>
    </form>
  );
}

function Terms() {
  const years = useWorkspace((s) => s.years);
  const terms = useWorkspace((s) => s.terms);
  const saveYear = useWorkspace((s) => s.saveYear);
  const saveTerm = useWorkspace((s) => s.saveTerm);
  const [edit, setEdit] = useState<{ kind: "year"; value: AcademicYear } | { kind: "term"; value: Term } | null>(null);

  const newYear = (): AcademicYear => {
    const last = years[years.length - 1];
    const y = last ? +last.endDate.slice(0, 4) : new Date().getFullYear();
    return { id: newId("y"), name: `${y}–${y + 1}`, startDate: `${y}-08-15`, endDate: `${y + 1}-06-30` };
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">Terms give the semester view its weeks and offer “until the end of term” when a class repeats.</p>
      {edit?.kind === "year" && (
        <DatedForm label="Academic year" value={edit.value} onCancel={() => setEdit(null)} onSave={(v) => { saveYear(v); setEdit(null); }} />
      )}
      {edit?.kind === "term" && (
        <DatedForm label="Term" value={edit.value} onCancel={() => setEdit(null)} onSave={(v) => { saveTerm(v); setEdit(null); }} />
      )}
      {!edit && <Button size="sm" icon={Plus} onClick={() => setEdit({ kind: "year", value: newYear() })}>Add academic year</Button>}
      {years.length === 0 && !edit && (
        <p className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[13px] text-muted">No academic years yet.</p>
      )}
      {years.map((y) => (
        <div key={y.id} className="rounded-xl border border-line">
          <div className="flex items-center gap-2 border-b border-line px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold text-fg">{y.name}</div>
              <div className="text-[11px] text-muted">{range(y.startDate, y.endDate)}</div>
            </div>
            <IconButton icon={Pencil} label={`Edit ${y.name}`} onClick={() => setEdit({ kind: "year", value: y })} />
            <Button size="sm" variant="ghost" icon={Plus} onClick={() => setEdit({ kind: "term", value: { id: newId("t"), yearId: y.id, name: "", startDate: y.startDate, endDate: y.endDate } })}>Term</Button>
          </div>
          <ul className="divide-y divide-line">
            {terms.filter((t) => t.yearId === y.id).sort((a, b) => a.startDate.localeCompare(b.startDate)).map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-3 py-1.5 pl-6">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] text-fg">{t.name}</div>
                  <div className="text-[11px] text-muted">{range(t.startDate, t.endDate)} · {Math.ceil((daysBetween(t.startDate, t.endDate) + 1) / 7)} weeks</div>
                </div>
                <IconButton icon={Pencil} label={`Edit ${t.name}`} onClick={() => setEdit({ kind: "term", value: t })} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function DatedForm<T extends { name: string; startDate: string; endDate: string }>({ label, value, onSave, onCancel }: {
  label: string; value: T; onSave: (v: T) => void; onCancel: () => void;
}) {
  const [v, setV] = useState(value);
  const valid = v.name.trim() && isDay(v.startDate) && isDay(v.endDate) && v.endDate >= v.startDate;
  return (
    <form
      className={clsx("grid grid-cols-6 items-end gap-2 rounded-xl border border-accent/40 bg-accent-soft/30 p-3")}
      onSubmit={(e) => { e.preventDefault(); if (valid) onSave({ ...v, name: v.name.trim() }); }}
    >
      <label className="col-span-6 flex flex-col gap-1 text-xs text-muted">{label} name
        <input autoFocus className={inputClass} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder={label === "Term" ? "Fall 2026" : "2026–2027"} />
      </label>
      <label className="col-span-2 flex flex-col gap-1 text-xs text-muted">Starts
        <input type="date" className={inputClass} value={v.startDate} onChange={(e) => setV({ ...v, startDate: e.target.value })} />
      </label>
      <label className="col-span-2 flex flex-col gap-1 text-xs text-muted">Ends
        <input type="date" className={inputClass} min={v.startDate} value={v.endDate} onChange={(e) => setV({ ...v, endDate: e.target.value })} />
      </label>
      <div className="col-span-2 flex justify-end gap-1.5">
        <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button size="sm" variant="primary" disabled={!valid} type="submit">Save</Button>
      </div>
    </form>
  );
}
