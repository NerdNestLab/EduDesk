import { FileDown, LoaderCircle, Plus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Field, inputCls, textareaClass } from "@/components/ui";
import { assessmentsApi } from "@/core/assessments/api";
import { conceptMapsApi } from "@/core/conceptmaps/api";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { documentsApi } from "@/core/documents/api";
import { defaultPaper, safeFileName, type ExportFormat, type Paper } from "@/core/export/document";
import { portfolioApi } from "@/core/portfolio/api";
import { ALL_SECTIONS, emptyEntry, entryProblems, EVIDENCE_LABEL, formatRange, KIND_ORDER, KINDS, periods, portfolioDocument, reflectionEntry, reflectionsOf, SECTION_LABEL, toInput, type PortfolioSection } from "@/core/portfolio/logic";
import type { Entry, EntryInput, EntryKind, Evidence, EvidenceKind, ProfileRecord } from "@/core/portfolio/types";
import { today } from "@/core/students/store";
import { showToast } from "@/shell/Toasts";

interface Option { id: string; title: string; course: string | null }

const courseLabel = (courses: Array<{ id: string; code: string; name: string }>, id: string | null) => {
  const c = id ? courses.find((x) => x.id === id) : undefined;
  return c ? [c.code, c.name].filter(Boolean).join(" ") : null;
};

/** What can be linked as evidence, by kind (documents, maps and assessments are read when asked for). */
function useEvidenceOptions(kind: EvidenceKind) {
  const ws = useWorkspace();
  const [loaded, setLoaded] = useState<Partial<Record<EvidenceKind, Option[]>>>({});
  useEffect(() => {
    if (!["document", "concept_map", "assessment"].includes(kind) || loaded[kind]) return;
    const load = async (): Promise<Option[]> => {
      if (kind === "document") return (await documentsApi.list()).map((d) => ({ id: d.id, title: d.title, course: courseLabel(ws.courses, d.courseId) }));
      if (kind === "concept_map") return (await conceptMapsApi.list(null)).map((m) => ({ id: m.id, title: m.title, course: courseLabel(ws.courses, m.courseId) }));
      if (!isDesktop) return [];
      return (await assessmentsApi.bank()).assessments.map((a) => ({ id: a.id, title: a.title, course: courseLabel(ws.courses, a.courseId) }));
    };
    load().then((o) => setLoaded((cur) => ({ ...cur, [kind]: o })), (e) => showToast({ message: errorMessage(e) }));
  }, [kind]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo((): Option[] => {
    if (kind === "course") return ws.courses.filter((c) => !c.isMaster).map((c) => ({ id: c.id, title: [c.code, c.name].filter(Boolean).join(" "), course: null }));
    if (kind === "lesson") return ws.lessons.map((l) => ({ id: l.id, title: l.title || "Untitled lesson", course: courseLabel(ws.courses, l.courseId) }));
    if (kind === "resource") return ws.resources.map((r) => ({ id: r.id, title: r.title, course: null }));
    return loaded[kind] ?? [];
  }, [kind, ws.courses, ws.lessons, ws.resources, loaded]);
}

export function EntryDialog({ entry, defaultKind, onClose, onSaved }: { entry: Entry | null; defaultKind: EntryKind; onClose: () => void; onSaved: () => void }) {
  const [e, setE] = useState<EntryInput>(entry ? toInput(entry) : emptyEntry(defaultKind));
  // Titles of evidence already linked (new links get theirs from the picker).
  const [titles, setTitles] = useState<Record<string, Evidence | Option>>(() => Object.fromEntries((entry?.evidence ?? []).map((x) => [`${x.kind}:${x.id}`, x])));
  const [evKind, setEvKind] = useState<EvidenceKind>("course");
  const [evId, setEvId] = useState("");
  const [busy, setBusy] = useState(false);
  const options = useEvidenceOptions(evKind);
  const problems = entryProblems(e);
  const set = (patch: Partial<EntryInput>) => setE((cur) => ({ ...cur, ...patch }));

  const addEvidence = () => {
    const o = options.find((x) => x.id === evId);
    if (!o || e.evidence.some((x) => x.kind === evKind && x.id === o.id)) return;
    set({ evidence: [...e.evidence, { kind: evKind, id: o.id }] });
    setTitles((t) => ({ ...t, [`${evKind}:${o.id}`]: o }));
    setEvId("");
  };

  const save = async () => {
    setBusy(true);
    try {
      if (entry) await track(() => portfolioApi.save(entry.id, entry.revision, e));
      else await track(() => portfolioApi.create(e));
      onSaved();
    } catch (err) {
      showToast({ message: errorMessage(err) });
      setBusy(false);
    }
  };

  return (
    <Dialog title={entry ? "Edit entry" : "New portfolio entry"} onClose={onClose} width={680}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || problems.length > 0} onClick={() => void save()}>Save</Button></>}>
      <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1">
        <div className="flex flex-wrap gap-3">
          <Field label="Kind" hint={KINDS[e.kind].hint}>
            <select className={inputCls("w-64")} value={e.kind} onChange={(x) => set({ kind: x.target.value as EntryKind })}>
              {KIND_ORDER.map((k) => <option key={k} value={k}>{KINDS[k].label}</option>)}
            </select>
          </Field>
          {e.kind === "development" && (
            <Field label="Hours">
              <input type="number" min={0} max={10000} step={0.5} className={inputCls("w-28")} value={e.hours ?? ""}
                onChange={(x) => set({ hours: x.target.value === "" ? null : Number(x.target.value) })} />
            </Field>
          )}
        </div>
        <Field label="Title"><input className={inputCls("w-full")} maxLength={300} value={e.title} onChange={(x) => set({ title: x.target.value })} /></Field>
        <div className="flex flex-wrap gap-3">
          <Field label="Organisation"><input className={inputCls("w-72")} maxLength={300} value={e.organisation} onChange={(x) => set({ organisation: x.target.value })} /></Field>
          <Field label="From"><input type="date" className={inputCls("w-44")} value={e.startDate ?? ""} onChange={(x) => set({ startDate: x.target.value || null })} /></Field>
          <Field label="To" hint="Empty for ongoing roles."><input type="date" className={inputCls("w-44")} value={e.endDate ?? ""} onChange={(x) => set({ endDate: x.target.value || null })} /></Field>
        </div>
        <Field label="Description">
          <textarea className={textareaClass} rows={5} maxLength={20000} value={e.description} onChange={(x) => set({ description: x.target.value })} />
        </Field>
        <div>
          <div className="mb-1.5 text-xs font-medium text-muted">Evidence</div>
          {e.evidence.length === 0 && <p className="mb-2 text-[12px] text-subtle">Link courses, lessons, library items, documents, concept maps or assessments that show this work.</p>}
          <ul className="mb-2 space-y-1">
            {e.evidence.map((x) => {
              const t = titles[`${x.kind}:${x.id}`];
              return (
                <li key={`${x.kind}:${x.id}`} className="flex items-center gap-2 rounded-lg border border-line px-2 py-1 text-[13px]">
                  <span className="text-muted">{EVIDENCE_LABEL[x.kind]}:</span>
                  <span className="min-w-0 flex-1 truncate text-fg">{t?.title ?? x.id}{t?.course && x.kind !== "course" ? ` (${t.course})` : ""}</span>
                  <button type="button" aria-label="Remove this evidence" className="rounded p-0.5 text-muted hover:bg-hover hover:text-fg"
                    onClick={() => set({ evidence: e.evidence.filter((y) => !(y.kind === x.kind && y.id === x.id)) })}><X size={14} /></button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Add">
              <select className={inputCls("w-40")} value={evKind} onChange={(x) => { setEvKind(x.target.value as EvidenceKind); setEvId(""); }}>
                {(Object.keys(EVIDENCE_LABEL) as EvidenceKind[]).map((k) => <option key={k} value={k}>{EVIDENCE_LABEL[k]}</option>)}
              </select>
            </Field>
            <Field label="Item">
              <select className={inputCls("w-80")} value={evId} onChange={(x) => setEvId(x.target.value)}>
                <option value="">{options.length ? "Choose…" : "Nothing to link"}</option>
                {options.map((o) => <option key={o.id} value={o.id}>{o.title}{o.course ? ` · ${o.course}` : ""}</option>)}
              </select>
            </Field>
            <Button size="sm" icon={Plus} disabled={!evId} onClick={addEvidence}>Add</Button>
          </div>
        </div>
        {problems.length > 0 && e.title.trim() && <p className="text-[12px] text-danger">{problems.join(" ")}</p>}
      </div>
    </Dialog>
  );
}

export function ReflectionsDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const lessons = useWorkspace((s) => s.lessons);
  const courses = useWorkspace((s) => s.courses);
  const all = useMemo(() => reflectionsOf(lessons, courses), [lessons, courses]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const add = async () => {
    setBusy(true);
    let n = 0;
    try {
      for (const r of all.filter((x) => chosen.has(x.lessonId))) {
        await track(() => portfolioApi.create(reflectionEntry(r)));
        n++;
      }
      showToast({ message: `Added ${n} reflection${n === 1 ? "" : "s"} to your portfolio.` });
      onAdded();
    } catch (e) {
      showToast({ message: `${n ? `Added ${n}, then: ` : ""}${errorMessage(e)}` });
      setBusy(false);
      if (n) onAdded();
    }
  };

  return (
    <Dialog title="Reflections from your lessons" onClose={onClose} width={680}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={busy || chosen.size === 0} onClick={() => void add()}>Add {chosen.size || ""} as entries</Button></>}>
      {all.length === 0 ? (
        <p className="text-[13px] text-muted">None of your lessons has a reflection yet. Write one in a lesson's “Reflection (after class)” section.</p>
      ) : (
        <>
          <p className="mb-2 text-[12px] text-muted">Each becomes a reflection entry with its lesson as evidence. The lesson itself does not change.</p>
          <ul className="max-h-[55vh] space-y-1.5 overflow-y-auto pr-1">
            {all.map((r) => (
              <li key={r.lessonId}>
                <label className="flex items-start gap-2 rounded-lg border border-line p-2 text-[13px]">
                  <input type="checkbox" className="mt-1" checked={chosen.has(r.lessonId)}
                    onChange={(e) => setChosen((cur) => { const n = new Set(cur); if (e.target.checked) n.add(r.lessonId); else n.delete(r.lessonId); return n; })} />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium text-fg">{r.title}</span>
                    <span className="text-muted">{[r.course, r.date && formatRange(r.date, r.date)].filter(Boolean).map((x) => ` · ${x}`).join("")}</span>
                    <span className="mt-0.5 line-clamp-2 block text-muted">{r.text}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}

export function ExportPortfolioDialog({ profile, entries, onClose }: { profile: ProfileRecord; entries: Entry[]; onClose: () => void }) {
  const years = useWorkspace((s) => s.years);
  const terms = useWorkspace((s) => s.terms);
  const ps = useMemo(() => periods(today(), years, terms), [years, terms]);
  const [periodId, setPeriodId] = useState(ps[0]?.id ?? "");
  const period = ps.find((p) => p.id === periodId) ?? ps[0]!;
  const [sections, setSections] = useState<PortfolioSection[]>(ALL_SECTIONS);
  const [format, setFormat] = useState<ExportFormat>("pdf");
  const [paper, setPaper] = useState<Paper>(defaultPaper());
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const needsRecord = sections.includes("record") || sections.includes("strategies");
      const record = needsRecord ? await portfolioApi.teachingRecord(period.from, period.to) : null;
      const doc = portfolioDocument(profile, entries, record, { from: period.from, to: period.to, sections }, paper);
      if (!doc.blocks.length) {
        showToast({ message: "Nothing to print for this period and these sections." });
        return;
      }
      // Student names are hidden in everything printed, even text typed into an entry.
      const saved = await api.exportDocument(doc, format, safeFileName(`Teaching portfolio ${period.label}`, format), true);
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
    <Dialog title="Export your portfolio" onClose={onClose} width={600}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" icon={busy ? LoaderCircle : FileDown} disabled={busy || !isDesktop || !sections.length} onClick={() => void run()}>{busy ? "Saving…" : "Save"}</Button></>}>
      <div className="space-y-3">
        <div className="flex flex-wrap gap-3">
          <Field label="Period">
            <select className={inputCls("w-72")} value={periodId} onChange={(e) => setPeriodId(e.target.value)}>
              {ps.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </Field>
          <Field label="Format">
            <select className={inputCls("w-36")} value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
              <option value="pdf">PDF</option>
              <option value="docx">Word (.docx)</option>
            </select>
          </Field>
          <Field label="Paper">
            <select className={inputCls("w-32")} value={paper} onChange={(e) => setPaper(e.target.value as Paper)}>
              <option value="a4">A4</option>
              <option value="us-letter">US Letter</option>
            </select>
          </Field>
        </div>
        <p className="text-[12px] text-muted">{formatRange(period.from, period.to)}. Entries that overlap the period are included; undated ones always.</p>
        <div>
          <div className="mb-1.5 text-xs font-medium text-muted">Sections</div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {ALL_SECTIONS.map((s) => (
              <label key={s} className="flex items-center gap-2 text-[13px] text-fg">
                <input type="checkbox" checked={sections.includes(s)}
                  onChange={(e) => setSections((cur) => (e.target.checked ? ALL_SECTIONS.filter((x) => x === s || cur.includes(x)) : cur.filter((x) => x !== s)))} />
                {SECTION_LABEL[s]}
              </label>
            ))}
          </div>
        </div>
        <p className="text-[12px] text-muted">Student names are never printed; class sizes appear only while EduDesk is unlocked.</p>
        {!isDesktop && <p className="text-[12px] text-subtle">Exporting works in the desktop app.</p>}
      </div>
    </Dialog>
  );
}
