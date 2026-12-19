import { FlaskConical, Info, ShieldAlert, X } from "lucide-react";
import { useEffect } from "react";
import { useUI } from "@/core/state/ui";
import { isDesktop } from "@/core/data/backend";
import { useWorkspace } from "@/core/data/store";
import { useSaveStatus } from "@/core/data/persist";
import { PageErrorBoundary } from "./PageErrorBoundary";
import { RecoveryDialog } from "./RecoveryDialog";
import { LockScreen } from "./LockScreen";
import { Toasts } from "./Toasts";
import { getModule } from "@/core/modules/registry";
import { Sidebar } from "./Sidebar";
import { Toolbar } from "./Toolbar";
import { RightPanel } from "./RightPanel";
import { CommandPalette } from "./CommandPalette";
import { useApplyTheme } from "./theme";
import { DashboardPage } from "@/modules/dashboard/DashboardPage";
import { CoursesPage } from "@/modules/courses/CoursesPage";
import { LessonPlannerPage } from "@/modules/lessons/LessonPlannerPage";
import { CalendarPage } from "@/modules/calendar/CalendarPage";
import { LibraryPage } from "@/modules/library/LibraryPage";
import { WorkspacePage } from "@/modules/workspace/WorkspacePage";
import { ModuleManagerPage } from "@/modules/module-manager/ModuleManagerPage";
import { SettingsPage } from "@/modules/settings/SettingsPage";
import { PlannedModulePage } from "@/modules/planned/PlannedModulePage";
import { ResearchToLessonPage } from "@/modules/ai-modules/ResearchToLessonPage";
import { TextbookToCurriculumPage } from "@/modules/ai-modules/TextbookToCurriculumPage";
import { LessonReviewerPage } from "@/modules/ai-modules/LessonReviewerPage";
import { StudentsPage } from "@/modules/students/StudentsPage";
import { AssessmentsPage } from "@/modules/assessments/AssessmentsPage";
import { DocumentsPage } from "@/modules/documents/DocumentsPage";
import { AutoPlannerPage } from "@/modules/auto-planner/AutoPlannerPage";
import { OutcomeMapperPage } from "@/modules/outcomes/OutcomeMapperPage";
import { ConceptMapsPage } from "@/modules/concept-maps/ConceptMapsPage";
import { DifferentiationPage } from "@/modules/differentiation/DifferentiationPage";
import { PortfolioPage } from "@/modules/portfolio/PortfolioPage";
import { SubstitutePage } from "@/modules/substitute/SubstitutePage";
import { AnalyticsPage } from "@/modules/analytics/AnalyticsPage";
import { PackagesPage } from "@/modules/packages/PackagesPage";
import { PluginsPage } from "@/modules/plugins/PluginsPage";
import { CommunityPage } from "@/modules/community/CommunityPage";

/** Maps module ids to their page component. Modules without a built page show their plan. */
const PAGES: Record<string, () => React.JSX.Element> = {
  dashboard: DashboardPage,
  courses: CoursesPage,
  lessons: LessonPlannerPage,
  calendar: CalendarPage,
  library: LibraryPage,
  workspace: WorkspacePage,
  "research-to-lesson": ResearchToLessonPage,
  "textbook-to-curriculum": TextbookToCurriculumPage,
  "quality-reviewer": LessonReviewerPage,
  students: StudentsPage,
  assessments: AssessmentsPage,
  documents: DocumentsPage,
  "auto-planner": AutoPlannerPage,
  outcomes: OutcomeMapperPage,
  "concept-maps": ConceptMapsPage,
  differentiation: DifferentiationPage,
  substitute: SubstitutePage,
  portfolio: PortfolioPage,
  analytics: AnalyticsPage,
  packages: PackagesPage,
  plugins: PluginsPage,
  community: CommunityPage,
  "module-manager": ModuleManagerPage,
  settings: SettingsPage,
};

export function AppShell() {
  useApplyTheme();
  useGlobalShortcuts();
  const route = useUI((s) => s.route);
  const enabled = useUI((s) => s.enabledModules);

  const mod = getModule(route.page);
  const Page = PAGES[route.page];
  const content =
    !mod || !enabled.includes(mod.id) ? (
      <DashboardPage />
    ) : Page ? (
      <Page />
    ) : (
      <PlannedModulePage module={mod} />
    );

  return (
    <div className="flex h-full w-full overflow-hidden bg-app text-fg">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <Toolbar />
        <PreviewBanner />
        <div className="flex min-h-0 flex-1">
          <main key={`${route.page}`} className="min-w-0 flex-1 overflow-y-auto">
            <PageErrorBoundary onHome={() => useUI.getState().navigate("dashboard")}>{content}</PageErrorBoundary>
          </main>
          <RightPanel />
        </div>
      </div>
      <CommandPalette />
      <Toasts />
      <RecoveryDialog />
      <LockScreen />
    </div>
  );
}

function PreviewBanner() {
  const dismissed = useUI((s) => s.previewBannerDismissed);
  const dismiss = useUI((s) => s.dismissPreviewBanner);
  const sampleDismissed = useUI((s) => s.sampleBannerDismissed);
  const dismissSample = useUI((s) => s.dismissSampleBanner);
  const hasSample = useWorkspace((s) => s.hasSampleData);
  const navigate = useUI((s) => s.navigate);
  const readOnly = useSaveStatus((s) => s.readOnly);

  if (isDesktop && readOnly) {
    return (
      <div role="alert" className="flex shrink-0 items-center gap-2 border-b border-danger/30 bg-danger/10 px-4 py-1.5 text-xs text-danger">
        <ShieldAlert size={14} className="shrink-0" />
        <span><b>Read-only — changes are not being saved.</b> {readOnly}</span>
        <button onClick={() => navigate("settings", { section: "data" })} className="ml-auto shrink-0 rounded px-1.5 py-0.5 font-medium underline-offset-2 hover:underline">
          Open backups
        </button>
      </div>
    );
  }
  if (isDesktop) {
    if (!hasSample || sampleDismissed) return null;
    return (
      <div className="flex shrink-0 items-center gap-2 border-b border-info/25 bg-info/8 px-4 py-1.5 text-xs text-info">
        <Info size={14} />
        <span>
          <b>Sample courses are loaded</b> so you can explore EduDesk. Your own courses are saved alongside them; remove the samples whenever you are ready.
        </span>
        <button onClick={() => navigate("settings", { section: "data" })} className="ml-auto shrink-0 rounded px-1.5 py-0.5 font-medium underline-offset-2 hover:underline">
          Manage sample data
        </button>
        <button onClick={dismissSample} aria-label="Dismiss" className="rounded p-0.5 hover:bg-info/15">
          <X size={14} />
        </button>
      </div>
    );
  }
  if (dismissed) return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-warning/25 bg-warning/8 px-4 py-1.5 text-xs text-warning">
      <FlaskConical size={14} />
      <span>
        <b>Browser preview — not saved.</b> This tab shows sample data only. Open the EduDesk desktop app to work with your saved workspace.
      </span>
      <button onClick={dismiss} aria-label="Dismiss" className="ml-auto rounded p-0.5 hover:bg-warning/15">
        <X size={14} />
      </button>
    </div>
  );
}

function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useUI.getState();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        s.setCommandOpen(!s.commandOpen);
      } else if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        s.toggleSidebar();
      } else if (mod && e.key.toLowerCase() === "j") {
        e.preventDefault();
        if (s.enabledModules.includes("ai-assistant")) s.setRightPanel(!s.rightPanelOpen);
      } else if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        s.back();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
