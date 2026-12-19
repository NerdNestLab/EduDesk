import clsx from "clsx";
import { AlertTriangle, CheckCircle2, FileDown, FileSpreadsheet, FileUp } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Card, inputCls } from "@/components/ui";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import type { ID } from "@/core/data/types";
import { CSV_DATASETS, exportCSV, planImport, type CsvDataset, type ImportPlan } from "@/core/export/csv";
import { showToast } from "@/shell/Toasts";

const COURSE_BOUND: CsvDataset[] = ["lessons", "deadlines", "references"];

/** Lists in and out of spreadsheets (CSV). The full backup archive lives in Storage & backups. */
export function TransferSection() {
  const ws = useWorkspace();
  const courses = ws.courses.filter((c) => !c.archived);
  const [dataset, setDataset] = useState<CsvDataset>("lessons");
  const [courseId, setCourseId] = useState<ID | "">("");
  const [busy, setBusy] = useState(false);
  // Planned once when the file is read, so the preview and the import use the same new ids.
  const [importing, setImporting] = useState<{ name: string; plan: ImportPlan } | null>(null);
  const open = (name: string, text: string) => setImporting({ name, plan: planImport(text, dataset, useWorkspace.getState(), courseId || null) });
  const meta = CSV_DATASETS.find((d) => d.id === dataset)!;
  const course = courses.find((c) => c.id === courseId);

  const exportNow = async () => {
    const text = exportCSV(ws, dataset, COURSE_BOUND.includes(dataset) ? courseId || null : null);
    const name = `${course && COURSE_BOUND.includes(dataset) ? `${course.code} ` : ""}${meta.label}.csv`.replace(/[\\/:*?"<>|]+/g, "-");
    setBusy(true);
    try {
      if (isDesktop) {
        // Lesson text and notes may mention students by name: those are hidden in the file.
        const saved = await api.saveTextFile(name, "CSV spreadsheet", "csv", text, true);
        if (saved) showToast({ message: `Saved “${saved}”.` });
      } else {
        const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
        Object.assign(document.createElement("a"), { href: url, download: name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (e) {
      showToast({ message: `Could not export: ${errorMessage(e)}` });
    } finally {
      setBusy(false);
    }
  };

  const pickFile = async () => {
    if (!isDesktop) {
      const input = Object.assign(document.createElement("input"), { type: "file", accept: ".csv,text/csv" });
      input.onchange = () => {
        const f = input.files?.[0];
        if (f) void f.text().then((text) => open(f.name, text));
      };
      input.click();
      return;
    }
    try {
      const picked = await api.openTextFile("CSV spreadsheet", "csv");
      if (picked) open(picked.name, picked.contents);
    } catch (e) {
      showToast({ message: `Could not read the file: ${errorMessage(e)}` });
    }
  };

  return (
    <div className="space-y-4">
      <Card title="Spreadsheets (CSV)" icon={FileSpreadsheet}>
        <p className="mb-4 text-[13px] text-muted">
          Move lists between EduDesk and Excel, LibreOffice or Google Sheets. Importing only adds new items, after a preview; it never changes or removes anything you have.
          Student records are not part of these lists, and names of your students that appear in lesson text are replaced with “[student]”.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr]">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted">List</span>
            <select className={inputCls()} value={dataset} onChange={(e) => setDataset(e.target.value as CsvDataset)}>
              {CSV_DATASETS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
            <span className="text-[11px] text-subtle">{meta.hint}</span>
          </label>
          {COURSE_BOUND.includes(dataset) && (
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted">Course</span>
              <select className={inputCls()} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
                <option value="">All courses</option>
                {courses.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
              </select>
              {dataset === "lessons" && <span className="text-[11px] text-subtle">Imported lessons go into this course unless the file has a Course column.</span>}
            </label>
          )}
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button icon={FileDown} disabled={busy} onClick={() => void exportNow()}>Export {meta.label.toLowerCase()}</Button>
          {meta.importable && <Button icon={FileUp} onClick={() => void pickFile()}>Import {meta.label.toLowerCase()}…</Button>}
        </div>
      </Card>
      {importing && (
        <ImportPreview
          fileName={importing.name}
          plan={importing.plan}
          what={meta.label.toLowerCase()}
          onClose={() => setImporting(null)}
        />
      )}
    </div>
  );
}

function ImportPreview({ fileName, plan, what, onClose }: { fileName: string; plan: ImportPlan; what: string; onClose: () => void }) {
  const addImportedRows = useWorkspace((s) => s.addImportedRows);
  const good = plan.lessons.length + plan.deadlines.length + plan.todos.length;
  const bad = plan.rows.filter((r) => r.error).length;
  const run = () => {
    addImportedRows(plan);
    showToast({ message: `Imported ${good} ${what}${plan.units.length ? ` and ${plan.units.length} new unit${plan.units.length === 1 ? "" : "s"}` : ""}.` });
    onClose();
  };
  return (
    <Dialog
      title={`Import ${what} from “${fileName}”`}
      onClose={onClose}
      width={640}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={FileUp} disabled={good === 0} onClick={run}>
            {bad ? `Import ${good}, skip ${bad}` : `Import ${good}`}
          </Button>
        </>
      }
    >
      {plan.problem ? (
        <p className="flex items-start gap-2 text-[13px] text-danger"><AlertTriangle size={16} className="mt-0.5 shrink-0" /> {plan.problem}</p>
      ) : (
        <>
          <p className="mb-3 text-[13px] text-muted">
            {good} of {plan.rows.length} rows can be imported{plan.units.length ? `; ${plan.units.length} unit${plan.units.length === 1 ? "" : "s"} will be created (${plan.units.map((u) => u.title).join(", ")})` : ""}.
            {bad ? " Rows with a problem are skipped: fix them in the file and import it again if you need them." : ""}
          </p>
          <ul className="max-h-[48vh] overflow-y-auto rounded-lg border border-line">
            {plan.rows.map((r) => (
              <li key={r.line} className={clsx("flex items-start gap-2 border-b border-line px-3 py-1.5 text-[13px] last:border-0", r.error && "bg-danger/5")}>
                <span className="w-8 shrink-0 pt-px text-right text-[11px] tabular-nums text-subtle">{r.line}</span>
                {r.error ? <AlertTriangle size={14} className="mt-0.5 shrink-0 text-danger" /> : <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-success" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-fg">{r.label}</span>
                  <span className={clsx("block text-[11px]", r.error ? "text-danger" : "text-subtle")}>{r.error ?? r.detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Dialog>
  );
}
