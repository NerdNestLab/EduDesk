import type { BloomLevel, Lesson } from "@/core/data/types";
import { bloomFor } from "@/modules/lessons/AiProposals";

/**
 * The Lesson Reviewer's own checks: worked out on this computer, without AI, from the lesson as
 * it is saved. They are instant, free and always the same for the same lesson.
 */
export type CheckLevel = "good" | "improve" | "missing";

export interface LocalCheck {
  id: string;
  area: "objectives" | "alignment" | "timing" | "assessment" | "content";
  level: CheckLevel;
  title: string;
  detail: string;
}

/** Verbs that describe a state of mind, not something a student can show. */
const VAGUE = ["understand", "know", "learn", "appreciate", "grasp", "realize", "realise", "believe", "be aware", "become familiar", "be familiar", "comprehend", "see"];

export function isMeasurable(text: string): boolean {
  const t = text.toLowerCase().replace(/^(students|learners|pupils)\s+(will|should|can)\s+/, "").replace(/^be able to\s+/, "").trim();
  if (!t) return false;
  if (VAGUE.some((v) => t === v || t.startsWith(`${v} `))) return false;
  const first = t.split(/[^a-z]+/).find(Boolean) ?? "";
  // bloomFor falls back to "understand" for verbs it does not know: only listed verbs count.
  return bloomFor(first) !== "understand" || KNOWN_UNDERSTAND.has(first) || OTHER_VERBS.has(first);
}
const KNOWN_UNDERSTAND = new Set(["explain", "describe", "summarize", "summarise", "interpret", "classify", "discuss", "paraphrase", "predict", "identify"]);
const OTHER_VERBS = new Set([
  "outline", "sketch", "draw", "measure", "build", "test", "conduct", "perform", "present", "prepare", "record", "estimate",
  "derive", "prove", "graph", "plot", "convert", "translate", "select", "match", "sort", "rank", "order", "annotate",
  "debate", "simulate", "code", "program", "locate", "label", "read", "write", "solve", "relate", "distinguish", "choose",
  "construct", "critique", "test", "verify", "operate", "diagnose", "assemble", "set", "evaluate", "critically",
]);

const LOWER: BloomLevel[] = ["remember", "understand"];

const STOP = new Set(["the", "and", "for", "with", "from", "that", "this", "their", "into", "using", "use", "how", "why", "what", "your", "they", "between", "about", "each", "students", "student", "will", "able", "explain", "describe", "identify", "apply", "calculate", "compare", "evaluate", "analyze", "analyse", "create", "design", "list", "define", "state"]);

function keywords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []).filter((w) => !STOP.has(w));
}

export function reviewLesson(l: Lesson): LocalCheck[] {
  const out: LocalCheck[] = [];
  const objectives = l.objectives.filter((o) => o.text.trim());

  // Objectives
  if (objectives.length === 0) {
    out.push({ id: "obj-none", area: "objectives", level: "missing", title: "No learning objectives", detail: "Add two to four objectives that say what students will be able to do by the end." });
  } else {
    const vague = objectives.filter((o) => !isMeasurable(o.text));
    out.push(vague.length
      ? { id: "obj-measurable", area: "objectives", level: "improve", title: `${vague.length} of ${objectives.length} objective${objectives.length === 1 ? " is" : "s are"} hard to measure`, detail: `Start with a verb students can show, such as explain, calculate or compare: ${vague.map((o) => `“${o.text.trim()}”`).join(", ")}.` }
      : { id: "obj-measurable", area: "objectives", level: "good", title: "Objectives are measurable", detail: "Each objective starts with an observable verb." });
    if (objectives.length > 6) {
      out.push({ id: "obj-many", area: "objectives", level: "improve", title: `${objectives.length} objectives for one lesson`, detail: "Most lessons focus on two to four; consider moving some to the next lesson." });
    }
    if (objectives.length >= 2) {
      const levels = new Set(objectives.map((o) => o.bloom));
      const allLow = objectives.every((o) => LOWER.includes(o.bloom));
      out.push(allLow
        ? { id: "obj-bloom", area: "objectives", level: "improve", title: "Only recall and understanding", detail: "Add an objective where students apply, analyse or evaluate what they learn." }
        : { id: "obj-bloom", area: "objectives", level: "good", title: `Bloom's levels: ${[...levels].join(", ")}`, detail: "The objectives ask for more than recall." });
    }
  }

  // Timing
  const planned = l.components.reduce((n, c) => n + (c.minutes || 0), 0);
  if (l.components.length === 0) {
    out.push({ id: "time-none", area: "timing", level: "missing", title: "No timeline", detail: `Plan how the ${l.durationMinutes} minutes are used.` });
  } else if (planned > l.durationMinutes) {
    out.push({ id: "time-over", area: "timing", level: "improve", title: `Timeline runs ${planned - l.durationMinutes} min over`, detail: `The parts add up to ${planned} minutes for a ${l.durationMinutes}-minute lesson.` });
  } else if (planned < l.durationMinutes * 0.8) {
    out.push({ id: "time-under", area: "timing", level: "improve", title: `${l.durationMinutes - planned} min not planned`, detail: `The parts add up to ${planned} of ${l.durationMinutes} minutes.` });
  } else {
    out.push({ id: "time-ok", area: "timing", level: "good", title: "Timing fits the lesson", detail: `${planned} of ${l.durationMinutes} minutes planned.` });
  }
  const longest = l.components.reduce((m, c) => Math.max(m, c.kind === "lecture" ? c.minutes : 0), 0);
  if (longest > 25) {
    out.push({ id: "time-lecture", area: "timing", level: "improve", title: `A ${longest}-minute stretch of lecture`, detail: "Break it with a question, a short task or a pair discussion." });
  }

  // Assessment
  const assessed = l.sections.assessment.trim() || l.components.some((c) => c.kind === "assessment");
  out.push(assessed
    ? { id: "assess", area: "assessment", level: "good", title: "Learning is checked", detail: "The lesson has an assessment part." }
    : { id: "assess", area: "assessment", level: "missing", title: "No check of learning", detail: "Add a quick check, such as an exit ticket, a poll or a short problem." });

  // Alignment: each objective's key words should show up in what students do or are checked on.
  if (objectives.length) {
    const doing = `${l.sections.activities} ${l.sections.assessment} ${l.sections.content} ${l.components.map((c) => c.title).join(" ")}`.toLowerCase();
    const unmatched = objectives.filter((o) => {
      const k = keywords(o.text);
      return k.length > 0 && !k.some((w) => doing.includes(w.slice(0, Math.max(4, w.length - 2))));
    });
    out.push(unmatched.length
      ? { id: "align", area: "alignment", level: "improve", title: `${unmatched.length} objective${unmatched.length === 1 ? "" : "s"} not visible in activities or assessment`, detail: `Nothing in the content, activities or assessment seems to cover: ${unmatched.map((o) => `“${o.text.trim()}”`).join(", ")}.` }
      : { id: "align", area: "alignment", level: "good", title: "Objectives show up in the lesson", detail: "Each objective's key words appear in the content, activities or assessment." });
  }

  // Content
  const empty = (["introduction", "content", "activities"] as const).filter((k) => !l.sections[k].trim());
  if (empty.length) {
    out.push({ id: "content-empty", area: "content", level: empty.length === 3 ? "missing" : "improve", title: `Empty: ${empty.join(", ")}`, detail: "These sections of the plan have no text yet." });
  }
  return out;
}

/** A score out of 100 for the summary line: good 1, improve 0.5, missing 0. */
export function reviewScore(checks: LocalCheck[]): number {
  if (!checks.length) return 0;
  const pts = checks.reduce((n, c) => n + (c.level === "good" ? 1 : c.level === "improve" ? 0.5 : 0), 0);
  return Math.round((pts / checks.length) * 100);
}
