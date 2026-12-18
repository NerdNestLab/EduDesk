import clsx from "clsx";
import {
  ArrowUp, Bot, BookOpen, Check, ClipboardCopy, Cpu, Eye, KeyRound, Lock, RotateCcw, ShieldCheck, Sparkles, Square, Trash2, TriangleAlert, X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { Badge, Button, IconButton } from "@/components/ui";
import { aiApi, formatCost, rehydrate, type AiEvent, type AiRequest, type ContextRef, type Payload, type Target } from "@/core/ai/api";
import { aiReady, useAi, type PendingAsk } from "@/core/ai/store";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { useUI } from "@/core/state/ui";
import { PayloadDialog } from "./PayloadDialog";

interface Message {
  id: number;
  role: "user" | "assistant";
  text: string;
  /** Placeholder → real name, for showing a reply (never sent anywhere). */
  placeholders?: Record<string, string>;
  streaming?: boolean;
  model?: string;
  profileName?: string;
  notes?: string[];
  error?: { code: string; message: string };
  footer?: string;
  proposal?: boolean;
  retry?: AiRequest;
}

/** The conversation lives for this session only (in memory), like a scratch pad. */
const useChat = create<{ messages: Message[]; set: (f: (m: Message[]) => Message[]) => void }>((set) => ({
  messages: [],
  set: (f) => set((s) => ({ messages: f(s.messages) })),
}));
let nextId = 1;

export function RightPanel() {
  const open = useUI((s) => s.rightPanelOpen);
  if (!open) return null;
  return <Panel />;
}

function Panel() {
  const setOpen = useUI((s) => s.setRightPanel);
  const route = useUI((s) => s.route);
  const navigate = useUI((s) => s.navigate);
  const lessons = useWorkspace((s) => s.lessons);
  const courses = useWorkspace((s) => s.courses);
  const ai = useAi((s) => s.state);
  const load = useAi((s) => s.load);
  const pending = useAi((s) => s.pending);
  const takePending = useAi((s) => s.takePending);
  const bumpProposals = useAi((s) => s.bumpProposals);
  const messages = useChat((s) => s.messages);
  const setMessages = useChat((s) => s.set);
  const [input, setInput] = useState("");
  const [useContext, setUseContext] = useState(true);
  const [runId, setRunId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ payload: Payload; request: AiRequest; mustConfirm: boolean } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ai) void load();
  }, [ai, load]);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages]);

  const lesson = route.params?.lessonId ? lessons.find((l) => l.id === route.params!.lessonId) : undefined;
  const course = courses.find((c) => c.id === (lesson?.courseId ?? route.params?.courseId));
  const context: ContextRef[] = !useContext ? [] : lesson ? [{ kind: "lesson", id: lesson.id }] : course ? [{ kind: "course", id: course.id }] : [];
  const ready = aiReady(ai);

  const patch = (id: number, f: (m: Message) => Message) => setMessages((ms) => ms.map((m) => (m.id === id ? f(m) : m)));

  const start = async (request: AiRequest) => {
    const reply: Message = { id: nextId++, role: "assistant", text: "", streaming: true, notes: [] };
    setMessages((ms) => [...ms, { id: nextId++, role: "user", text: request.prompt }, reply]);
    setInput("");
    setBusy(true);
    const onEvent = (e: AiEvent) => {
      switch (e.type) {
        case "started":
          patch(reply.id, (m) => ({ ...m, model: e.model, profileName: e.profileName, placeholders: e.placeholders }));
          break;
        case "delta":
          patch(reply.id, (m) => ({ ...m, text: m.text + e.text }));
          break;
        case "fallback":
          patch(reply.id, (m) => ({ ...m, text: "", notes: [...(m.notes ?? []), `${e.from} did not answer (${e.reason}); trying ${e.to}.`] }));
          break;
        case "done": {
          const tokens = `${(e.inputTokens + e.outputTokens).toLocaleString()} tokens`;
          const cost = e.estCost != null ? ` · ${formatCost(e.estCost)}` : "";
          const cut = e.finish === "length" ? " · cut short at the length limit" : "";
          patch(reply.id, (m) => ({
            ...m, streaming: false, footer: `${tokens}${cost}${cut}`, proposal: !!e.proposalId,
            notes: [...(m.notes ?? []), ...(e.budgetWarning ? [e.budgetWarning] : [])],
          }));
          if (e.proposalId) bumpProposals();
          setBusy(false);
          setRunId(null);
          void load();
          break;
        }
        case "error":
          patch(reply.id, (m) => ({ ...m, streaming: false, error: { code: e.code, message: e.message }, retry: request }));
          setBusy(false);
          setRunId(null);
          break;
      }
    };
    try {
      setRunId(await aiApi.run(request, onEvent));
    } catch (e) {
      patch(reply.id, (m) => ({ ...m, streaming: false, error: { code: "ai_bad_request", message: errorMessage(e) }, retry: request }));
      setBusy(false);
    }
  };

  /** Preview first when it is due (first request of a kind, or always if the teacher asked). */
  const send = async (request: AiRequest, forcePreview = false) => {
    if (busy || !request.prompt.trim()) return;
    const settings = ai?.settings;
    const due = forcePreview || !settings || settings.alwaysPreview || !settings.previewedTasks.includes(request.task);
    if (!due) return void start(request);
    try {
      const payload = await aiApi.preview(request);
      setPreview({ payload, request, mustConfirm: true });
    } catch (e) {
      setMessages((ms) => [...ms, { id: nextId++, role: "assistant", text: "", error: { code: "ai_preview", message: errorMessage(e) } }]);
    }
  };

  const build = (prompt: string, task = "chat.general", target?: Target, ctx = context): AiRequest => ({
    task,
    prompt,
    context: ctx,
    target: target ?? null,
    history: target ? [] : messages.filter((m) => !m.error && !m.streaming && m.text).slice(-8).map((m) => ({ role: m.role, text: m.text })),
  });

  // A request handed over by a page ("Draft with AI" on a lesson).
  useEffect(() => {
    if (!pending || !ready || busy) return;
    const p: PendingAsk | null = takePending();
    if (!p) return;
    const req = build(p.prompt, p.task, p.target, p.context);
    if (p.autoSend) void send(req);
    else setInput(p.prompt);
  }, [pending, ready, busy]); // eslint-disable-line react-hooks/exhaustive-deps

  const stop = async () => {
    if (runId) await aiApi.cancel(runId);
  };

  const suggestions: Array<{ label: string; run: () => void }> = lesson
    ? [
      { label: "Suggest measurable objectives", run: () => void send(build(`Suggest 3 measurable learning objectives for "${lesson.title}".`, "lesson.generate", { type: "lesson_objectives", lessonId: lesson.id }, [{ kind: "lesson", id: lesson.id }])) },
      { label: "Draft an exit ticket", run: () => void send(build("Draft a short exit ticket (3 questions) for the end of this lesson.", "lesson.generate", { type: "lesson_section", lessonId: lesson.id, part: "assessment" }, [{ kind: "lesson", id: lesson.id }])) },
      { label: "Propose a 15-minute group activity", run: () => void send(build("Propose one 15-minute group activity for this lesson.", "lesson.generate", { type: "lesson_section", lessonId: lesson.id, part: "activities" }, [{ kind: "lesson", id: lesson.id }])) },
      { label: "Review this lesson", run: () => void send(build("Review this lesson plan: what works, and the three most useful improvements.", "lesson.review")) },
    ]
    : course
      ? [
        { label: "Outline the next unit", run: () => setInput("Outline the next unit of this course: 4–6 lessons with one-line goals.") },
        { label: "Find gaps in outcome coverage", run: () => setInput("Which of this course's learning outcomes look least covered, and what could address them?") },
      ]
      : [
        { label: "Plan a week of lessons", run: () => setInput("Help me plan next week's lessons. Ask me what I teach first.") },
        { label: "Write a study guide outline", run: () => setInput("Outline a one-page study guide. Ask me the topic first.") },
      ];

  return (
    <aside className="ed-fade-in flex h-full w-90 shrink-0 flex-col border-l border-line bg-sidebar" aria-label="AI assistant">
      <div className="flex h-13 shrink-0 items-center gap-2 border-b border-line px-4">
        <Sparkles size={17} className="text-spark" />
        <span className="text-[13px] font-semibold">AI assistant</span>
        <Badge tone="neutral" className="ml-1">Optional</Badge>
        {messages.length > 0 && !busy && (
          <IconButton icon={Trash2} label="Clear conversation" className="ml-auto" onClick={() => setMessages(() => [])} />
        )}
        <IconButton icon={X} label="Close panel" shortcut="Ctrl J" className={messages.length > 0 && !busy ? undefined : "ml-auto"} onClick={() => setOpen(false)} />
      </div>

      <div ref={scroller} className="flex-1 space-y-3 overflow-y-auto p-4">
        <div className="rounded-xl border border-line bg-surface p-3">
          <div className="mb-1.5 flex items-center text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle">
            Context
            {(course || lesson) && ready && (
              <label className="ml-auto flex items-center gap-1.5 text-[11px] font-normal normal-case tracking-normal text-muted">
                <input type="checkbox" checked={useContext} onChange={(e) => setUseContext(e.target.checked)} /> Include
              </label>
            )}
          </div>
          {course || lesson ? (
            <div className={clsx("space-y-1 text-[13px]", !useContext && "opacity-50")}>
              {course && (
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full" style={{ background: course.color }} />
                  <span className="truncate text-fg">{course.code} · {course.name}</span>
                </div>
              )}
              {lesson && <div className="flex items-center gap-2 text-muted"><BookOpen size={13} /> <span className="truncate">{lesson.title}</span></div>}
            </div>
          ) : (
            <p className="text-[13px] text-muted">Open a course or lesson to use it as context.</p>
          )}
          <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-success">
            <ShieldCheck size={12} /> Student records are never included; private names are replaced
          </div>
        </div>

        {!isDesktop ? (
          <Notice icon={Bot} title="AI runs in the desktop app">
            This browser preview cannot store keys or send requests. Open EduDesk on your computer to use the assistant.
          </Notice>
        ) : !ready ? (
          <Notice icon={Bot} title="No AI provider connected">
            EduDesk works fully without AI. Connect Claude, OpenAI, Gemini, a local model (Ollama) or any compatible API when you want help.
            <div className="mt-3 flex justify-center">
              <Button size="sm" variant="primary" icon={KeyRound} onClick={() => navigate("settings", { section: "ai" })}>Set up a provider</Button>
            </div>
            <div className="mt-3 flex items-center justify-center gap-3 text-[11px] text-subtle">
              <span className="inline-flex items-center gap-1"><Lock size={11} /> Keys in OS keychain</span>
              <span className="inline-flex items-center gap-1"><Cpu size={11} /> Local models work offline</span>
            </div>
          </Notice>
        ) : (
          <>
            {messages.map((m) => (
              <MessageView key={m.id} m={m} onRetry={(r) => void send(r)} onSettings={() => navigate("settings", { section: "ai" })} />
            ))}
            {messages.length === 0 && (
              <div>
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle">Try</div>
                <div className="flex flex-wrap gap-1.5">
                  {suggestions.map((s) => (
                    <button key={s.label} onClick={s.run} className="rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-muted hover:border-accent/50 hover:text-fg">
                      {s.label}
                    </button>
                  ))}
                </div>
                {lesson && <p className="mt-2 text-[11.5px] text-subtle">Objective and section drafts arrive as suggestions on the lesson for you to insert or discard.</p>}
              </div>
            )}
          </>
        )}
      </div>

      {isDesktop && ready && (
        <div className="border-t border-line p-3">
          <div className="flex items-end gap-2 rounded-xl border border-line bg-input px-3 py-2 focus-within:border-accent">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send(build(input));
                }
              }}
              placeholder="Ask about this lesson, or anything you teach"
              className="max-h-40 flex-1 resize-none bg-transparent text-[13px] outline-none placeholder:text-subtle"
              aria-label="Message the AI assistant"
            />
            {busy ? (
              <IconButton icon={Square} label="Stop" className="h-7 w-7 bg-surface-2" onClick={() => void stop()} />
            ) : (
              <IconButton icon={ArrowUp} label="Send" className="h-7 w-7 bg-accent text-accent-fg hover:bg-accent-hover hover:text-accent-fg" disabled={!input.trim()}
                onClick={() => void send(build(input))} />
            )}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-subtle">
            <button className="inline-flex items-center gap-1 hover:text-fg disabled:opacity-50" disabled={!input.trim() || busy} onClick={() => void send(build(input), true)}>
              <Eye size={11} /> Show what will be sent
            </button>
            <span>AI can be wrong: check facts and sources.</span>
          </div>
        </div>
      )}

      {preview && (
        <PayloadDialog
          payload={preview.payload}
          task={preview.request.task}
          onCancel={() => setPreview(null)}
          onSend={async (remember) => {
            const req = preview.request;
            setPreview(null);
            if (remember && ai && !ai.settings.previewedTasks.includes(req.task)) {
              try {
                await aiApi.saveSettings({ ...ai.settings, previewedTasks: [...ai.settings.previewedTasks, req.task] });
                await load();
              } catch {
                /* the preview shows again next time; not worth interrupting the request */
              }
            }
            void start(req);
          }}
          offerRemember={!ai?.settings.alwaysPreview}
        />
      )}
    </aside>
  );
}

function Notice({ icon: IconC, title, children }: { icon: typeof Bot; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line-strong p-4 text-center">
      <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-spark/12 text-spark"><IconC size={20} /></div>
      <p className="text-[13px] font-semibold text-fg">{title}</p>
      <div className="mt-1 text-xs text-muted">{children}</div>
    </div>
  );
}

const SETTINGS_ERRORS = new Set(["ai_no_provider", "ai_no_key", "ai_auth"]);
const RETRY_ERRORS = new Set(["ai_rate_limited", "ai_offline", "ai_provider"]);

function MessageView({ m, onRetry, onSettings }: { m: Message; onRetry: (r: AiRequest) => void; onSettings: () => void }) {
  const [copied, setCopied] = useState(false);
  if (m.role === "user") {
    return <div className="ml-8 whitespace-pre-wrap rounded-xl rounded-br-sm bg-accent-soft px-3 py-2 text-[13px] text-fg">{m.text}</div>;
  }
  const shown = rehydrate(m.text, m.placeholders ?? {});
  const copy = async () => {
    await navigator.clipboard.writeText(shown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="mr-4 space-y-1.5">
      {m.notes?.map((n, i) => (
        <div key={i} className="flex items-start gap-1.5 text-[11.5px] text-warning"><TriangleAlert size={12} className="mt-0.5 shrink-0" />{n}</div>
      ))}
      {(shown || m.streaming) && (
        <div className="whitespace-pre-wrap rounded-xl rounded-bl-sm border border-line bg-surface px-3 py-2 text-[13px] leading-relaxed text-fg">
          {shown}
          {m.streaming && <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-spark align-middle" aria-label="Writing" />}
        </div>
      )}
      {m.error && (
        <div className={clsx("rounded-lg px-3 py-2 text-xs", m.error.code === "ai_cancelled" ? "text-muted" : "bg-danger/10 text-danger")}>
          {m.error.message}
          {(SETTINGS_ERRORS.has(m.error.code) || (m.retry && RETRY_ERRORS.has(m.error.code))) && (
            <div className="mt-1.5 flex gap-1.5">
              {SETTINGS_ERRORS.has(m.error.code) && <Button size="sm" icon={KeyRound} onClick={onSettings}>Open AI settings</Button>}
              {m.retry && RETRY_ERRORS.has(m.error.code) && <Button size="sm" icon={RotateCcw} onClick={() => onRetry(m.retry!)}>Try again</Button>}
            </div>
          )}
        </div>
      )}
      {!m.streaming && !m.error && shown && (
        <div className="flex items-center gap-2 text-[10.5px] text-subtle">
          {m.proposal ? (
            <span className="inline-flex items-center gap-1 text-spark"><Sparkles size={11} /> Added to the lesson as a suggestion</span>
          ) : (
            <button className="inline-flex items-center gap-1 hover:text-fg" onClick={() => void copy()}>
              {copied ? <Check size={11} /> : <ClipboardCopy size={11} />} {copied ? "Copied" : "Copy"}
            </button>
          )}
          <span className="ml-auto truncate">{m.profileName ? `${m.model} · ` : ""}{m.footer}</span>
        </div>
      )}
    </div>
  );
}
