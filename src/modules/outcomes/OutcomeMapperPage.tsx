import { useCallback, useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import clsx from "clsx";
import { AlertTriangle, BookOpenCheck, Download, FileDown, Library, Link2, ListChecks, Network, Target } from "lucide-react";
import { Badge, Button, EmptyState, PageHeader, Tabs, inputCls } from "@/components/ui";
import { Dialog } from "@/components/Dialog";
import { useWorkspace } from "@/core/data/store";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import type { Course, Lesson, Outcome } from "@/core/data/types";
import { useUI } from "@/core/state/ui";
import { showToast } from "@/shell/Toasts";
import { lessonsInOrder } from "@/core/planning/planner";
import { coverage, type Coverage, type ObjectiveRef } from "@/core/planning/coverage";
import { planningApi } from "@/core/planning/api";
import type { FrameworkFull, OutcomeAssessed, OutcomeLink, StandardInfo } from "@/core/planning/types";
import { toCSV } from "@/core/export/csv";
import { defaultPaper, safeFileName, type Block, type ExportFormat } from "@/core/export/document";
import { BLOOM_LABEL, OutcomesEditor } from "./OutcomesEditor";
import { FrameworksTab, LinkStandardsDialog } from "./Frameworks";

type Tab = "coverage" | "outcomes" | "standards";
const KEY = "edudesk.outcomesCourse";

export function OutcomeMapperPage() {
  const params = useUI((s) => s.route.params);
  const courses = useWorkspace(useShallow((s) => s.courses.filter((c) => !c.archived)));
  const [courseId, setCourseId] = useState(() => params?.courseId ?? localStorage.getItem(KEY) ?? "");
  const [tab, setTab] = useState<Tab>((params?.tab as Tab) ?? "coverage");
  useEffect(() => {
    if (params?.courseId) setCourseId(params.courseId);
    if (params?.tab) setTab(params.tab as Tab);
  }, [params?.courseId, params?.tab]);
  const sorted = [...courses].sort((a, b) => a.code.localeCompare(b.code));
  const course = sorted.find((c) => c.id === courseId) ?? sorted[0];
  const choose = (id: string) => { setCourseId(id); localStorage.setItem(KEY, id); };
  const data = useFrameworkData(course?.id);

  return (
    <div className="mx-auto max-w-[1400px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Learning Outcome Mapper"
        subtitle="See which course outcomes your lessons teach and your assessments test, link them to standards, and find what is missing or repeated."
        actions={sorted.length > 0 && (
          <select className={inputCls("w-72")} value={course?.id ?? ""} onChange={(e) => choose(e.target.value)} aria-label="Course">
            {sorted.map((c) => <option key={c.id} value={c.id}>{[c.code, c.name].filter(Boolean).join(" · ")}</option>)}
          </select>
        )}
      />
      <div className="mb-4">
        <Tabs<Tab> value={tab} onChange={setTab} tabs={[
          { id: "coverage", label: "Coverage", icon: Network },
          { id: "outcomes", label: "Course outcomes", icon: Target, count: course?.outcomes.length },
          { id: "standards", label: "Standards frameworks", icon: Library, count: data.frameworks.length },
        ]} />
      </div>
      {tab === "standards" ? (
        <FrameworksTab frameworks={data.frameworks} reload={data.reload} />
      ) : !course ? (
        <EmptyState icon={Target} title="No courses yet">Create a course first.</EmptyState>
      ) : tab === "outcomes" ? (
        <OutcomesEditor course={course} links={data.links} frameworks={data.frameworks} onLinks={data.reloadLinks} />
      ) : (
        <CoverageView course={course} data={data} onEditOutcomes={() => setTab("outcomes")} />
      )}
    </div>
  );
}

export interface FrameworkData {
  frameworks: FrameworkFull[];
  standards: Map<string, StandardInfo>;
  links: OutcomeLink[];
  assessed: OutcomeAssessed[] | null;
  loading: boolean;
  reload: () => Promise<void>;
  reloadLinks: () => Promise<void>;
}

function useFrameworkData(courseId: string | undefined): FrameworkData {
  const assessmentsOn = useUI((s) => s.enabledModules.includes("assessments"));
  const [frameworks, setFrameworks] = useState<FrameworkFull[]>([]);
  const [links, setLinks] = useState<OutcomeLink[]>([]);
  const [assessed, setAssessed] = useState<OutcomeAssessed[] | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const list = await planningApi.frameworks();
      setFrameworks(await Promise.all(list.map((f) => planningApi.framework(f.id))));
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  }, []);
  const reloadLinks = useCallback(async () => {
    if (!courseId) return;
    try {
      setLinks(await planningApi.links(courseId));
      setAssessed(isDesktop && assessmentsOn ? await planningApi.assessed(courseId) : null);
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  }, [courseId, assessmentsOn]);
  useEffect(() => {
    setLoading(true);
    void Promise.all([reload(), reloadLinks()]).finally(() => setLoading(false));
  }, [reload, reloadLinks]);

  const standards = useMemo(() => {
    const m = new Map<string, StandardInfo>();
    for (const f of frameworks) for (const s of f.standards) m.set(s.id, { id: s.id, code: s.code, text: s.text, grouping: s.grouping, frameworkId: f.id, frameworkName: f.name });
    return m;
  }, [frameworks]);
  return { frameworks, standards, links, assessed, loading, reload: async () => { await reload(); await reloadLinks(); }, reloadLinks };
}

// ───────────────────────────── coverage ─────────────────────────────

function CoverageView({ course, data, onEditOutcomes }: { course: Course; data: FrameworkData; onEditOutcomes: () => void }) {
  const { lessons: all, units, chapters } = useWorkspace(useShallow((s) => ({ lessons: s.lessons, units: s.units, chapters: s.chapters })));
  const navigate = useUI((s) => s.navigate);
  const [cell, setCell] = useState<{ outcome: Outcome; title: string; refs: ObjectiveRef[] } | null>(null);
  const [linking, setLinking] = useState<Outcome | null>(null);
  const [exporting, setExporting] = useState(false);
  const lessons = useMemo(() => lessonsInOrder(course.id, all, units, chapters), [course.id, all, units, chapters]);
  const courseUnits = useMemo(() => units.filter((u) => u.courseId === course.id).sort((a, b) => a.position - b.position), [units, course.id]);
  const cov = useMemo(
    () => coverage({ course, lessons, units: courseUnits, assessed: data.assessed, links: data.links, standards: data.standards }),
    [course, lessons, courseUnits, data.assessed, data.links, data.standards],
  );

  if (course.outcomes.length === 0) {
    return (
      <EmptyState icon={Target} title="This course has no learning outcomes yet"
        action={<Button size="sm" variant="primary" icon={Target} onClick={onEditOutcomes}>Add course outcomes</Button>}>
        Outcomes are what students should be able to do by the end of the course. Add them, then link each lesson objective to one in the
        Lesson Planner (or under "Objectives with no outcome" here).
      </EmptyState>
    );
  }
  const max = Math.max(1, ...cov.rows.flatMap((r) => r.cells.map((c) => c.length)));
  const taught = cov.rows.filter((r) => r.objectives.length > 0).length;
  const assessed = cov.rows.filter((r) => (r.questions ?? 0) > 0).length;
  const linkedObjectives = lessons.reduce((n, l) => n + l.objectives.filter((o) => o.text.trim()).length, 0) - cov.findings.unlinked.length;
  const allObjectives = linkedObjectives + cov.findings.unlinked.length;

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
      <div className="min-w-0 space-y-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile label="Outcomes taught" value={`${taught} of ${cov.rows.length}`} warn={taught < cov.rows.length} />
          <Tile label="Outcomes assessed" value={data.assessed ? `${assessed} of ${cov.rows.length}` : "—"} hint={data.assessed ? undefined : isDesktop ? "Turn on Assessments to see this" : "Desktop app only"} warn={!!data.assessed && assessed < cov.rows.length} />
          <Tile label="Objectives linked to an outcome" value={allObjectives ? `${linkedObjectives} of ${allObjectives}` : "—"} warn={cov.findings.unlinked.length > 0} />
          <Tile label="Outcomes with a standard" value={data.standards.size ? `${cov.rows.filter((r) => r.standards.length).length} of ${cov.rows.length}` : "—"} hint={data.standards.size ? undefined : "No frameworks yet"} />
        </div>

        <div className="flex items-center gap-2">
          <h2 className="text-[14px] font-semibold">Outcomes × units</h2>
          <span className="text-[12px] text-subtle">Number of lesson objectives linked to each outcome. Click a cell to see them.</span>
          <span className="ml-auto" />
          <Button size="sm" icon={Download} onClick={() => void exportCsv(course, cov)}>CSV</Button>
          <Button size="sm" icon={FileDown} onClick={() => setExporting(true)}>Report</Button>
        </div>
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full text-[12.5px]">
            <thead className="border-b border-line bg-surface-2 text-left text-[11px] text-subtle">
              <tr>
                <th className="sticky left-0 z-10 min-w-[240px] bg-surface-2 px-3 py-2 font-semibold uppercase tracking-wider">Outcome</th>
                {cov.columns.map((c) => <th key={c.unitId ?? "none"} className="min-w-[72px] px-2 py-2 text-center font-medium" title={c.title}><span className="line-clamp-2">{c.title}</span></th>)}
                <th className="px-2 py-2 text-center font-semibold">Lessons</th>
                <th className="px-2 py-2 text-center font-semibold">Questions</th>
                <th className="min-w-[160px] px-3 py-2 font-semibold">Standards</th>
              </tr>
            </thead>
            <tbody>
              {cov.rows.map((r) => (
                <tr key={r.outcome.id} className="border-b border-line last:border-0">
                  <td className="sticky left-0 z-10 bg-surface px-3 py-2">
                    <div className="flex items-start gap-2">
                      {r.outcome.code && <Badge tone="accent" className="shrink-0">{r.outcome.code}</Badge>}
                      <span className="text-fg">{r.outcome.text}</span>
                    </div>
                  </td>
                  {r.cells.map((refs, i) => (
                    <td key={i} className="px-1 py-1 text-center">
                      <button type="button" disabled={!refs.length}
                        aria-label={`${refs.length} objective${refs.length === 1 ? "" : "s"} for ${r.outcome.code || r.outcome.text} in ${cov.columns[i]!.title}`}
                        onClick={() => setCell({ outcome: r.outcome, title: cov.columns[i]!.title, refs })}
                        className={clsx("h-8 w-full rounded-md tabular-nums", refs.length ? "font-semibold text-fg hover:ring-2 hover:ring-accent/40" : "text-subtle")}
                        style={refs.length ? { background: `color-mix(in srgb, var(--color-accent) ${15 + Math.round((refs.length / max) * 45)}%, transparent)` } : undefined}>
                        {refs.length || "·"}
                      </button>
                    </td>
                  ))}
                  <td className={clsx("px-2 py-2 text-center tabular-nums", r.lessons === 0 && "font-semibold text-danger")}>{r.lessons}</td>
                  <td className={clsx("px-2 py-2 text-center tabular-nums", r.questions === 0 && "font-semibold text-warning")}
                    title={r.assessments.length ? `In: ${r.assessments.map((a) => a.title).join(", ")}` : undefined}>
                    {r.questions ?? "—"}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {r.standards.map((s) => <span key={s.id} title={`${s.frameworkName}: ${s.text}`}><Badge>{s.code || s.text.slice(0, 18)}</Badge></span>)}
                      {data.standards.size > 0 && (
                        <button type="button" onClick={() => setLinking(r.outcome)} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] text-accent hover:bg-hover">
                          <Link2 size={12} /> {r.standards.length ? "Edit" : "Link"}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <BloomSpread cov={cov} />
      </div>

      <Findings cov={cov} course={course} lessons={lessons} hasAssessments={!!data.assessed} onOpenLesson={(id) => navigate("lessons", { lessonId: id })} />

      {cell && (
        <Dialog title={`${cell.outcome.code || "Outcome"} in ${cell.title}`} onClose={() => setCell(null)} width={560}>
          <p className="mb-3 text-[12.5px] text-muted">{cell.outcome.text}</p>
          <ObjectiveList refs={cell.refs} onOpenLesson={(id) => { setCell(null); navigate("lessons", { lessonId: id }); }} />
        </Dialog>
      )}
      {linking && (
        <LinkStandardsDialog outcome={linking} frameworks={data.frameworks}
          linked={data.links.filter((l) => l.outcomeId === linking.id).map((l) => l.standardId)}
          onClose={() => setLinking(null)} onSaved={() => { setLinking(null); void data.reloadLinks(); }} />
      )}
      {exporting && <ReportDialog course={course} cov={cov} onClose={() => setExporting(false)} />}
    </div>
  );
}

function Tile({ label, value, hint, warn }: { label: string; value: string; hint?: string; warn?: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-3">
      <div className="text-[11.5px] text-muted">{label}</div>
      <div className={clsx("mt-1 text-xl font-semibold tabular-nums", warn && "text-warning")}>{value}</div>
      {hint && <div className="text-[11px] text-subtle">{hint}</div>}
    </div>
  );
}

function BloomSpread({ cov }: { cov: Coverage }) {
  const levels = Object.keys(BLOOM_LABEL) as Array<keyof typeof BLOOM_LABEL>;
  if (!cov.rows.some((r) => r.objectives.length)) return null;
  return (
    <div className="rounded-xl border border-line bg-surface p-3">
      <h3 className="mb-2 text-[12.5px] font-semibold">Thinking levels per outcome (Bloom)</h3>
      <div className="space-y-1.5">
        {cov.rows.filter((r) => r.objectives.length).map((r) => (
          <div key={r.outcome.id} className="flex items-center gap-2 text-[12px]">
            <span className="w-16 shrink-0 truncate text-muted" title={r.outcome.text}>{r.outcome.code || r.outcome.text}</span>
            <div className="flex h-4 flex-1 overflow-hidden rounded-full bg-surface-2">
              {levels.map((b) => {
                const n = r.blooms[b] ?? 0;
                return n ? <div key={b} title={`${BLOOM_LABEL[b].label}: ${n}`} style={{ width: `${(n / r.objectives.length) * 100}%`, background: BLOOM_LABEL[b].color }} /> : null;
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-muted">
        {levels.map((b) => <span key={b} className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full" style={{ background: BLOOM_LABEL[b].color }} />{BLOOM_LABEL[b].label}</span>)}
      </div>
    </div>
  );
}

function ObjectiveList({ refs, onOpenLesson }: { refs: ObjectiveRef[]; onOpenLesson: (id: string) => void }) {
  return (
    <ul className="space-y-1.5">
      {refs.map((r) => (
        <li key={r.objectiveId} className="flex items-start gap-2 text-[12.5px]">
          <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full" style={{ background: BLOOM_LABEL[r.bloom].color }} title={BLOOM_LABEL[r.bloom].label} />
          <span className="min-w-0 flex-1">{r.text}</span>
          <button type="button" className="shrink-0 text-[11.5px] text-accent hover:underline" onClick={() => onOpenLesson(r.lessonId)}>{r.lessonTitle}</button>
        </li>
      ))}
    </ul>
  );
}

function Findings({ cov, course, lessons, hasAssessments, onOpenLesson }: {
  cov: Coverage; course: Course; lessons: Lesson[]; hasAssessments: boolean; onOpenLesson: (id: string) => void;
}) {
  const f = cov.findings;
  const linkObjective = (ref: ObjectiveRef, outcomeId: string) => {
    const l = lessons.find((x) => x.id === ref.lessonId);
    if (!l) return;
    useWorkspace.getState().updateLesson(l.id, { objectives: l.objectives.map((o) => (o.id === ref.objectiveId ? { ...o, outcomeId } : o)) });
  };
  const label = (o: Outcome) => [o.code, o.text].filter(Boolean).join(" ");
  const sections = [
    { key: "notTaught", show: f.notTaught.length > 0, title: `Not taught in any lesson (${f.notTaught.length})`, body: <ul className="space-y-1">{f.notTaught.map((o) => <li key={o.id}>{label(o)}</li>)}</ul> },
    { key: "notAssessed", show: hasAssessments && f.notAssessed.length > 0, title: `No assessment question (${f.notAssessed.length})`, body: <ul className="space-y-1">{f.notAssessed.map((o) => <li key={o.id}>{label(o)}</li>)}</ul> },
    { key: "lowerOnly", show: f.lowerOnly.length > 0, title: `Only at Remember / Understand (${f.lowerOnly.length})`, body: <ul className="space-y-1">{f.lowerOnly.map((o) => <li key={o.id}>{label(o)}</li>)}</ul> },
    {
      key: "unlinked", show: f.unlinked.length > 0, title: `Objectives with no outcome (${f.unlinked.length})`, body: (
        <ul className="space-y-2">
          {f.unlinked.map((r) => (
            <li key={r.objectiveId}>
              <div>{r.text} <button type="button" className="text-[11.5px] text-accent hover:underline" onClick={() => onOpenLesson(r.lessonId)}>{r.lessonTitle}</button></div>
              <select className={inputCls("mt-1 h-7 w-full text-[12px]")} value="" aria-label={`Outcome for "${r.text}"`} onChange={(e) => e.target.value && linkObjective(r, e.target.value)}>
                <option value="">Link to an outcome…</option>
                {course.outcomes.map((o) => <option key={o.id} value={o.id}>{label(o).slice(0, 80)}</option>)}
              </select>
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: "repeated", show: f.repeated.length > 0, title: `Repeated objectives (${f.repeated.length})`, body: (
        <ul className="space-y-2">
          {f.repeated.map((g) => (
            <li key={g[0]!.objectiveId} className="rounded-lg border border-line p-2">
              <ObjectiveList refs={g} onOpenLesson={onOpenLesson} />
            </li>
          ))}
        </ul>
      ),
    },
    { key: "noStandard", show: f.noStandard.length > 0, title: `No standard linked (${f.noStandard.length})`, body: <ul className="space-y-1">{f.noStandard.map((o) => <li key={o.id}>{label(o)}</li>)}</ul> },
    ...f.uncoveredStandards.map((u) => ({
      key: `std-${u.frameworkId}`, show: true, title: `${u.frameworkName}: standards not met (${u.standards.length})`,
      body: <ul className="space-y-1">{u.standards.map((s) => <li key={s.id}><b className="font-medium">{s.code}</b> {s.text}</li>)}</ul>,
    })),
  ].filter((s) => s.show);

  return (
    <aside className="space-y-3">
      <h2 className="flex items-center gap-2 text-[14px] font-semibold"><ListChecks size={16} /> Findings</h2>
      {sections.length === 0 && (
        <div className="flex items-center gap-2 rounded-xl border border-line bg-surface p-3 text-[12.5px] text-muted">
          <BookOpenCheck size={16} className="text-success" /> Every outcome is taught and every objective is linked. Nothing repeated.
        </div>
      )}
      {sections.map((s) => (
        <details key={s.key} open className="rounded-xl border border-line bg-surface">
          <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-[12.5px] font-semibold">
            <AlertTriangle size={14} className="text-warning" /> {s.title}
          </summary>
          <div className="border-t border-line px-3 py-2 text-[12.5px] text-muted">{s.body}</div>
        </details>
      ))}
    </aside>
  );
}

// ───────────────────────────── export ─────────────────────────────

function matrix(cov: Coverage): { header: string[]; rows: string[][] } {
  return {
    header: ["Code", "Outcome", ...cov.columns.map((c) => c.title), "Lessons", "Questions", "Standards"],
    rows: cov.rows.map((r) => [
      r.outcome.code, r.outcome.text, ...r.cells.map((c) => String(c.length)), String(r.lessons),
      r.questions === null ? "" : String(r.questions), r.standards.map((s) => s.code || s.text).join("; "),
    ]),
  };
}

async function exportCsv(course: Course, cov: Coverage) {
  const m = matrix(cov);
  const csv = toCSV(m.header, m.rows);
  const name = safeFileName(`${course.code || course.name} outcome coverage`, "csv");
  if (!isDesktop) {
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    a.click();
    URL.revokeObjectURL(url);
    return;
  }
  try {
    const saved = await api.saveTextFile(name, "CSV", "csv", csv);
    if (saved) showToast({ message: `Saved ${saved}.` });
  } catch (e) {
    showToast({ message: errorMessage(e) });
  }
}

export function reportBlocks(cov: Coverage): Block[] {
  const m = matrix(cov);
  const f = cov.findings;
  const list = (items: string[]): Block => ({ type: "list", ordered: false, items: items.map((t) => [{ text: t }]) });
  const label = (o: Outcome) => [o.code, o.text].filter(Boolean).join(" ");
  const blocks: Block[] = [
    { type: "heading", level: 1, text: "Coverage" },
    { type: "paragraph", runs: [{ text: "Lesson objectives linked to each outcome, per unit; lessons that teach it; assessment questions that test it; standards it meets." }] },
    // Code and outcome text get room; the count columns stay narrow.
    { type: "table", header: m.header, rows: m.rows, widths: m.header.map((_, i) => (i === 0 ? 0.7 : i === 1 ? 3.2 : i === m.header.length - 1 ? 1.2 : 0.9)) },
    { type: "heading", level: 1, text: "Findings" },
  ];
  const add = (title: string, items: string[]) => {
    if (!items.length) return;
    blocks.push({ type: "heading", level: 2, text: `${title} (${items.length})` }, list(items));
  };
  add("Not taught in any lesson", f.notTaught.map(label));
  add("No assessment question", f.notAssessed.map(label));
  add("Only at Remember / Understand", f.lowerOnly.map(label));
  add("Objectives with no outcome", f.unlinked.map((r) => `${r.text} (${r.lessonTitle})`));
  add("Repeated objectives", f.repeated.map((g) => g.map((r) => `"${r.text}" (${r.lessonTitle})`).join(" · ")));
  add("No standard linked", f.noStandard.map(label));
  for (const u of f.uncoveredStandards) add(`${u.frameworkName}: standards not met`, u.standards.map((s) => `${s.code} ${s.text}`.trim()));
  if (blocks.length === 4) blocks.push({ type: "paragraph", runs: [{ text: "Every outcome is taught and every objective is linked. Nothing repeated." }] });
  return blocks;
}

function ReportDialog({ course, cov, onClose }: { course: Course; cov: Coverage; onClose: () => void }) {
  const [format, setFormat] = useState<ExportFormat>("pdf");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const doc = {
        title: `${[course.code, course.name].filter(Boolean).join(" · ")}: outcome coverage`,
        subtitle: new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" }),
        meta: [["Outcomes", String(cov.rows.length)], ["Units", String(cov.columns.length)]] as Array<[string, string]>,
        blocks: reportBlocks(cov),
        paper: defaultPaper(),
      };
      const saved = await api.exportDocument(doc, format, safeFileName(`${course.code || course.name} outcome coverage`, format));
      if (saved) {
        showToast({ message: `Saved ${saved.name}.`, action: { label: "Open", run: () => void api.openExported(saved.path) } });
        onClose();
      }
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Export the coverage report" onClose={onClose} width={440}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" icon={FileDown} disabled={busy || !isDesktop} onClick={() => void run()}>{busy ? "Saving…" : "Save"}</Button></>}>
      <p className="mb-3 text-[13px] text-muted">The matrix and the findings, as they are now.</p>
      <div className="flex gap-2" role="radiogroup" aria-label="Format">
        {(["pdf", "docx"] as const).map((f) => (
          <button key={f} type="button" role="radio" aria-checked={format === f} onClick={() => setFormat(f)}
            className={clsx("flex-1 rounded-lg border px-3 py-2 text-[13px] font-medium", format === f ? "border-accent bg-accent-soft text-accent" : "border-line hover:bg-hover")}>
            {f === "pdf" ? "PDF" : "Word"}
          </button>
        ))}
      </div>
      {!isDesktop && <p className="mt-3 text-[12px] text-subtle">Saving a report works in the desktop app.</p>}
    </Dialog>
  );
}
