import { BookOpen, Bot, Cpu, KeyRound, Lock, ShieldCheck, Sparkles, X } from "lucide-react";
import { Badge, Button, IconButton } from "@/components/ui";
import { useUI } from "@/core/state/ui";
import { useWorkspace } from "@/core/data/store";

/**
 * AI assistant side panel. In Milestone 0 no provider can be configured yet, so the panel shows
 * the context it would use and how to connect a provider — it never pretends to answer.
 */
export function RightPanel() {
  const open = useUI((s) => s.rightPanelOpen);
  const setOpen = useUI((s) => s.setRightPanel);
  const route = useUI((s) => s.route);
  const navigate = useUI((s) => s.navigate);
  const lessons = useWorkspace((s) => s.lessons);
  const courses = useWorkspace((s) => s.courses);
  if (!open) return null;

  const lesson = route.params?.lessonId ? lessons.find((l) => l.id === route.params!.lessonId) : undefined;
  const course = courses.find((c) => c.id === (lesson?.courseId ?? route.params?.courseId));

  const suggestions = lesson
    ? ["Suggest 3 measurable objectives", "Draft an exit ticket", "Propose a 15-min group activity", "Check timing against 50 min"]
    : course
      ? ["Outline the next unit", "Find gaps in outcome coverage", "Draft a syllabus section"]
      : ["Plan next week's lessons", "Summarize upcoming deadlines", "Draft a study guide"];

  return (
    <aside className="ed-fade-in flex h-full w-90 shrink-0 flex-col border-l border-line bg-sidebar" aria-label="AI assistant">
      <div className="flex h-13 shrink-0 items-center gap-2 border-b border-line px-4">
        <Sparkles size={17} className="text-spark" />
        <span className="text-[13px] font-semibold">AI assistant</span>
        <Badge tone="neutral" className="ml-1">Optional</Badge>
        <IconButton icon={X} label="Close panel" shortcut="Ctrl J" className="ml-auto" onClick={() => setOpen(false)} />
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div className="rounded-xl border border-line bg-surface p-3.5">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle">Context</div>
          {course || lesson ? (
            <div className="space-y-1.5 text-[13px]">
              {course && (
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full" style={{ background: course.color }} />
                  <span className="text-fg">{course.code} · {course.name}</span>
                </div>
              )}
              {lesson && (
                <div className="flex items-center gap-2 text-muted">
                  <BookOpen size={13} /> {lesson.title} · {lesson.durationMinutes} min
                </div>
              )}
              <div className="flex items-center gap-2 text-[12px] text-success">
                <ShieldCheck size={13} /> Student records are never included automatically
              </div>
            </div>
          ) : (
            <p className="text-[13px] text-muted">Open a course or lesson and the assistant will use it as context.</p>
          )}
        </div>

        <div className="rounded-xl border border-dashed border-line-strong p-4 text-center">
          <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-xl bg-spark/12 text-spark">
            <Bot size={20} />
          </div>
          <p className="text-[13px] font-semibold text-fg">No AI provider connected</p>
          <p className="mt-1 text-xs text-muted">
            EduDesk works fully without AI. Connect Claude, OpenAI, Gemini, a local model (Ollama) or any compatible API when you want help.
          </p>
          <div className="mt-3 flex justify-center gap-2">
            <Button size="sm" variant="primary" icon={KeyRound} onClick={() => navigate("settings", { section: "ai" })}>Set up a provider</Button>
          </div>
          <div className="mt-3 flex items-center justify-center gap-3 text-[11px] text-subtle">
            <span className="inline-flex items-center gap-1"><Lock size={11} /> Keys in OS keychain</span>
            <span className="inline-flex items-center gap-1"><Cpu size={11} /> Local models work offline</span>
          </div>
        </div>

        <div>
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle">You'll be able to ask</div>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <span key={s} className="rounded-full border border-line bg-surface px-2.5 py-1 text-xs text-muted">{s}</span>
            ))}
          </div>
        </div>
      </div>

      <div className="border-t border-line p-3">
        <div className="flex items-end gap-2 rounded-xl border border-line bg-input px-3 py-2 opacity-60">
          <textarea
            disabled
            rows={2}
            placeholder="Connect a provider to start a conversation"
            className="flex-1 resize-none bg-transparent text-[13px] outline-none placeholder:text-subtle"
            aria-label="Message the AI assistant"
          />
        </div>
        <p className="mt-1.5 text-center text-[10.5px] text-subtle">AI drafts are labelled, always editable, and never overwrite your work without asking.</p>
      </div>
    </aside>
  );
}
