import clsx from "clsx";
import { Award, BookOpenCheck, ClipboardList, FileDown, Lock, NotebookPen, Plus, Trash2, UserRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, EmptyState, Field, inputCls, PageHeader, Tabs, textareaClass } from "@/components/ui";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { portfolioApi, previewTrashEntry } from "@/core/portfolio/api";
import { EVIDENCE_LABEL, formatRange, KIND_ORDER, KINDS, periods } from "@/core/portfolio/logic";
import type { Entry, EntryKind, ProfileRecord, TeachingRecord } from "@/core/portfolio/types";
import { today, useStudents } from "@/core/students/store";
import { showToast } from "@/shell/Toasts";
import { EntryDialog, ExportPortfolioDialog, ReflectionsDialog } from "./dialogs";

type Tab = "entries" | "record" | "profile";

export function PortfolioPage() {
  const [tab, setTab] = useState<Tab>("entries");
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const reload = useCallback(async () => {
    try {
      setEntries(await portfolioApi.list());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void reload();
    portfolioApi.profile().then(setProfile, (e) => setError(errorMessage(e)));
  }, [reload]);

  return (
    <div className="mx-auto max-w-[1180px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Teaching Portfolio"
        subtitle="Your professional record: what you taught, the development you did, your service and reflections, with evidence from your own work. Students never appear by name."
        actions={<Button variant="primary" icon={FileDown} disabled={!profile || !entries} onClick={() => setExporting(true)}>Export portfolio</Button>}
      />
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[
        { id: "entries", label: "Entries", icon: Award, count: entries?.length },
        { id: "record", label: "Teaching record", icon: ClipboardList },
        { id: "profile", label: "Profile", icon: UserRound },
      ]} />
      <div className="mt-5">
        {error && <p className="mb-3 text-xs text-danger">{error}</p>}
        {tab === "entries" && <Entries entries={entries} reload={reload} />}
        {tab === "record" && <RecordView />}
        {/* Kept while other tabs show, so a profile being written is not lost. */}
        <div hidden={tab !== "profile"}>{profile && <ProfileForm profile={profile} onSaved={setProfile} />}</div>
      </div>
      {exporting && profile && entries && <ExportPortfolioDialog profile={profile} entries={entries} onClose={() => setExporting(false)} />}
    </div>
  );
}

function Entries({ entries, reload }: { entries: Entry[] | null; reload: () => Promise<void> }) {
  const [kind, setKind] = useState<EntryKind | "">("");
  const [editing, setEditing] = useState<Entry | "new" | null>(null);
  const [picking, setPicking] = useState(false);
  const shown = (entries ?? []).filter((e) => !kind || e.kind === kind);

  const addSamples = async () => {
    try {
      const n = await track(() => portfolioApi.addSamples());
      await reload();
      showToast({ message: n ? `Added ${n} sample entries.` : "There is no sample course, or the sample entries are already there." });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  const trash = async (e: Entry) => {
    try {
      if (isDesktop) await track(() => api.trash("portfolio_entry", e.id));
      else previewTrashEntry(e.id, true);
      await reload();
      showToast({
        message: `Moved "${e.title}" to the Trash.`,
        action: {
          label: "Undo",
          run: () => {
            void (async () => {
              if (isDesktop) await track(() => api.trashRestore("portfolio_entry", e.id));
              else previewTrashEntry(e.id, false);
              await reload();
            })().catch((err) => showToast({ message: errorMessage(err) }));
          },
        },
      });
    } catch (err) {
      showToast({ message: errorMessage(err) });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Show">
          <select className={inputCls("w-64")} value={kind} onChange={(e) => setKind(e.target.value as EntryKind | "")}>
            <option value="">All entries</option>
            {KIND_ORDER.map((k) => <option key={k} value={k}>{KINDS[k].section}</option>)}
          </select>
        </Field>
        <div className="flex-1" />
        <Button icon={NotebookPen} onClick={() => setPicking(true)}>From lesson reflections</Button>
        <Button variant="primary" icon={Plus} onClick={() => setEditing("new")}>New entry</Button>
      </div>
      {entries && entries.length === 0 ? (
        <EmptyState icon={Award} title="Start your record"
          action={<div className="flex gap-2"><Button variant="primary" icon={Plus} onClick={() => setEditing("new")}>New entry</Button><Button variant="ghost" icon={BookOpenCheck} onClick={() => void addSamples()}>Add samples</Button></div>}>
          Add what you taught, workshops and courses you took (with hours), committee work, awards and reflections. Link each to evidence from your courses, lessons and library.
        </EmptyState>
      ) : (
        <div className="space-y-2">
          {shown.map((e) => (
            <div key={e.id} className="group rounded-xl border border-line bg-surface p-4">
              <div className="flex flex-wrap items-start gap-2">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEditing(e)}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[14px] font-semibold text-fg">{e.title}</span>
                    <Badge tone={e.kind === "development" ? "info" : e.kind === "reflection" ? "spark" : "neutral"}>{KINDS[e.kind].label}</Badge>
                    {e.isSample && <Badge>Sample</Badge>}
                  </div>
                  <div className="mt-0.5 text-[12px] text-muted">
                    {[e.organisation, formatRange(e.startDate, e.endDate), e.kind === "development" && e.hours != null ? `${e.hours} h` : ""].filter(Boolean).join(" · ")}
                  </div>
                  {e.description && <p className="mt-1.5 line-clamp-2 text-[13px] text-fg">{e.description}</p>}
                </button>
                <Button size="sm" variant="ghost" icon={Trash2} onClick={() => void trash(e)} aria-label={`Move "${e.title}" to the Trash`}>Move to Trash</Button>
              </div>
              {e.evidence.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {e.evidence.map((x) => (
                    <span key={`${x.kind}:${x.id}`} className={clsx("rounded-md border border-line px-1.5 py-0.5 text-[11px]", x.available ? "text-muted" : "text-subtle line-through")}
                      title={x.available ? undefined : "In the Trash; it is left out of the portfolio until it is restored."}>
                      {EVIDENCE_LABEL[x.kind]}: {x.title}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
          {entries && shown.length === 0 && <p className="text-[13px] text-muted">No entries of this kind.</p>}
        </div>
      )}
      {editing && <EntryDialog entry={editing === "new" ? null : editing} defaultKind={kind || "teaching"} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); void reload(); }} />}
      {picking && <ReflectionsDialog onClose={() => setPicking(false)} onAdded={() => { setPicking(false); void reload(); }} />}
    </div>
  );
}

function RecordView() {
  const years = useWorkspace((s) => s.years);
  const terms = useWorkspace((s) => s.terms);
  const ps = useMemo(() => periods(today(), years, terms), [years, terms]);
  const [periodId, setPeriodId] = useState(ps[0]?.id ?? "custom");
  const [from, setFrom] = useState(ps[0]?.from ?? today());
  const [to, setTo] = useState(ps[0]?.to ?? today());
  const [record, setRecord] = useState<TeachingRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lock = useStudents((s) => s.lock);

  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return;
    portfolioApi.teachingRecord(from, to).then((r) => { setRecord(r); setError(null); }, (e) => setError(errorMessage(e)));
  }, [from, to, lock.locked]);

  const pick = (id: string) => {
    setPeriodId(id);
    const p = ps.find((x) => x.id === id);
    if (p) { setFrom(p.from); setTo(p.to); }
  };
  const students = record?.studentsCounted && record.courses.some((c) => c.students != null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Period">
          <select className={inputCls("w-72")} value={periodId} onChange={(e) => pick(e.target.value)}>
            {ps.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            <option value="custom">Other dates</option>
          </select>
        </Field>
        <Field label="From"><input type="date" className={inputCls("w-44")} value={from} onChange={(e) => { setPeriodId("custom"); setFrom(e.target.value); }} /></Field>
        <Field label="To"><input type="date" className={inputCls("w-44")} value={to} onChange={(e) => { setPeriodId("custom"); setTo(e.target.value); }} /></Field>
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}
      {record && (
        <>
          <Card title="Courses" icon={ClipboardList}>
            {record.courses.length === 0 ? <p className="text-[13px] text-muted">No course has lessons or a term in this period.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead className="text-left text-[11px] uppercase tracking-wide text-subtle">
                    <tr><th className="py-1.5 pr-3">Course</th><th className="pr-3">Term</th><th className="pr-3">Lessons taught / planned</th><th className="pr-3">Assessments</th><th className="pr-3">Adapted lessons</th><th className="pr-3">Documents &amp; maps</th>{students && <th>Students</th>}</tr>
                  </thead>
                  <tbody>
                    {record.courses.map((c) => (
                      <tr key={c.courseId} className="border-t border-line">
                        <td className="py-1.5 pr-3 text-fg">{[c.code, c.name].filter(Boolean).join(" ")}</td>
                        <td className="pr-3 text-muted">{c.term ?? ""}</td>
                        <td className="pr-3">{c.lessonsTaught} / {c.lessonsPlanned}</td>
                        <td className="pr-3">{c.assessments}</td>
                        <td className="pr-3">{c.adaptations}</td>
                        <td className="pr-3">{c.documents + c.conceptMaps}</td>
                        {students && <td>{c.students ?? ""}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-[11px] text-subtle">
              Lessons are counted by their date; assessments, documents and maps by when they were made.
              {isDesktop && !record.studentsCounted && <><Lock size={11} className="mx-1 inline" />EduDesk is locked, so class sizes are left out.</>}
            </p>
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            <Card title="Differentiation strategies">
              {record.strategies.length === 0 ? <p className="text-[13px] text-muted">No adapted lessons in this period.</p> : (
                <ul className="space-y-1 text-[13px]">
                  {record.strategies.map((s) => <li key={s.strategy} className="flex justify-between gap-2"><span className="text-fg">{s.strategy}</span><span className="text-muted">{s.lessons} lesson{s.lessons === 1 ? "" : "s"}</span></li>)}
                </ul>
              )}
            </Card>
            <Card title="Professional development">
              <p className="text-[22px] font-semibold text-fg">{record.developmentHours} <span className="text-[13px] font-normal text-muted">hours recorded</span></p>
              <p className="mt-1 text-[12px] text-muted">From development entries that overlap this period.</p>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

function ProfileForm({ profile, onSaved }: { profile: ProfileRecord; onSaved: (p: ProfileRecord) => void }) {
  const [p, setP] = useState(profile);
  const [busy, setBusy] = useState(false);
  useEffect(() => setP(profile), [profile]);
  const dirty = JSON.stringify(p) !== JSON.stringify(profile);

  const save = async () => {
    setBusy(true);
    try {
      const saved = await track(() => portfolioApi.saveProfile({ name: p.name, role: p.role, institution: p.institution, statement: p.statement }, profile.updatedAt));
      onSaved(saved);
      showToast({ message: "Profile saved." });
    } catch (e) {
      showToast({ message: errorMessage(e) });
      if ((e as { code?: string })?.code === "conflict") onSaved(await portfolioApi.profile());
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Profile" icon={UserRound}>
      <div className="max-w-2xl space-y-3">
        <p className="text-[12px] text-muted">Printed at the top of your portfolio. Kept on this computer only.</p>
        <div className="flex flex-wrap gap-3">
          <Field label="Name on the portfolio"><input className={inputCls("w-72")} maxLength={200} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
          <Field label="Role"><input className={inputCls("w-72")} maxLength={300} value={p.role} placeholder="e.g. Senior Lecturer in Biology" onChange={(e) => setP({ ...p, role: e.target.value })} /></Field>
        </div>
        <Field label="Institution"><input className={inputCls("w-full")} maxLength={300} value={p.institution} onChange={(e) => setP({ ...p, institution: e.target.value })} /></Field>
        <Field label="Teaching statement" hint="Your approach to teaching, in your own words.">
          <textarea className={textareaClass} rows={8} maxLength={20000} value={p.statement} onChange={(e) => setP({ ...p, statement: e.target.value })} />
        </Field>
        <div className="flex gap-2">
          <Button variant="primary" disabled={!dirty || busy} onClick={() => void save()}>Save</Button>
          {dirty && <Button variant="ghost" onClick={() => setP(profile)}>Discard changes</Button>}
        </div>
      </div>
    </Card>
  );
}
