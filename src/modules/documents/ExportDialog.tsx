import clsx from "clsx";
import { LoaderCircle } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Toggle } from "@/components/ui";
import { api, errorMessage } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { documentsApi } from "@/core/documents/api";
import type { DocumentFull, PdfMode } from "@/core/documents/types";
import { safeFileName } from "@/core/export/document";
import { showToast } from "@/shell/Toasts";

type Choice = "pptx" | PdfMode;
const CHOICES: Array<{ id: Choice; label: string; hint: string }> = [
  { id: "pptx", label: "PowerPoint (.pptx)", hint: "Editable. Opens in PowerPoint, Google Slides and Keynote." },
  { id: "slides", label: "PDF — slides", hint: "One slide per page, to share or project." },
  { id: "handout", label: "PDF — handout", hint: "Six slides per page, to print for students." },
  { id: "notes", label: "PDF — speaker notes", hint: "Each slide with its notes underneath, for you." },
];

function Row({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-[13px]">{label}<span className="block text-[11.5px] text-muted">{hint}</span></span>
      {children}
    </div>
  );
}

export function ExportDialog({ doc, onClose }: { doc: DocumentFull; onClose: () => void }) {
  const [choice, setChoice] = useState<Choice>("pptx");
  const [includeHidden, setIncludeHidden] = useState(false);
  const [includeNotes, setIncludeNotes] = useState(true);
  const [hideStudents, setHideStudents] = useState(true);
  const [busy, setBusy] = useState(false);
  const hidden = doc.slides.filter((s) => s.hidden).length;
  const hasNotes = doc.slides.some((s) => s.notes.trim());

  const run = async () => {
    setBusy(true);
    try {
      const pptx = choice === "pptx";
      const suffix = pptx ? "" : choice === "slides" ? "" : choice === "handout" ? " (handout)" : " (notes)";
      const res = await track(() => documentsApi.export(doc.meta.id, {
        format: pptx ? "pptx" : "pdf",
        ...(!pptx && { pdfMode: choice }),
        includeHidden, includeNotes, hideStudents,
        defaultName: safeFileName(`${doc.meta.title}${suffix}`, pptx ? "pptx" : "pdf"),
      }));
      if (res) {
        onClose();
        showToast({ message: `Saved “${res.name}”.`, action: { label: "Open", run: () => void api.openExported(res.path).catch((e) => showToast({ message: errorMessage(e) })) } });
      }
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Export presentation" onClose={onClose} width={520}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon={busy ? LoaderCircle : undefined} disabled={busy} onClick={() => void run()}>Export…</Button>
      </>}>
      <div className="space-y-4">
        <div role="radiogroup" aria-label="Format" className="space-y-1.5">
          {CHOICES.map((c) => (
            <button key={c.id} role="radio" aria-checked={choice === c.id} onClick={() => setChoice(c.id)}
              className={clsx("flex w-full items-start gap-2.5 rounded-lg border px-3 py-2 text-left", choice === c.id ? "border-accent bg-accent-soft/50" : "border-line hover:border-line-strong")}>
              <span className={clsx("mt-1 h-3.5 w-3.5 shrink-0 rounded-full border-2", choice === c.id ? "border-accent bg-accent" : "border-line-strong")} />
              <span className="text-[13px]">{c.label}<span className="block text-[11.5px] text-muted">{c.hint}</span></span>
            </button>
          ))}
        </div>
        <div className="space-y-3 border-t border-line pt-3">
          {hidden > 0 && (
            <Row label="Include hidden slides" hint={`${hidden} ${hidden === 1 ? "slide is" : "slides are"} hidden.${choice === "pptx" ? " They stay hidden in the file." : ""}`}>
              <Toggle label="Include hidden slides" checked={includeHidden} onChange={setIncludeHidden} />
            </Row>
          )}
          {choice === "pptx" && hasNotes && (
            <Row label="Include speaker notes" hint="Turn off when you share the file with students.">
              <Toggle label="Include speaker notes" checked={includeNotes} onChange={setIncludeNotes} />
            </Row>
          )}
          <Row label="Hide student names" hint="Names, numbers and e-mails of your students become “[student]”.">
            <Toggle label="Hide student names" checked={hideStudents} onChange={setHideStudents} />
          </Row>
        </div>
      </div>
    </Dialog>
  );
}
