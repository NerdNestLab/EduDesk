import { BookMarked, Library } from "lucide-react";
import { useState } from "react";
import { Button, EmptyState } from "@/components/ui";
import { useWorkspace } from "@/core/data/store";
import type { Course } from "@/core/data/types";
import { citationOf, formatReference } from "@/core/library/cite";
import { useUI } from "@/core/state/ui";
import { AddReferenceDialog } from "@/modules/library/AddReferenceDialog";
import { ReferenceText } from "@/modules/library/ReferenceText";
import { kindMeta } from "@/modules/library/meta";

/** Library resources filed under this course, and how many of its lessons use each. */
export function ResourcesTab({ course }: { course: Course }) {
  const resources = useWorkspace((s) => s.resources);
  const lessons = useWorkspace((s) => s.lessons);
  const navigate = useUI((s) => s.navigate);
  const [adding, setAdding] = useState(false);
  const mine = resources.filter((r) => r.courseId === course.id);
  const ownLessons = lessons.filter((l) => l.courseId === course.id);
  const uses = (id: string) => ownLessons.filter((l) => l.resources.some((x) => x.resourceId === id)).length;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <p className="text-[13px] text-muted">{mine.length} resource{mine.length === 1 ? "" : "s"} filed under {course.code || course.name}.</p>
        <div className="ml-auto flex gap-2">
          <Button icon={BookMarked} onClick={() => setAdding(true)}>Add reference</Button>
          <Button icon={Library} onClick={() => navigate("library")}>Open the Library</Button>
        </div>
      </div>
      {mine.length === 0 ? (
        <EmptyState icon={Library} title="No resources for this course yet">
          Add references here, or file books, papers, slides and worksheets under this course in the Library.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {mine.map((r) => {
            const K = kindMeta(r.kind);
            const n = uses(r.id);
            return (
              <li key={r.id}>
                <button onClick={() => navigate("library", { resourceId: r.id })} className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-hover">
                  <K.icon size={17} className="mt-0.5 shrink-0" style={{ color: K.color }} />
                  <span className="min-w-0 flex-1 text-[13px] leading-relaxed">
                    {r.citation ? <ReferenceText segments={formatReference(citationOf(r), "apa")} /> : <span className="font-medium">{r.title}</span>}
                  </span>
                  <span className="shrink-0 text-[11.5px] text-subtle">{n ? `${n} lesson${n > 1 ? "s" : ""}` : "not used yet"}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {adding && <AddReferenceDialog courseId={course.id} collectionId={null} onClose={() => setAdding(false)} onAdded={() => {}} />}
    </div>
  );
}
