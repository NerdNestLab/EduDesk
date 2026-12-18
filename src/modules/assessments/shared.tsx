import { ClipboardCheck } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button, EmptyState, inputCls, Toggle } from "@/components/ui";
import { useAssessments } from "@/core/assessments/store";
import { isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import type { Course } from "@/core/data/types";

/** Courses that can hold questions and assessments (archived ones are left out of new work). */
export function useBankCourses(): Course[] {
  const courses = useWorkspace((s) => s.courses);
  return useMemo(() => courses.filter((c) => !c.archived).sort((a, b) => a.code.localeCompare(b.code)), [courses]);
}

export const courseLabel = (c: Course | undefined) => (c ? [c.code, c.name].filter(Boolean).join(" · ") : "Course");

/** "" means the shared bank (every course). */
export function CourseSelect({ value, onChange, allowShared, allCourses, className, label = "Course" }: {
  value: string; onChange: (v: string) => void; allowShared?: boolean; allCourses?: boolean; className?: string; label?: string;
}) {
  const courses = useBankCourses();
  return (
    <select className={inputCls(className ?? "w-64")} value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      {allowShared && <option value="">Shared · every course</option>}
      {allCourses && <option value="">All courses</option>}
      {!allowShared && !allCourses && !value && <option value="">Choose a course…</option>}
      {courses.map((c) => <option key={c.id} value={c.id}>{courseLabel(c)}</option>)}
    </select>
  );
}

/**
 * Loads the question bank, rubrics and assessments for the screens inside it, or says why
 * nothing is there (the browser preview stores none).
 */
export function BankData({ children }: { children: ReactNode }) {
  const { loaded, loading, error, load } = useAssessments();
  useEffect(() => {
    void load(true);
  }, [load]);
  if (!isDesktop) {
    return (
      <EmptyState icon={ClipboardCheck} title="Questions and exams live in the desktop app">
        This browser preview keeps nothing, so it has no question bank. Open EduDesk on your computer to write questions, build exams and print them.
      </EmptyState>
    );
  }
  if (error) {
    return (
      <EmptyState icon={ClipboardCheck} title="The question bank could not be read" action={<Button onClick={() => void load(true)}>Try again</Button>}>
        {error}
      </EmptyState>
    );
  }
  if (!loaded || loading) return <div className="py-10 text-center text-[13px] text-muted">Loading the question bank…</div>;
  return <>{children}</>;
}

/** Comma-separated tags in one input; the list is cleaned when the field loses focus. */
export function TagsInput({ value, onChange, placeholder, className }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; className?: string }) {
  const [text, setText] = useState(value.join(", "));
  useEffect(() => setText(value.join(", ")), [value]);
  const commit = () => {
    const seen = new Set<string>();
    const tags = text.split(",").map((t) => t.trim().replace(/^#/, "")).filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
    if (tags.join("\u0000") !== value.join("\u0000")) onChange(tags);
    else setText(value.join(", "));
  };
  return (
    <input className={inputCls(className)} value={text} placeholder={placeholder ?? "Tags, separated by commas"}
      onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
  );
}

/** A switch with its label visible beside it. */
export function LabeledToggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-[13px] text-fg">
      <Toggle checked={checked} onChange={onChange} label={label} />
      <span className="cursor-pointer select-none" onClick={() => onChange(!checked)}>{label}</span>
    </span>
  );
}

/** A number field that accepts an empty value as null. */
export function NumberInput({ value, onChange, min, step, className, label, placeholder }: {
  value: number | null; onChange: (v: number | null) => void; min?: number; step?: number; className?: string; label: string; placeholder?: string;
}) {
  const [text, setText] = useState(value == null ? "" : String(value));
  useEffect(() => {
    setText((t) => (Number(t) === value && t.trim() !== "" ? t : value == null ? "" : String(value)));
  }, [value]);
  return (
    <input
      className={inputCls(className ?? "w-24")} inputMode="decimal" aria-label={label} placeholder={placeholder}
      value={text}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        if (t.trim() === "") return onChange(null);
        const n = Number(t.replace(",", "."));
        if (Number.isFinite(n) && (min == null || n >= min)) onChange(n);
      }}
      step={step}
    />
  );
}
