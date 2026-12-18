import { newId } from "./ids";
import type { ComponentKind, LessonComponent } from "./types";

/**
 * Built-in lesson structures. They ship with the app (not stored in the database) and only
 * shape the timeline: activity types, names and how the class time is shared. They add no
 * lesson content. Teacher-made templates come with the template editor (Milestone 4).
 */
export interface LessonTemplate {
  id: string;
  name: string;
  description: string;
  /** Parts of the class with their share of the time (shares add up to 1). */
  parts: Array<{ kind: ComponentKind; title: string; share: number }>;
}

export const LESSON_TEMPLATES: LessonTemplate[] = [
  {
    id: "direct",
    name: "Direct instruction",
    description: "I do, we do, you do: model the skill, practise it together, then independently.",
    parts: [
      { kind: "intro", title: "Warm-up", share: 0.1 },
      { kind: "lecture", title: "Model it (I do)", share: 0.3 },
      { kind: "activity", title: "Guided practice (we do)", share: 0.25 },
      { kind: "activity", title: "Independent practice (you do)", share: 0.25 },
      { kind: "assessment", title: "Exit ticket", share: 0.1 },
    ],
  },
  {
    id: "5e",
    name: "5E inquiry",
    description: "Engage, Explore, Explain, Elaborate, Evaluate: students investigate before the explanation.",
    parts: [
      { kind: "intro", title: "Engage", share: 0.1 },
      { kind: "activity", title: "Explore", share: 0.25 },
      { kind: "lecture", title: "Explain", share: 0.2 },
      { kind: "activity", title: "Elaborate", share: 0.3 },
      { kind: "assessment", title: "Evaluate", share: 0.15 },
    ],
  },
  {
    id: "active-lecture",
    name: "Lecture with active breaks",
    description: "Two short lecture blocks separated by pair discussion, ending with a one-minute paper.",
    parts: [
      { kind: "intro", title: "Hook question", share: 0.08 },
      { kind: "lecture", title: "Lecture, part 1", share: 0.3 },
      { kind: "discussion", title: "Think-pair-share", share: 0.1 },
      { kind: "lecture", title: "Lecture, part 2", share: 0.3 },
      { kind: "discussion", title: "Questions", share: 0.12 },
      { kind: "reflection", title: "One-minute paper", share: 0.1 },
    ],
  },
  {
    id: "lab",
    name: "Lab / practical",
    description: "Aims and safety, a short demonstration, hands-on work, then interpreting the results.",
    parts: [
      { kind: "intro", title: "Aims and safety", share: 0.12 },
      { kind: "lecture", title: "Procedure demonstration", share: 0.1 },
      { kind: "activity", title: "Lab work", share: 0.55 },
      { kind: "discussion", title: "Results and interpretation", share: 0.15 },
      { kind: "homework", title: "Lab report briefing", share: 0.08 },
    ],
  },
  {
    id: "seminar",
    name: "Seminar / discussion",
    description: "A framing question, small-group discussion, whole-class discussion and a synthesis.",
    parts: [
      { kind: "intro", title: "Framing question", share: 0.1 },
      { kind: "discussion", title: "Small-group discussion", share: 0.4 },
      { kind: "discussion", title: "Whole-class discussion", share: 0.35 },
      { kind: "reflection", title: "Synthesis", share: 0.15 },
    ],
  },
  {
    id: "flipped",
    name: "Flipped classroom",
    description: "Students prepare before class; class time goes to checking, clarifying and applying.",
    parts: [
      { kind: "assessment", title: "Preparation check", share: 0.15 },
      { kind: "discussion", title: "Clarify questions", share: 0.15 },
      { kind: "activity", title: "Application task", share: 0.5 },
      { kind: "reflection", title: "Wrap-up", share: 0.2 },
    ],
  },
  {
    id: "review",
    name: "Review / exam preparation",
    description: "Practice questions first, then go over them and target the weak spots.",
    parts: [
      { kind: "intro", title: "Goals for the session", share: 0.05 },
      { kind: "assessment", title: "Practice quiz", share: 0.3 },
      { kind: "discussion", title: "Go over the answers", share: 0.3 },
      { kind: "activity", title: "Targeted practice", share: 0.3 },
      { kind: "reflection", title: "Self-assessment", share: 0.05 },
    ],
  },
];

/**
 * The template's timeline for a class of `minutes`: whole minutes, at least 1 per part,
 * adding up exactly to the class length (largest-remainder rounding).
 */
export function templateComponents(t: LessonTemplate, minutes: number): LessonComponent[] {
  const total = Math.max(minutes, t.parts.length);
  const raw = t.parts.map((p) => p.share * total);
  const mins = raw.map((r) => Math.max(1, Math.floor(r)));
  let left = total - mins.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) mins[order[k]!.i]! += 1;
  for (let i = mins.length - 1; left < 0 && i >= 0; i--) {
    const take = Math.min(mins[i]! - 1, -left);
    mins[i]! -= take;
    left += take;
  }
  return t.parts.map((p, i) => ({ id: newId("lc"), kind: p.kind, title: p.title, minutes: mins[i]! }));
}
