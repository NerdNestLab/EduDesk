import clsx from "clsx";
import {
  ArrowDown, ArrowLeft, ArrowUp, Copy, Download, FileText, Heading, History, List, LoaderCircle, Minus, Pilcrow, Plus, Redo2, Rows3, Scissors, Table2, Trash2, Undo2, X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, IconButton, Toggle, inputCls, textareaClass } from "@/components/ui";
import { api, errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { formatRuns, parseRuns } from "@/core/documents/markup";
import { useDocuments } from "@/core/documents/store";
import { safeFileName, type Block, type ExportFormat, type Paper, type Run } from "@/core/export/document";
import { useUI } from "@/core/state/ui";
import { CourseSelect, courseLabel } from "@/modules/assessments/shared";
import { showToast } from "@/shell/Toasts";
import { MoreMenu, SaveState, TitleInput } from "./DeckEditor";
import { KIND_LABEL } from "./NewDocumentDialog";
import { VersionsDialog } from "./VersionsDialog";

const toText = (items: Run[][]) => items.map(formatRuns).join("\n");
const fromText = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean).map(parseRuns);

/** Typed text with **bold** / *italic*; keeps what is typed while editing (see SlotText). */
function MarkupField({ value, onChange, multi, label, placeholder, rows = 2 }: {
  value: Run[][]; onChange: (v: Run[][]) => void; multi: boolean; label: string; placeholder: string; rows?: number;
}) {
  const [raw, setRaw] = useState(() => toText(value));
  useEffect(() => {
    if (toText(fromText(raw)) !== toText(value)) setRaw(toText(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <textarea aria-label={label} placeholder={placeholder} rows={rows} value={raw} spellCheck className={textareaClass}
      onChange={(e) => {
        const v = multi ? e.target.value : e.target.value.replace(/\n+/g, " ");
        setRaw(v);
        onChange(fromText(v));
      }} />
  );
}

const ADD: Array<{ label: string; icon: typeof Heading; make: () => Block }> = [
  { label: "Heading", icon: Heading, make: () => ({ type: "heading", level: 1, text: "" }) },
  { label: "Paragraph", icon: Pilcrow, make: () => ({ type: "paragraph", runs: [] }) },
  { label: "List", icon: List, make: () => ({ type: "list", ordered: true, items: [] }) },
  { label: "Answer lines", icon: Rows3, make: () => ({ type: "lines", count: 4 }) },
  { label: "Table", icon: Table2, make: () => ({ type: "table", header: ["", ""], rows: [["", ""]] }) },
  { label: "Page break", icon: Scissors, make: () => ({ type: "pageBreak" }) },
];

function BlockCard({ title, children, onUp, onDown, onDelete }: { title: string; children?: ReactNode; onUp?: () => void; onDown?: () => void; onDelete: () => void }) {
  return (
    <div className="group rounded-lg border border-line bg-surface p-2.5">
      <div className="mb-1.5 flex items-center gap-1">
        <span className="text-[11.5px] font-medium uppercase tracking-wide text-subtle">{title}</span>
        <span className="ml-auto flex opacity-60 group-focus-within:opacity-100 group-hover:opacity-100">
          <IconButton icon={ArrowUp} label="Move up" className="h-6 w-6" disabled={!onUp} onClick={onUp} />
          <IconButton icon={ArrowDown} label="Move down" className="h-6 w-6" disabled={!onDown} onClick={onDown} />
          <IconButton icon={Trash2} label="Remove" className="h-6 w-6" onClick={onDelete} />
        </span>
      </div>
      {children}
    </div>
  );
}

function TableEditor({ block, onChange }: { block: Extract<Block, { type: "table" }>; onChange: (b: Block) => void }) {
  const cols = block.header.length;
  const setCell = (r: number, c: number, v: string) =>
    onChange(r < 0 ? { ...block, header: block.header.map((h, i) => (i === c ? v : h)) } : { ...block, rows: block.rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) });
  return (
    <div className="space-y-1.5">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[12.5px]">
          <tbody>
            {[block.header, ...block.rows].map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) => (
                  <td key={c} className="border border-line p-0">
                    <input aria-label={r === 0 ? `Heading ${c + 1}` : `Row ${r}, column ${c + 1}`} value={cell} onChange={(e) => setCell(r - 1, c, e.target.value)}
                      className={clsx("w-full min-w-[80px] bg-transparent px-2 py-1 outline-none focus:bg-accent-soft/40", r === 0 && "font-semibold")} />
                  </td>
                ))}
                <td className="w-7 pl-1">
                  {r > 0 && block.rows.length > 1 && <IconButton icon={X} label={`Remove row ${r}`} className="h-6 w-6" onClick={() => onChange({ ...block, rows: block.rows.filter((_, i) => i !== r - 1) })} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex gap-1.5">
        <Button size="sm" icon={Plus} onClick={() => onChange({ ...block, rows: [...block.rows, Array(cols).fill("")] })}>Row</Button>
        {cols < 8 && <Button size="sm" icon={Plus} onClick={() => onChange({ ...block, header: [...block.header, ""], rows: block.rows.map((r) => [...r, ""]), widths: undefined })}>Column</Button>}
        {cols > 1 && <Button size="sm" icon={Minus} onClick={() => onChange({ ...block, header: block.header.slice(0, -1), rows: block.rows.map((r) => r.slice(0, -1)), widths: undefined })}>Column</Button>}
      </div>
    </div>
  );
}

function BlockEditor({ block, onChange }: { block: Block; onChange: (b: Block) => void }) {
  switch (block.type) {
    case "heading":
      return (
        <div className="flex gap-2">
          <select aria-label="Heading size" className={inputCls("w-28")} value={block.level} onChange={(e) => onChange({ ...block, level: Number(e.target.value) as 1 | 2 })}>
            <option value={1}>Large</option>
            <option value={2}>Small</option>
          </select>
          <input aria-label="Heading" className={inputCls(clsx("flex-1", block.level === 1 ? "font-semibold" : "font-medium"))} value={block.text} placeholder="Heading" onChange={(e) => onChange({ ...block, text: e.target.value })} />
        </div>
      );
    case "paragraph":
      return <MarkupField label="Paragraph" multi={false} placeholder="Text. **bold**, *italic*." value={[block.runs]} onChange={(v) => onChange({ ...block, runs: v[0] ?? [] })} />;
    case "list":
      return (
        <div className="space-y-1.5">
          <select aria-label="List style" className={inputCls("w-48")} value={block.ordered ? (block.letters ? "letters" : "numbers") : "bullets"}
            onChange={(e) => onChange({ ...block, ordered: e.target.value !== "bullets", letters: e.target.value === "letters" || undefined })}>
            <option value="numbers">1. 2. 3.</option>
            <option value="letters">A. B. C.</option>
            <option value="bullets">• Bullets</option>
          </select>
          <MarkupField label="List items" multi rows={Math.max(3, block.items.length + 1)} placeholder="One item per line" value={block.items} onChange={(items) => onChange({ ...block, items })} />
        </div>
      );
    case "lines":
      return (
        <label className="flex items-center gap-2 text-[13px]">
          <input type="number" min={1} max={40} className={inputCls("w-20")} value={block.count}
            onChange={(e) => onChange({ ...block, count: Math.max(1, Math.min(40, Math.round(Number(e.target.value) || 1))) })} />
          lines to write on
        </label>
      );
    case "table":
      return <TableEditor block={block} onChange={onChange} />;
    case "pageBreak":
      return <p className="text-[12.5px] text-muted">What follows starts on a new page.</p>;
  }
}

const TYPE_LABEL: Record<Block["type"], string> = { heading: "Heading", paragraph: "Paragraph", list: "List", lines: "Answer lines", table: "Table", pageBreak: "Page break" };

/** Handouts, worksheets and other printables: a list of blocks, exported as PDF or Word. */
export function PrintableEditor() {
  const { doc, edit, undo, redo, past, future, duplicate, trash } = useDocuments();
  const navigate = useUI((s) => s.navigate);
  const courses = useWorkspace((s) => s.courses);
  const [dialog, setDialog] = useState<"export" | "versions" | null>(null);
  const [adding, setAdding] = useState<number | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
      else if (mod && (key === "y" || (key === "z" && e.shiftKey))) { e.preventDefault(); redo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!doc) return null;
  const body = doc.body;
  const setBody = (next: Block[], group?: string) => edit({ body: next }, group);
  const at = (i: number, b: Block) => setBody(body.map((x, j) => (j === i ? b : x)), `block-${i}`);
  const move = (i: number, d: -1 | 1) => {
    const next = [...body];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    setBody(next);
  };
  const insert = (i: number, b: Block) => {
    setBody([...body.slice(0, i), b, ...body.slice(i)]);
    setAdding(null);
  };
  const course = courses.find((c) => c.id === doc.meta.courseId);

  const AddBar = ({ i }: { i: number }) => (
    <div className="relative flex justify-center py-1">
      <button onClick={() => setAdding(adding === i ? null : i)} aria-label="Add a block here"
        className="flex h-6 items-center gap-1 rounded-full border border-dashed border-line-strong px-2.5 text-[11.5px] text-muted opacity-60 hover:bg-hover hover:text-fg hover:opacity-100 focus:opacity-100">
        <Plus size={12} /> Add
      </button>
      {adding === i && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setAdding(null)} />
          <div className="absolute top-8 z-30 grid w-80 grid-cols-2 gap-1 rounded-lg border border-line bg-surface p-1.5 shadow-pop">
            {ADD.map((a) => (
              <button key={a.label} onClick={() => insert(i, a.make())} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-hover">
                <a.icon size={14} className="text-muted" /> {a.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-3 py-2">
        <IconButton icon={ArrowLeft} label="All documents" onClick={() => navigate("documents", doc.meta.courseId ? { courseId: doc.meta.courseId } : undefined)} />
        <TitleInput />
        <SaveState />
        <div className="mx-1 h-5 w-px bg-line" />
        <IconButton icon={Undo2} label="Undo" shortcut="Ctrl+Z" disabled={!past.length} onClick={undo} />
        <IconButton icon={Redo2} label="Redo" shortcut="Ctrl+Y" disabled={!future.length} onClick={redo} />
        {isDesktop && <Button variant="primary" icon={Download} onClick={() => setDialog("export")}>Export</Button>}
        <MoreMenu items={[
          isDesktop && { label: "Versions…", icon: History, run: () => setDialog("versions") },
          { label: `Duplicate ${KIND_LABEL[doc.meta.kind].toLowerCase()}`, icon: Copy, run: () => void duplicate(doc.meta.id).then((d) => navigate("documents", { id: d.meta.id })).catch((e) => showToast({ message: errorMessage(e) })) },
          { label: "Move to Trash", icon: Trash2, danger: true, run: () => { const { id, title, courseId } = doc.meta; void trash(id, title).then(() => navigate("documents", courseId ? { courseId } : undefined)); } },
        ]} />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto bg-app">
        <div className="mx-auto max-w-[760px] px-6 py-5">
          <div className="mb-4 flex flex-wrap items-center gap-3 text-[12.5px] text-muted">
            <span className="flex items-center gap-1.5"><FileText size={14} /> {KIND_LABEL[doc.meta.kind]}</span>
            <span className="ml-auto flex items-center gap-2">
              Course <CourseSelect value={doc.meta.courseId ?? ""} onChange={(v) => edit({ courseId: v || null })} allowShared className="h-7 w-56 text-[12px]" />
            </span>
            <span className="flex items-center gap-2">
              Paper
              <select aria-label="Paper" className={inputCls("h-7 w-28 text-[12px]")} value={doc.meta.paper} onChange={(e) => edit({ paper: e.target.value as Paper })}>
                <option value="a4">A4</option>
                <option value="us-letter">US Letter</option>
              </select>
            </span>
          </div>
          {body.length === 0 && <p className="py-6 text-center text-[13px] text-muted">An empty page. Add headings, text, lists, tables and lines to write on.</p>}
          <AddBar i={0} />
          {body.map((b, i) => (
            <div key={i}>
              <BlockCard title={TYPE_LABEL[b.type]} onUp={i > 0 ? () => move(i, -1) : undefined} onDown={i < body.length - 1 ? () => move(i, 1) : undefined}
                onDelete={() => { setBody(body.filter((_, j) => j !== i)); showToast({ message: `Removed a ${TYPE_LABEL[b.type].toLowerCase()}.`, action: { label: "Undo", run: () => useDocuments.getState().undo() } }); }}>
                <BlockEditor block={b} onChange={(nb) => at(i, nb)} />
              </BlockCard>
              <AddBar i={i + 1} />
            </div>
          ))}
        </div>
      </div>
      {dialog === "export" && <PrintExportDialog title={doc.meta.title} subtitle={course ? courseLabel(course) : undefined} blocks={body} paper={doc.meta.paper} onClose={() => setDialog(null)} />}
      {dialog === "versions" && <VersionsDialog id={doc.meta.id} onClose={() => setDialog(null)} />}
    </div>
  );
}

function PrintExportDialog({ title, subtitle, blocks, paper, onClose }: { title: string; subtitle?: string; blocks: Block[]; paper: Paper; onClose: () => void }) {
  const [format, setFormat] = useState<ExportFormat>("pdf");
  const [hideStudents, setHideStudents] = useState(true);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await track(() => api.exportDocument({ title, ...(subtitle && { subtitle }), meta: [], blocks, paper }, format, safeFileName(title, format), hideStudents));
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
    <Dialog title="Export" onClose={onClose} width={440}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon={busy ? LoaderCircle : undefined} disabled={busy} onClick={() => void run()}>Export…</Button>
      </>}>
      <div className="space-y-4">
        <div role="radiogroup" aria-label="Format" className="flex rounded-lg border border-line p-0.5 text-[13px]">
          {(["pdf", "docx"] as const).map((f) => (
            <button key={f} role="radio" aria-checked={format === f} onClick={() => setFormat(f)}
              className={clsx("flex-1 rounded-md py-1.5", format === f ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-fg")}>
              {f === "pdf" ? "PDF (to print)" : "Word (to edit)"}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-[13px]">Hide student names<span className="block text-[11.5px] text-muted">Names, numbers and e-mails of your students become “[student]”.</span></span>
          <Toggle label="Hide student names" checked={hideStudents} onChange={setHideStudents} />
        </div>
      </div>
    </Dialog>
  );
}
