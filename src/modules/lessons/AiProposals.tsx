import { Check, Replace, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Badge, Button } from "@/components/ui";
import { aiApi, type Proposal, type Target } from "@/core/ai/api";
import { useAi } from "@/core/ai/store";
import { errorMessage, isDesktop } from "@/core/data/backend";
import { newId } from "@/core/data/ids";
import type { BloomLevel, Lesson, LessonSections, Objective, TextOrigin } from "@/core/data/types";
import { useUI } from "@/core/state/ui";
import { showToast } from "@/shell/Toasts";

/** True when the assistant can be offered here: desktop app with the AI module on. */
export function useAiAvailable(): boolean {
  return useUI((s) => s.enabledModules.includes("ai-assistant")) && isDesktop;
}

/** Pending AI suggestions for a lesson, refetched whenever one is created or decided. */
export function useLessonProposals(lessonId: string): { proposals: Proposal[]; refresh: () => void } {
  const available = useAiAvailable();
  const version = useAi((s) => s.proposalsVersion);
  const bump = useAi((s) => s.bumpProposals);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  useEffect(() => {
    if (!available) return setProposals([]);
    let live = true;
    aiApi.proposals(lessonId).then((p) => live && setProposals(p), () => live && setProposals([]));
    return () => {
      live = false;
    };
  }, [lessonId, version, available]);
  return { proposals, refresh: bump };
}

/** Ask the assistant panel to draft something for this lesson (it previews first when due). */
export function useDraftWithAi() {
  const ask = useAi((s) => s.ask);
  const openPanel = useUI((s) => s.setRightPanel);
  return useCallback((lesson: Lesson, target: Target, prompt: string) => {
    ask({ task: "lesson.generate", prompt, context: [{ kind: "lesson", id: lesson.id }], target, autoSend: true });
    openPanel(true);
  }, [ask, openPanel]);
}

const BLOOM_VERBS: Array<[BloomLevel, string[]]> = [
  ["create", ["create", "design", "compose", "construct", "develop", "formulate", "invent", "plan", "produce", "propose", "write"]],
  ["evaluate", ["evaluate", "assess", "critique", "defend", "judge", "justify", "argue", "appraise", "recommend"]],
  ["analyze", ["analyze", "analyse", "compare", "contrast", "differentiate", "distinguish", "examine", "investigate", "categorize", "organize"]],
  ["apply", ["apply", "calculate", "demonstrate", "solve", "use", "implement", "carry", "compute", "illustrate", "model"]],
  ["understand", ["explain", "describe", "summarize", "summarise", "interpret", "classify", "discuss", "paraphrase", "predict", "identify"]],
  ["remember", ["list", "define", "recall", "name", "state", "label", "recognize", "recognise", "memorize"]],
];

/** Guess the Bloom level from the objective's first verb (the teacher can change it). */
export function bloomFor(text: string): BloomLevel {
  const words = text.toLowerCase().replace(/^students will be able to\s+/, "").split(/[^a-z]+/).filter(Boolean).slice(0, 3);
  for (const w of words) {
    for (const [level, verbs] of BLOOM_VERBS) if (verbs.includes(w)) return level;
  }
  return "understand";
}

/** One objective per line, without bullets, numbering or headings. */
export function objectiveLines(content: string): string[] {
  return content
    .split("\n")
    .map((l) => l.replace(/^\s*(?:[-*•·]|\d+[.)]|[a-z][.)])\s*/i, "").replace(/\*\*/g, "").trim())
    .filter((l) => l.length > 2 && !/:$/.test(l));
}

/**
 * A suggestion card. Insert adds to what is there; Replace swaps it (after asking when there is
 * text to lose); Discard drops it. Accepted text goes through the lesson's normal save and undo.
 */
export function ProposalCard({ proposal, lesson, label, edit, onDecided }: {
  proposal: Proposal;
  lesson: Lesson;
  label: string;
  edit: (key: string, patch: Partial<Lesson>) => void;
  onDecided: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const isObjectives = proposal.target.type === "lesson_objectives";
  const part = proposal.target.part as keyof LessonSections | undefined;
  const lines = isObjectives ? objectiveLines(proposal.content) : [];
  const current = isObjectives ? lesson.objectives.filter((o) => o.text.trim()).length : (part ? lesson.sections[part].trim() : "");

  const decide = async (decision: "insert" | "replace" | "reject") => {
    try {
      await aiApi.decideProposal(proposal.id, decision);
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
    onDecided();
  };

  const apply = (mode: "insert" | "replace") => {
    if (isObjectives) {
      const fresh: Objective[] = lines.map((text) => ({ id: newId("ob"), text, bloom: bloomFor(text), origin: "ai" as TextOrigin }));
      const keep = mode === "insert" ? lesson.objectives.filter((o) => o.text.trim()) : [];
      edit(`ai-${proposal.id}`, { objectives: [...keep, ...fresh] });
    } else if (part) {
      const before = lesson.sections[part].trim();
      const text = mode === "insert" && before ? `${lesson.sections[part].replace(/\s+$/, "")}\n\n${proposal.content}` : proposal.content;
      const origin: TextOrigin = mode === "insert" && before ? "ai_edited" : "ai";
      edit(`ai-${proposal.id}`, {
        sections: { ...lesson.sections, [part]: text },
        sectionOrigins: { ...lesson.sectionOrigins, [part]: origin },
      });
    }
    showToast({ message: `${mode === "insert" ? "Inserted" : "Replaced with"} the AI suggestion in ${label}. Ctrl+Z undoes it.` });
    void decide(mode);
  };

  return (
    <div className="mt-3 rounded-xl border border-spark/35 bg-spark/6 p-3">
      <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        <Sparkles size={13} className="text-spark" />
        <span className="font-medium text-fg">AI suggestion</span>
        <Badge tone="spark">Not in your lesson yet</Badge>
        <span className="ml-auto text-[11px] text-subtle">{new Date(proposal.createdAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
      </div>
      {isObjectives ? (
        <ul className="ml-1 list-disc space-y-0.5 pl-4 text-[13px] text-fg">{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
      ) : (
        <div className="max-h-60 overflow-y-auto whitespace-pre-wrap text-[13px] leading-relaxed text-fg">{proposal.content}</div>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="primary" icon={Check} disabled={isObjectives && lines.length === 0} onClick={() => apply("insert")}>
          {isObjectives ? `Add ${lines.length} objective${lines.length === 1 ? "" : "s"}` : current ? "Insert below" : "Insert"}
        </Button>
        {!!current && (
          <Button size="sm" icon={Replace} onClick={() => setConfirm(true)}>Replace</Button>
        )}
        <Button size="sm" variant="ghost" icon={X} onClick={() => void decide("reject")}>Discard</Button>
        <span className="ml-auto text-[11px] text-subtle">Check it before you teach it: AI can be wrong.</span>
      </div>
      {confirm && (
        <Dialog
          title={`Replace ${isObjectives ? "your objectives" : label}?`}
          onClose={() => setConfirm(false)}
          footer={<><Button onClick={() => setConfirm(false)}>Cancel</Button><Button variant="primary" icon={Replace} onClick={() => { setConfirm(false); apply("replace"); }}>Replace</Button></>}
        >
          <p className="text-[13px] text-muted">
            {isObjectives
              ? `Your ${current} objective${current === 1 ? "" : "s"} will be replaced with the ${lines.length} suggested.`
              : `The current text of ${label} will be replaced with the suggestion.`}{" "}
            You can undo this with Ctrl+Z while the lesson is open.
          </p>
        </Dialog>
      )}
    </div>
  );
}

/** Small label on text that came from AI. */
export function OriginBadge({ origin }: { origin?: TextOrigin }) {
  if (!origin) return null;
  return (
    <Badge tone="spark" className="font-normal">
      <Sparkles size={10} /> {origin === "ai" ? "AI draft" : "AI-assisted"}
    </Badge>
  );
}
