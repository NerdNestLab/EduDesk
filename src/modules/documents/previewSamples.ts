import { useEffect } from "react";
import { isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { documentsApi } from "@/core/documents/api";
import { lessonHash, lessonToDeck, lessonToHandout } from "@/core/documents/generate";
import { useDocuments } from "@/core/documents/store";

let seeded = false;

/**
 * Browser preview only: a presentation and a handout drafted from the first sample lesson, so
 * the module can be tried without the desktop app. They live in memory and are never saved.
 */
export function usePreviewSamples() {
  const lessons = useWorkspace((s) => s.lessons);
  const courses = useWorkspace((s) => s.courses);
  const create = useDocuments((s) => s.create);
  useEffect(() => {
    if (isDesktop || seeded) return;
    const lesson = lessons.find((l) => l.sections.content?.trim()) ?? lessons[0];
    if (!lesson) return;
    seeded = true;
    const course = courses.find((c) => c.id === lesson.courseId);
    void documentsApi.list().then((have) => have.length ? undefined : create({ kind: "worksheet", title: `${lesson.title}: handout`, courseId: lesson.courseId, lessonId: lesson.id, source: "lesson", sourceHash: lessonHash(lesson), body: lessonToHandout(lesson) })
      .then(() => create({ kind: "presentation", title: lesson.title, courseId: lesson.courseId, lessonId: lesson.id, source: "lesson", sourceHash: lessonHash(lesson), slides: lessonToDeck(lesson, course) })))
      .then(() => useDocuments.getState().load(true));
  }, [lessons, courses, create]);
}
