import { BookOpenCheck, CalendarClock, ChartColumn, FileDown, GitCompareArrows, GraduationCap, LoaderCircle, Lock, Save, Shapes, Target, Trash2, UserCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Dialog } from "@/components/Dialog";
import { Button, Card, EmptyState, Field, inputCls, PageHeader } from "@/components/ui";
import { analyticsApi } from "@/core/analytics/api";
import {
  asPercent, comparisons, courseLabel, curriculum, currentCourses, defaultConfig, hours, preparation, readConfig, reportCourses, reportDocument, reportSheets,
  reportTables, SECTION_LABEL, SECTIONS, teachingTime, type ReportConfig, type ReportData, type Section, type Table,
} from "@/core/analytics/logic";
import type { CourseStats, SavedReport } from "@/core/analytics/types";
import { formatDay } from "@/core/calendar/dates";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { defaultPaper, safeFileName, type Paper } from "@/core/export/document";
import { formatRange, periods } from "@/core/portfolio/logic";
import { today, useStudents } from "@/core/students/store";
import { STATUS_META } from "@/modules/dashboard/widgets";
import { tooltipStyle } from "@/modules/gradebook/Dashboard";
import { showToast } from "@/shell/Toasts";

const axis = { tick: { fill: "var(--ed-text-subtle)", fontSize: 11 }, axisLine: false, tickLine: false } as const;
const SECTION_ICON: Record<Section, typeof ChartColumn> = {
  preparation: BookOpenCheck, curriculum: Target, time: CalendarClock, grades: GraduationCap, attendance: UserCheck, content: Shapes, compare: GitCompareArrows,
};

export function AnalyticsPage() {
  const ws = {
    years: useWorkspace((s) => s.years),
    terms: useWorkspace((s) => s.terms),
    courses: useWorkspace((s) => s.courses),
    lessons: useWorkspace((s) => s.lessons),
    events: useWorkspace((s) => s.events),
    holidays: useWorkspace((s) => s.holidays),
  };
  const lock = useStudents((s) => s.lock);
  const ps = useMemo(() => periods(today(), ws.years, ws.terms), [ws.years, ws.terms]);
  const [cfg, setCfg] = useState<ReportConfig>(() => defaultConfig(ps, today()));
  const [reports, setReports] = useState<SavedReport[]>([]);
  const [reportId, setReportId] = useState("");
  const [stats, setStats] = useState<CourseStats[] | null>(null);
  const [compareStats, setCompareStats] = useState<CourseStats[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"save" | "export" | null>(null);

  const courses = useMemo(() => reportCourses(ws.courses, cfg), [ws.courses, cfg]);
  const locked = isDesktop && lock.locked;
  const validDates = /^\d{4}-\d{2}-\d{2}$/.test(cfg.from) && /^\d{4}-\d{2}-\d{2}$/.test(cfg.to) && cfg.from <= cfg.to;
  const compare = useMemo(() => comparisons(ws.courses, ws.terms, ws.lessons, courses), [ws.courses, ws.terms, ws.lessons, courses]);
  const ids = courses.map((c) => c.id).join(",");
  const compareIds = compare.flatMap((g) => g.entries.map((e) => e.courseId)).join(",");

  useEffect(() => {
    analyticsApi.reports().then(setReports, (e) => setError(errorMessage(e)));
  }, []);
  useEffect(() => {
    if (!validDates) return;
    let live = true;
    analyticsApi.courseStats(ids ? ids.split(",") : [], cfg.from, cfg.to).then(
      (s) => { if (live) { setStats(s); setError(null); } },
      (e) => { if (live) setError(errorMessage(e)); },
    );
    return () => { live = false; };
  }, [ids, cfg.from, cfg.to, validDates, lock.locked]);
  useEffect(() => {
    if (!compareIds) { setCompareStats(null); return; }
    let live = true;
    // A course compared over its whole life, not just the report's period.
    analyticsApi.courseStats(compareIds.split(","), "1900-01-01", "2999-12-31").then((s) => { if (live) setCompareStats(s); }, () => undefined);
    return () => { live = false; };
  }, [compareIds, lock.locked]);

  const data: ReportData = useMemo(() => ({
    courses,
    prep: preparation(courses, ws.lessons, cfg.from, cfg.to),
    curriculum: curriculum(courses, ws.lessons, isDesktop ? stats : null),
    time: teachingTime(courses, ws.lessons, ws.events, ws.holidays, cfg.from, cfg.to),
    stats: isDesktop ? stats : null,
    locked,
    compare,
    compareStats: isDesktop ? compareStats : null,
  }), [courses, ws.lessons, ws.events, ws.holidays, cfg.from, cfg.to, stats, locked, compare, compareStats]);
  const tables = useMemo(() => reportTables(cfg, data), [cfg, data]);
  const report = reports.find((r) => r.id === reportId) ?? null;

  const pickPeriod = (id: string) => {
    const p = ps.find((x) => x.id === id);
    setCfg((c) => (p ? { ...c, periodId: id, from: p.from, to: p.to } : { ...c, periodId: "custom" }));
  };
  const openReport = (id: string) => {
    setReportId(id);
    const r = reports.find((x) => x.id === id);
    if (r) setCfg(readConfig(r.config, ps, defaultConfig(ps, today())));
  };
  const saveExisting = async () => {
    if (!report) return;
    try {
      const saved = await track(() => analyticsApi.saveReport({ ...report, config: { ...cfg } }));
      setReports((rs) => rs.map((r) => (r.id === saved.id ? saved : r)));
      showToast({ message: `Saved "${saved.title}".` });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };
  const removeReport = async () => {
    if (!report) return;
    try {
      const gone = await track(() => analyticsApi.deleteReport(report.id));
      setReports((rs) => rs.filter((r) => r.id !== gone.id));
      setReportId("");
      showToast({
        message: `Deleted the saved report "${gone.title}".`,
        action: {
          label: "Undo",
          run: () => void analyticsApi.saveReport(gone).then((r) => { setReports((rs) => [...rs, r].sort((a, b) => a.title.localeCompare(b.title))); setReportId(r.id); }, (e) => showToast({ message: errorMessage(e) })),
        },
      });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  if (!currentCourses(ws.courses).length && !ws.courses.some((c) => !c.isMaster)) {
    return (
      <div className="mx-auto max-w-[1180px] px-6 py-6">
        <PageHeader eyebrow="Module · preview" title="Analytics & Reports" />
        <EmptyState icon={ChartColumn} title="Nothing to report yet">Reports count your courses, lessons, calendar, grades and attendance. Add a course to begin.</EmptyState>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1180px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Analytics & Reports"
        subtitle="How your courses are going: preparation, curriculum coverage, teaching time, grades and attendance. Figures are counted when you open a report; students are only ever counted, never named."
        actions={<>
          {report && <Button icon={Save} onClick={() => void saveExisting()}>Save</Button>}
          <Button icon={Save} onClick={() => setDialog("save")}>{report ? "Save as new…" : "Save report…"}</Button>
          <Button variant="primary" icon={FileDown} disabled={!validDates} onClick={() => setDialog("export")}>Export…</Button>
        </>}
      />
      <Controls cfg={cfg} setCfg={setCfg} ps={ps} pickPeriod={pickPeriod} reports={reports} reportId={reportId} openReport={openReport} removeReport={() => void removeReport()} />
      {error && <p className="mt-3 text-xs text-danger">{error}</p>}
      {!validDates && <p className="mt-3 text-xs text-danger">Choose a period that ends on or after its start.</p>}
      {validDates && (
        <div className="mt-5 space-y-4">
          <Tiles data={data} />
          {locked && (cfg.sections.includes("grades") || cfg.sections.includes("attendance")) && (
            <p className="flex items-center gap-1.5 text-[12px] text-muted"><Lock size={12} /> EduDesk is locked, so grades, attendance and class sizes are left out until you unlock it.</p>
          )}
          {!isDesktop && <p className="text-[12px] text-subtle">In the browser preview there is no gradebook, register or assessment data, so those sections stay empty.</p>}
          {courses.length === 0 && <p className="text-[13px] text-muted">None of the chosen courses is here any more. Choose courses above.</p>}
          {tables.map(({ section, tables: ts }) => (
            <Card key={section} title={SECTION_LABEL[section]} icon={SECTION_ICON[section]}>
              <SectionChart section={section} data={data} />
              {ts.map((t) => <TableView key={t.title} t={t} sub={t.title !== SECTION_LABEL[section]} />)}
            </Card>
          ))}
          {cfg.sections.includes("compare") && compare.length === 0 && (
            <Card title={SECTION_LABEL.compare} icon={GitCompareArrows}>
              <p className="text-[13px] text-muted">No course in this report has been taught in another term under the same code yet.</p>
            </Card>
          )}
        </div>
      )}
      {dialog === "save" && (
        <SaveDialog initial={report ? `${report.title} (copy)` : `Report ${formatRange(cfg.from, cfg.to)}`} onClose={() => setDialog(null)}
          onSave={async (title) => {
            const saved = await track(() => analyticsApi.saveReport({ title, config: { ...cfg } }));
            setReports((rs) => [...rs, saved].sort((a, b) => a.title.localeCompare(b.title)));
            setReportId(saved.id);
            setDialog(null);
            showToast({ message: `Saved "${saved.title}". Its figures are counted again each time you open it.` });
          }} />
      )}
      {dialog === "export" && <ExportDialog title={report?.title ?? "Teaching report"} cfg={cfg} data={data} onClose={() => setDialog(null)} />}
    </div>
  );
}

function Controls({ cfg, setCfg, ps, pickPeriod, reports, reportId, openReport, removeReport }: {
  cfg: ReportConfig; setCfg: (f: (c: ReportConfig) => ReportConfig) => void; ps: ReturnType<typeof periods>; pickPeriod: (id: string) => void;
  reports: SavedReport[]; reportId: string; openReport: (id: string) => void; removeReport: () => void;
}) {
  const all = useWorkspace((s) => s.courses);
  const terms = useWorkspace((s) => s.terms);
  const choosable = all.filter((c) => !c.isMaster);
  const chosen = cfg.courseIds ?? currentCourses(all).map((c) => c.id);
  const toggleCourse = (id: string, on: boolean) => setCfg((c) => {
    const cur = c.courseIds ?? currentCourses(all).map((x) => x.id);
    return { ...c, courseIds: on ? choosable.map((x) => x.id).filter((x) => x === id || cur.includes(x)) : cur.filter((x) => x !== id) };
  });
  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Saved report">
          <select className={inputCls("w-60")} value={reportId} onChange={(e) => openReport(e.target.value)}>
            <option value="">{reports.length ? "Not saved" : "No saved reports yet"}</option>
            {reports.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
          </select>
        </Field>
        {reportId && <Button size="sm" variant="ghost" icon={Trash2} onClick={removeReport}>Delete</Button>}
        <Field label="Period">
          <select className={inputCls("w-64")} value={cfg.periodId} onChange={(e) => pickPeriod(e.target.value)}>
            {ps.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            <option value="custom">Other dates</option>
          </select>
        </Field>
        <Field label="From"><input type="date" className={inputCls("w-40")} value={cfg.from} onChange={(e) => setCfg((c) => ({ ...c, periodId: "custom", from: e.target.value }))} /></Field>
        <Field label="To"><input type="date" className={inputCls("w-40")} value={cfg.to} onChange={(e) => setCfg((c) => ({ ...c, periodId: "custom", to: e.target.value }))} /></Field>
      </div>
      <details className="text-[13px]">
        <summary className="cursor-pointer text-muted">
          Courses: {cfg.courseIds ? `${chosen.filter((id) => choosable.some((c) => c.id === id)).length} chosen` : "every current course"} · Sections: {cfg.sections.length} of {SECTIONS.length}
        </summary>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <div>
            <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-muted">
              Courses
              {cfg.courseIds && <button type="button" className="text-accent hover:underline" onClick={() => setCfg((c) => ({ ...c, courseIds: null }))}>Every current course</button>}
            </div>
            <div className="max-h-56 space-y-1 overflow-y-auto">
              {choosable.map((c) => {
                const term = terms.find((t) => t.id === c.termId);
                return (
                  <label key={c.id} className="flex items-center gap-2 text-fg">
                    <input type="checkbox" checked={chosen.includes(c.id)} onChange={(e) => toggleCourse(c.id, e.target.checked)} />
                    {courseLabel(c)}<span className="text-subtle">{[term?.name, c.archived ? "archived" : ""].filter(Boolean).join(" · ")}</span>
                  </label>
                );
              })}
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-xs font-medium text-muted">Sections</div>
            <div className="space-y-1">
              {SECTIONS.map((s) => (
                <label key={s} className="flex items-center gap-2 text-fg">
                  <input type="checkbox" checked={cfg.sections.includes(s)}
                    onChange={(e) => setCfg((c) => ({ ...c, sections: e.target.checked ? SECTIONS.filter((x) => x === s || c.sections.includes(x)) : c.sections.filter((x) => x !== s) }))} />
                  {SECTION_LABEL[s]}
                </label>
              ))}
            </div>
          </div>
        </div>
      </details>
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-4 py-3">
      <div className="text-[11px] uppercase tracking-wide text-subtle">{label}</div>
      <div className="mt-1 text-[22px] font-semibold tabular-nums text-fg">{value}</div>
      {hint && <div className="text-[11px] text-muted">{hint}</div>}
    </div>
  );
}

function Tiles({ data }: { data: ReportData }) {
  const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((n, x) => n + f(x), 0);
  const lessons = sum(data.prep, (r) => r.lessons);
  const prepared = sum(data.prep, (r) => r.ready + r.taught);
  const outcomes = sum(data.curriculum, (r) => r.outcomes);
  const taught = sum(data.curriculum, (r) => r.taught);
  const live = data.stats && !data.locked ? data.stats : [];
  const att = live.map((s) => s.attendance).filter((a) => !!a);
  const marked = sum(att, (a) => a.present + a.late + a.absent);
  const grades = live.map((s) => s.grades).filter((g) => !!g && g.average != null && g.graded > 0);
  const graded = sum(grades, (g) => g!.graded);
  const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "—");
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
      <Tile label="Lessons prepared" value={pct(prepared, lessons)} hint={`${prepared} of ${lessons} ready or taught`} />
      <Tile label="Outcomes taught" value={pct(taught, outcomes)} hint={`${taught} of ${outcomes}`} />
      <Tile label="Class time" value={hours(data.time.total)} hint="on the calendar in the period" />
      <Tile label="Attendance" value={marked ? pct(sum(att, (a) => a.present + a.late), marked) : "—"} hint={data.locked ? "locked" : `${sum(att, (a) => a.sessions)} registers`} />
      <Tile label="Class average" value={graded ? `${(sum(grades, (g) => g!.average! * g!.graded) / graded).toFixed(1)}%` : "—"} hint={data.locked ? "locked" : `${graded} students with a result`} />
    </div>
  );
}

function SectionChart({ section, data }: { section: Section; data: ReportData }) {
  if (section === "preparation" && data.prep.some((r) => r.lessons > 0)) {
    const rows = data.prep.map((r) => ({ name: r.label, taught: r.taught, ready: r.ready, draft: r.draft }));
    return (
      <div className="mb-3" style={{ height: Math.max(120, rows.length * 34 + 40) }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
            <CartesianGrid horizontal={false} stroke="var(--ed-border)" />
            <XAxis type="number" allowDecimals={false} {...axis} />
            <YAxis type="category" dataKey="name" width={170} {...axis} tick={{ fill: "var(--ed-text-muted)", fontSize: 12 }} />
            <Tooltip {...tooltipStyle} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {(["taught", "ready", "draft"] as const).map((s) => <Bar key={s} dataKey={s} name={STATUS_META[s].label} stackId="s" fill={STATUS_META[s].color} barSize={16} />)}
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }
  if (section === "time" && data.time.weeks.length > 1) {
    const rows = data.time.weeks.map((w) => ({ name: formatDay(w.week, { month: "short", day: "numeric" }), hours: Math.round((w.minutes / 60) * 10) / 10 }));
    return (
      <div className="mb-3 h-44">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--ed-border)" />
            <XAxis dataKey="name" {...axis} />
            <YAxis allowDecimals={false} {...axis} />
            <Tooltip {...tooltipStyle} />
            <Bar dataKey="hours" name="Hours (week of)" fill="var(--ed-accent)" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }
  if (section === "attendance" && data.stats && !data.locked) {
    const withWeeks = data.courses.map((c) => ({ c, a: data.stats!.find((s) => s.courseId === c.id)?.attendance })).filter((x) => x.a && x.a.weeks.length > 1);
    if (!withWeeks.length) return null;
    const weeks = [...new Set(withWeeks.flatMap((x) => x.a!.weeks.map((w) => w.week)))].sort();
    const rows = weeks.map((w) => ({
      name: formatDay(w, { month: "short", day: "numeric" }),
      ...Object.fromEntries(withWeeks.map((x) => {
        const r = x.a!.weeks.find((y) => y.week === w)?.rate;
        return [x.c.id, r == null ? null : asPercent(r * 100)];
      })),
    }));
    return (
      <div className="mb-3 h-52">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--ed-border)" />
            <XAxis dataKey="name" {...axis} />
            <YAxis domain={[0, 100]} {...axis} />
            <Tooltip {...tooltipStyle} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {withWeeks.map((x) => <Line key={x.c.id} type="monotone" dataKey={x.c.id} name={courseLabel(x.c)} stroke={x.c.color || "var(--ed-accent)"} strokeWidth={2} dot={{ r: 2 }} connectNulls />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
    );
  }
  if (section === "grades" && data.stats && !data.locked) {
    const totals = new Map<string, number>();
    for (const s of data.stats) for (const l of s.grades?.letters ?? []) totals.set(l.label, (totals.get(l.label) ?? 0) + l.count);
    const rows = [...totals.entries()].map(([name, count]) => ({ name, count }));
    if (!rows.some((r) => r.count > 0)) return null;
    return (
      <div className="mb-3 h-44">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--ed-border)" />
            <XAxis dataKey="name" {...axis} tick={{ fill: "var(--ed-text-muted)", fontSize: 12 }} />
            <YAxis allowDecimals={false} {...axis} />
            <Tooltip {...tooltipStyle} />
            <Bar dataKey="count" name="Students (every course)" fill="var(--ed-accent)" radius={[6, 6, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }
  return null;
}

function TableView({ t, sub }: { t: Table; sub: boolean }) {
  return (
    <div className="mt-2">
      {sub && <div className="mb-1 text-[12px] font-semibold text-fg">{t.title.replace(/^[^:]+: /, "")}</div>}
      {t.rows.length === 0 ? <p className="text-[13px] text-muted">Nothing to show for these courses.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead className="text-left text-[11px] uppercase tracking-wide text-subtle">
              <tr>{t.header.map((h, i) => <th key={h} className={i ? "px-2 py-1.5 text-right font-medium" : "py-1.5 pr-3 font-medium"}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {t.rows.map((r, i) => (
                <tr key={i} className="border-t border-line">
                  {r.map((v, j) => <td key={j} className={j ? "px-2 py-1.5 text-right tabular-nums text-fg" : "py-1.5 pr-3 text-fg"}>{v ?? "—"}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {t.note && <p className="mt-1.5 text-[11px] text-subtle">{t.note}</p>}
    </div>
  );
}

function SaveDialog({ initial, onSave, onClose }: { initial: string; onSave: (title: string) => Promise<void>; onClose: () => void }) {
  const [title, setTitle] = useState(initial);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      await onSave(title.trim());
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Save this report" onClose={onClose}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || !title.trim()} onClick={() => void run()}>Save</Button></>}>
      <div className="space-y-2">
        <Field label="Name"><input className={inputCls("w-full")} maxLength={200} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && title.trim() && void run()} /></Field>
        <p className="text-[12px] text-muted">The period, courses and sections are saved, not the figures: they are counted again each time you open the report.</p>
      </div>
    </Dialog>
  );
}

function ExportDialog({ title: initial, cfg, data, onClose }: { title: string; cfg: ReportConfig; data: ReportData; onClose: () => void }) {
  const [title, setTitle] = useState(initial);
  const [format, setFormat] = useState<"pdf" | "docx" | "xlsx">("pdf");
  const [paper, setPaper] = useState<Paper>(defaultPaper());
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const name = title.trim() || "Teaching report";
      const saved = format === "xlsx"
        ? await analyticsApi.exportXlsx(reportSheets(cfg, data), safeFileName(name, "xlsx"))
        : await api.exportDocument(reportDocument(name, cfg, data, paper), format, safeFileName(name, format), true);
      if (saved) {
        onClose();
        showToast({ message: `Saved ${saved.name}.`, action: { label: "Open", run: () => void api.openExported(saved.path).catch((e) => showToast({ message: errorMessage(e) })) } });
      }
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Export the report" onClose={onClose} width={560}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" icon={busy ? LoaderCircle : FileDown} disabled={busy || !isDesktop || !cfg.sections.length} onClick={() => void run()}>{busy ? "Saving…" : "Save"}</Button></>}>
      <div className="space-y-3">
        <Field label="Title"><input className={inputCls("w-full")} maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <div className="flex flex-wrap gap-3">
          <Field label="Format">
            <select className={inputCls("w-44")} value={format} onChange={(e) => setFormat(e.target.value as typeof format)}>
              <option value="pdf">PDF</option>
              <option value="docx">Word (.docx)</option>
              <option value="xlsx">Excel (.xlsx)</option>
            </select>
          </Field>
          {format !== "xlsx" && (
            <Field label="Paper">
              <select className={inputCls("w-32")} value={paper} onChange={(e) => setPaper(e.target.value as Paper)}>
                <option value="a4">A4</option>
                <option value="us-letter">US Letter</option>
              </select>
            </Field>
          )}
        </div>
        <p className="text-[12px] text-muted">
          {formatRange(cfg.from, cfg.to)} · {data.courses.length} course{data.courses.length === 1 ? "" : "s"} · the tables shown on this page{format === "xlsx" ? ", one sheet each" : ""}.
          {data.locked && " Grades and attendance are left out while EduDesk is locked."}
        </p>
        {!isDesktop && <p className="text-[12px] text-subtle">Exporting works in the desktop app.</p>}
      </div>
    </Dialog>
  );
}

