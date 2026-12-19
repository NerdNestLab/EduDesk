import clsx from "clsx";
import type { ReactNode } from "react";
import { Badge, Card } from "@/components/ui";
import type { Lesson } from "@/core/data/types";
import { ADAPTED_SECTIONS, allText, readability, totalMinutes } from "@/core/differentiation/logic";
import { KIND_META } from "@/modules/lessons/kinds";
import type { DraftState } from "./Editor";

const same = (a: string, b: string) => a.trim().replace(/\s+/g, " ") === b.trim().replace(/\s+/g, " ");

function Row({ title, lesson, version, state }: { title: string; lesson: ReactNode; version: ReactNode; state: "same" | "changed" | "lesson" | "version" | "none" }) {
  if (state === "none") return null;
  return (
    <div className="border-t border-line py-3 first:border-t-0">
      <div className="mb-1.5 flex items-center gap-2 text-[13px] font-medium text-fg">
        {title}
        {state === "same" && <Badge>Same</Badge>}
        {state === "changed" && <Badge tone="accent">Changed</Badge>}
        {state === "lesson" && <Badge tone="warning">Only in the lesson</Badge>}
        {state === "version" && <Badge tone="info">Only in this version</Badge>}
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className={clsx("min-w-0 text-[13px] text-muted", state === "version" && "italic text-subtle")}>{lesson}</div>
        <div className={clsx("min-w-0 text-[13px] text-fg", state === "lesson" && "italic text-subtle")}>{version}</div>
      </div>
    </div>
  );
}

const Text = ({ t }: { t: string }) => (t.trim() ? <div className="whitespace-pre-wrap">{t.trim()}</div> : <>Nothing</>);

/** The lesson and this version side by side, section by section, with readability figures. */
export function CompareView({ draft, lesson }: { draft: DraftState; lesson: Lesson }) {
  const c = draft.content;
  const lessonObjectives = lesson.objectives.filter((o) => o.text.trim());
  const a = readability(allText(lesson.sections, lessonObjectives));
  const b = readability(allText(c.sections, c.objectives));
  const metrics: Array<[string, string, string]> = [
    ["Words", String(a.words), String(b.words)],
    ["Sentences", String(a.sentences), String(b.sentences)],
    ["Words a sentence", String(a.wordsPerSentence), String(b.wordsPerSentence)],
    ["Long words (3+ syllables)", `${Math.round(a.longWords * 100)}%`, `${Math.round(b.longWords * 100)}%`],
    ["Reading grade (estimate)", a.grade === null ? "—" : String(a.grade), b.grade === null ? "—" : String(b.grade)],
    ["Timeline", `${lesson.components.reduce((n, x) => n + x.minutes, 0)} min, ${lesson.components.length} steps`, `${totalMinutes(c)} min, ${c.components.length} steps`],
  ];
  const objState = () => {
    if (!lessonObjectives.length && !c.objectives.length) return "none" as const;
    if (!c.objectives.length) return "lesson" as const;
    if (!lessonObjectives.length) return "version" as const;
    return lessonObjectives.length === c.objectives.length && lessonObjectives.every((o, i) => same(o.text, c.objectives[i]!.text)) ? "same" as const : "changed" as const;
  };
  const timelineText = (l: Array<{ kind: keyof typeof KIND_META; title: string; minutes: number }>) => l.map((x) => `${x.minutes} min · ${KIND_META[x.kind]?.label ?? x.kind} · ${x.title}`).join("\n");
  const lt = timelineText(lesson.components);
  const vt = timelineText(c.components);

  return (
    <div className="space-y-4">
      <Card title="Readability">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-left text-xs text-muted"><th className="pb-1.5 font-medium" /><th className="pb-1.5 font-medium">The lesson</th><th className="pb-1.5 font-medium">{draft.title || "This version"}</th></tr>
          </thead>
          <tbody>
            {metrics.map(([k, x, y]) => (
              <tr key={k} className="border-t border-line"><td className="py-1.5 text-muted">{k}</td><td className="py-1.5 tabular-nums text-fg">{x}</td><td className="py-1.5 tabular-nums text-fg">{y}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-[11px] text-subtle">Worked out from objectives and sections. The grade is the Flesch–Kincaid estimate for English text: a rough guide, not a verdict.</p>
      </Card>
      <Card>
        <div className="mb-1 grid gap-4 text-xs font-medium text-muted md:grid-cols-2"><div>The lesson</div><div>{draft.title || "This version"}</div></div>
        <Row title="Objectives" state={objState()}
          lesson={lessonObjectives.length ? <ol className="ml-4 list-decimal space-y-0.5">{lessonObjectives.map((o) => <li key={o.id}>{o.text}</li>)}</ol> : "None"}
          version={c.objectives.length ? (
            <ol className="ml-4 list-decimal space-y-0.5">
              {c.objectives.map((o, i) => <li key={i}>{o.text || <span className="text-subtle">(empty)</span>} <span className="text-[11px] text-subtle">· {o.bloom}{o.basedOn ? "" : " · new"}</span></li>)}
            </ol>
          ) : "None"} />
        <Row title="Timeline" state={!lt && !vt ? "none" : !vt ? "lesson" : !lt ? "version" : same(lt, vt) ? "same" : "changed"} lesson={<Text t={lt} />} version={<Text t={vt} />} />
        {ADAPTED_SECTIONS.map((s) => {
          const x = lesson.sections[s.key] ?? "";
          const y = c.sections[s.key] ?? "";
          const state = !x.trim() && !y.trim() ? "none" : !y.trim() ? "lesson" : !x.trim() ? "version" : same(x, y) ? "same" : "changed";
          return <Row key={s.key} title={s.title} state={state} lesson={<Text t={x} />} version={<Text t={y} />} />;
        })}
        {c.strategies.length > 0 && (
          <Row title="Strategies" state="version" lesson="" version={<ul className="ml-4 list-disc">{c.strategies.map((s) => <li key={s}>{s}</li>)}</ul>} />
        )}
      </Card>
    </div>
  );
}
