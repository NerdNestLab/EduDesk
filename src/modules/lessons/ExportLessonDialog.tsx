import clsx from "clsx";
import { FileDown, FileText, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Field } from "@/components/ui";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import type { Lesson, LessonSections } from "@/core/data/types";
import {
  DEFAULT_LESSON_EXPORT, SECTION_TITLES, defaultPaper, lessonDocument, safeFileName,
  type ExportFormat, type LessonExportOptions, type Paper,
} from "@/core/export/document";
import { CITE_STYLES } from "@/core/library/cite";
import { showToast } from "@/shell/Toasts";

const KEY = "edudesk.lessonExport";

/** The choices made last time, on this computer. */
function remembered(): LessonExportOptions & { format: ExportFormat } {
  const base = { ...DEFAULT_LESSON_EXPORT, paper: defaultPaper(), format: "pdf" as ExportFormat };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<typeof base> | null;
    return saved ? { ...base, ...saved } : base;
  } catch {
    return base;
  }
}

export function ExportLessonDialog({ lesson, onClose }: { lesson: Lesson; onClose: () => void }) {
  const course = useWorkspace((s) => s.courses.find((c) => c.id === lesson.courseId));
  const unit = useWorkspace((s) => s.units.find((u) => u.id === lesson.unitId));
  const resources = useWorkspace((s) => s.resources);
  const [o, setO] = useState(remembered);
  const [busy, setBusy] = useState(false);
  // Off only by choice, for this one export: lessons can mention students by name.
  const [hideStudents, setHideStudents] = useState(true);
  const set = (patch: Partial<typeof o>) => setO((x) => ({ ...x, ...patch }));
  const filled = SECTION_TITLES.filter((s) => lesson.sections[s.key]?.trim());
  const toggleSection = (k: keyof LessonSections) =>
    set({ sections: o.sections.includes(k) ? o.sections.filter((x) => x !== k) : [...o.sections, k] });

  const run = async () => {
    setBusy(true);
    try {
      localStorage.setItem(KEY, JSON.stringify(o));
      const doc = lessonDocument(lesson, { course, unitTitle: unit?.title, resources }, o);
      const name = safeFileName([course?.code, lesson.title || "Lesson"].filter(Boolean).join(" "), o.format);
      const saved = await api.exportDocument(doc, o.format, name, hideStudents);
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

  const Choice = <T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ id: T; label: string; hint?: string }>; onChange: (v: T) => void; label: string }) => (
    <div role="radiogroup" aria-label={label} className="flex gap-2">
      {options.map((x) => (
        <button key={x.id} role="radio" aria-checked={value === x.id} onClick={() => onChange(x.id)}
          className={clsx("flex-1 rounded-lg border px-3 py-2 text-left text-[13px]", value === x.id ? "border-accent bg-accent-soft" : "border-line hover:border-line-strong")}>
          <div className="font-medium">{x.label}</div>
          {x.hint && <div className="text-[11.5px] text-muted">{x.hint}</div>}
        </button>
      ))}
    </div>
  );
  const Check = ({ checked, onChange, children, disabled }: { checked: boolean; onChange: () => void; children: React.ReactNode; disabled?: boolean }) => (
    <label className={clsx("flex items-center gap-2 text-[13px]", disabled && "opacity-50")}>
      <input type="checkbox" checked={checked && !disabled} disabled={disabled} onChange={onChange} /> {children}
    </label>
  );

  return (
    <Dialog title="Export lesson" onClose={onClose} width={520}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon={busy ? LoaderCircle : FileDown} disabled={busy || !isDesktop} onClick={() => void run()}
          title={isDesktop ? undefined : "Exporting works in the desktop app"}>
          {busy ? "Preparing…" : `Export ${o.format === "pdf" ? "PDF" : "Word file"}…`}
        </Button>
      </>}>
      <div className="space-y-4">
        <Field label="Format">
          <Choice label="Format" value={o.format} onChange={(format) => set({ format })} options={[
            { id: "pdf", label: "PDF", hint: "To print or share as is" },
            { id: "docx", label: "Word (.docx)", hint: "To keep editing in Word or LibreOffice" },
          ]} />
        </Field>
        <Field label="Paper">
          <Choice<Paper> label="Paper" value={o.paper} onChange={(paper) => set({ paper })} options={[{ id: "a4", label: "A4" }, { id: "us-letter", label: "US Letter" }]} />
        </Field>
        <Field label="Include">
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
            <Check checked={o.objectives} disabled={!lesson.objectives.some((x) => x.text.trim())} onChange={() => set({ objectives: !o.objectives })}>Learning objectives</Check>
            <Check checked={o.timeline} disabled={!lesson.components.length} onChange={() => set({ timeline: !o.timeline })}>Timeline</Check>
            {filled.map((s) => (
              <Check key={s.key} checked={o.sections.includes(s.key)} onChange={() => toggleSection(s.key)}>{s.title}</Check>
            ))}
            <Check checked={o.references} disabled={!lesson.resources.length} onChange={() => set({ references: !o.references })}>References</Check>
          </div>
          {filled.length < SECTION_TITLES.length && (
            <p className="mt-1.5 text-[11.5px] text-subtle"><FileText size={11} className="mr-1 inline" />Empty sections are left out.</p>
          )}
        </Field>
        {isDesktop && (
          <Field label="Privacy">
            <Check checked={hideStudents} onChange={() => setHideStudents(!hideStudents)}>
              Hide student names, numbers and e-mails (replaced with “[student]”)
            </Check>
          </Field>
        )}
        {o.references && lesson.resources.length > 0 && (
          <Field label="Citation style">
            <Choice label="Citation style" value={o.style} onChange={(style) => set({ style })} options={CITE_STYLES.map((s) => ({ id: s.id, label: s.label }))} />
          </Field>
        )}
      </div>
    </Dialog>
  );
}
