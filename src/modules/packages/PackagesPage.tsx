import clsx from "clsx";
import { AlertTriangle, FileDown, FolderOpen, History, Info, LoaderCircle, PackageOpen, PackagePlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, EmptyState, Field, inputCls, PageHeader, Tabs, Toggle } from "@/components/ui";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { reloadWorkspace } from "@/core/data/boot";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { courseLabel } from "@/core/analytics/logic";
import { packagesApi } from "@/core/packages/api";
import { choiceProblems, countsLine, DEFAULT_OPTIONS, defaultChoices, describeCounts, formatBytes, OPTION_LABEL, OPTION_ORDER, previewNotes } from "@/core/packages/logic";
import type { ExportSummary, ImportChoices, ImportRecord, PackageOptions, PackagePreview } from "@/core/packages/types";
import { useUI } from "@/core/state/ui";
import { today } from "@/core/students/store";
import { showToast } from "@/shell/Toasts";

type Tab = "export" | "import";

export function PackagesPage() {
  const [tab, setTab] = useState<Tab>("export");
  return (
    <div className="mx-auto max-w-[1080px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Course Packages"
        subtitle="Share a whole course as one .edupkg file, or bring one in. Packages never hold students, grades or attendance, and an import never changes what is already here."
      />
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[
        { id: "export", label: "Share a course", icon: PackagePlus },
        { id: "import", label: "Import a package", icon: PackageOpen },
      ]} />
      <div className="mt-5">
        {tab === "export" ? <ExportPanel /> : <ImportPanel />}
      </div>
    </div>
  );
}

// ───────────── export ─────────────

/** Current courses first, then master courses, then archived ones. */
const rank = (c: { archived: boolean; isMaster: boolean }) => (c.archived ? 2 : c.isMaster ? 1 : 0);

function ExportPanel() {
  const courses = useWorkspace((s) => s.courses);
  const terms = useWorkspace((s) => s.terms);
  const sorted = useMemo(() => [...courses].sort((a, b) => rank(a) - rank(b)), [courses]);
  const [courseId, setCourseId] = useState(sorted[0]?.id ?? "");
  const [options, setOptions] = useState<PackageOptions>(DEFAULT_OPTIONS);
  const [summary, setSummary] = useState<ExportSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const course = courses.find((c) => c.id === courseId);

  useEffect(() => {
    if (!courseId) return;
    let live = true;
    const t = setTimeout(() => {
      packagesApi.summary(courseId, options).then(
        (s) => { if (live) { setSummary(s); setError(null); } },
        (e) => { if (live) setError(errorMessage(e)); },
      );
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [courseId, options]);

  const save = async () => {
    if (!course) return;
    setBusy(true);
    try {
      const saved = await packagesApi.exportCourse(course.id, options, courseLabel(course));
      if (saved) showToast({ message: `Saved ${saved.name}.` });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  if (!courses.length) {
    return <EmptyState icon={PackagePlus} title="No courses yet">Make a course first; then you can share it here as a package.</EmptyState>;
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <Card title="What to include" icon={PackagePlus}>
        <div className="space-y-4">
          <Field label="Course">
            <select className={inputCls("w-full max-w-md")} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              {sorted.map((c) => {
                const term = terms.find((t) => t.id === c.termId);
                const tag = c.isMaster ? " (master course)" : c.archived ? " (archived)" : term ? ` (${term.name})` : "";
                return <option key={c.id} value={c.id}>{courseLabel(c)}{tag}</option>;
              })}
            </select>
          </Field>
          <p className="text-[12px] text-muted">Always included: the course's details, learning outcomes, units, chapters and lessons with their objectives, sections and timeline.</p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {OPTION_ORDER.map((k) => (
              <label key={k} className="flex items-start gap-2 text-[13px] text-fg">
                <input type="checkbox" className="mt-0.5" checked={options[k]} onChange={(e) => setOptions((o) => ({ ...o, [k]: e.target.checked }))} />
                <span>
                  {OPTION_LABEL[k].label}
                  {OPTION_LABEL[k].hint && <span className="block text-[11px] text-subtle">{OPTION_LABEL[k].hint}</span>}
                </span>
              </label>
            ))}
          </div>
        </div>
      </Card>
      <Card title="The package" icon={FileDown}>
        {error ? <p className="text-xs text-danger">{error}</p> : !summary ? <p className="text-[13px] text-muted">Counting…</p> : (
          <div className="space-y-3">
            <ul className="space-y-1 text-[13px]">
              {describeCounts(summary.counts).map((c) => (
                <li key={c.key} className="flex justify-between gap-2"><span className="inline-block text-muted first-letter:uppercase">{c.label}</span><span className="tabular-nums text-fg">{c.n}</span></li>
              ))}
            </ul>
            {summary.files > 0 && <p className="text-[12px] text-muted">Files: {formatBytes(summary.fileBytes)} in all.</p>}
            <p className="text-[12px] text-muted">Student names typed into the course's text are replaced by “[student]”.</p>
            <Button variant="primary" icon={busy ? LoaderCircle : FileDown} disabled={busy || !course || !isDesktop} onClick={() => void save()}>
              {busy ? "Saving…" : "Save package…"}
            </Button>
            {!isDesktop && <p className="text-[12px] text-subtle">Saving packages works in the desktop app.</p>}
          </div>
        )}
      </Card>
    </div>
  );
}

// ───────────── import ─────────────

function ImportPanel() {
  const [history, setHistory] = useState<ImportRecord[] | null>(null);
  const [preview, setPreview] = useState<PackagePreview | null>(null);
  const [checking, setChecking] = useState(false);

  const reload = useCallback(async () => {
    try {
      setHistory(await packagesApi.history());
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  const choose = async () => {
    setChecking(true);
    try {
      const p = await packagesApi.inspect();
      if (p) setPreview(p);
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="space-y-4">
      {preview ? (
        <ImportPreview preview={preview} onCancel={() => setPreview(null)} onDone={() => { setPreview(null); void reload(); }} />
      ) : (
        <Card title="Bring in a course" icon={PackageOpen}>
          <p className="max-w-2xl text-[13px] text-muted">
            Choose a .edupkg file. Every part of it is checked first and you see what it holds before anything is added.
            It becomes a new course with its own copies of everything; nothing already here is overwritten.
          </p>
          <div className="mt-3 flex items-center gap-3">
            <Button variant="primary" icon={checking ? LoaderCircle : FolderOpen} disabled={checking || !isDesktop} onClick={() => void choose()}>
              {checking ? "Checking the package…" : "Choose a package…"}
            </Button>
            {!isDesktop && <span className="text-[12px] text-subtle">Opening packages works in the desktop app.</span>}
          </div>
        </Card>
      )}
      <Card title="Imported on this computer" icon={History}>
        {history && history.length === 0 ? <p className="text-[13px] text-muted">Nothing imported yet.</p> : (
          <ul className="divide-y divide-line">
            {(history ?? []).map((h) => <HistoryRow key={h.id} h={h} />)}
          </ul>
        )}
      </Card>
    </div>
  );
}

function HistoryRow({ h }: { h: ImportRecord }) {
  const navigate = useUI((s) => s.navigate);
  return (
    <li className="flex flex-wrap items-center gap-2 py-2 text-[13px]">
      <span className="font-medium text-fg">{h.title}</span>
      <span className="text-muted">from {h.fileName}</span>
      <span className="text-subtle">· {new Date(h.importedAt).toLocaleString()}</span>
      {h.replacedCourseId && <Badge tone="info">Replaced an earlier copy</Badge>}
      <span className="flex-1" />
      {h.coursePresent && h.courseId ? (
        <Button size="sm" variant="ghost" onClick={() => navigate("courses", { courseId: h.courseId! })}>Open course</Button>
      ) : <Badge>In the Trash or deleted</Badge>}
    </li>
  );
}

/** The checked package and the teacher's choices; also used by the Community Library. */
export function ImportPreview({ preview: p, onCancel, onDone }: { preview: PackagePreview; onCancel: () => void; onDone: () => void }) {
  const terms = useWorkspace((s) => s.terms);
  const years = useWorkspace((s) => s.years);
  const navigate = useUI((s) => s.navigate);
  const [choices, setChoices] = useState<ImportChoices>(() => defaultChoices(p, terms, today()));
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const notes = previewNotes(p);
  const problems = choiceProblems(choices, p, confirmed);
  const replacing = p.previous.find((x) => x.importId === choices.replaceImportId);
  const sortedTerms = [...terms].sort((a, b) => b.startDate.localeCompare(a.startDate));

  const run = async () => {
    setBusy(true);
    try {
      const done = await track(() => packagesApi.importPackage({ ...choices, name: choices.name?.trim() || null }));
      await reloadWorkspace();
      onDone();
      showToast({
        message: `Imported "${done.courseName}"${done.replacedCourseId ? "; the earlier copy is in the Trash" : ""}.`,
        action: { label: "Open course", run: () => navigate("courses", { courseId: done.courseId }) },
      });
    } catch (e) {
      // The package must be chosen again after a failed import (it is read once).
      showToast({ message: errorMessage(e) });
      onCancel();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={p.title || p.fileName} icon={PackageOpen} actions={<Badge tone="success">Checked</Badge>}>
      <div className="space-y-4">
        <p className="text-[12px] text-muted">
          {p.fileName} · made {new Date(p.createdAt).toLocaleDateString()} with EduDesk {p.appVersion} · {formatBytes(p.totalBytes)}
          {p.source.isMaster && " · a master course"}
        </p>
        <div>
          <div className="mb-1 text-xs font-medium text-muted">It holds</div>
          <p className="text-[13px] text-fg">{countsLine(p.counts)}.</p>
          {p.files > 0 && <p className="mt-0.5 text-[12px] text-muted">{p.files} file{p.files === 1 ? "" : "s"}{p.filesPresent ? `, ${p.filesPresent} already on this computer` : ""}.</p>}
        </div>
        {notes.length > 0 && (
          <ul className="space-y-1.5">
            {notes.map((n) => (
              <li key={n.text} className={clsx("flex items-start gap-2 text-[13px]", n.tone === "warning" ? "text-warning" : "text-muted")}>
                {n.tone === "warning" ? <AlertTriangle size={14} className="mt-0.5 shrink-0" /> : <Info size={14} className="mt-0.5 shrink-0" />}
                <span>{n.text}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-3">
          <Field label="Course name">
            <input className={inputCls("w-72")} maxLength={200} placeholder={p.source.name} value={choices.name ?? ""} onChange={(e) => setChoices({ ...choices, name: e.target.value })} />
          </Field>
          <Field label="Term">
            <select className={inputCls("w-64")} value={choices.termId ?? ""} onChange={(e) => setChoices({ ...choices, termId: e.target.value || null })}>
              <option value="">None: a master course</option>
              {sortedTerms.map((t) => {
                const y = years.find((x) => x.id === t.yearId);
                return <option key={t.id} value={t.id}>{t.name}{y ? ` (${y.name})` : ""}</option>;
              })}
            </select>
          </Field>
        </div>
        <div className="space-y-2">
          {p.libraryMatches > 0 && (
            <Toggle checked={choices.reuseLibrary} onChange={(v) => setChoices({ ...choices, reuseLibrary: v })} label="Use the library items already here instead of adding second copies" />
          )}
          {p.frameworksMatching.length > 0 && (
            <Toggle checked={choices.reuseFrameworks} onChange={(v) => setChoices({ ...choices, reuseFrameworks: v })} label="Use the standards frameworks already here (standards matched by code)" />
          )}
        </div>
        {p.previous.length > 0 && (
          <div className="rounded-lg border border-line p-3">
            <div className="mb-1.5 text-xs font-medium text-muted">This course was imported before</div>
            <label className="flex items-center gap-2 text-[13px] text-fg">
              <input type="radio" name="replace" checked={!choices.replaceImportId} onChange={() => { setChoices({ ...choices, replaceImportId: null }); setConfirmed(false); }} />
              Add it as another course
            </label>
            {p.previous.map((x) => (
              <label key={x.importId} className="mt-1 flex items-center gap-2 text-[13px] text-fg">
                <input type="radio" name="replace" checked={choices.replaceImportId === x.importId} onChange={() => { setChoices({ ...choices, replaceImportId: x.importId }); setConfirmed(false); }} />
                Replace “{x.courseName}” (imported {new Date(x.importedAt).toLocaleDateString()})
                {x.changedSince > 0 && <Badge tone="warning">{x.changedSince} changed since</Badge>}
              </label>
            ))}
            {replacing && (
              <label className="mt-2 flex items-start gap-2 text-[13px] text-warning">
                <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span>
                  “{replacing.courseName}” goes to the Trash, where you can restore it.
                  {replacing.changedSince > 0 && ` ${replacing.changedSince} of its units, chapters or lessons were changed after it was imported; those changes leave with it.`}
                </span>
              </label>
            )}
          </div>
        )}
        {problems.length > 0 && <p className="text-[12px] text-muted">{problems[0]}</p>}
        <div className="flex gap-2">
          <Button variant="primary" icon={busy ? LoaderCircle : PackageOpen} disabled={busy || problems.length > 0} onClick={() => void run()}>
            {busy ? "Importing…" : "Import"}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
        </div>
      </div>
    </Card>
  );
}
