import clsx from "clsx";
import { AlertTriangle, BookOpen, CheckCircle2, CircleHelp, FileSearch, KeyRound, Loader2, RotateCcw, Sparkles, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button, EmptyState, Field, inputCls } from "@/components/ui";
import {
  aiApi, type AiEvent, type AiRequest, type Analysis, type AnalysisKind, type PageText, type Payload, type QuoteCheck, type SourceInfo,
} from "@/core/ai/api";
import { aiReady, useAi } from "@/core/ai/store";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import type { Resource } from "@/core/data/types";
import { useUI } from "@/core/state/ui";
import { PayloadDialog } from "@/shell/PayloadDialog";

// ── Running an analysis ─────────────────────────────────────────────

export interface RunState {
  phase: "idle" | "running" | "error";
  /** Characters of the reply received so far (the reply is JSON, so it is not shown). */
  chars: number;
  profile: string | null;
  note: string | null;
  error: { code: string; message: string } | null;
  last: AiRequest | null;
}

const IDLE: RunState = { phase: "idle", chars: 0, profile: null, note: null, error: null, last: null };

/**
 * Run an analysis through the gateway: "What will be sent" first when it is due (as in the
 * assistant panel), then the request, streamed. `onDone` receives the stored analysis.
 */
export function useAnalysisRun(onDone: (analysisId: string) => void) {
  const ai = useAi((s) => s.state);
  const load = useAi((s) => s.load);
  const [run, setRun] = useState<RunState>(IDLE);
  const [preview, setPreview] = useState<{ payload: Payload; request: AiRequest } | null>(null);
  const runId = useRef<string | null>(null);
  const done = useRef(onDone);
  done.current = onDone;

  const begin = async (request: AiRequest) => {
    setRun({ ...IDLE, phase: "running", last: request });
    const onEvent = (e: AiEvent) => {
      if (e.type === "started") setRun((r) => ({ ...r, profile: `${e.profileName} · ${e.model}`, note: e.redactions ? `${e.redactions} private detail${e.redactions === 1 ? "" : "s"} replaced before sending.` : null }));
      else if (e.type === "delta") setRun((r) => ({ ...r, chars: r.chars + e.text.length }));
      else if (e.type === "fallback") setRun((r) => ({ ...r, chars: 0, note: `${e.from} failed (${e.reason}); trying ${e.to}.` }));
      else if (e.type === "error") {
        runId.current = null;
        setRun((r) => ({ ...r, phase: "error", error: { code: e.code, message: e.message } }));
      } else if (e.type === "done") {
        runId.current = null;
        setRun(IDLE);
        if (e.analysisId) done.current(e.analysisId);
      }
    };
    try {
      runId.current = await aiApi.run(request, onEvent);
    } catch (e) {
      setRun((r) => ({ ...r, phase: "error", error: { code: "ai_bad_request", message: errorMessage(e) } }));
    }
  };

  const start = async (request: AiRequest) => {
    if (run.phase === "running") return;
    const settings = ai?.settings;
    const due = !settings || settings.alwaysPreview || !settings.previewedTasks.includes(request.task);
    if (!due) return void begin(request);
    try {
      setPreview({ payload: await aiApi.preview(request), request });
    } catch (e) {
      setRun({ ...IDLE, phase: "error", error: { code: "ai_preview", message: errorMessage(e) }, last: request });
    }
  };

  const stop = () => {
    if (runId.current) void aiApi.cancel(runId.current);
  };

  const dialog = preview && (
    <PayloadDialog
      payload={preview.payload}
      task={preview.request.task}
      offerRemember
      onCancel={() => setPreview(null)}
      onSend={async (remember) => {
        const req = preview.request;
        setPreview(null);
        if (remember && ai && !ai.settings.previewedTasks.includes(req.task)) {
          try {
            await aiApi.saveSettings({ ...ai.settings, previewedTasks: [...ai.settings.previewedTasks, req.task] });
            await load();
          } catch {
            /* the preview shows again next time */
          }
        }
        void begin(req);
      }}
    />
  );

  return { run, start, stop, retry: () => run.last && void start(run.last), clear: () => setRun(IDLE), dialog };
}

const SETTINGS_ERRORS = new Set(["ai_no_provider", "ai_no_key", "ai_auth"]);

/** Progress of a running analysis, or its error with the next step. */
export function RunStatus({ run, onStop, onRetry, working }: { run: RunState; onStop: () => void; onRetry: () => void; working: string }) {
  const navigate = useUI((s) => s.navigate);
  if (run.phase === "running") {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-spark/35 bg-spark/6 px-4 py-3 text-[13px]" role="status">
        <Loader2 size={16} className="animate-spin text-spark" />
        <div className="min-w-0 flex-1">
          <div className="font-medium text-fg">{working}</div>
          <div className="text-xs text-muted">
            {run.profile ?? "Connecting…"}
            {run.chars > 0 && ` · ${run.chars.toLocaleString()} characters received`}
            {run.note && ` · ${run.note}`}
          </div>
        </div>
        <Button size="sm" icon={Square} onClick={onStop}>Stop</Button>
      </div>
    );
  }
  if (run.phase === "error" && run.error) {
    return (
      <div className="rounded-xl border border-danger/35 bg-danger/6 px-4 py-3 text-[13px]" role="alert">
        <div className="flex items-start gap-2">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-danger" />
          <div className="min-w-0 flex-1 text-fg">{run.error.message}</div>
        </div>
        <div className="mt-2 flex gap-1.5 pl-6">
          {SETTINGS_ERRORS.has(run.error.code) && <Button size="sm" icon={KeyRound} onClick={() => navigate("settings", { section: "ai" })}>Open AI settings</Button>}
          {run.error.code !== "ai_cancelled" && run.last && <Button size="sm" icon={RotateCcw} onClick={onRetry}>Try again</Button>}
        </div>
      </div>
    );
  }
  return null;
}

/** The module needs the desktop app and a provider; say so plainly when either is missing. */
export function AiGate({ children, what }: { children: ReactNode; what: string }) {
  const ai = useAi((s) => s.state);
  const load = useAi((s) => s.load);
  const aiOn = useUI((s) => s.enabledModules.includes("ai-assistant"));
  const navigate = useUI((s) => s.navigate);
  useEffect(() => {
    if (isDesktop && !ai) void load();
  }, [ai, load]);
  if (!isDesktop) {
    return <EmptyState icon={Sparkles} title="Available in the desktop app">{what} runs in the EduDesk desktop app, where your files and AI keys are kept.</EmptyState>;
  }
  if (!aiOn) {
    return (
      <EmptyState icon={Sparkles} title="The AI Assistant is turned off" action={<Button onClick={() => navigate("module-manager")}>Open Module Manager</Button>}>
        {what} uses the AI Assistant module. Turn it on in the Module Manager.
      </EmptyState>
    );
  }
  if (ai && !aiReady(ai)) {
    return (
      <EmptyState icon={KeyRound} title="Set up an AI provider first" action={<Button variant="primary" onClick={() => navigate("settings", { section: "ai" })}>Open AI settings</Button>}>
        Connect Claude, OpenAI, Gemini or a local model (Ollama) in Settings → AI providers.
      </EmptyState>
    );
  }
  return <>{children}</>;
}

// ── Sources ──────────────────────────────────────────────────────────

/** Courses that are not archived (filtered outside the selector, which must return stable values). */
export function useActiveCourses() {
  const courses = useWorkspace((s) => s.courses);
  return useMemo(() => courses.filter((c) => !c.archived), [courses]);
}

/** Library items with a stored file EduDesk can read text from. */
export function useReadableResources(): Resource[] {
  const resources = useWorkspace((s) => s.resources);
  return useMemo(
    () => resources.filter((r) => r.blob && r.blob.textStatus !== "none").sort((a, b) => a.title.localeCompare(b.title)),
    [resources],
  );
}

/** "721" for a physical page, given the source's numbering. */
export function pageLabel(info: SourceInfo, physical: number): string {
  return info.pageKind === "parts" ? `part ${physical}` : String(physical + info.offset);
}

export interface PageRange { from: number; to: number }

/**
 * Pick a library file, read its pages, set which pages to use. Page numbers are shown as printed
 * (the offset comes from the citation's page range or from the teacher).
 */
export function SourcePicker({ resourceId, onResource, info, onInfo, range, onRange, kindHint, disabled }: {
  resourceId: string | null;
  onResource: (id: string | null) => void;
  info: SourceInfo | null;
  onInfo: (i: SourceInfo | null) => void;
  range: PageRange | null;
  onRange: (r: PageRange) => void;
  kindHint: string;
  disabled?: boolean;
}) {
  const readable = useReadableResources();
  const navigate = useUI((s) => s.navigate);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [firstPage, setFirstPage] = useState("");

  useEffect(() => {
    if (!resourceId) return onInfo(null);
    let live = true;
    setReading(true);
    setError(null);
    aiApi.sourcePrepare(resourceId).then(
      (i) => {
        if (!live) return;
        onInfo(i);
        onRange({ from: 1, to: i.pageCount });
        setFirstPage(String(1 + i.offset));
      },
      (e) => live && (setError(errorMessage(e)), onInfo(null)),
    ).finally(() => live && setReading(false));
    return () => {
      live = false;
    };
  }, [resourceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const setOffset = async (offset: number | null) => {
    if (!resourceId) return;
    try {
      const i = await aiApi.sourceSetOffset(resourceId, offset);
      onInfo(i);
      setFirstPage(String(1 + i.offset));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  if (readable.length === 0) {
    return (
      <EmptyState icon={BookOpen} title="No readable files in your library yet" action={<Button onClick={() => navigate("library")}>Open Library</Button>}>
        Add {kindHint} as a PDF or document in the Library first.
      </EmptyState>
    );
  }

  const pages = info?.pageKind === "pages";
  const toPhysical = (printed: string) => {
    const n = parseInt(printed, 10);
    return Number.isFinite(n) && info ? (pages ? n - info.offset : n) : NaN;
  };

  return (
    <div className="space-y-3">
      <Field label="Library item">
        <select className={inputCls()} value={resourceId ?? ""} disabled={disabled} onChange={(e) => onResource(e.target.value || null)}>
          <option value="">Choose {kindHint}…</option>
          {readable.map((r) => <option key={r.id} value={r.id}>{r.title}{r.blob ? ` (${r.blob.ext.toUpperCase()})` : ""}</option>)}
        </select>
      </Field>
      {reading && <div className="flex items-center gap-2 text-xs text-muted"><Loader2 size={13} className="animate-spin" />Reading the file page by page…</div>}
      {error && <div className="text-xs text-danger" role="alert">{error}</div>}
      {info && info.pageKind === "none" && (
        <div className="rounded-lg border border-warning/40 bg-warning/8 px-3 py-2 text-xs text-fg">
          EduDesk found no text in this file. A scanned PDF needs text recognition (OCR) before AI can read it.
        </div>
      )}
      {info && info.pageKind !== "none" && range && (
        <>
          <div className="text-xs text-muted">
            {pages
              ? <>{info.pageCount} page{info.pageCount === 1 ? "" : "s"}, printed pages {1 + info.offset}–{info.pageCount + info.offset}{info.autoOffset && info.offset !== 0 ? " (from the citation's page range)" : ""}.</>
              : <>This file has no page numbers: EduDesk split it into {info.pageCount} numbered part{info.pageCount === 1 ? "" : "s"} of about 3,000 characters, which citations refer to.</>}
            {" "}About {Math.round(info.chars / 1000).toLocaleString()}k characters of text.
          </div>
          {pages && (
            <Field label="Printed number of the file's first page" hint="Citations use the page numbers printed in the document. Change this if they do not start where the file starts.">
              <div className="flex items-center gap-2">
                <input
                  className={inputCls("w-24")}
                  inputMode="numeric"
                  value={firstPage}
                  disabled={disabled}
                  onChange={(e) => setFirstPage(e.target.value.replace(/[^0-9-]/g, ""))}
                  onBlur={() => {
                    const n = parseInt(firstPage, 10);
                    if (Number.isFinite(n) && n - 1 !== info.offset) void setOffset(n - 1);
                    else setFirstPage(String(1 + info.offset));
                  }}
                />
                {!info.autoOffset && <Button size="sm" variant="ghost" onClick={() => void setOffset(null)}>Automatic</Button>}
              </div>
            </Field>
          )}
          <div className="flex flex-wrap items-end gap-3">
            <Field label={pages ? "From page" : "From part"}>
              <PageInput value={range.from} info={info} disabled={disabled} onCommit={(v) => onRange({ from: v, to: Math.max(v, range.to) })} toPhysical={toPhysical} />
            </Field>
            <Field label={pages ? "To page" : "To part"}>
              <PageInput value={range.to} info={info} disabled={disabled} onCommit={(v) => onRange({ from: Math.min(range.from, v), to: v })} toPhysical={toPhysical} />
            </Field>
            {(range.from !== 1 || range.to !== info.pageCount) && (
              <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onRange({ from: 1, to: info.pageCount })}>All pages</Button>
            )}
          </div>
          {info.outline.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-medium text-muted">Chapters found in the file</div>
              <div className="flex flex-wrap gap-1.5">
                {info.outline.map((o, i) => {
                  const to = (info.outline[i + 1]?.page ?? info.pageCount + 1) - 1;
                  const active = range.from === o.page && range.to === to;
                  return (
                    <button
                      key={`${o.page}-${i}`}
                      type="button"
                      disabled={disabled}
                      onClick={() => onRange({ from: o.page, to: Math.max(o.page, to) })}
                      className={clsx("rounded-full border px-2.5 py-1 text-xs transition-colors", active ? "border-accent bg-accent-soft text-accent" : "border-line text-muted hover:bg-hover hover:text-fg")}
                      title={`Pages ${pageLabel(info, o.page)}–${pageLabel(info, Math.max(o.page, to))}`}
                    >
                      {o.title} <span className="text-subtle">p. {pageLabel(info, o.page)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function PageInput({ value, info, onCommit, toPhysical, disabled }: {
  value: number; info: SourceInfo; onCommit: (physical: number) => void; toPhysical: (s: string) => number; disabled?: boolean;
}) {
  const shown = info.pageKind === "pages" ? String(value + info.offset) : String(value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  return (
    <input
      className={inputCls("w-24")}
      inputMode="numeric"
      value={text}
      disabled={disabled}
      onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, ""))}
      onBlur={() => {
        const p = toPhysical(text);
        if (p >= 1 && p <= info.pageCount) onCommit(p);
        else setText(shown);
      }}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
    />
  );
}

// ── Checks ───────────────────────────────────────────────────────────

/** Verified for use: the exact words are in the source (EduDesk names the right page). */
export function quoteVerified(c: QuoteCheck | null): boolean {
  return !!c && (c.status === "exact" || c.status === "other_page");
}

/** The page to cite: where EduDesk found the words, else what the AI said. */
export function citedPage(f: { page: string; check: QuoteCheck | null }): string {
  return f.check?.foundOn ?? f.page;
}

export function QuoteBadge({ check, page }: { check: QuoteCheck | null; page: string }) {
  if (!check) return <Badge tone="warning"><CircleHelp size={11} />Not checked</Badge>;
  switch (check.status) {
    case "exact": return <Badge tone="success"><CheckCircle2 size={11} />Found on p. {check.foundOn}</Badge>;
    case "other_page": return <Badge tone="info"><CheckCircle2 size={11} />Found on p. {check.foundOn}, not {page}</Badge>;
    case "close": return <Badge tone="warning"><AlertTriangle size={11} />Wording differs on p. {check.foundOn}: compare</Badge>;
    case "no_quote": return <Badge tone="warning"><CircleHelp size={11} />No quotation to check</Badge>;
    default: return <Badge tone="danger"><AlertTriangle size={11} />Not in the pages sent: unverified</Badge>;
  }
}

/** Show a page's stored text, with the quotation marked when it can be found. */
export function PageDialog({ resourceId, physical, quote, onClose }: { resourceId: string; physical: number; quote: string; onClose: () => void }) {
  const [pages, setPages] = useState<PageText[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    aiApi.sourcePages(resourceId, physical, physical).then(setPages, (e) => setError(errorMessage(e)));
  }, [resourceId, physical]);
  const page = pages?.[0];
  return (
    <Dialog title={page ? `Page ${page.label}` : "Page"} onClose={onClose} width={680} footer={<Button onClick={onClose}>Close</Button>}>
      {error && <div className="text-sm text-danger">{error}</div>}
      {!page && !error && <div className="flex items-center gap-2 text-sm text-muted"><Loader2 size={14} className="animate-spin" />Loading…</div>}
      {page && (
        <>
          <p className="mb-2 text-xs text-muted">The text EduDesk read from this page. Check the quotation against the PDF itself before you teach it.</p>
          <div className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-lg border border-line bg-surface-2 p-3 text-[13px] leading-relaxed text-fg">
            <Highlighted text={page.text} quote={quote} />
          </div>
        </>
      )}
    </Dialog>
  );
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Mark the first place where the quotation's words appear (spacing, case and punctuation ignored). */
export function findQuote(text: string, quote: string): [number, number] | null {
  const words = quote.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter((w) => !/^(name|email|phone|id)_\d+$/.test(w)) ?? [];
  for (const n of [words.length, 8, 5]) {
    if (words.length < Math.min(n, 4)) continue;
    const re = new RegExp(words.slice(0, n).map(escapeRe).join("[^\\p{L}\\p{N}]+"), "iu");
    const m = re.exec(text);
    if (m) return [m.index, m.index + m[0].length];
  }
  return null;
}

function Highlighted({ text, quote }: { text: string; quote: string }) {
  const at = findQuote(text, quote);
  if (!at) return <>{text}</>;
  return (
    <>
      {text.slice(0, at[0])}
      <mark className="rounded bg-warning/30 px-0.5 text-fg">{text.slice(at[0], at[1])}</mark>
      {text.slice(at[1])}
    </>
  );
}

// ── Earlier analyses ─────────────────────────────────────────────────

export function useAnalyses<C>(kind: AnalysisKind, opts: { resourceId?: string | null; lessonId?: string | null }, version: number) {
  const [list, setList] = useState<Array<Analysis<C>>>([]);
  const { resourceId, lessonId } = opts;
  useEffect(() => {
    if (!isDesktop || (!resourceId && !lessonId)) return setList([]);
    let live = true;
    aiApi.analyses<C>(kind, { resourceId: resourceId ?? undefined, lessonId: lessonId ?? undefined }).then((l) => live && setList(l), () => live && setList([]));
    return () => {
      live = false;
    };
  }, [kind, resourceId, lessonId, version]);
  return list;
}

export function AnalysisList<C>({ list, current, onOpen }: { list: Array<Analysis<C>>; current: string | null; onOpen: (a: Analysis<C>) => void }) {
  if (list.length === 0) return null;
  return (
    <div>
      <div className="mb-1.5 text-xs font-medium text-muted">Earlier results</div>
      <ul className="space-y-1">
        {list.map((a) => (
          <li key={a.id}>
            <button
              type="button"
              onClick={() => onOpen(a)}
              className={clsx("flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors", a.id === current ? "bg-accent-soft text-accent" : "text-muted hover:bg-hover hover:text-fg")}
            >
              <FileSearch size={13} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{a.source?.label ?? a.title}</span>
              <span className="shrink-0 text-subtle">{new Date(a.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
              {a.status === "applied" && <Badge tone="success">Used</Badge>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The AI label every module result carries. */
export function AiResultNote({ children, lead = "AI proposal, not yet in your courses." }: { children?: ReactNode; lead?: string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-spark/30 bg-spark/6 px-3 py-2 text-xs text-muted">
      <Sparkles size={13} className="mt-0.5 shrink-0 text-spark" />
      <div>
        <span className="font-medium text-fg">{lead}</span>{" "}
        {children ?? "Nothing is created until you choose what to keep and confirm."}
      </div>
    </div>
  );
}
