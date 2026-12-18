import type {
  AcademicYear, AppNotification, Chapter, Course, Deadline, GradeCategory, GradeRow, Lesson, LessonComponent,
  LessonSections, Objective, RecentDocument, Term, Unit, CalendarEvent, EventKind, Holiday, Resource, Collection, Note, Todo,
} from "./types";
import { addDays, localDay, startOfWeek } from "@/core/calendar/dates";

/**
 * Sample workspace used by the preview adapter (Milestone 0) so the interface can be evaluated.
 * It is replaced by the SQLite-backed adapter in Milestone 1. Student names are pseudonymous.
 */

const now = new Date();
function dayOffset(days: number, hour = 23, minute = 59): string {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}
const iso = now.toISOString();

export const seedYears: AcademicYear[] = [{ id: "ay-2026", name: "2026–2027", startDate: "2026-08-24", endDate: "2027-05-14" }];
export const seedTerms: Term[] = [
  { id: "t-fall26", yearId: "ay-2026", name: "Fall 2026", startDate: "2026-08-24", endDate: "2026-12-23" },
  { id: "t-spr27", yearId: "ay-2026", name: "Spring 2027", startDate: "2027-01-11", endDate: "2027-05-14" },
];

export const seedCourses: Course[] = [
  {
    id: "c-bio201", code: "BIO 201", name: "Cell Biology", termId: "t-fall26", level: "undergraduate", credits: 3, classSize: 48,
    meetingPattern: "Mon · Wed · Fri", sessionMinutes: 50, color: "#3B82F6", isMaster: false, archived: false,
    description: "Structure and function of eukaryotic cells: membranes, organelles, energy, signaling and division.",
    textbook: "Molecular Biology of the Cell, 7th ed.", room: "SCI 204", updatedAt: iso,
    outcomes: [
      { id: "o1", code: "CO1", text: "Explain how cell structures support cellular function." },
      { id: "o2", code: "CO2", text: "Analyze membrane transport mechanisms quantitatively." },
      { id: "o3", code: "CO3", text: "Trace energy flow through cellular respiration." },
      { id: "o4", code: "CO4", text: "Evaluate experimental evidence in cell biology papers." },
    ],
  },
  {
    id: "c-bio340", code: "BIO 340", name: "Molecular Genetics", termId: "t-fall26", level: "undergraduate", credits: 4, classSize: 32,
    meetingPattern: "Tue · Thu", sessionMinutes: 75, color: "#A855F7", isMaster: false, archived: false,
    description: "Gene structure, expression and regulation; genetic engineering and genomics.", room: "SCI 118", updatedAt: iso,
    textbook: "Genetics: From Genes to Genomes",
    outcomes: [
      { id: "o5", code: "CO1", text: "Describe mechanisms of gene regulation." },
      { id: "o6", code: "CO2", text: "Design a basic cloning strategy." },
    ],
  },
  {
    id: "c-bio410", code: "BIO 410", name: "Journal Club: Cancer Biology", termId: "t-fall26", level: "graduate", credits: 1, classSize: 14,
    meetingPattern: "Wed", sessionMinutes: 110, color: "#14B8A6", isMaster: false, archived: false,
    description: "Weekly critical discussion of current cancer biology literature.", room: "Library 3B", updatedAt: iso,
    outcomes: [{ id: "o7", code: "CO1", text: "Critically appraise primary research articles." }],
  },
  {
    id: "c-sci110", code: "SCI 110", name: "Introduction to Scientific Research", termId: "t-fall26", level: "undergraduate", credits: 3, classSize: 60,
    meetingPattern: "Tue · Thu", sessionMinutes: 75, color: "#F59E0B", isMaster: false, archived: false,
    description: "The scientific method, literature search, study design and scientific writing.", room: "HUM 101", updatedAt: iso,
    outcomes: [{ id: "o8", code: "CO1", text: "Formulate a testable research question." }],
  },
  {
    id: "c-master", code: "MASTER", name: "Biology Master Library", termId: null, level: "undergraduate", credits: null, classSize: null,
    meetingPattern: "—", sessionMinutes: 50, color: "#64748B", isMaster: true, archived: false,
    description: "Reusable units and lessons. Build here once, then copy into any course.", updatedAt: iso, outcomes: [],
  },
  {
    id: "c-bio199", code: "BIO 199", name: "Summer Bridge Biology", termId: null, level: "undergraduate", credits: 2, classSize: 25,
    meetingPattern: "Mon–Thu", sessionMinutes: 90, color: "#EC4899", isMaster: false, archived: true,
    description: "Archived summer bridge course.", updatedAt: iso, outcomes: [],
  },
];

export const seedUnits: Unit[] = [
  { id: "u1", courseId: "c-bio201", title: "Foundations of the Cell", position: 1 },
  { id: "u2", courseId: "c-bio201", title: "Membranes & Transport", position: 2 },
  { id: "u3", courseId: "c-bio201", title: "Energy & Metabolism", position: 3 },
  { id: "u4", courseId: "c-bio201", title: "Signaling & Cell Division", position: 4 },
  { id: "u5", courseId: "c-bio340", title: "DNA Structure & Replication", position: 1 },
  { id: "u6", courseId: "c-bio340", title: "Gene Expression", position: 2 },
  { id: "u7", courseId: "c-bio340", title: "Genetic Engineering", position: 3 },
  { id: "u8", courseId: "c-sci110", title: "Thinking Like a Scientist", position: 1 },
  { id: "u9", courseId: "c-sci110", title: "Finding & Reading Literature", position: 2 },
  { id: "u10", courseId: "c-bio410", title: "Hallmarks of Cancer", position: 1 },
  { id: "m1", courseId: "c-master", title: "Lab Safety Orientation", position: 1 },
  { id: "m2", courseId: "c-master", title: "Scientific Method Toolkit", position: 2 },
  { id: "m3", courseId: "c-master", title: "Microscopy Basics", position: 3 },
];

export const seedChapters: Chapter[] = [
  { id: "ch1", unitId: "u1", title: "Ch. 1 · The Chemistry of Life", position: 1 },
  { id: "ch2", unitId: "u1", title: "Ch. 2 · Cell Structure & Organelles", position: 2 },
  { id: "ch3", unitId: "u2", title: "Ch. 11 · Membrane Structure", position: 1 },
  { id: "ch4", unitId: "u2", title: "Ch. 12 · Membrane Transport", position: 2 },
  { id: "ch5", unitId: "u3", title: "Ch. 13 · Enzymes & Energy", position: 1 },
  { id: "ch6", unitId: "u3", title: "Ch. 14 · Cellular Respiration", position: 2 },
  { id: "ch7", unitId: "u4", title: "Ch. 15 · Cell Signaling", position: 1 },
  { id: "ch8", unitId: "u4", title: "Ch. 17 · The Cell Cycle", position: 2 },
  { id: "ch9", unitId: "u5", title: "Ch. 4 · DNA Replication", position: 1 },
  { id: "ch10", unitId: "u6", title: "Ch. 6 · Transcription", position: 1 },
  { id: "ch11", unitId: "u8", title: "The Scientific Method", position: 1 },
  { id: "ch12", unitId: "m3", title: "Light Microscopy", position: 1 },
];

const emptySections: LessonSections = {
  preparation: "", introduction: "", content: "", activities: "", assessment: "", homework: "", reflection: "",
};

let compSeq = 0;
function comps(list: Array<[LessonComponent["kind"], string, number]>): LessonComponent[] {
  return list.map(([kind, title, minutes]) => ({ id: `lc${++compSeq}`, kind, title, minutes }));
}
let objSeq = 0;
function objs(list: Array<[Objective["bloom"], string]>): Objective[] {
  return list.map(([bloom, text]) => ({ id: `ob${++objSeq}`, bloom, text }));
}

function lesson(p: Partial<Lesson> & Pick<Lesson, "id" | "courseId" | "title">): Lesson {
  return {
    unitId: null, chapterId: null, date: null, durationMinutes: 50, status: "draft",
    objectives: [], components: [], sections: { ...emptySections }, resources: [], updatedAt: iso, ...p,
  };
}

export const seedLessons: Lesson[] = [
  lesson({ id: "l1", courseId: "c-bio201", unitId: "u1", chapterId: "ch1", title: "Water and the Chemistry of Life", status: "taught", date: dayOffset(-60, 9, 0),
    components: comps([["intro", "Warm-up question", 5], ["lecture", "Properties of water", 25], ["activity", "Pair problem set", 15], ["assessment", "Exit ticket", 5]]) }),
  lesson({ id: "l2", courseId: "c-bio201", unitId: "u1", chapterId: "ch2", title: "Organelles: A Guided Tour", status: "taught", date: dayOffset(-55, 9, 0),
    components: comps([["intro", "Mystery micrograph", 5], ["lecture", "Organelle structure & function", 30], ["activity", "Organelle matching", 10], ["assessment", "Clicker questions", 5]]) }),
  lesson({ id: "l3", courseId: "c-bio201", unitId: "u2", chapterId: "ch3", title: "The Fluid Mosaic Model", status: "taught", date: dayOffset(-40, 9, 0),
    resources: [{ resourceId: "res-singer1972", locator: "" }, { resourceId: "res-openstax-bio2e", locator: "ch. 5" }],
    components: comps([["intro", "Soap bubble demo", 5], ["lecture", "Lipid bilayers", 25], ["discussion", "Think-pair-share", 15], ["assessment", "Exit ticket", 5]]) }),
  lesson({ id: "l4", courseId: "c-bio201", unitId: "u2", chapterId: "ch4", title: "Membrane Transport", status: "taught", date: dayOffset(-35, 9, 0),
    components: comps([["intro", "Osmosis video", 5], ["lecture", "Passive vs active transport", 25], ["activity", "Transport calculations", 20], ["assessment", "Quiz", 5]]) }),
  lesson({
    id: "l5", courseId: "c-bio201", unitId: "u3", chapterId: "ch6", title: "Cellular Respiration: Glycolysis", status: "ready", date: dayOffset(0, 9, 0), durationMinutes: 50,
    objectives: objs([
      ["remember", "List the ten steps of glycolysis and their key enzymes."],
      ["understand", "Explain where ATP and NADH are produced and consumed."],
      ["apply", "Calculate net ATP yield from one glucose molecule."],
      ["analyze", "Compare glycolysis under aerobic and anaerobic conditions."],
    ]),
    components: comps([
      ["intro", "Warm-up: Where does your energy come from?", 5],
      ["lecture", "Glycolysis: investment and payoff phases", 18],
      ["activity", "Group activity: build the pathway", 14],
      ["discussion", "Case: lactic acid in sprinters", 6],
      ["assessment", "Exit ticket (3 questions)", 5],
      ["homework", "Assign reading Ch. 14.2", 2],
    ]),
    sections: {
      preparation: "Pathway cards (12 sets), Ch. 14 slides 1–24, clicker set, lactate case handout.",
      introduction: "Ask: 'You just ran up three flights of stairs — where did the energy come from?' Collect answers on the board.",
      content: "• Overview: glucose → 2 pyruvate\n• Investment phase: hexokinase, PFK-1 (regulation)\n• Payoff phase: substrate-level phosphorylation\n• Net yield: 2 ATP, 2 NADH",
      activities: "Groups of 4 order the pathway cards, label enzymes and mark where ATP/NADH are made. 2 groups present.",
      assessment: "Exit ticket: (1) net ATP, (2) rate-limiting enzyme, (3) fate of pyruvate without O₂.",
      homework: "Read Ch. 14.2 (Krebs cycle) and complete the pre-class quiz.",
      reflection: "",
    },
  }),
  lesson({ id: "l6", courseId: "c-bio201", unitId: "u3", chapterId: "ch6", title: "The Krebs Cycle", status: "draft", date: dayOffset(2, 9, 0),
    objectives: objs([["understand", "Describe the inputs and outputs of the citric acid cycle."]]),
    components: comps([["intro", "Recap glycolysis", 5], ["lecture", "Krebs cycle", 30], ["activity", "Carbon tracking worksheet", 15], ["assessment", "Clicker check", 5]]) }),
  lesson({ id: "l7", courseId: "c-bio201", unitId: "u3", chapterId: "ch6", title: "Oxidative Phosphorylation", status: "draft", date: dayOffset(5, 9, 0) }),
  lesson({ id: "l8", courseId: "c-bio201", unitId: "u4", chapterId: "ch7", title: "Receptors and Signal Transduction", status: "draft", date: dayOffset(7, 9, 0) }),
  lesson({ id: "l9", courseId: "c-bio340", unitId: "u5", chapterId: "ch9", title: "The Replication Fork", status: "taught", date: dayOffset(-20, 10, 30), durationMinutes: 75,
    resources: [{ resourceId: "res-watson1953", locator: "p. 737" }],
    components: comps([["intro", "Meselson–Stahl recap", 10], ["lecture", "Fork machinery", 35], ["activity", "Model building", 25], ["assessment", "Exit ticket", 5]]) }),
  lesson({ id: "l10", courseId: "c-bio340", unitId: "u6", chapterId: "ch10", title: "Transcription Initiation in Eukaryotes", status: "ready", date: dayOffset(1, 10, 30), durationMinutes: 75,
    components: comps([["intro", "Case: a promoter mutation", 10], ["lecture", "General transcription factors", 35], ["activity", "ChIP-seq data reading", 25], ["assessment", "Muddiest point", 5]]) }),
  lesson({ id: "l11", courseId: "c-bio340", unitId: "u7", title: "CRISPR-Cas9 Genome Editing", status: "draft", durationMinutes: 75,
    resources: [{ resourceId: "res-jinek2012", locator: "" }] }),
  lesson({ id: "l12", courseId: "c-sci110", unitId: "u8", chapterId: "ch11", title: "Asking Testable Questions", status: "ready", date: dayOffset(1, 13, 0), durationMinutes: 75,
    components: comps([["intro", "Is it science?", 10], ["lecture", "Hypotheses and variables", 25], ["activity", "Question workshop", 30], ["discussion", "Gallery walk", 15]]) }),
  lesson({ id: "l13", courseId: "c-sci110", unitId: "u9", title: "Searching PubMed Effectively", status: "draft", durationMinutes: 75 }),
  lesson({ id: "l14", courseId: "c-bio410", unitId: "u10", title: "Paper: Hallmarks of Cancer — The Next Generation", status: "ready", date: dayOffset(-2, 14, 0), durationMinutes: 110,
    resources: [{ resourceId: "res-hanahan2011", locator: "" }] }),
  lesson({ id: "l15", courseId: "c-master", unitId: "m1", title: "Lab Safety Walkthrough", status: "ready", durationMinutes: 50,
    components: comps([["intro", "Safety scenario", 5], ["lecture", "PPE and hazards", 20], ["activity", "Lab scavenger hunt", 20], ["assessment", "Safety quiz", 5]]) }),
  lesson({ id: "l16", courseId: "c-master", unitId: "m2", title: "Designing a Controlled Experiment", status: "ready", durationMinutes: 50 }),
  lesson({ id: "l17", courseId: "c-master", unitId: "m3", chapterId: "ch12", title: "Using the Compound Microscope", status: "draft", durationMinutes: 50 }),
];

/**
 * Weekly teaching schedule as repeating events. They run from 8 weeks before this week to 10 weeks
 * after it, so the sample always has classes around today. `day` = 1 (Mon) … 5 (Fri).
 */
const thisMonday = startOfWeek(localDay(now));
function weekly(id: string, courseId: string | null, title: string, kind: EventKind, day: number, start: string, end: string, location: string): CalendarEvent {
  const first = addDays(thisMonday, day - 1 - 8 * 7);
  return {
    id, courseId, title, kind, startDate: first, endDate: first, startTime: start, endTime: end,
    rrule: `FREQ=WEEKLY;UNTIL=${addDays(thisMonday, 10 * 7).replaceAll("-", "")}`, exdates: [], skipHolidays: true,
    location, notes: "", seriesId: null, recurrenceDate: null, icsUid: null, updatedAt: iso,
  };
}
export const seedEvents: CalendarEvent[] = [
  weekly("e1", "c-bio201", "BIO 201 · Lecture", "class", 1, "09:00", "09:50", "SCI 204"),
  weekly("e2", "c-bio201", "BIO 201 · Lecture", "class", 3, "09:00", "09:50", "SCI 204"),
  weekly("e3", "c-bio201", "BIO 201 · Lecture", "class", 5, "09:00", "09:50", "SCI 204"),
  weekly("e4", "c-bio340", "BIO 340 · Lecture", "class", 2, "10:30", "11:45", "SCI 118"),
  weekly("e5", "c-bio340", "BIO 340 · Lecture", "class", 4, "10:30", "11:45", "SCI 118"),
  weekly("e6", "c-sci110", "SCI 110 · Lecture", "class", 2, "13:00", "14:15", "HUM 101"),
  weekly("e7", "c-sci110", "SCI 110 · Lecture", "class", 4, "13:00", "14:15", "HUM 101"),
  weekly("e8", "c-bio410", "BIO 410 · Journal Club", "journal-club", 3, "14:00", "15:50", "Library 3B"),
  weekly("e9", null, "Office hours", "office-hours", 1, "15:00", "16:30", "SCI 310"),
  weekly("e10", "c-bio201", "BIO 201 · Lab section", "lab", 5, "11:00", "12:50", "SCI Lab 2"),
  weekly("e11", null, "Department meeting", "meeting", 5, "14:00", "15:00", "SCI 300"),
  weekly("e12", null, "Office hours", "office-hours", 3, "10:30", "12:00", "SCI 310"),
];

export const seedHolidays: Holiday[] = [
  { id: "hd1", title: "Reading day", startDate: addDays(thisMonday, 9), endDate: addDays(thisMonday, 9), kind: "no-classes", icsUid: null },
  { id: "hd2", title: "Winter break", startDate: "2026-12-24", endDate: "2027-01-10", kind: "break", icsUid: null },
];

export const seedDeadlines: Deadline[] = [
  { id: "d1", courseId: "c-bio340", title: "Grade lab report 4", kind: "grading", due: dayOffset(1), done: false },
  { id: "d2", courseId: "c-bio201", title: "Unit 3 exam", kind: "exam", due: dayOffset(3, 9, 0), done: false },
  { id: "d3", courseId: "c-sci110", title: "Research proposal draft due", kind: "assignment", due: dayOffset(4), done: false },
  { id: "d4", courseId: "c-bio410", title: "Student presentations", kind: "presentation", due: dayOffset(5, 14, 0), done: false },
  { id: "d5", courseId: "c-bio201", title: "Grade quiz 7", kind: "grading", due: dayOffset(2), done: false },
  { id: "d6", courseId: "c-sci110", title: "Literature review", kind: "assignment", due: dayOffset(9), done: false },
];

export const seedRecentDocs: RecentDocument[] = [
  { id: "r1", title: "Glycolysis — lecture slides", kind: "pptx", courseId: "c-bio201", openedAt: dayOffset(0, 7, 40) },
  { id: "r2", title: "BIO 340 syllabus", kind: "docx", courseId: "c-bio340", openedAt: dayOffset(-1, 16, 5) },
  { id: "r3", title: "Hanahan & Weinberg (2011)", kind: "pdf", courseId: "c-bio410", openedAt: dayOffset(-1, 11, 20) },
  { id: "r4", title: "Quiz 7 grade sheet", kind: "xlsx", courseId: "c-bio201", openedAt: dayOffset(-2, 15, 0) },
  { id: "r5", title: "Ideas for flipped lab", kind: "note", courseId: null, openedAt: dayOffset(-3, 20, 10) },
];

export const seedNotifications: AppNotification[] = [
  { id: "n1", title: "Unit 3 exam in 3 days", body: "BIO 201 · review session not scheduled yet.", at: dayOffset(0, 7, 0), read: false, tone: "warning" },
  { id: "n2", title: "2 lessons still in draft this week", body: "The Krebs Cycle, Oxidative Phosphorylation.", at: dayOffset(0, 7, 0), read: false, tone: "info" },
  { id: "n3", title: "Backup completed", body: "Local backup saved (preview).", at: dayOffset(-1, 22, 0), read: true, tone: "success" },
];

export const seedGradeCategories: GradeCategory[] = [
  { id: "g-ex", courseId: "c-bio201", name: "Exams", weight: 50 },
  { id: "g-lab", courseId: "c-bio201", name: "Labs", weight: 25 },
  { id: "g-qz", courseId: "c-bio201", name: "Quizzes", weight: 15 },
  { id: "g-pt", courseId: "c-bio201", name: "Participation", weight: 10 },
  { id: "g2-ex", courseId: "c-bio340", name: "Exams", weight: 60 },
  { id: "g2-ps", courseId: "c-bio340", name: "Problem sets", weight: 40 },
];

function seededRandom(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function makeRows(courseId: string, n: number, cats: string[], seed: number): GradeRow[] {
  const rnd = seededRandom(seed);
  return Array.from({ length: n }, (_, i) => {
    const ability = 62 + rnd() * 34;
    const scores: Record<string, number | null> = {};
    for (const c of cats) {
      const v = ability + (rnd() - 0.5) * 18;
      scores[c] = rnd() < 0.04 ? null : Math.max(35, Math.min(100, Math.round(v)));
    }
    return { id: `${courseId}-s${i + 1}`, courseId, student: `Student ${String(i + 1).padStart(2, "0")}`, scores };
  });
}

export const seedGradeRows: GradeRow[] = [
  ...makeRows("c-bio201", 24, ["g-ex", "g-lab", "g-qz", "g-pt"], 7),
  ...makeRows("c-bio340", 16, ["g2-ex", "g2-ps"], 11),
];

/**
 * Sample library: real, verifiable publications (checked against their DOI records) with no
 * stored files. They are removed with the rest of the sample workspace.
 */
const article = (p: {
  id: string; courseId: string; title: string; authors: Array<[string, string]>; year: number; month?: number; day?: number;
  journal: string; volume: string; issue: string; page: string; doi: string; tags: string[]; collectionIds?: string[]; notes?: string;
}): Resource => ({
  id: p.id, title: p.title, kind: "article", courseId: p.courseId, blob: null, originalName: null,
  url: `https://doi.org/${p.doi}`, doi: p.doi, notes: p.notes ?? "", tags: p.tags, collectionIds: p.collectionIds ?? [],
  createdAt: iso, updatedAt: iso,
  citation: {
    type: "article-journal", title: p.title, author: p.authors.map(([family, given]) => ({ family, given })),
    issued: { "date-parts": [[p.year, ...(p.month ? [p.month] : []), ...(p.day ? [p.day] : [])]] },
    "container-title": p.journal, volume: p.volume, issue: p.issue, page: p.page, DOI: p.doi, URL: `https://doi.org/${p.doi}`,
  },
});

export const seedCollections: Collection[] = [
  { id: "col-classics", name: "Classic papers", position: 0 },
  { id: "col-journal-club", name: "Journal club", position: 1 },
];

export const seedResources: Resource[] = [
  article({
    id: "res-singer1972", courseId: "c-bio201", title: "The Fluid Mosaic Model of the Structure of Cell Membranes",
    authors: [["Singer", "S. J."], ["Nicolson", "Garth L."]], year: 1972, month: 2, day: 18,
    journal: "Science", volume: "175", issue: "4023", page: "720-731", doi: "10.1126/science.175.4023.720",
    tags: ["membranes"], collectionIds: ["col-classics"], notes: "Figure 3 works well as the opening image.",
  }),
  article({
    id: "res-watson1953", courseId: "c-bio340", title: "Molecular Structure of Nucleic Acids: A Structure for Deoxyribose Nucleic Acid",
    authors: [["Watson", "J. D."], ["Crick", "F. H. C."]], year: 1953, month: 4, day: 25,
    journal: "Nature", volume: "171", issue: "4356", page: "737-738", doi: "10.1038/171737a0",
    tags: ["DNA"], collectionIds: ["col-classics"],
  }),
  article({
    id: "res-jinek2012", courseId: "c-bio340", title: "A Programmable Dual-RNA–Guided DNA Endonuclease in Adaptive Bacterial Immunity",
    authors: [["Jinek", "Martin"], ["Chylinski", "Krzysztof"], ["Fonfara", "Ines"], ["Hauer", "Michael"], ["Doudna", "Jennifer A."], ["Charpentier", "Emmanuelle"]],
    year: 2012, month: 8, day: 17, journal: "Science", volume: "337", issue: "6096", page: "816-821", doi: "10.1126/science.1225829",
    tags: ["CRISPR", "genome editing"],
  }),
  article({
    id: "res-hanahan2011", courseId: "c-bio410", title: "Hallmarks of Cancer: The Next Generation",
    authors: [["Hanahan", "Douglas"], ["Weinberg", "Robert A."]], year: 2011, month: 3, day: 4,
    journal: "Cell", volume: "144", issue: "5", page: "646-674", doi: "10.1016/j.cell.2011.02.013",
    tags: ["cancer"], collectionIds: ["col-journal-club"],
  }),
  {
    id: "res-openstax-bio2e", title: "Biology 2e", kind: "book", courseId: "c-bio201", blob: null, originalName: null,
    url: "https://openstax.org/details/books/biology-2e", doi: null, notes: "Free, openly licensed textbook (CC BY 4.0).",
    tags: ["open textbook"], collectionIds: [], createdAt: iso, updatedAt: iso,
    citation: {
      type: "book", title: "Biology 2e", author: [{ family: "Clark", given: "Mary Ann" }, { family: "Douglas", given: "Matthew" }, { family: "Choi", given: "Jung" }],
      issued: { "date-parts": [[2018]] }, publisher: "OpenStax", URL: "https://openstax.org/details/books/biology-2e",
    },
  },
];

// ── Personal workspace ──
const day = (offset: number) => addDays(localDay(now), offset);

export const seedNotes: Note[] = [
  {
    id: "note-lab-ideas", title: "Ideas for the membrane lab", pinned: true,
    body: "Try the soap-bubble demo again, but with glycerol so the bubbles last longer.\n\n- Ask the stockroom about dialysis tubing\n- Pair weaker groups with a lab buddy",
    links: [{ kind: "lesson", id: "l3" }, { kind: "course", id: "c-bio201" }],
    createdAt: now.toISOString(), updatedAt: now.toISOString(),
  },
  {
    id: "note-journal-club", title: "Journal club: papers to consider", pinned: false,
    body: "Students liked the Watson & Crick paper. Next term: one methods paper and one review.",
    links: [{ kind: "course", id: "c-bio410" }, { kind: "resource", id: "res-watson1953" }],
    createdAt: now.toISOString(), updatedAt: now.toISOString(),
  },
];

export const seedTodos: Todo[] = [
  { id: "todo-1", text: "Book the teaching lab for the osmosis practical", due: day(2), done: false, position: 0, links: [{ kind: "course", id: "c-bio201" }], createdAt: now.toISOString() },
  { id: "todo-2", text: "Print exit tickets", due: day(0), done: false, position: 1, links: [], createdAt: now.toISOString() },
  { id: "todo-3", text: "Email the TA about grading lab report 4", due: null, done: false, position: 2, links: [{ kind: "deadline", id: "d1" }], createdAt: now.toISOString() },
  { id: "todo-4", text: "Update the syllabus with the new exam date", due: null, done: true, position: 3, links: [], createdAt: now.toISOString() },
];
