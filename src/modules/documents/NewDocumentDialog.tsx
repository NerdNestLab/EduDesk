import clsx from "clsx";
import { LoaderCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { Dialog } from "@/components/Dialog";
import { Button, Field, inputCls } from "@/components/ui";
import { errorMessage } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { lessonHash, lessonToDeck, lessonToHandout } from "@/core/documents/generate";
import { THEMES } from "@/core/documents/layouts";
import { newSlide } from "@/core/documents/model";
import { useDocuments } from "@/core/documents/store";
import type { DocKind, DocumentFull, NewDocument } from "@/core/documents/types";
import { defaultPaper, type Paper } from "@/core/export/document";
import { CourseSelect } from "@/modules/assessments/shared";
import { showToast } from "@/shell/Toasts";
import { ThemeSwatch } from "./ThemeSwatch";

export const KIND_LABEL: Record<DocKind, string> = {
  presentation: "Presentation",
  handout: "Handout",
  worksheet: "Worksheet",
  printable: "Printable",
};

/** A new presentation or printable: blank, or drafted from one of the course's lessons. */
export function NewDocumentDialog({ kind: initial, courseId: initialCourse, lessonId: initialLesson, onClose, onCreated }: {
  kind: DocKind; courseId: string | null; lessonId?: string; onClose: () => void; onCreated: (d: DocumentFull) => void;
}) {
  const lessons = useWorkspace((s) => s.lessons);
  const courses = useWorkspace((s) => s.courses);
  const create = useDocuments((s) => s.create);
  const fromLesson = lessons.find((l) => l.id === initialLesson);
  const [kind, setKind] = useState<DocKind>(initial);
  const [courseId, setCourseId] = useState(fromLesson?.courseId ?? initialCourse ?? "");
  const [lessonId, setLessonId] = useState(initialLesson ?? "");
  const [title, setTitle] = useState(fromLesson?.title ?? "");
  const [themeId, setThemeId] = useState("clean");
  const [paper, setPaper] = useState<Paper>(defaultPaper);
  const [busy, setBusy] = useState(false);
  const deck = kind === "presentation";
  const courseLessons = useMemo(
    () => lessons.filter((l) => l.courseId === courseId).sort((a, b) => (a.date ?? "9").localeCompare(b.date ?? "9") || a.title.localeCompare(b.title)),
    [lessons, courseId],
  );
  const lesson = courseLessons.find((l) => l.id === lessonId);

  const run = async () => {
    setBusy(true);
    try {
      const course = courses.find((c) => c.id === courseId);
      const name = title.trim() || lesson?.title.trim() || (deck ? "Untitled presentation" : `Untitled ${KIND_LABEL[kind].toLowerCase()}`);
      const n: NewDocument = {
        kind, title: name, courseId: courseId || null, themeId, paper,
        ...(lesson
          ? { lessonId: lesson.id, source: "lesson", sourceHash: lessonHash(lesson), ...(deck ? { slides: lessonToDeck(lesson, course) } : { body: lessonToHandout(lesson) }) }
          : deck ? { slides: [newSlide("title"), newSlide("title_content")] } : { body: [] }),
      };
      const d = await create(n);
      onClose();
      onCreated(d);
    } catch (e) {
      showToast({ message: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={deck ? "New presentation" : "New handout or worksheet"} onClose={onClose} width={560}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" icon={busy ? LoaderCircle : undefined} disabled={busy} onClick={() => void run()}>Create</Button>
      </>}>
      <div className="space-y-4">
        {!deck && (
          <Field label="Kind">
            <select className={inputCls()} value={kind} onChange={(e) => setKind(e.target.value as DocKind)}>
              <option value="worksheet">Worksheet</option>
              <option value="handout">Handout</option>
              <option value="printable">Other printable</option>
            </select>
          </Field>
        )}
        <Field label="Title">
          <input className={inputCls()} value={title} autoFocus onChange={(e) => setTitle(e.target.value)} placeholder={lesson?.title ?? "Title"} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Course">
            <CourseSelect value={courseId} onChange={(v) => { setCourseId(v); setLessonId(""); }} allowShared className="w-full" />
          </Field>
          <Field label="Start from" hint={lesson ? "A first draft from the lesson's objectives, timeline and sections. Nothing is made up." : undefined}>
            <select className={inputCls()} value={lessonId} onChange={(e) => setLessonId(e.target.value)} disabled={!courseId}>
              <option value="">{deck ? "Blank presentation" : "Blank page"}</option>
              {courseLessons.map((l) => <option key={l.id} value={l.id}>Lesson: {l.title || "Untitled lesson"}</option>)}
            </select>
          </Field>
        </div>
        {deck ? (
          <Field label="Theme">
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Theme">
              {THEMES.map((t) => (
                <button key={t.id} role="radio" aria-checked={themeId === t.id} onClick={() => setThemeId(t.id)}
                  className={clsx("rounded-lg border p-1.5 text-left", themeId === t.id ? "border-accent ring-2 ring-accent/25" : "border-line hover:border-line-strong")}>
                  <ThemeSwatch theme={t} />
                  <div className="mt-1 text-[12px]">{t.name}</div>
                </button>
              ))}
            </div>
          </Field>
        ) : (
          <Field label="Paper">
            <select className={inputCls()} value={paper} onChange={(e) => setPaper(e.target.value as Paper)}>
              <option value="a4">A4</option>
              <option value="us-letter">US Letter</option>
            </select>
          </Field>
        )}
      </div>
    </Dialog>
  );
}
