import clsx from "clsx";
import { ArrowLeft, ArrowRight, Check, LoaderCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { Icon } from "@/components/Icon";
import { LogoMark, Wordmark } from "@/components/Logo";
import { Button, Field, inputClass } from "@/components/ui";
import { errorMessage } from "@/core/data/backend";
import { completeSetup } from "@/core/data/boot";
import type { TeachingLevel } from "@/core/state/ui";
import { OPTIONAL_MODULES as OPTIONAL, STRUCTURES, defaultYear, presetFor, splitTerms, withDependencies, type Structure } from "./setupPlan";

/**
 * First-run setup. Replaces the old "load the sample automatically" behaviour: the teacher sets
 * up their own school year and chooses whether to add the sample courses to explore.
 * Everything chosen here can be changed later (Settings, Module Manager, Calendar).
 */

const LEVELS: Array<{ id: TeachingLevel; label: string; hint: string }> = [
  { id: "primary", label: "Primary / elementary", hint: "K–5, one class, many subjects" },
  { id: "secondary", label: "Middle & high school", hint: "Grades 6–12, several sections" },
  { id: "university", label: "College & university", hint: "Lectures, labs, seminars" },
  { id: "other", label: "Something else", hint: "Tutoring, training, adult education…" },
];

const STEPS = ["About you", "Modules", "School year", "Get started"] as const;

export function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [level, setLevel] = useState<TeachingLevel | null>(null);
  const [modules, setModules] = useState<Set<string>>(() => presetFor("other"));
  const [year, setYear] = useState(defaultYear);
  const [structure, setStructure] = useState<Structure>("semesters");
  const [terms, setTerms] = useState(() => splitTerms(year.startDate, year.endDate, "semesters"));
  const [loadSample, setLoadSample] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chooseLevel = (l: TeachingLevel) => {
    setLevel(l);
    setModules(presetFor(l));
  };
  const setYearField = (patch: Partial<typeof year>) => {
    const next = { ...year, ...patch };
    setYear(next);
    setTerms(splitTerms(next.startDate, next.endDate, structure));
  };
  const chooseStructure = (s: Structure) => {
    setStructure(s);
    setTerms(splitTerms(year.startDate, year.endDate, s));
  };

  const yearProblem = useMemo(() => {
    if (!year.name.trim()) return "Give the school year a name.";
    if (!year.startDate || !year.endDate || year.endDate <= year.startDate) return "The year must end after it starts.";
    for (const t of terms) {
      if (!t.name.trim()) return "Every term needs a name.";
      if (t.endDate < t.startDate) return `${t.name} ends before it starts.`;
      if (t.startDate < year.startDate || t.endDate > year.endDate) return `${t.name} falls outside the school year.`;
    }
    return null;
  }, [year, terms]);

  const canNext = step === 0 ? level !== null : step === 2 ? !yearProblem : true;

  const finish = async () => {
    if (!level) return;
    setBusy(true);
    setError(null);
    try {
      await completeSetup({
        teacherName: name,
        teachingLevel: level,
        enabledModules: withDependencies(modules),
        year: { name: year.name.trim(), startDate: year.startDate, endDate: year.endDate },
        terms: terms.map((t) => ({ ...t, name: t.name.trim() })),
        loadSample,
      });
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full overflow-y-auto bg-app text-fg">
      <div className="m-auto w-full max-w-2xl px-6 py-10">
        <div className="mb-6 flex items-center gap-3">
          <LogoMark size={44} />
          <div>
            <Wordmark className="text-xl" />
            <div className="text-[13px] text-muted">Let's set up your workspace. It takes about a minute and everything can be changed later.</div>
          </div>
        </div>

        <ol className="mb-5 flex gap-2" aria-label="Setup steps">
          {STEPS.map((s, i) => (
            <li key={s} className="flex flex-1 flex-col gap-1.5">
              <span className={clsx("h-1 rounded-full", i <= step ? "bg-accent" : "bg-line")} />
              <span className={clsx("text-[11px] font-medium", i === step ? "text-fg" : "text-subtle")} aria-current={i === step ? "step" : undefined}>{s}</span>
            </li>
          ))}
        </ol>

        <div className="rounded-2xl border border-line bg-surface p-6 shadow-pop">
          {step === 0 && (
            <div className="space-y-5">
              <h2 className="text-lg font-semibold">Where do you teach?</h2>
              <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Teaching level">
                {LEVELS.map((l) => (
                  <button key={l.id} role="radio" aria-checked={level === l.id} onClick={() => chooseLevel(l.id)}
                    className={clsx("rounded-xl border p-3 text-left", level === l.id ? "border-accent bg-accent-soft ring-2 ring-accent/25" : "border-line hover:border-line-strong")}>
                    <div className="text-[13px] font-medium">{l.label}</div>
                    <div className="text-xs text-muted">{l.hint}</div>
                  </button>
                ))}
              </div>
              <Field label="Your name (optional)" hint="Only used to greet you on the dashboard. It stays on this computer.">
                <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Dr. Rivera" maxLength={60} />
              </Field>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold">Pick your tools</h2>
                <p className="text-[13px] text-muted">
                  Suggested for {LEVELS.find((l) => l.id === level)?.label.toLowerCase()}. Dashboard, Courses, Lessons, Modules and Settings are always on.
                  Turning a module off later never deletes its data.
                </p>
              </div>
              <div className="grid max-h-[46vh] grid-cols-2 gap-2 overflow-y-auto pr-1">
                {OPTIONAL.map((m) => {
                  const on = modules.has(m.id);
                  return (
                    <label key={m.id} className={clsx("flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5", on ? "border-accent/60 bg-accent-soft" : "border-line hover:border-line-strong")}>
                      <input type="checkbox" className="mt-1" checked={on}
                        onChange={(e) => setModules((prev) => { const n = new Set(prev); if (e.target.checked) n.add(m.id); else n.delete(m.id); return n; })} />
                      <Icon name={m.icon} size={20} className="mt-0.5 shrink-0 text-muted" />
                      <span className="min-w-0">
                        <span className="block text-[13px] font-medium">{m.name}</span>
                        <span className="line-clamp-2 block text-[11px] text-muted">{m.description}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold">Your school year</h2>
              <div className="grid grid-cols-3 gap-3">
                <Field label="Name"><input className={inputClass} value={year.name} onChange={(e) => setYearField({ name: e.target.value })} /></Field>
                <Field label="Starts"><input type="date" className={inputClass} value={year.startDate} onChange={(e) => setYearField({ startDate: e.target.value })} /></Field>
                <Field label="Ends"><input type="date" className={inputClass} value={year.endDate} onChange={(e) => setYearField({ endDate: e.target.value })} /></Field>
              </div>
              <div>
                <div className="mb-1.5 text-xs font-medium text-muted">Divided into</div>
                <div className="flex rounded-lg border border-line bg-input p-0.5" role="radiogroup" aria-label="Term structure">
                  {STRUCTURES.map((s) => (
                    <button key={s.id} role="radio" aria-checked={structure === s.id} onClick={() => chooseStructure(s.id)}
                      className={clsx("h-7 flex-1 rounded-md text-xs font-medium", structure === s.id ? "bg-surface-2 text-fg" : "text-muted")}>{s.label}</button>
                  ))}
                </div>
              </div>
              {terms.length > 0 && (
                <div className="space-y-2">
                  {terms.map((t, i) => (
                    <div key={i} className="grid grid-cols-3 gap-3">
                      <input aria-label={`Term ${i + 1} name`} className={inputClass} value={t.name}
                        onChange={(e) => setTerms(terms.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                      <input aria-label={`${t.name} start`} type="date" className={inputClass} value={t.startDate}
                        onChange={(e) => setTerms(terms.map((x, j) => (j === i ? { ...x, startDate: e.target.value } : x)))} />
                      <input aria-label={`${t.name} end`} type="date" className={inputClass} value={t.endDate}
                        onChange={(e) => setTerms(terms.map((x, j) => (j === i ? { ...x, endDate: e.target.value } : x)))} />
                    </div>
                  ))}
                  <p className="text-[11px] text-subtle">Dates were split evenly; adjust them to your real calendar. Holidays come with the Calendar module.</p>
                </div>
              )}
              {yearProblem && <p role="alert" className="text-xs text-warning">{yearProblem}</p>}
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <h2 className="text-lg font-semibold">How would you like to start?</h2>
              {[
                { v: true, title: "Add sample courses to explore", body: "Six example courses with units and lessons, clearly marked as samples. Remove them in one step from Settings → Storage & backups; your own work is never touched." },
                { v: false, title: "Start with an empty workspace", body: "Just your school year. Create your first course from the New button." },
              ].map((o) => (
                <button key={String(o.v)} role="radio" aria-checked={loadSample === o.v} onClick={() => setLoadSample(o.v)}
                  className={clsx("flex w-full items-start gap-3 rounded-xl border p-3.5 text-left", loadSample === o.v ? "border-accent bg-accent-soft ring-2 ring-accent/25" : "border-line hover:border-line-strong")}>
                  <span className={clsx("mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border", loadSample === o.v ? "border-accent bg-accent text-white" : "border-line-strong")}>
                    {loadSample === o.v && <Check size={11} />}
                  </span>
                  <span>
                    <span className="block text-[13px] font-medium">{o.title}</span>
                    <span className="block text-xs text-muted">{o.body}</span>
                  </span>
                </button>
              ))}
              <p className="text-xs text-muted">Everything is saved on this computer and backed up automatically.</p>
              {error && <p role="alert" className="text-xs text-danger">Setup could not finish: {error}</p>}
            </div>
          )}

          <div className="mt-6 flex items-center gap-2">
            {step > 0 && (
              <Button variant="ghost" onClick={() => setStep(step - 1)} disabled={busy}><ArrowLeft size={14} /> Back</Button>
            )}
            <span className="ml-auto" />
            {step < STEPS.length - 1 ? (
              <Button variant="primary" onClick={() => setStep(step + 1)} disabled={!canNext}>Continue <ArrowRight size={14} /></Button>
            ) : (
              <Button variant="primary" onClick={() => void finish()} disabled={busy}>
                {busy && <LoaderCircle size={14} className="animate-spin" />} Open EduDesk
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
