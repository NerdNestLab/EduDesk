import { Channel, invoke } from "@tauri-apps/api/core";

/**
 * Typed wrappers around the AI gateway commands (src-tauri/src/ai/commands.rs).
 * API keys go in only: nothing here can read one back (the window sees "has a key" and the
 * last four characters). Requests are built, filtered and redacted in Rust, never here.
 */

export type ProviderKind = "anthropic" | "openai" | "gemini" | "ollama" | "openai_compatible" | "mock";
export type Locality = "remote" | "local";
export type DataClass =
  | "user_prompt" | "course_meta" | "lesson_content" | "outcomes" | "resource_text" | "citations"
  | "assessment_meta" | "student_aggregate" | "student_identifiable";
export type Role = "user" | "assistant";
export type Finish = "stop" | "length" | "refused" | "other";

export interface Profile {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string | null;
  defaultModel: string;
  enabled: boolean;
  allowedClasses: DataClass[];
  keyHint: string | null;
  position: number;
}

export interface ProfileView extends Profile {
  locality: Locality;
  hasKey: boolean;
  /** `session` when the operating system has no keychain: the key is forgotten when EduDesk closes. */
  keyStorage: "keychain" | "session" | null;
  endpoint: string | null;
}

export interface Route {
  task: string;
  profileId: string | null;
  fallbackProfileId: string | null;
  model: string | null;
  localOnly: boolean;
}

export interface AiSettings {
  defaultProfileId: string | null;
  /** USD per million tokens: [input, output], by model id or id prefix. */
  prices: Record<string, [number, number]>;
  monthlyBudget: number | null;
  alwaysPreview: boolean;
  previewedTasks: string[];
}

export interface AiState {
  profiles: ProfileView[];
  routes: Route[];
  settings: AiSettings;
  privateTerms: string[];
  monthSpend: number;
  tasks: Array<{ id: string; classes: DataClass[] }>;
  defaultClasses: DataClass[];
  devBuild: boolean;
}

export interface ModelInfo { id: string; name: string }

export interface ContextRef { kind: "course" | "lesson"; id: string }

export interface Target {
  type: "lesson_section" | "lesson_objectives";
  lessonId: string;
  /** Section key for `lesson_section`. */
  part?: string | null;
}

export interface AiRequest {
  task: string;
  prompt: string;
  history?: Array<{ role: Role; text: string }>;
  context?: ContextRef[];
  target?: Target | null;
  profileId?: string | null;
  model?: string | null;
  allowStudentData?: boolean;
  /** An AI-module analysis: the reply is checked against the source and stored. */
  analysis?: AnalysisSpec | null;
}

export type AnalysisKind = "paper" | "textbook" | "review" | "questions" | "rubric" | "differentiate";
export type PaperMode = "lesson" | "journal_club" | "case_study";
/** Differentiate drafts: who the adaptation is for. */
export type AdaptMode = "support" | "extension" | "language" | "custom";

export interface AnalysisSpec {
  kind: AnalysisKind;
  resourceId?: string | null;
  lessonId?: string | null;
  courseId?: string | null;
  /** Physical pages (the file's own numbering), inclusive. */
  fromPage?: number | null;
  toPage?: number | null;
  /** Paper: the output; differentiate: the level. */
  mode?: PaperMode | AdaptMode | null;
  /** Rubric drafts: the assessment the rubric is for. */
  assessmentId?: string | null;
}

/** A library file as an AI source. Printed page = physical page + offset. */
export interface SourceInfo {
  resourceId: string;
  title: string;
  pageKind: "pages" | "parts" | "none";
  pageCount: number;
  offset: number;
  autoOffset: boolean;
  chars: number;
  outline: Array<{ title: string; page: number }>;
}

export interface PageText { page: number; label: string; text: string }

export type CheckStatus = "exact" | "close" | "other_page" | "not_found" | "no_quote";
export interface QuoteCheck { status: CheckStatus; foundOn: string | null }

export interface Finding {
  kind: "question" | "methods" | "results" | "conclusion" | "limitation";
  text: string;
  quote: string;
  page: string;
  check: QuoteCheck | null;
}

export interface PaperResult {
  title: string;
  summary: string;
  findings: Finding[];
  explanation: string;
  objectives: string[];
  sections: Partial<Record<"introduction" | "content" | "activities" | "assessment" | "homework", string>>;
  discussionQuestions: string[];
}

export type PageStatus = "ok" | "outside" | "missing";
export interface ProposedLesson { title: string; pages: string; objectives: string[]; pageStatus: PageStatus }
export interface ProposedUnit {
  title: string;
  pages: string;
  summary: string;
  concepts: string[];
  conceptChecks: Array<{ term: string; found: boolean }>;
  lessons: ProposedLesson[];
  pageStatus: PageStatus;
}
export interface TextbookResult { units: ProposedUnit[] }

export type ReviewArea = "objectives" | "alignment" | "timing" | "engagement" | "assessment" | "differentiation";
export interface ReviewResult {
  summary: string;
  strengths: string[];
  checks: Array<{ area: ReviewArea; rating: "good" | "improve" | "missing"; comment: string; suggestion: string }>;
  objectives: Array<{ text: string; measurable: boolean; bloom: string; rewrite: string }>;
}

/** A drafted question (analysis kind "questions"); `problems` empty when it can be added as it is. */
export interface DraftQuestion {
  kind: string;
  stem: string;
  options: Array<{ text: string; correct: boolean }>;
  answer: boolean | null;
  answers: string[];
  value: number | null;
  tolerance: number;
  unit: string;
  pairs: Array<{ left: string; right: string }>;
  guidance: string;
  explanation: string;
  difficulty: string;
  bloom: string;
  quote: string;
  page: string;
  check: QuoteCheck | null;
  problems: string[];
}
export interface QuestionsResult { questions: DraftQuestion[] }

export interface RubricResult {
  title: string;
  description: string;
  levels: Array<{ label: string; points: number }>;
  criteria: Array<{ title: string; description: string; outcome: string; descriptors: string[] }>;
  problems: string[];
}

export interface SourceUsed { title: string; pageKind: string; offset: number; from: number; to: number; label: string }

export interface Analysis<C = unknown> {
  id: string;
  kind: AnalysisKind;
  resourceId: string | null;
  lessonId: string | null;
  courseId: string | null;
  title: string;
  mode: PaperMode | AdaptMode | null;
  source: SourceUsed | null;
  content: C;
  status: "ready" | "applied" | "discarded";
  createdAt: string;
  /** Quotations, pages or concepts EduDesk could not confirm in the source. */
  unverified: number;
}

export interface Dropped { label: string; class: DataClass; reason: string }

/** Exactly what a request would send, after the policy gate and the redactor. */
export interface Payload {
  profileId: string;
  profileName: string;
  provider: ProviderKind;
  locality: Locality;
  model: string;
  request: { model: string; system: string; messages: Array<[Role, string]>; maxTokens: number };
  included: Array<{ label: string; class: DataClass }>;
  dropped: Dropped[];
  redactions: number;
  /** Placeholder → original. Stays on this computer; used to show replies with the real names. */
  placeholders: Record<string, string>;
  hash: string;
}

export type AiEvent =
  | {
    type: "started"; runId: string; profileId: string; profileName: string; provider: ProviderKind; model: string;
    payloadHash: string; redactions: number; dropped: Dropped[]; placeholders: Record<string, string>;
  }
  | { type: "delta"; text: string }
  | { type: "fallback"; from: string; to: string; reason: string }
  | {
    type: "done"; inputTokens: number; outputTokens: number; estCost: number | null; finish: Finish;
    proposalId: string | null; analysisId: string | null; budgetWarning: string | null;
  }
  | { type: "error"; code: string; message: string };

export interface UsageRow {
  id: string;
  task: string;
  profileId: string | null;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  estCost: number | null;
  latencyMs: number;
  status: "ok" | "error" | "cancelled" | "refused";
  errorCode: string | null;
  payloadHash: string;
  redactions: number;
  createdAt: string;
}

export interface Proposal {
  id: string;
  runId: string;
  task: string;
  target: Target;
  content: string;
  status: string;
  createdAt: string;
}

export const aiApi = {
  state: () => invoke<AiState>("ai_state"),
  saveProfile: (profile: Profile) => invoke<ProfileView>("ai_profile_save", { profile }),
  deleteProfile: (id: string) => invoke<void>("ai_profile_delete", { id }),
  /** Write-only: the key goes to the keychain and is never returned. */
  setKey: (profileId: string, key: string) =>
    invoke<{ storage: "keychain" | "session"; hint: string }>("ai_key_set", { profileId, key }),
  clearKey: (profileId: string) => invoke<void>("ai_key_clear", { profileId }),
  test: (profileId: string) => invoke<{ models: ModelInfo[]; latencyMs: number }>("ai_test", { profileId }),
  saveRoutes: (routes: Route[]) => invoke<void>("ai_routes_save", { routes }),
  saveSettings: (settings: AiSettings) => invoke<void>("ai_settings_save", { settings }),
  savePrivateTerms: (terms: string[]) => invoke<string[]>("ai_private_terms_save", { terms }),
  preview: (request: AiRequest) => invoke<Payload>("ai_preview", { request }),
  cancel: (runId: string) => invoke<void>("ai_cancel", { runId }),
  usage: (since: string) => invoke<UsageRow[]>("ai_usage", { since }),
  clearUsage: () => invoke<void>("ai_usage_clear"),
  proposals: (lessonId: string) => invoke<Proposal[]>("ai_proposals", { lessonId }),
  decideProposal: (id: string, decision: "insert" | "replace" | "reject") =>
    invoke<void>("ai_proposal_decide", { id, decision }),
  /** Read a library file page by page (first time only) and describe it. */
  sourcePrepare: (resourceId: string) => invoke<SourceInfo>("ai_source_prepare", { resourceId }),
  /** Printed number of the file's first page minus one; null = automatic. */
  sourceSetOffset: (resourceId: string, offset: number | null) =>
    invoke<SourceInfo>("ai_source_set_offset", { resourceId, offset }),
  sourcePages: (resourceId: string, from: number, to: number) =>
    invoke<PageText[]>("ai_source_pages", { resourceId, from, to }),
  analyses: <C>(kind: AnalysisKind, opts: { resourceId?: string; lessonId?: string } = {}) =>
    invoke<Array<Analysis<C>>>("ai_analyses", { kind, resourceId: opts.resourceId ?? null, lessonId: opts.lessonId ?? null }),
  analysis: <C>(id: string) => invoke<Analysis<C>>("ai_analysis", { id }),
  setAnalysisStatus: (id: string, status: "applied" | "discarded") => invoke<void>("ai_analysis_status", { id, status }),
  /** Start a request; events stream to `onEvent`. Resolves to the run id (for Stop). */
  run: (request: AiRequest, onEvent: (e: AiEvent) => void) => {
    const channel = new Channel<AiEvent>();
    channel.onmessage = onEvent;
    return invoke<string>("ai_run", { request, onEvent: channel });
  },
};

export const PROVIDERS: Record<ProviderKind, { label: string; desc: string; keyUrl?: string; needsKey: boolean; needsUrl: boolean }> = {
  anthropic: { label: "Anthropic Claude", desc: "Claude models through the Anthropic API.", keyUrl: "https://platform.claude.com/settings/keys", needsKey: true, needsUrl: false },
  openai: { label: "OpenAI", desc: "GPT models through the OpenAI API.", keyUrl: "https://platform.openai.com/api-keys", needsKey: true, needsUrl: false },
  gemini: { label: "Google Gemini", desc: "Gemini models through the Gemini API.", keyUrl: "https://aistudio.google.com/apikey", needsKey: true, needsUrl: false },
  ollama: { label: "Ollama (local)", desc: "Open models running on this computer. Works offline; nothing leaves your machine.", needsKey: false, needsUrl: false },
  openai_compatible: { label: "Compatible endpoint", desc: "Any OpenAI-compatible API: LM Studio, a school gateway, OpenRouter and others.", needsKey: false, needsUrl: true },
  mock: { label: "Test provider", desc: "Development builds only: canned replies, no network.", needsKey: false, needsUrl: false },
};

export const CLASS_LABELS: Record<DataClass, string> = {
  user_prompt: "What you type",
  course_meta: "Course details",
  lesson_content: "Lesson content",
  outcomes: "Learning outcomes",
  resource_text: "Text of library files",
  citations: "References",
  assessment_meta: "Assessment details",
  student_aggregate: "Class statistics (no names)",
  student_identifiable: "Student names and records",
};

export const TASK_LABELS: Record<string, string> = {
  "chat.general": "Assistant chat",
  "lesson.generate": "Drafting lesson material",
  "lesson.review": "Reviewing a lesson",
  "questions.generate": "Writing questions",
  "rubric.generate": "Writing rubrics",
  "document.analyze": "Analysing documents",
  "research.summarize": "Summarising research",
  "textbook.extract": "Extracting from textbooks",
  differentiate: "Differentiating material",
};

/** Show a reply with the real names put back (placeholders never leave this computer). */
export function rehydrate(text: string, placeholders: Record<string, string>): string {
  return text.replace(/\[(NAME|EMAIL|PHONE|ID)_\d+\]/g, (m) => placeholders[m] ?? m);
}

/** Usage cost in dollars, or "—" when the model has no price. */
export function formatCost(n: number | null | undefined): string {
  if (n == null) return "—";
  if (n === 0) return "$0";
  return n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`;
}
