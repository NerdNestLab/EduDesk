import { AlertTriangle, ArrowDown, ArrowUp, ListChecks, Plus, Target, Timer, Users, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Card, Field, IconButton, inputCls, textareaClass } from "@/components/ui";
import { errorMessage } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import type { BloomLevel, ComponentKind, Lesson } from "@/core/data/types";
import { differentiationApi } from "@/core/differentiation/api";
import { ADAPTED_SECTIONS, adaptationWarnings, LEVELS, readability, STRATEGIES, totalMinutes } from "@/core/differentiation/logic";
import type { Adaptation, AdaptationContent, AdaptationLevel, AdaptationPatch } from "@/core/differentiation/types";
import { KIND_META } from "@/modules/lessons/kinds";
import { showToast } from "@/shell/Toasts";

export interface DraftState { title: string; level: AdaptationLevel; content: AdaptationContent }
type Status = "saved" | "dirty" | "saving" | "error";

const BLOOMS: BloomLevel[] = ["remember", "understand", "apply", "analyze", "evaluate", "create"];
const KINDS = Object.keys(KIND_META) as ComponentKind[];

/**
 * The adaptation being edited: changes are saved shortly after typing stops, against the
 * revision they were based on. A change made elsewhere is never overwritten: the window reloads.
 */
export function useAdaptationDraft(id: string, onChanged: () => void) {
  const [saved, setSaved] = useState<Adaptation | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [status, setStatus] = useState<Status>("saved");
  const [error, setError] = useState<string | null>(null);
  const savedRef = useRef<Adaptation | null>(null);
  const draftRef = useRef<DraftState | null>(null);
  const sentRef = useRef("");
  const timer = useRef<number | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const changed = useRef(onChanged);
  changed.current = onChanged;

  const load = useCallback(async () => {
    try {
      const a = await differentiationApi.get(id);
      const d = { title: a.title, level: a.level, content: a.content };
      savedRef.current = a;
      draftRef.current = d;
      sentRef.current = JSON.stringify(d);
      setSaved(a);
      setDraft(d);
      setStatus("saved");
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const save = useCallback(async (extra?: AdaptationPatch) => {
    if (inflight.current) await inflight.current;
    const base = savedRef.current;
    const d = draftRef.current;
    if (!base || !d) return;
    const json = JSON.stringify(d);
    if (!extra && json === sentRef.current) {
      setStatus("saved");
      return;
    }
    setStatus("saving");
    const p = (async () => {
      try {
        const a = await track(() => differentiationApi.save(id, base.revision, { title: d.title, level: d.level, content: d.content, ...extra }));
        savedRef.current = a;
        sentRef.current = json;
        setSaved(a);
        setError(null);
        setStatus(draftRef.current === d ? "saved" : "dirty");
        changed.current();
      } catch (e) {
        const err = e as { code?: string };
        if (err?.code === "conflict") {
          showToast({ message: errorMessage(e) });
          await load();
        } else {
          setStatus("error");
          setError(errorMessage(e));
        }
      }
    })();
    inflight.current = p;
    await p;
    inflight.current = null;
    // Edits made while saving are saved next.
    if (draftRef.current && JSON.stringify(draftRef.current) !== sentRef.current && savedRef.current) schedule();
  }, [id, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const schedule = () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      void save();
    }, 700);
  };

  const update = useCallback((fn: (d: DraftState) => DraftState) => {
    const cur = draftRef.current;
    if (!cur) return;
    const next = fn(cur);
    draftRef.current = next;
    setDraft(next);
    setStatus("dirty");
    schedule();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const flush = useCallback(async () => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    await save();
  }, [save]);

  // Leaving the page saves what is pending.
  useEffect(() => () => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      void save();
    }
  }, [save]);

  const markUpToDate = (hash: string) => {
    if (timer.current) window.clearTimeout(timer.current);
    void save({ lessonHash: hash });
  };

  return { saved, draft, status, error, update, flush, markUpToDate };
}

export function ReadabilityLine({ text, compare }: { text: string; compare?: string }) {
  const r = readability(text);
  if (!r.words) return null;
  const o = compare !== undefined ? readability(compare) : null;
  return (
    <div className="mt-1 text-[11px] text-subtle">
      {r.words} words · {r.wordsPerSentence} words a sentence · {Math.round(r.longWords * 100)}% long words
      {r.grade !== null && <> · grade ≈ {r.grade}</>}
      {o && o.words > 0 && <> (lesson: {o.wordsPerSentence} words a sentence{o.grade !== null ? `, grade ≈ ${o.grade}` : ""})</>}
    </div>
  );
}

export function AdaptationForm({ draft, onChange, lesson }: { draft: DraftState; onChange: (fn: (d: DraftState) => DraftState) => void; lesson: Lesson }) {
  const c = draft.content;
  const setContent = (fn: (c: AdaptationContent) => AdaptationContent) => onChange((d) => ({ ...d, content: fn(d.content) }));
  const warnings = adaptationWarnings(c, lesson);
  const [library, setLibrary] = useState<AdaptationLevel>(draft.level);
  const [custom, setCustom] = useState("");
  const total = totalMinutes(c);

  const toggleStrategy = (s: string) =>
    setContent((x) => ({ ...x, strategies: x.strategies.includes(s) ? x.strategies.filter((y) => y !== s) : [...x.strategies, s] }));
  const addCustom = () => {
    const s = custom.trim();
    if (!s) return;
    if (!c.strategies.some((x) => x.toLowerCase() === s.toLowerCase())) setContent((x) => ({ ...x, strategies: [...x.strategies, s] }));
    setCustom("");
  };
  const move = <T,>(list: T[], i: number, by: number): T[] => {
    const j = i + by;
    if (j < 0 || j >= list.length) return list;
    const out = [...list];
    [out[i], out[j]] = [out[j]!, out[i]!];
    return out;
  };

  return (
    <div className="space-y-4">
      {warnings.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-line bg-surface-2 px-3 py-2 text-[12px] text-muted">
          {warnings.map((w) => <li key={w} className="flex items-center gap-2"><AlertTriangle size={12} className="shrink-0 text-warning" />{w}</li>)}
        </ul>
      )}
      <Card title="About this version" icon={Users}>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px]">
          <Field label="Name">
            <input className={inputCls()} value={draft.title} maxLength={200} onChange={(e) => onChange((d) => ({ ...d, title: e.target.value }))} />
          </Field>
          <Field label="For">
            <select className={inputCls()} value={draft.level} onChange={(e) => { const l = e.target.value as AdaptationLevel; onChange((d) => ({ ...d, level: l })); setLibrary(l); }}>
              {(Object.keys(LEVELS) as AdaptationLevel[]).map((l) => <option key={l} value={l}>{LEVELS[l].label}</option>)}
            </select>
          </Field>
        </div>
        <div className="mt-3">
          <Field label="Who it is for and what changes" hint="Describe the group, not individual students.">
            <textarea className={textareaClass} rows={2} value={c.notes} onChange={(e) => setContent((x) => ({ ...x, notes: e.target.value }))} />
          </Field>
        </div>
        {!draft.title.trim() && <p className="mt-2 text-xs text-danger">Give this version a name to save it.</p>}
      </Card>

      <Card title="Strategies" icon={ListChecks}>
        {c.strategies.length > 0 ? (
          <div className="mb-3 flex flex-wrap gap-1.5">
            {c.strategies.map((s) => (
              <span key={s} className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 py-0.5 pl-2.5 pr-1 text-xs text-fg">
                {s}
                <button type="button" aria-label={`Remove ${s}`} className="rounded-full p-0.5 text-subtle hover:bg-hover hover:text-fg" onClick={() => toggleStrategy(s)}><X size={11} /></button>
              </span>
            ))}
          </div>
        ) : <p className="mb-3 text-xs text-muted">Tick strategies from the list, or add your own.</p>}
        <div className="mb-2 flex items-center gap-2 text-xs text-muted">
          Ideas for
          <select className={inputCls("h-7 w-44 text-xs")} value={library} onChange={(e) => setLibrary(e.target.value as AdaptationLevel)}>
            {(Object.keys(LEVELS) as AdaptationLevel[]).map((l) => <option key={l} value={l}>{LEVELS[l].label}</option>)}
          </select>
        </div>
        <div className="grid gap-1 sm:grid-cols-2">
          {STRATEGIES[library].map((s) => (
            <label key={s} className="flex items-center gap-2 text-[13px] text-fg">
              <input type="checkbox" checked={c.strategies.includes(s)} onChange={() => toggleStrategy(s)} />{s}
            </label>
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          <input className={inputCls("flex-1")} placeholder="Your own strategy" value={custom} maxLength={300}
            onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addCustom(); } }} />
          <Button icon={Plus} disabled={!custom.trim()} onClick={addCustom}>Add</Button>
        </div>
      </Card>

      <Card title="Objectives" icon={Target} actions={<Button size="sm" icon={Plus} onClick={() => setContent((x) => ({ ...x, objectives: [...x.objectives, { text: "", bloom: "understand", basedOn: null }] }))}>Add</Button>}>
        {c.objectives.length === 0 && <p className="text-xs text-muted">No objectives yet.</p>}
        <ul className="space-y-2">
          {c.objectives.map((o, i) => (
            <li key={i} className="rounded-lg border border-line p-2">
              <div className="flex items-start gap-2">
                <textarea className={`${textareaClass} min-h-0 flex-1`} rows={1} aria-label={`Objective ${i + 1}`} value={o.text}
                  onChange={(e) => setContent((x) => ({ ...x, objectives: x.objectives.map((y, j) => (j === i ? { ...y, text: e.target.value } : y)) }))} />
                <IconButton icon={X} label="Remove objective" onClick={() => setContent((x) => ({ ...x, objectives: x.objectives.filter((_, j) => j !== i) }))} />
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                <select className={inputCls("h-7 w-32 text-xs")} aria-label="Bloom level" value={o.bloom}
                  onChange={(e) => setContent((x) => ({ ...x, objectives: x.objectives.map((y, j) => (j === i ? { ...y, bloom: e.target.value as BloomLevel } : y)) }))}>
                  {BLOOMS.map((b) => <option key={b} value={b}>{b}</option>)}
                </select>
                adapts
                <select className={inputCls("h-7 min-w-0 flex-1 text-xs")} aria-label="Lesson objective it adapts" value={o.basedOn ?? ""}
                  onChange={(e) => setContent((x) => ({ ...x, objectives: x.objectives.map((y, j) => (j === i ? { ...y, basedOn: e.target.value || null } : y)) }))}>
                  <option value="">nothing: a new objective</option>
                  {lesson.objectives.filter((l) => l.text.trim()).map((l) => <option key={l.id} value={l.id}>{l.text}</option>)}
                </select>
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Timeline" icon={Timer}
        actions={<>
          <Badge tone={c.components.length && Math.abs(total - lesson.durationMinutes) > 5 ? "warning" : "neutral"}>{total} of {lesson.durationMinutes} min</Badge>
          <Button size="sm" icon={Plus} onClick={() => setContent((x) => ({ ...x, components: [...x.components, { kind: "activity", title: "", minutes: 10, notes: "" }] }))}>Add</Button>
        </>}>
        {c.components.length === 0 && <p className="text-xs text-muted">No timeline yet.</p>}
        <ul className="space-y-2">
          {c.components.map((x, i) => (
            <li key={i} className="grid grid-cols-[130px_minmax(0,1fr)_76px_auto] items-start gap-2">
              <select className={inputCls("text-xs")} aria-label="Type" value={x.kind}
                onChange={(e) => setContent((y) => ({ ...y, components: y.components.map((z, j) => (j === i ? { ...z, kind: e.target.value as ComponentKind } : z)) }))}>
                {KINDS.map((k) => <option key={k} value={k}>{KIND_META[k].label}</option>)}
              </select>
              <div className="min-w-0 space-y-1">
                <input className={inputCls()} aria-label="Activity" placeholder="Activity" value={x.title}
                  onChange={(e) => setContent((y) => ({ ...y, components: y.components.map((z, j) => (j === i ? { ...z, title: e.target.value } : z)) }))} />
                <input className={inputCls("h-7 text-xs")} aria-label="Notes" placeholder="Notes (optional)" value={x.notes}
                  onChange={(e) => setContent((y) => ({ ...y, components: y.components.map((z, j) => (j === i ? { ...z, notes: e.target.value } : z)) }))} />
              </div>
              <input className={inputCls()} type="number" min={1} max={600} aria-label="Minutes" value={x.minutes}
                onChange={(e) => {
                  const m = Math.min(600, Math.max(1, Math.round(Number(e.target.value) || 1)));
                  setContent((y) => ({ ...y, components: y.components.map((z, j) => (j === i ? { ...z, minutes: m } : z)) }));
                }} />
              <div className="flex">
                <IconButton icon={ArrowUp} label="Move up" disabled={i === 0} onClick={() => setContent((y) => ({ ...y, components: move(y.components, i, -1) }))} />
                <IconButton icon={ArrowDown} label="Move down" disabled={i === c.components.length - 1} onClick={() => setContent((y) => ({ ...y, components: move(y.components, i, 1) }))} />
                <IconButton icon={X} label="Remove step" onClick={() => setContent((y) => ({ ...y, components: y.components.filter((_, j) => j !== i) }))} />
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Sections">
        <div className="space-y-4">
          {ADAPTED_SECTIONS.map((s) => (
            <div key={s.key}>
              <Field label={s.title}>
                <textarea className={textareaClass} rows={c.sections[s.key] ? 4 : 2} value={c.sections[s.key] ?? ""}
                  onChange={(e) => setContent((x) => ({ ...x, sections: { ...x.sections, [s.key]: e.target.value } }))} />
              </Field>
              <ReadabilityLine text={c.sections[s.key] ?? ""} compare={lesson.sections[s.key] ?? ""} />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
