import { ClipboardCheck, FileDown, Plus, Redo2, Settings2, Sheet, Sparkles, Undo2, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Card, EmptyState, IconButton } from "@/components/ui";
import { useAssessments } from "@/core/assessments/store";
import type { Course } from "@/core/data/types";
import { track } from "@/core/data/persist";
import { errorMessage } from "@/core/data/backend";
import { blankColumn, gradebookApi, type GradeColumn } from "@/core/gradebook/api";
import { useGradebook } from "@/core/gradebook/store";
import { useIsEnabled, useUI } from "@/core/state/ui";
import { useStudents } from "@/core/students/store";
import { GradesDashboard } from "@/modules/gradebook/Dashboard";
import { ColumnDialog, ExportGradesDialog, RubricDialog, SetupDialog } from "@/modules/gradebook/dialogs";
import { GradeGrid } from "@/modules/gradebook/GradeGrid";
import { Inspector } from "@/modules/gradebook/Inspector";
import { Segmented, StudentData } from "@/modules/students/shared";
import { showToast } from "@/shell/Toasts";

/**
 * The course gradebook: weighted categories, a grade sheet that edits like a spreadsheet, and
 * dashboards. Grades are student records, so this needs the Students module, loads only in the
 * desktop app and shows nothing while EduDesk is locked.
 */
export function GradesTab({ course }: { course: Course }) {
  const studentsOn = useIsEnabled("students");
  const navigate = useUI((s) => s.navigate);
  if (!studentsOn) {
    return (
      <EmptyState icon={Users} title="Grades need the Students module" action={<Button onClick={() => navigate("module-manager")}>Open Module Manager</Button>}>
        The grade sheet lists the students in this course. Turn on Students to add class lists and grade them here.
      </EmptyState>
    );
  }
  return (
    <StudentData>
      <Gradebook course={course} />
    </StudentData>
  );
}

type View = "sheet" | "dashboard";
type Open =
  | { kind: "column"; column: GradeColumn }
  | { kind: "setup" }
  | { kind: "export" }
  | { kind: "rubric"; studentId: string; column: GradeColumn }
  | null;

function Gradebook({ course }: { course: Course }) {
  const roster = useStudents((s) => s.students);
  const book = useGradebook((s) => s.book);
  const loading = useGradebook((s) => s.loading);
  const error = useGradebook((s) => s.error);
  const load = useGradebook((s) => s.load);
  const courseId = useGradebook((s) => s.courseId);
  const canUndo = useGradebook((s) => s.undoStack.length > 0);
  const canRedo = useGradebook((s) => s.redoStack.length > 0);
  const navigate = useUI((s) => s.navigate);
  const assessmentsOn = useIsEnabled("assessments");
  const [view, setView] = useState<View>("sheet");
  const [showLeft, setShowLeft] = useState(false);
  const [showNumbers, setShowNumbers] = useState(false);
  const [open, setOpen] = useState<Open>(null);

  // Enrolments change in the Students tab: read the sheet again.
  useEffect(() => { void load(course.id, true); }, [course.id, roster, load]);
  // Save what is waiting when leaving the tab.
  useEffect(() => () => { void useGradebook.getState().flush(); }, []);
  useEffect(() => { void useAssessments.getState().load(); }, []);

  const current = book && courseId === course.id ? book : null;
  const students = useMemo(() => (current ? current.students.filter((s) => showLeft || !s.leftOn) : []), [current, showLeft]);
  const leftCount = current ? current.students.filter((s) => s.leftOn).length : 0;
  const editColumn = useCallback((column: GradeColumn) => setOpen({ kind: "column", column }), []);
  const markRubric = useCallback((studentId: string, column: GradeColumn) => setOpen({ kind: "rubric", studentId, column }), []);
  const rubricOf = (col: GradeColumn) => current?.rubrics.find((r) => r.id === col.rubricId);

  if (error) {
    return <EmptyState icon={Sheet} title="The grade sheet could not be read" action={<Button onClick={() => void load(course.id, true)}>Try again</Button>}>{error}</EmptyState>;
  }
  if (!current || loading) return <div className="py-10 text-center text-[13px] text-muted">Loading grades…</div>;

  const addSample = async () => {
    try {
      useGradebook.getState().replace(await track(() => gradebookApi.addSample(course.id)));
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  const dialogs = (
    <>
      {open?.kind === "column" && <ColumnDialog initial={open.column} book={current} course={course} onClose={() => setOpen(null)} />}
      {open?.kind === "setup" && <SetupDialog book={current} onClose={() => setOpen(null)} />}
      {open?.kind === "export" && <ExportGradesDialog book={current} course={course} onClose={() => setOpen(null)} />}
      {open?.kind === "rubric" && rubricOf(open.column) && (
        <RubricDialog studentId={open.studentId} column={open.column} rubric={rubricOf(open.column)!} onClose={() => setOpen(null)} />
      )}
    </>
  );

  if (current.students.length === 0) {
    return (
      <EmptyState icon={Users} title="No students in this course yet" action={<Button icon={Users} onClick={() => navigate("courses", { courseId: course.id, tab: "students" })}>Open the Students tab</Button>}>
        Add a class list in the Students tab; the grade sheet then has a row for each student.
      </EmptyState>
    );
  }

  if (current.columns.length === 0) {
    const allSample = current.students.every((s) => s.isSample);
    return (
      <>
        <EmptyState
          icon={ClipboardCheck}
          title="No grade sheet for this course yet"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" icon={Settings2} onClick={() => setOpen({ kind: "setup" })}>{current.categories.length ? "Categories and scale" : "Set up categories"}</Button>
              <Button icon={Plus} onClick={() => setOpen({ kind: "column", column: blankColumn(course.id) })}>Add a column</Button>
              {allSample && <Button icon={Sparkles} onClick={() => void addSample()}>Add sample grades</Button>}
            </div>
          }
        >
          Set up weighted categories (Homework 20%, Tests 50%…) and a grading scale, then add a column for each piece of work: free-standing, or linked to a quiz or exam from Assessments.
          {current.categories.length > 0 && ` ${current.categories.length} ${current.categories.length === 1 ? "category is" : "categories are"} ready.`}
        </EmptyState>
        {dialogs}
      </>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<View> value={view} onChange={setView} options={[{ id: "sheet", label: "Grade sheet" }, { id: "dashboard", label: "Dashboard" }]} />
        {view === "sheet" && (
          <>
            <IconButton icon={Undo2} label="Undo" shortcut="Ctrl+Z" disabled={!canUndo} onClick={() => useGradebook.getState().undo()} />
            <IconButton icon={Redo2} label="Redo" shortcut="Ctrl+Y" disabled={!canRedo} onClick={() => useGradebook.getState().redo()} />
            <label className="ml-1 flex items-center gap-1.5 text-xs text-muted">
              <input type="checkbox" checked={showNumbers} onChange={(e) => setShowNumbers(e.target.checked)} /> Student numbers
            </label>
          </>
        )}
        {leftCount > 0 && (
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input type="checkbox" checked={showLeft} onChange={(e) => setShowLeft(e.target.checked)} /> {leftCount} who left
          </label>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {assessmentsOn && <Button size="sm" variant="ghost" icon={ClipboardCheck} onClick={() => navigate("assessments", { courseId: course.id })}>Assessments</Button>}
          <Button size="sm" icon={Settings2} onClick={() => setOpen({ kind: "setup" })}>Categories and scale</Button>
          <Button size="sm" icon={FileDown} onClick={() => setOpen({ kind: "export" })}>Export…</Button>
          <Button size="sm" variant="primary" icon={Plus} onClick={() => setOpen({ kind: "column", column: blankColumn(course.id) })}>Add column</Button>
        </div>
      </div>

      {view === "sheet" ? (
        <Card bodyClassName="p-0">
          <Inspector students={students} columns={current.columns} onRubric={markRubric} />
          <GradeGrid
            students={students}
            columns={current.columns}
            categories={current.categories}
            settings={current.settings}
            showNumbers={showNumbers}
            onEditColumn={editColumn}
            onRubric={markRubric}
          />
        </Card>
      ) : (
        <GradesDashboard book={current} students={students} course={course} />
      )}
      {dialogs}
    </div>
  );
}
