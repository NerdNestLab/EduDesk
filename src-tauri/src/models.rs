//! Data-transfer objects shared with the frontend (camelCase JSON).
//! They mirror `src/core/data/types.ts`; keep both in step.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AcademicYear {
    pub id: String,
    pub name: String,
    pub start_date: String,
    pub end_date: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Term {
    pub id: String,
    pub year_id: String,
    pub name: String,
    pub start_date: String,
    pub end_date: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub id: String,
    pub code: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Course {
    pub id: String,
    pub code: String,
    pub name: String,
    pub description: String,
    pub term_id: Option<String>,
    pub level: String,
    pub credits: Option<f64>,
    pub class_size: Option<i64>,
    pub meeting_pattern: String,
    pub session_minutes: i64,
    pub color: String,
    pub is_master: bool,
    pub archived: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub textbook: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room: Option<String>,
    #[serde(default)]
    pub outcomes: Vec<Outcome>,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Unit {
    pub id: String,
    pub course_id: String,
    pub title: String,
    pub position: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chapter {
    pub id: String,
    pub unit_id: String,
    pub title: String,
    pub position: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LessonComponent {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub minutes: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Objective {
    pub id: String,
    pub text: String,
    pub bloom: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome_id: Option<String>,
    /// `ai` or `ai_edited` for text that came from an accepted AI suggestion; none is the teacher's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LessonSections {
    pub preparation: String,
    pub introduction: String,
    pub content: String,
    pub activities: String,
    pub assessment: String,
    pub homework: String,
    pub reflection: String,
}

/// Section kinds in display order, with their default titles.
pub const SECTION_KINDS: [(&str, &str); 7] = [
    ("preparation", "Preparation"),
    ("introduction", "Introduction"),
    ("content", "Content"),
    ("activities", "Activities"),
    ("assessment", "Assessment"),
    ("homework", "Homework"),
    ("reflection", "Reflection"),
];

impl LessonSections {
    pub fn get(&self, kind: &str) -> &str {
        match kind {
            "preparation" => &self.preparation,
            "introduction" => &self.introduction,
            "content" => &self.content,
            "activities" => &self.activities,
            "assessment" => &self.assessment,
            "homework" => &self.homework,
            "reflection" => &self.reflection,
            _ => "",
        }
    }

    pub fn set(&mut self, kind: &str, text: String) {
        match kind {
            "preparation" => self.preparation = text,
            "introduction" => self.introduction = text,
            "content" => self.content = text,
            "activities" => self.activities = text,
            "assessment" => self.assessment = text,
            "homework" => self.homework = text,
            "reflection" => self.reflection = text,
            _ => {}
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lesson {
    pub id: String,
    pub course_id: String,
    pub unit_id: Option<String>,
    pub chapter_id: Option<String>,
    pub title: String,
    pub date: Option<String>,
    pub duration_minutes: i64,
    pub status: String,
    #[serde(default)]
    pub objectives: Vec<Objective>,
    #[serde(default)]
    pub components: Vec<LessonComponent>,
    #[serde(default)]
    pub sections: LessonSections,
    /// Sections whose text came from an accepted AI suggestion: kind → `ai` / `ai_edited`.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub section_origins: std::collections::BTreeMap<String, String>,
    /// Resources the lesson uses or cites, in order.
    #[serde(default)]
    pub resources: Vec<LessonResource>,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LessonResource {
    pub resource_id: String,
    /// Where in the resource: "p. 12", "ch. 3", "00:14:20". Empty for the whole work.
    #[serde(default)]
    pub locator: String,
}

/// A stored file, kept once per content (sha256) under `<data>/files/`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlobInfo {
    pub sha256: String,
    #[serde(default)]
    pub size_bytes: i64,
    #[serde(default)]
    pub ext: String,
    #[serde(default)]
    pub mime: String,
    /// `pending`, `done`, `none` (no text in this kind of file) or `failed`.
    #[serde(default)]
    pub text_status: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Resource {
    pub id: String,
    pub title: String,
    /// document, slides, spreadsheet, image, audio, video, article, book, chapter, webpage, link, other
    pub kind: String,
    #[serde(default)]
    pub course_id: Option<String>,
    /// The stored file, if any. Only `sha256` is read when saving; files are added by importing.
    #[serde(default)]
    pub blob: Option<BlobInfo>,
    #[serde(default)]
    pub original_name: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub doi: Option<String>,
    /// Citation metadata as a CSL-JSON object.
    #[serde(default)]
    pub citation: Option<serde_json::Value>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub collection_ids: Vec<String>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub position: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    pub id: String,
    pub course_id: Option<String>,
    pub title: String,
    pub kind: String,
    /// `YYYY-MM-DD` of the first occurrence.
    pub start_date: String,
    pub end_date: String,
    /// `HH:MM` local time; `None` for all-day events.
    pub start_time: Option<String>,
    pub end_time: Option<String>,
    /// RFC 5545 RRULE value (subset the UI understands); `None` = happens once.
    pub rrule: Option<String>,
    #[serde(default)]
    pub exdates: Vec<String>,
    #[serde(default = "yes")]
    pub skip_holidays: bool,
    #[serde(default)]
    pub location: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub series_id: Option<String>,
    #[serde(default)]
    pub recurrence_date: Option<String>,
    #[serde(default)]
    pub ics_uid: Option<String>,
    #[serde(default)]
    pub updated_at: String,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Holiday {
    pub id: String,
    pub title: String,
    pub start_date: String,
    pub end_date: String,
    /// `holiday`, `break` or `no-classes`.
    pub kind: String,
    #[serde(default)]
    pub ics_uid: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Deadline {
    pub id: String,
    pub course_id: Option<String>,
    pub title: String,
    pub kind: String,
    pub due: String,
    pub done: bool,
}

/// One part of a teacher-made lesson template: its share of the class time (shares add to 1).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplatePart {
    pub kind: String,
    pub title: String,
    pub share: f64,
}

/// A lesson structure the teacher made: timeline parts plus optional starter text for the
/// lesson sections and starter objectives (used only where the lesson has nothing yet).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LessonTemplate {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub parts: Vec<TemplatePart>,
    #[serde(default)]
    pub sections: BTreeMap<String, String>,
    #[serde(default)]
    pub objectives: Vec<String>,
    #[serde(default)]
    pub position: i64,
    #[serde(default)]
    pub updated_at: String,
}

/// Something a note or to-do is about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityRef {
    /// `course`, `unit`, `lesson`, `resource`, `deadline` or `event`.
    pub kind: String,
    pub id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub links: Vec<EntityRef>,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Todo {
    pub id: String,
    pub text: String,
    /// YYYY-MM-DD.
    #[serde(default)]
    pub due: Option<String>,
    #[serde(default)]
    pub done: bool,
    #[serde(default)]
    pub position: i64,
    #[serde(default)]
    pub links: Vec<EntityRef>,
    #[serde(default)]
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleState {
    pub id: String,
    pub enabled: bool,
    pub position: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Favorite {
    pub kind: String,
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentItem {
    pub kind: String,
    pub id: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// Milliseconds since the Unix epoch (as the UI stores it).
    pub at: i64,
}

/// Teaching content that can be imported in one go (used for the sample workspace).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct WorkspaceData {
    pub years: Vec<AcademicYear>,
    pub terms: Vec<Term>,
    pub courses: Vec<Course>,
    pub units: Vec<Unit>,
    pub chapters: Vec<Chapter>,
    pub lessons: Vec<Lesson>,
    pub events: Vec<CalendarEvent>,
    pub holidays: Vec<Holiday>,
    pub deadlines: Vec<Deadline>,
    #[serde(default)]
    pub resources: Vec<Resource>,
    #[serde(default)]
    pub collections: Vec<Collection>,
    #[serde(default)]
    pub templates: Vec<LessonTemplate>,
    #[serde(default)]
    pub notes: Vec<Note>,
    #[serde(default)]
    pub todos: Vec<Todo>,
}

/// Everything the UI needs at start-up.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    #[serde(flatten)]
    pub data: WorkspaceData,
    pub settings: BTreeMap<String, serde_json::Value>,
    pub modules: Vec<ModuleState>,
    pub favorites: Vec<Favorite>,
    pub recent: Vec<RecentItem>,
    /// False until the first-run setup has completed.
    pub initialized: bool,
    /// True while any sample course, term or event is present.
    pub has_sample_data: bool,
    /// Unsaved changes left by a session that did not finish saving.
    pub drafts: Vec<Draft>,
    pub health: Health,
}

/// One change written by the UI. A batch of these is applied in one transaction.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
#[allow(clippy::enum_variant_names)]
pub enum Op {
    UpsertYear {
        year: AcademicYear,
    },
    UpsertTerm {
        term: Term,
    },
    UpsertCourse {
        course: Course,
    },
    UpsertUnit {
        unit: Unit,
    },
    UpsertChapter {
        chapter: Chapter,
    },
    UpsertLesson {
        lesson: Lesson,
    },
    UpsertDeadline {
        deadline: Deadline,
    },
    UpsertEvent {
        event: CalendarEvent,
    },
    UpsertHoliday {
        holiday: Holiday,
    },
    UpsertResource {
        resource: Resource,
    },
    UpsertCollection {
        collection: Collection,
    },
    /// Removes the collection only; its resources stay in the library.
    DeleteCollection {
        id: String,
    },
    UpsertTemplate {
        template: LessonTemplate,
    },
    /// Lessons made from it keep their timeline and text.
    DeleteTemplate {
        id: String,
    },
    UpsertNote {
        note: Note,
    },
    UpsertTodo {
        todo: Todo,
    },
    DeleteTodo {
        id: String,
    },
}

impl Op {
    /// `<entity_type>:<id>` — the same key the UI uses for its write queue and drafts.
    pub fn key(&self) -> String {
        match self {
            Op::UpsertYear { year } => format!("year:{}", year.id),
            Op::UpsertTerm { term } => format!("term:{}", term.id),
            Op::UpsertCourse { course } => format!("course:{}", course.id),
            Op::UpsertUnit { unit } => format!("unit:{}", unit.id),
            Op::UpsertChapter { chapter } => format!("chapter:{}", chapter.id),
            Op::UpsertLesson { lesson } => format!("lesson:{}", lesson.id),
            Op::UpsertDeadline { deadline } => format!("deadline:{}", deadline.id),
            Op::UpsertEvent { event } => format!("event:{}", event.id),
            Op::UpsertHoliday { holiday } => format!("holiday:{}", holiday.id),
            Op::UpsertResource { resource } => format!("resource:{}", resource.id),
            Op::UpsertCollection { collection } => format!("collection:{}", collection.id),
            Op::DeleteCollection { id } => format!("collection:{id}"),
            Op::UpsertTemplate { template } => format!("template:{}", template.id),
            Op::DeleteTemplate { id } => format!("template:{id}"),
            Op::UpsertNote { note } => format!("note:{}", note.id),
            Op::UpsertTodo { todo } => format!("todo:{}", todo.id),
            Op::DeleteTodo { id } => format!("todo:{id}"),
        }
    }

    /// The entity whose search-index row this op changes, if it is searchable.
    pub fn search_target(&self) -> Option<(crate::search::Kind, &str)> {
        use crate::search::Kind;
        Some(match self {
            Op::UpsertCourse { course } => (Kind::Course, &course.id),
            Op::UpsertUnit { unit } => (Kind::Unit, &unit.id),
            Op::UpsertChapter { chapter } => (Kind::Chapter, &chapter.id),
            Op::UpsertLesson { lesson } => (Kind::Lesson, &lesson.id),
            Op::UpsertDeadline { deadline } => (Kind::Deadline, &deadline.id),
            Op::UpsertResource { resource } => (Kind::Resource, &resource.id),
            Op::UpsertNote { note } => (Kind::Note, &note.id),
            Op::UpsertEvent { .. }
            | Op::UpsertHoliday { .. }
            | Op::UpsertYear { .. }
            | Op::UpsertTerm { .. }
            | Op::UpsertCollection { .. }
            | Op::DeleteCollection { .. }
            | Op::UpsertTemplate { .. }
            | Op::DeleteTemplate { .. }
            | Op::UpsertTodo { .. }
            | Op::DeleteTodo { .. } => return None,
        })
    }
}

/// An unsaved change journaled by the UI (crash recovery).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    pub key: String,
    pub label: String,
    /// The pending write op, exactly as the UI would send it to `workspace_apply`.
    pub payload: serde_json::Value,
    #[serde(default)]
    pub updated_at: String,
}

/// Start-up health of the database, shown by the UI.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Health {
    /// Set when the database failed its integrity check: reading works, saving is refused.
    pub read_only_reason: Option<String>,
    /// The previous session ended without a normal shutdown (crash, power loss, killed).
    pub unclean_shutdown: bool,
}
