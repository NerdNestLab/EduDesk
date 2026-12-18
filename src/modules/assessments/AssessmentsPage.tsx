import { CircleHelp, ClipboardCheck, Sparkles, Table2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, PageHeader, Tabs } from "@/components/ui";
import { assessmentsApi } from "@/core/assessments/api";
import { useAssessments } from "@/core/assessments/store";
import { errorMessage } from "@/core/data/backend";
import { track } from "@/core/data/persist";
import { useWorkspace } from "@/core/data/store";
import { useUI } from "@/core/state/ui";
import { showToast } from "@/shell/Toasts";
import { AssessmentList } from "./Assessments";
import { QuestionBank } from "./QuestionBank";
import { RubricList } from "./Rubrics";
import { BankData, CourseSelect, useBankCourses } from "./shared";

type Tab = "questions" | "assessments" | "rubrics";
const KEY = "edudesk.assessmentsCourse";

export function AssessmentsPage() {
  const params = useUI((s) => s.route.params);
  const courses = useBankCourses();
  const [tab, setTab] = useState<Tab>((params?.tab as Tab | undefined) ?? "assessments");
  const [courseId, setCourseId] = useState<string>(() => params?.courseId ?? localStorage.getItem(KEY) ?? "");
  useEffect(() => {
    if (params?.courseId) setCourseId(params.courseId);
    if (params?.tab) setTab(params.tab as Tab);
  }, [params?.courseId, params?.tab]);
  // A course that was archived or removed falls back to all courses.
  const scope = courses.some((c) => c.id === courseId) ? courseId : "";
  const choose = (id: string) => {
    setCourseId(id);
    localStorage.setItem(KEY, id);
  };

  return (
    <div className="mx-auto max-w-[1400px] px-6 py-6">
      <PageHeader
        eyebrow="Module · preview"
        title="Assessments"
        subtitle="Question bank, quizzes and exams with randomised versions, rubrics, and printable papers with answer keys. The gradebook comes in the next milestone."
        actions={<CourseSelect value={scope} onChange={choose} allCourses label="Course" className="w-72" />}
      />
      <BankData>
        <Content tab={tab} setTab={setTab} courseId={scope} />
      </BankData>
    </div>
  );
}

function Content({ tab, setTab, courseId }: { tab: Tab; setTab: (t: Tab) => void; courseId: string }) {
  const { questions, assessments, rubrics, load } = useAssessments();
  const hasSample = useWorkspace((s) => s.hasSampleData);
  const inScope = <T extends { courseId: string | null }>(list: T[]) => list.filter((x) => !courseId || x.courseId === courseId || x.courseId == null);

  const addSamples = async () => {
    try {
      const n = await track(() => assessmentsApi.addSamples());
      await load(true);
      showToast({ message: n ? `Added ${n} sample questions, a rubric and a quiz to the first sample course.` : "The sample course already has questions." });
    } catch (e) {
      showToast({ message: errorMessage(e) });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <Tabs<Tab> value={tab} onChange={setTab} tabs={[
            { id: "assessments", label: "Assessments", icon: ClipboardCheck, count: assessments.filter((a) => !courseId || a.courseId === courseId).length },
            { id: "questions", label: "Question bank", icon: CircleHelp, count: inScope(questions).length },
            { id: "rubrics", label: "Rubrics", icon: Table2, count: inScope(rubrics).length },
          ]} />
        </div>
        {hasSample && questions.length === 0 && <Button size="sm" icon={Sparkles} onClick={() => void addSamples()}>Add sample questions</Button>}
      </div>
      {tab === "questions" && <QuestionBank courseId={courseId} />}
      {tab === "assessments" && <AssessmentList courseId={courseId} />}
      {tab === "rubrics" && <RubricList courseId={courseId} />}
    </div>
  );
}
