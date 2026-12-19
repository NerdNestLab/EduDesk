import clsx from "clsx";
import { Copy, FileText, FileUp, LoaderCircle, MoreHorizontal, Plus, Presentation, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button, EmptyState, IconButton, PageHeader } from "@/components/ui";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { documentsApi } from "@/core/documents/api";
import { useDocuments } from "@/core/documents/store";
import type { DocKind, DocumentMeta, ImportResult } from "@/core/documents/types";
import { useUI } from "@/core/state/ui";
import { CourseSelect, courseLabel } from "@/modules/assessments/shared";
import { showToast } from "@/shell/Toasts";
import { DeckEditor } from "./DeckEditor";
import { ImportReportDialog } from "./ImportReportDialog";
import { KIND_LABEL, NewDocumentDialog } from "./NewDocumentDialog";
import { PrintableEditor } from "./PrintableEditor";
import { FluidSlide } from "./SlideView";
import { usePreviewSamples } from "./previewSamples";

const KEY = "edudesk.documentsCourse";
type Filter = "all" | "presentation" | "printable";

export function DocumentsPage() {
  const params = useUI((s) => s.route.params);
  const id = params?.id;
  return id ? <Editor id={id} /> : <DocumentList />;
}

function Editor({ id }: { id: string }) {
  const { doc, opening, open, close } = useDocuments();
  useEffect(() => {
    void open(id);
  }, [id, open]);
  // Save when leaving the editor (another page, another document).
  useEffect(() => () => void close(), [close]);
  if (!doc || doc.meta.id !== id) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted">
        {opening ? <><LoaderCircle size={16} className="mr-2 animate-spin" /> Opening…</> : "This document could not be opened."}
      </div>
    );
  }
  return doc.meta.kind === "presentation" ? <DeckEditor /> : <PrintableEditor />;
}

function DocumentList() {
  const params = useUI((s) => s.route.params);
  const navigate = useUI((s) => s.navigate);
  const courses = useWorkspace((s) => s.courses);
  const hasSample = useWorkspace((s) => s.hasSampleData);
  const { list, loaded, loading, error, load, duplicate, trash } = useDocuments();
  const [courseId, setCourseId] = useState(() => params?.courseId ?? localStorage.getItem(KEY) ?? "");
  const [filter, setFilter] = useState<Filter>("all");
  const [creating, setCreating] = useState<DocKind | null>(null);
  const [importing, setImporting] = useState(false);
  const [report, setReport] = useState<ImportResult | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  usePreviewSamples();

  useEffect(() => {
    void load(true);
  }, [load]);
  const scope = courses.some((c) => c.id === courseId) ? courseId : "";
  const choose = (v: string) => {
    setCourseId(v);
    localStorage.setItem(KEY, v);
  };
  const shown = useMemo(
    () => list.filter((d) => (!scope || d.courseId === scope) && (filter === "all" || (filter === "presentation") === (d.kind === "presentation"))),
    [list, scope, filter],
  );
  const openDoc = (d: DocumentMeta) => navigate("documents", { id: d.id });

  const importPptx = async () => {
    setImporting(true);
    try {
      const res = await track(() => documentsApi.importPptx(scope || null));
      if (res) {
        await load(true);
        setReport(res);
      }
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setImporting(false);
    }
  };
  const addSamples = async () => {
    try {
      const n = await track(() => documentsApi.addSamples());
      await load(true);
      showToast({ message: n ? "Added a sample presentation and worksheet to the first sample course." : "The sample course already has documents." });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <div className="mx-auto max-w-[1400px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Documents & Presentations"
        subtitle="Slide decks that open in PowerPoint, Google Slides and Keynote, handouts and worksheets — made from your lessons or from scratch."
        actions={<CourseSelect value={scope} onChange={choose} allCourses label="Course" className="w-72" />}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Show" className="flex rounded-lg border border-line p-0.5">
          {(["all", "presentation", "printable"] as Filter[]).map((f) => (
            <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}
              className={clsx("rounded-md px-3 py-1 text-[13px]", filter === f ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-fg")}>
              {f === "all" ? "All" : f === "presentation" ? "Presentations" : "Handouts & worksheets"}
            </button>
          ))}
        </div>
        <div className="ml-auto flex gap-2">
          {isDesktop && hasSample && list.length === 0 && <Button icon={Sparkles} onClick={() => void addSamples()}>Add samples</Button>}
          {isDesktop && (
            <Button icon={importing ? LoaderCircle : FileUp} disabled={importing} onClick={() => void importPptx()}>
              {importing ? "Importing…" : "Import PowerPoint…"}
            </Button>
          )}
          <Button icon={FileText} onClick={() => setCreating("worksheet")}>New handout</Button>
          <Button variant="primary" icon={Plus} onClick={() => setCreating("presentation")}>New presentation</Button>
        </div>
      </div>

      {error && <p className="mb-3 text-sm text-danger">{error}</p>}
      {!loaded && loading ? (
        <p className="text-sm text-muted">Loading…</p>
      ) : shown.length === 0 ? (
        <EmptyState icon={Presentation} title={list.length ? "Nothing here with these filters" : "No documents yet"}
          action={<Button variant="primary" icon={Plus} onClick={() => setCreating("presentation")}>New presentation</Button>}>
          Make a presentation or a handout from scratch, from a lesson (open the lesson and choose <b>Create presentation</b>), or import a PowerPoint file.
        </EmptyState>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
          {shown.map((d) => {
            const course = courses.find((c) => c.id === d.courseId);
            return (
              <li key={d.id} className="group relative rounded-xl border border-line bg-surface transition-colors hover:border-line-strong">
                <button className="block w-full text-left" onClick={() => openDoc(d)} aria-label={`Open ${d.title}`}>
                  <div className="overflow-hidden rounded-t-xl border-b border-line bg-surface-2">
                    {d.kind === "presentation" && d.firstSlide ? (
                      <FluidSlide slide={d.firstSlide} themeId={d.themeId} />
                    ) : (
                      <div className="flex aspect-[16/9] items-center justify-center text-subtle">
                        {d.kind === "presentation" ? <Presentation size={36} /> : <FileText size={36} />}
                      </div>
                    )}
                  </div>
                  <div className="px-3 py-2.5">
                    <div className="truncate text-[13.5px] font-medium">{d.title}</div>
                    <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11.5px] text-muted">
                      <span>{KIND_LABEL[d.kind]}</span>
                      {d.kind === "presentation" && <span>· {d.slideCount} {d.slideCount === 1 ? "slide" : "slides"}</span>}
                      {course && <span className="truncate">· {courseLabel(course)}</span>}
                    </div>
                  </div>
                </button>
                <div className="absolute right-1.5 top-1.5 rounded-lg bg-surface/90 shadow-sm">
                  <IconButton icon={MoreHorizontal} label="More" onClick={() => setMenu(menu === d.id ? null : d.id)} />
                  {menu === d.id && (
                    <div className="absolute right-0 z-10 mt-1 w-44 rounded-lg border border-line bg-surface py-1 shadow-pop" onMouseLeave={() => setMenu(null)}>
                      <button className="flex w-full items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-hover"
                        onClick={() => { setMenu(null); void duplicate(d.id).then((x) => navigate("documents", { id: x.meta.id })).catch((e) => showToast({ message: errorMessage(e) })); }}>
                        <Copy size={14} /> Duplicate
                      </button>
                      <button className="flex w-full items-center gap-2 px-3 py-1.5 text-[13px] text-danger hover:bg-hover"
                        onClick={() => { setMenu(null); void trash(d.id, d.title); }}>
                        <Trash2 size={14} /> Move to Trash
                      </button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {creating && <NewDocumentDialog kind={creating} courseId={scope || null} onClose={() => setCreating(null)} onCreated={(d) => navigate("documents", { id: d.meta.id })} />}
      {report && <ImportReportDialog result={report} onClose={() => setReport(null)} onOpen={() => { const id = report.document.meta.id; setReport(null); navigate("documents", { id }); }} />}
      {!isDesktop && <p className="mt-6 text-xs text-muted">Browser preview: documents are kept in memory only. Importing, pictures and exports work in the desktop app.</p>}
    </div>
  );
}
