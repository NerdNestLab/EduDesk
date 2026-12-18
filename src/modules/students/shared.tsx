import clsx from "clsx";
import { Lock } from "lucide-react";
import { useEffect, useMemo, type ReactNode } from "react";
import { Button, EmptyState } from "@/components/ui";
import { isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import type { Course } from "@/core/data/types";
import { initials, type Student } from "@/core/students/api";
import { useStudents } from "@/core/students/store";

const AVATAR_COLORS = ["#2563eb", "#0d9488", "#7c3aed", "#db2777", "#ea580c", "#16a34a", "#0891b2", "#9333ea"];

export function Avatar({ student, size = 28 }: { student: Student; size?: number }) {
  let h = 0;
  for (const ch of student.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, fontSize: size * 0.38, background: AVATAR_COLORS[h % AVATAR_COLORS.length] }}
    >
      {initials(student)}
    </span>
  );
}

/** Courses students can be in: not master courses, not archived. */
export function useClassCourses(): Course[] {
  const courses = useWorkspace((s) => s.courses);
  return useMemo(() => courses.filter((c) => !c.isMaster && !c.archived), [courses]);
}

/**
 * Loads student records for the screens inside it. Shows why nothing is there instead: the
 * browser preview stores no students, and a locked EduDesk shows none.
 */
export function StudentData({ children }: { children: ReactNode }) {
  const { loaded, loading, error, lock, load } = useStudents();
  useEffect(() => {
    void load();
  }, [load, lock.locked]);
  if (!isDesktop) {
    return (
      <EmptyState icon={Lock} title="Student records live only in the desktop app">
        This browser preview keeps nothing, so it holds no class lists, attendance or groups. Open EduDesk on your computer to work with students.
      </EmptyState>
    );
  }
  if (lock.locked) {
    return <EmptyState icon={Lock} title="EduDesk is locked">Unlock it with your passphrase to see student records.</EmptyState>;
  }
  if (error) {
    return (
      <EmptyState icon={Lock} title="Student records could not be read" action={<Button onClick={() => void load(true)}>Try again</Button>}>
        {error}
      </EmptyState>
    );
  }
  if (!loaded || loading) return <div className="py-10 text-center text-[13px] text-muted">Loading student records…</div>;
  return <>{children}</>;
}

export function Segmented<T extends string>({ value, onChange, options, className }: {
  value: T; onChange: (v: T) => void; options: Array<{ id: T; label: string }>; className?: string;
}) {
  return (
    <div role="radiogroup" className={clsx("inline-flex rounded-lg border border-line bg-surface-2 p-0.5", className)}>
      {options.map((o) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={clsx(
            "h-7 rounded-md px-2.5 text-xs font-medium transition-colors",
            value === o.id ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
