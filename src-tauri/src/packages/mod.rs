//! Course packages (`.edupkg`): one course with its plan and content, to share with a colleague
//! or move to another computer (docs/adr/0014-analytics-packages.md).
//!
//! A package is a zip holding
//! - `manifest.json`: format, versions, the package's own id, the course it came from, what was
//!   included, counts, and the size and SHA-256 of every other entry;
//! - `content.json`: the course's rows, table by table, as JSON objects keyed by column;
//! - `files/<xx>/<sha256>.<ext>`: the library files and pictures the content uses.
//!
//! Student records never go in: the tables below are the only ones read, and none holds students,
//! groups, attendance, grades, the calendar or AI analyses. Student names typed in the course's
//! text are replaced by "[student]" on export.
//!
//! Importing trusts nothing in the file. Entries are read like backup archives (only those the
//! manifest lists, sizes capped, checksums checked). Every row gets a new id; every column that
//! points at another row must point inside the package (or is cleared), so a package can never
//! attach itself to, or overwrite, what is already on this computer. Column names are checked
//! against this database's own schema. The whole import is one transaction, tried first as a dry
//! run when the package is opened, so what the preview promises is what the import does.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{self, Read, Seek, Write};
use std::path::Path;

use rusqlite::types::{Value as Sql, ValueRef};
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use zip::CompressionMethod;
use zip::write::SimpleFileOptions;

use crate::ai::new_id;
use crate::archive::{Entry, copy_hashed, hash_file, parse_file_entry, temp_path, verify_entry};
use crate::db::{SCHEMA_VERSION, now};
use crate::error::{AppError, AppResult, invalid};
use crate::library::{blob_path, files_dir};

pub mod commands;
#[cfg(test)]
mod tests;

pub const EXTENSION: &str = "edupkg";
const FORMAT: &str = "edupkg";
const FORMAT_VERSION: u32 = 1;
const MANIFEST_ENTRY: &str = "manifest.json";
const CONTENT_ENTRY: &str = "content.json";
const MAX_MANIFEST: u64 = 16 << 20;
const MAX_CONTENT: u64 = 256 << 20;
const MAX_FILES: usize = 5000;
const MAX_FILE: u64 = 1 << 30;

// ───────────────────────────── format ─────────────────────────────

/// What goes into a package besides the course plan (outcomes, units, chapters, lessons).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Options {
    /// Library items the lessons cite or the course owns, with their files.
    pub library: bool,
    /// Questions, quizzes and exams, and rubrics.
    pub assessments: bool,
    /// Documents and presentations, with their pictures.
    pub documents: bool,
    pub concept_maps: bool,
    /// Adapted versions of lessons (differentiation).
    pub adaptations: bool,
    /// The standards the course outcomes meet, with their frameworks.
    pub standards: bool,
    /// Gradebook categories, weights and columns (never marks).
    pub gradebook: bool,
    /// Lesson dates and status, the teacher's notes and after-class reflections.
    pub dates_and_notes: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            library: true,
            assessments: true,
            documents: true,
            concept_maps: true,
            adaptations: true,
            standards: true,
            gradebook: false,
            dates_and_notes: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub course_id: String,
    pub code: String,
    pub name: String,
    pub is_master: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format: String,
    pub format_version: u32,
    pub app_version: String,
    pub schema_version: i64,
    pub package_id: String,
    pub created_at: String,
    pub title: String,
    pub source: Source,
    pub options: Options,
    /// Rows per table.
    pub counts: BTreeMap<String, usize>,
    pub content: Entry,
    pub files: Vec<Entry>,
}

type Row = Map<String, Value>;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Content {
    pub tables: BTreeMap<String, Vec<Row>>,
}

impl Content {
    fn rows(&self, table: &str) -> &[Row] {
        self.tables.get(table).map(Vec::as_slice).unwrap_or(&[])
    }
}

// ───────────────────────────── the tables ─────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq)]
enum Missing {
    /// The package is refused: it points at something it does not hold.
    Refuse,
    /// The link is cleared.
    Null,
    /// The row is left out (a link row whose other end is not in the package).
    Skip,
}

#[derive(Debug, Clone, Copy)]
struct Ref {
    col: &'static str,
    to: &'static str,
    missing: Missing,
}

const fn r(col: &'static str, to: &'static str, missing: Missing) -> Ref {
    Ref { col, to, missing }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Key {
    /// `id`, replaced by a new id with this prefix.
    New(&'static str),
    /// `id` is the new id of the same row in another table (a lesson is a curriculum node).
    SameAs(&'static str),
    /// `<lesson id>:<kind>` (custom sections get a new id).
    Section,
    /// `sha256` of a stored file: kept.
    Hash,
    /// No id of its own (link tables).
    Link,
    /// Matched by name with what is here already (tags, standards frameworks).
    ByName(&'static str),
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Part {
    Plan,
    Files,
    Library,
    Standards,
    Assessments,
    Documents,
    Maps,
    Adaptations,
    Gradebook,
}

struct Table {
    name: &'static str,
    key: Key,
    refs: &'static [Ref],
    part: Part,
}

use Missing::{Null, Refuse, Skip};

/// Every table a package can hold, parents before children (an import reads them in this order).
const TABLES: &[Table] = &[
    Table {
        name: "courses",
        key: Key::New("crs"),
        refs: &[],
        part: Part::Plan,
    },
    Table {
        name: "outcomes",
        key: Key::New("out"),
        refs: &[r("course_id", "courses", Refuse)],
        part: Part::Plan,
    },
    Table {
        name: "curriculum_nodes",
        key: Key::New("node"),
        refs: &[
            r("course_id", "courses", Refuse),
            r("parent_id", "curriculum_nodes", Refuse),
        ],
        part: Part::Plan,
    },
    Table {
        name: "lessons",
        key: Key::SameAs("curriculum_nodes"),
        refs: &[],
        part: Part::Plan,
    },
    Table {
        name: "lesson_objectives",
        key: Key::New("obj"),
        refs: &[
            r("lesson_id", "curriculum_nodes", Refuse),
            r("outcome_id", "outcomes", Null),
        ],
        part: Part::Plan,
    },
    Table {
        name: "lesson_sections",
        key: Key::Section,
        refs: &[r("lesson_id", "curriculum_nodes", Refuse)],
        part: Part::Plan,
    },
    Table {
        name: "lesson_components",
        key: Key::New("cmp"),
        refs: &[
            r("lesson_id", "curriculum_nodes", Refuse),
            r("section_id", "lesson_sections", Null),
        ],
        part: Part::Plan,
    },
    Table {
        name: "file_blobs",
        key: Key::Hash,
        refs: &[],
        part: Part::Files,
    },
    Table {
        name: "resources",
        key: Key::New("res"),
        refs: &[
            r("course_id", "courses", Null),
            r("blob_sha256", "file_blobs", Refuse),
        ],
        part: Part::Library,
    },
    Table {
        name: "tags",
        key: Key::ByName("name"),
        refs: &[],
        part: Part::Library,
    },
    Table {
        name: "resource_tags",
        key: Key::Link,
        refs: &[
            r("resource_id", "resources", Skip),
            r("tag_id", "tags", Skip),
        ],
        part: Part::Library,
    },
    Table {
        name: "lesson_resources",
        key: Key::Link,
        refs: &[
            r("lesson_id", "curriculum_nodes", Refuse),
            r("resource_id", "resources", Skip),
        ],
        part: Part::Library,
    },
    Table {
        name: "standards_frameworks",
        key: Key::ByName("name"),
        refs: &[],
        part: Part::Standards,
    },
    Table {
        name: "standards",
        key: Key::New("std"),
        refs: &[r("framework_id", "standards_frameworks", Refuse)],
        part: Part::Standards,
    },
    Table {
        name: "outcome_standards",
        key: Key::Link,
        refs: &[
            r("outcome_id", "outcomes", Skip),
            r("standard_id", "standards", Skip),
        ],
        part: Part::Standards,
    },
    Table {
        name: "rubrics",
        key: Key::New("rub"),
        refs: &[r("course_id", "courses", Null)],
        part: Part::Assessments,
    },
    Table {
        name: "rubric_levels",
        key: Key::New("rl"),
        refs: &[r("rubric_id", "rubrics", Refuse)],
        part: Part::Assessments,
    },
    Table {
        name: "rubric_criteria",
        key: Key::New("rc"),
        refs: &[
            r("rubric_id", "rubrics", Refuse),
            r("outcome_id", "outcomes", Null),
        ],
        part: Part::Assessments,
    },
    Table {
        name: "rubric_descriptors",
        key: Key::Link,
        refs: &[
            r("criterion_id", "rubric_criteria", Refuse),
            r("level_id", "rubric_levels", Refuse),
        ],
        part: Part::Assessments,
    },
    Table {
        name: "questions",
        key: Key::New("q"),
        refs: &[
            r("course_id", "courses", Null),
            r("lesson_id", "curriculum_nodes", Null),
            r("rubric_id", "rubrics", Null),
        ],
        part: Part::Assessments,
    },
    Table {
        name: "question_tags",
        key: Key::Link,
        refs: &[r("question_id", "questions", Refuse)],
        part: Part::Assessments,
    },
    Table {
        name: "question_outcomes",
        key: Key::Link,
        refs: &[
            r("question_id", "questions", Refuse),
            r("outcome_id", "outcomes", Skip),
        ],
        part: Part::Assessments,
    },
    Table {
        name: "assessments",
        key: Key::New("as"),
        refs: &[
            r("course_id", "courses", Refuse),
            r("rubric_id", "rubrics", Null),
        ],
        part: Part::Assessments,
    },
    Table {
        name: "assessment_items",
        key: Key::New("it"),
        refs: &[
            r("assessment_id", "assessments", Refuse),
            r("question_id", "questions", Refuse),
        ],
        part: Part::Assessments,
    },
    Table {
        name: "documents",
        key: Key::New("doc"),
        refs: &[
            r("course_id", "courses", Null),
            r("lesson_id", "curriculum_nodes", Null),
            r("source_sha256", "file_blobs", Null),
        ],
        part: Part::Documents,
    },
    Table {
        name: "slides",
        key: Key::New("sld"),
        refs: &[r("document_id", "documents", Refuse)],
        part: Part::Documents,
    },
    Table {
        name: "document_media",
        key: Key::Link,
        refs: &[
            r("document_id", "documents", Refuse),
            r("sha256", "file_blobs", Refuse),
        ],
        part: Part::Documents,
    },
    Table {
        name: "concept_maps",
        key: Key::New("map"),
        refs: &[
            r("course_id", "courses", Null),
            r("curriculum_node_id", "curriculum_nodes", Null),
        ],
        part: Part::Maps,
    },
    Table {
        name: "concept_nodes",
        key: Key::New("cn"),
        refs: &[
            r("map_id", "concept_maps", Refuse),
            r("outcome_id", "outcomes", Null),
        ],
        part: Part::Maps,
    },
    Table {
        name: "concept_edges",
        key: Key::New("ce"),
        refs: &[
            r("map_id", "concept_maps", Refuse),
            r("from_id", "concept_nodes", Refuse),
            r("to_id", "concept_nodes", Refuse),
        ],
        part: Part::Maps,
    },
    Table {
        name: "lesson_adaptations",
        key: Key::New("adp"),
        refs: &[r("lesson_id", "curriculum_nodes", Refuse)],
        part: Part::Adaptations,
    },
    Table {
        name: "grade_settings",
        key: Key::Link,
        refs: &[r("course_id", "courses", Refuse)],
        part: Part::Gradebook,
    },
    Table {
        name: "grade_categories",
        key: Key::New("gcat"),
        refs: &[r("course_id", "courses", Refuse)],
        part: Part::Gradebook,
    },
    Table {
        name: "grade_columns",
        key: Key::New("gcol"),
        refs: &[
            r("course_id", "courses", Refuse),
            r("category_id", "grade_categories", Null),
            r("assessment_id", "assessments", Null),
            r("rubric_id", "rubrics", Null),
        ],
        part: Part::Gradebook,
    },
];

fn table(name: &str) -> Option<&'static Table> {
    TABLES.iter().find(|t| t.name == name)
}

impl Part {
    fn included(self, o: &Options) -> bool {
        match self {
            Part::Plan | Part::Files => true,
            Part::Library => o.library,
            Part::Standards => o.standards,
            Part::Assessments => o.assessments,
            Part::Documents => o.documents,
            Part::Maps => o.concept_maps,
            Part::Adaptations => o.adaptations,
            Part::Gradebook => o.gradebook,
        }
    }
}

/// Columns whose text may hold a student's name (checked on export).
const MASK_TEXT: &[&str] = &[
    "title",
    "name",
    "description",
    "summary",
    "text",
    "teacher_notes",
    "content_text",
    "notes",
    "stem",
    "explanation",
    "instructions",
    "body",
    "label",
    "short_title",
    "original_name",
    "meeting_pattern",
];
/// JSON columns whose text values may hold a name (checked value by value, so the JSON stays valid).
const MASK_JSON: &[&str] = &["content_json", "body_json"];

/// Keys inside JSON content that hold codes, not text.
fn code_key(k: &str) -> bool {
    matches!(
        k,
        "type"
            | "kind"
            | "layout"
            | "sha256"
            | "ext"
            | "level"
            | "themeId"
            | "align"
            | "fit"
            | "style"
            | "color"
            | "href"
            | "url"
            | "lang"
            | "source"
            | "origin"
            | "bloom"
            | "status"
    ) || k == "id"
        || k.ends_with("Id")
        || k.ends_with("Ids")
}

// ───────────────────────────── reading rows ─────────────────────────────

fn to_json(v: ValueRef<'_>) -> AppResult<Value> {
    Ok(match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(i) => Value::from(i),
        ValueRef::Real(f) => Value::from(f),
        ValueRef::Text(t) => Value::String(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(_) => return invalid("binary columns cannot go in a package"),
    })
}

fn to_sql(v: &Value) -> AppResult<Sql> {
    Ok(match v {
        Value::Null => Sql::Null,
        Value::Bool(b) => Sql::Integer(*b as i64),
        Value::Number(n) => match n.as_i64() {
            Some(i) => Sql::Integer(i),
            None => Sql::Real(n.as_f64().unwrap_or(0.0)),
        },
        Value::String(s) => Sql::Text(s.clone()),
        _ => return invalid("the package holds a value of an unexpected kind"),
    })
}

/// `SELECT *` from a table of [`TABLES`] with a fixed condition; `?1` is bound to `p1`.
fn select(conn: &Connection, t: &str, cond: &str, p1: &str) -> AppResult<Vec<Row>> {
    debug_assert!(table(t).is_some());
    let mut stmt = conn.prepare(&format!("SELECT * FROM {t} WHERE {cond}"))?;
    let cols: Vec<String> = stmt.column_names().map(|c| c.to_string()).collect();
    let mut rows = stmt.query([p1])?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let mut m = Map::new();
        for (i, c) in cols.iter().enumerate() {
            m.insert(c.clone(), to_json(row.get_ref(i)?)?);
        }
        out.push(m);
    }
    Ok(out)
}

/// The string values of one column, as a JSON array (bound with `json_each`).
fn ids_of<'a>(rows: impl IntoIterator<Item = &'a Row>, col: &str) -> String {
    let set: Vec<&str> = rows
        .into_iter()
        .filter_map(|r| r.get(col).and_then(Value::as_str))
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect();
    serde_json::to_string(&set).unwrap_or_else(|_| "[]".into())
}

const IN: &str = "IN (SELECT value FROM json_each(?1))";

fn str_of<'a>(row: &'a Row, col: &str) -> Option<&'a str> {
    row.get(col).and_then(Value::as_str)
}

// ───────────────────────────── export ─────────────────────────────

/// The course's rows for a package, student names in its text already hidden.
pub fn collect(conn: &Connection, course_id: &str, o: &Options) -> AppResult<(Source, Content)> {
    let course = select(conn, "courses", "id = ?1 AND deleted_at IS NULL", course_id)?;
    let Some(c) = course.first() else {
        return Err(AppError::NotFound(format!("course {course_id}")));
    };
    let source = Source {
        course_id: course_id.into(),
        code: str_of(c, "code").unwrap_or_default().into(),
        name: str_of(c, "name").unwrap_or_default().into(),
        is_master: c.get("is_master").and_then(Value::as_i64) == Some(1),
    };
    let mut t: BTreeMap<String, Vec<Row>> = BTreeMap::new();
    let mut course = course;
    for row in &mut course {
        // Where it sits here (term, archive, sidebar order) means nothing on another computer.
        row.insert("term_id".into(), Value::Null);
        row.insert("archived_at".into(), Value::Null);
    }
    t.insert("courses".into(), course);
    t.insert(
        "outcomes".into(),
        select(conn, "outcomes", "course_id = ?1", course_id)?,
    );

    let rank = |r: &Row| match str_of(r, "kind") {
        Some("unit") => 0,
        Some("chapter") => 1,
        Some("topic") => 2,
        _ => 3,
    };
    let mut nodes = select(
        conn,
        "curriculum_nodes",
        "course_id = ?1 AND deleted_at IS NULL",
        course_id,
    )?;
    nodes.sort_by_key(|r| rank(r));
    let lesson_ids = ids_of(
        nodes.iter().filter(|r| str_of(r, "kind") == Some("lesson")),
        "id",
    );
    t.insert("curriculum_nodes".into(), nodes);
    let mut lessons = select(conn, "lessons", &format!("id {IN}"), &lesson_ids)?;
    let mut sections = select(
        conn,
        "lesson_sections",
        &format!("lesson_id {IN}"),
        &lesson_ids,
    )?;
    if !o.dates_and_notes {
        for l in &mut lessons {
            l.insert("status".into(), "draft".into());
            l.insert("planned_date".into(), Value::Null);
            l.insert("teacher_notes".into(), "".into());
        }
        sections.retain(|s| str_of(s, "kind") != Some("reflection"));
    }
    t.insert("lessons".into(), lessons);
    t.insert("lesson_sections".into(), sections);
    t.insert(
        "lesson_objectives".into(),
        select(
            conn,
            "lesson_objectives",
            &format!("lesson_id {IN}"),
            &lesson_ids,
        )?,
    );
    t.insert(
        "lesson_components".into(),
        select(
            conn,
            "lesson_components",
            &format!("lesson_id {IN}"),
            &lesson_ids,
        )?,
    );

    let mut blobs: HashSet<String> = HashSet::new();

    if o.concept_maps {
        let maps = select(
            conn,
            "concept_maps",
            "course_id = ?1 AND deleted_at IS NULL",
            course_id,
        )?;
        let map_ids = ids_of(&maps, "id");
        t.insert("concept_maps".into(), maps);
        t.insert(
            "concept_nodes".into(),
            select(conn, "concept_nodes", &format!("map_id {IN}"), &map_ids)?,
        );
        t.insert(
            "concept_edges".into(),
            select(conn, "concept_edges", &format!("map_id {IN}"), &map_ids)?,
        );
    }

    if o.library {
        let links = select(
            conn,
            "lesson_resources",
            &format!("lesson_id {IN}"),
            &lesson_ids,
        )?;
        let mut wanted: Vec<String> = links
            .iter()
            .filter_map(|r| str_of(r, "resource_id").map(String::from))
            .collect();
        // Library items pinned on concepts.
        for n in t.get("concept_nodes").map(Vec::as_slice).unwrap_or(&[]) {
            if let Some(ids) = str_of(n, "resource_ids_json")
                .and_then(|s| serde_json::from_str::<Vec<String>>(s).ok())
            {
                wanted.extend(ids);
            }
        }
        let wanted = serde_json::to_string(&wanted)?;
        let res = conn
            .prepare(
                "SELECT id FROM resources WHERE deleted_at IS NULL AND (course_id = ?1 OR id IN (SELECT value FROM json_each(?2)))",
            )?
            .query_map(params![course_id, wanted], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let res_ids = serde_json::to_string(&res)?;
        let resources = select(conn, "resources", &format!("id {IN}"), &res_ids)?;
        blobs.extend(
            resources
                .iter()
                .filter_map(|r| str_of(r, "blob_sha256").map(String::from)),
        );
        let tag_links = select(
            conn,
            "resource_tags",
            &format!("resource_id {IN}"),
            &res_ids,
        )?;
        t.insert(
            "tags".into(),
            select(
                conn,
                "tags",
                &format!("id {IN}"),
                &ids_of(&tag_links, "tag_id"),
            )?,
        );
        t.insert("resource_tags".into(), tag_links);
        t.insert("resources".into(), resources);
        t.insert("lesson_resources".into(), links);
    }

    if o.standards {
        let outcome_ids = ids_of(&t["outcomes"], "id");
        let links = select(
            conn,
            "outcome_standards",
            &format!("outcome_id {IN}"),
            &outcome_ids,
        )?;
        let frameworks = select(
            conn,
            "standards_frameworks",
            "deleted_at IS NULL AND id IN (SELECT framework_id FROM standards WHERE id IN (SELECT value FROM json_each(?1)))",
            &ids_of(&links, "standard_id"),
        )?;
        let standards = select(
            conn,
            "standards",
            &format!("framework_id {IN}"),
            &ids_of(&frameworks, "id"),
        )?;
        let kept: HashSet<&str> = standards.iter().filter_map(|s| str_of(s, "id")).collect();
        let links: Vec<Row> = links
            .into_iter()
            .filter(|l| str_of(l, "standard_id").is_some_and(|s| kept.contains(s)))
            .collect();
        // Only the standards the course meets (and the frameworks they belong to).
        let used: HashSet<&str> = links
            .iter()
            .filter_map(|l| str_of(l, "standard_id"))
            .collect();
        let standards: Vec<Row> = standards
            .iter()
            .filter(|s| str_of(s, "id").is_some_and(|i| used.contains(i)))
            .cloned()
            .collect();
        t.insert("standards_frameworks".into(), frameworks);
        t.insert("standards".into(), standards);
        t.insert("outcome_standards".into(), links);
    }

    if o.assessments {
        let assessments = select(
            conn,
            "assessments",
            "course_id = ?1 AND deleted_at IS NULL",
            course_id,
        )?;
        let items = select(
            conn,
            "assessment_items",
            &format!("assessment_id {IN}"),
            &ids_of(&assessments, "id"),
        )?;
        let questions = conn
            .prepare(
                "SELECT id FROM questions WHERE deleted_at IS NULL AND (course_id = ?1 OR id IN (SELECT value FROM json_each(?2)))",
            )?
            .query_map(params![course_id, ids_of(&items, "question_id")], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let questions = select(
            conn,
            "questions",
            &format!("id {IN}"),
            &serde_json::to_string(&questions)?,
        )?;
        let q_ids: HashSet<&str> = questions.iter().filter_map(|q| str_of(q, "id")).collect();
        // An item whose question is in the Trash is left out.
        let items: Vec<Row> = items
            .into_iter()
            .filter(|i| str_of(i, "question_id").is_none_or(|q| q_ids.contains(q)))
            .collect();
        let mut rubric_ids: Vec<String> = questions
            .iter()
            .chain(&assessments)
            .filter_map(|r| str_of(r, "rubric_id").map(String::from))
            .collect();
        rubric_ids.sort();
        let rubrics = conn
            .prepare(
                "SELECT id FROM rubrics WHERE deleted_at IS NULL AND (course_id = ?1 OR id IN (SELECT value FROM json_each(?2)))",
            )?
            .query_map(params![course_id, serde_json::to_string(&rubric_ids)?], |r| r.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        let rubric_ids = serde_json::to_string(&rubrics)?;
        let criteria = select(
            conn,
            "rubric_criteria",
            &format!("rubric_id {IN}"),
            &rubric_ids,
        )?;
        t.insert(
            "rubric_descriptors".into(),
            select(
                conn,
                "rubric_descriptors",
                &format!("criterion_id {IN}"),
                &ids_of(&criteria, "id"),
            )?,
        );
        t.insert("rubric_criteria".into(), criteria);
        t.insert(
            "rubric_levels".into(),
            select(
                conn,
                "rubric_levels",
                &format!("rubric_id {IN}"),
                &rubric_ids,
            )?,
        );
        t.insert(
            "rubrics".into(),
            select(conn, "rubrics", &format!("id {IN}"), &rubric_ids)?,
        );
        let q_json = ids_of(&questions, "id");
        t.insert(
            "question_tags".into(),
            select(conn, "question_tags", &format!("question_id {IN}"), &q_json)?,
        );
        t.insert(
            "question_outcomes".into(),
            select(
                conn,
                "question_outcomes",
                &format!("question_id {IN}"),
                &q_json,
            )?,
        );
        t.insert("questions".into(), questions);
        t.insert("assessment_items".into(), items);
        t.insert("assessments".into(), assessments);
    }

    if o.documents {
        let docs = select(
            conn,
            "documents",
            "course_id = ?1 AND deleted_at IS NULL",
            course_id,
        )?;
        let doc_ids = ids_of(&docs, "id");
        let media = select(
            conn,
            "document_media",
            &format!("document_id {IN}"),
            &doc_ids,
        )?;
        blobs.extend(
            media
                .iter()
                .filter_map(|m| str_of(m, "sha256").map(String::from)),
        );
        blobs.extend(
            docs.iter()
                .filter_map(|d| str_of(d, "source_sha256").map(String::from)),
        );
        t.insert(
            "slides".into(),
            select(conn, "slides", &format!("document_id {IN}"), &doc_ids)?,
        );
        t.insert("document_media".into(), media);
        t.insert("documents".into(), docs);
    }

    if o.adaptations {
        t.insert(
            "lesson_adaptations".into(),
            select(
                conn,
                "lesson_adaptations",
                &format!("deleted_at IS NULL AND lesson_id {IN}"),
                &lesson_ids,
            )?,
        );
    }

    if o.gradebook {
        t.insert(
            "grade_settings".into(),
            select(conn, "grade_settings", "course_id = ?1", course_id)?,
        );
        t.insert(
            "grade_categories".into(),
            select(conn, "grade_categories", "course_id = ?1", course_id)?,
        );
        let mut cols = select(conn, "grade_columns", "course_id = ?1", course_id)?;
        if !o.assessments {
            for c in &mut cols {
                c.insert("assessment_id".into(), Value::Null);
                c.insert("rubric_id".into(), Value::Null);
            }
        }
        t.insert("grade_columns".into(), cols);
    }

    let blob_ids = serde_json::to_string(&blobs.into_iter().collect::<Vec<_>>())?;
    let mut files = select(conn, "file_blobs", &format!("sha256 {IN}"), &blob_ids)?;
    for f in &mut files {
        // Extracted text is made again on the other computer.
        f.insert("text_content".into(), Value::Null);
    }
    files.sort_by(|a, b| str_of(a, "sha256").cmp(&str_of(b, "sha256")));
    t.insert("file_blobs".into(), files);

    t.retain(|_, rows| !rows.is_empty());
    let mut content = Content { tables: t };
    hide_names(conn, &mut content)?;
    Ok((source, content))
}

/// Replace student names in the content's text by "[student]".
fn hide_names(conn: &Connection, content: &mut Content) -> AppResult<usize> {
    // JSON columns are parsed aside, so names are replaced value by value.
    let mut parsed: Vec<(String, usize, &'static str, Value)> = Vec::new();
    for (name, rows) in &content.tables {
        for (i, row) in rows.iter().enumerate() {
            for col in MASK_JSON {
                if let Some(v) =
                    str_of(row, col).and_then(|s| serde_json::from_str::<Value>(s).ok())
                {
                    parsed.push((name.clone(), i, *col, v));
                }
            }
        }
    }
    let n = {
        let mut texts: Vec<&mut String> = Vec::new();
        for rows in content.tables.values_mut() {
            for row in rows.iter_mut() {
                for (k, v) in row.iter_mut() {
                    if MASK_TEXT.contains(&k.as_str())
                        && let Value::String(s) = v
                    {
                        texts.push(s);
                    }
                }
            }
        }
        for (_, _, _, v) in parsed.iter_mut() {
            text_leaves(v, None, &mut texts);
        }
        crate::students::hide_students(conn, &mut texts)?
    };
    if n > 0 {
        for (name, i, col, v) in parsed {
            if let Some(row) = content
                .tables
                .get_mut(&name)
                .and_then(|rows| rows.get_mut(i))
            {
                row.insert(col.into(), Value::String(serde_json::to_string(&v)?));
            }
        }
    }
    Ok(n)
}

fn text_leaves<'a>(v: &'a mut Value, key: Option<&str>, out: &mut Vec<&'a mut String>) {
    match v {
        Value::String(s) => {
            if key.is_none_or(|k| !code_key(k)) {
                out.push(s);
            }
        }
        Value::Array(a) => {
            for x in a {
                text_leaves(x, key, out);
            }
        }
        Value::Object(m) => {
            for (k, x) in m.iter_mut() {
                text_leaves(x, Some(k.as_str()), out);
            }
        }
        _ => {}
    }
}

fn counts(content: &Content) -> BTreeMap<String, usize> {
    content
        .tables
        .iter()
        .map(|(k, v)| (k.clone(), v.len()))
        .collect()
}

/// What an export would hold (for the export dialog).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExportSummary {
    pub counts: BTreeMap<String, usize>,
    pub files: usize,
    pub file_bytes: u64,
}

pub fn summary(conn: &Connection, course_id: &str, o: &Options) -> AppResult<ExportSummary> {
    let (_, content) = collect(conn, course_id, o)?;
    let files = content.rows("file_blobs");
    Ok(ExportSummary {
        files: files.len(),
        file_bytes: files
            .iter()
            .filter_map(|f| f.get("size_bytes").and_then(Value::as_u64))
            .sum(),
        counts: counts(&content),
    })
}

/// Write the course to `dest` as a package (written beside it first, then renamed into place).
pub fn export(
    conn: &Connection,
    data_dir: &Path,
    course_id: &str,
    o: &Options,
    dest: &Path,
) -> AppResult<Manifest> {
    let (source, content) = collect(conn, course_id, o)?;
    let title = [source.code.as_str(), source.name.as_str()]
        .iter()
        .filter(|s| !s.trim().is_empty())
        .copied()
        .collect::<Vec<_>>()
        .join(" ");
    let tmp = temp_path(dest, "edupkg");
    let written = (|| {
        let mut zip = zip::ZipWriter::new(io::BufWriter::new(fs::File::create(&tmp)?));
        let packed = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Deflated)
            .large_file(true);
        let stored = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Stored)
            .large_file(true);

        let raw = serde_json::to_vec(&content)?;
        zip.start_file(CONTENT_ENTRY, packed)?;
        let (size, sha256) = copy_hashed(&mut raw.as_slice(), Some(&mut zip), u64::MAX)?;
        let content_entry = Entry {
            path: CONTENT_ENTRY.into(),
            size,
            sha256,
        };

        let store = files_dir(data_dir);
        let mut files = Vec::new();
        for f in content.rows("file_blobs") {
            let (Some(sha), ext) = (str_of(f, "sha256"), str_of(f, "ext").unwrap_or_default())
            else {
                continue;
            };
            let src = blob_path(&store, sha, ext);
            let mut file = fs::File::open(&src).map_err(|_| {
                AppError::Validation(format!(
                    "a file the course uses is missing from the library ({}); run Check files in the Library first",
                    src.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
                ))
            })?;
            let path = format!(
                "files/{}/{}",
                &sha[..2],
                src.file_name().unwrap().to_string_lossy()
            );
            let text_like = matches!(
                ext,
                "txt"
                    | "md"
                    | "csv"
                    | "html"
                    | "htm"
                    | "rtf"
                    | "svg"
                    | "json"
                    | "xml"
                    | "tex"
                    | "bib"
                    | "ris"
            );
            zip.start_file(&path, if text_like { packed } else { stored })?;
            let (size, actual) = copy_hashed(&mut file, Some(&mut zip), u64::MAX)?;
            if actual != sha {
                return invalid(format!(
                    "the stored file {path} has changed on disk since it was added; run Check files in the Library first"
                ));
            }
            files.push(Entry {
                path,
                size,
                sha256: actual,
            });
        }

        let manifest = Manifest {
            format: FORMAT.into(),
            format_version: FORMAT_VERSION,
            app_version: env!("CARGO_PKG_VERSION").into(),
            schema_version: SCHEMA_VERSION,
            package_id: new_id("pkg"),
            created_at: now(),
            title,
            source,
            options: o.clone(),
            counts: counts(&content),
            content: content_entry,
            files,
        };
        zip.start_file(MANIFEST_ENTRY, packed)?;
        zip.write_all(&serde_json::to_vec_pretty(&manifest)?)?;
        zip.finish()?.flush()?;
        Ok::<_, AppError>(manifest)
    })();
    match written {
        Ok(m) => {
            fs::rename(&tmp, dest).inspect_err(|_| {
                let _ = fs::remove_file(&tmp);
            })?;
            log::info!(
                "course package written: {} rows in {} tables, {} files",
                m.counts.values().sum::<usize>(),
                m.counts.len(),
                m.files.len()
            );
            Ok(m)
        }
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(e)
        }
    }
}

// ───────────────────────────── reading a package ─────────────────────────────

fn not_a_package(why: impl std::fmt::Display) -> AppError {
    AppError::Validation(format!("this is not an EduDesk course package ({why})"))
}

fn open_zip(path: &Path) -> AppResult<zip::ZipArchive<io::BufReader<fs::File>>> {
    zip::ZipArchive::new(io::BufReader::new(fs::File::open(path)?)).map_err(not_a_package)
}

fn read_manifest<R: Read + Seek>(zip: &mut zip::ZipArchive<R>) -> AppResult<Manifest> {
    let mut entry = zip
        .by_name(MANIFEST_ENTRY)
        .map_err(|_| not_a_package("no manifest"))?;
    let mut raw = Vec::new();
    copy_hashed(&mut entry, Some(&mut raw), MAX_MANIFEST)?;
    let m: Manifest = serde_json::from_slice(&raw)
        .map_err(|e| not_a_package(format!("the manifest cannot be read: {e}")))?;
    if m.format != FORMAT {
        return Err(not_a_package("wrong format"));
    }
    if m.format_version > FORMAT_VERSION || m.schema_version > SCHEMA_VERSION {
        return invalid("this package was made by a newer EduDesk; update EduDesk to import it");
    }
    if m.content.path != CONTENT_ENTRY || m.content.size > MAX_CONTENT {
        return Err(not_a_package("its contents entry is not valid"));
    }
    if m.files.len() > MAX_FILES {
        return invalid(format!("the package holds more than {MAX_FILES} files"));
    }
    let mut seen = HashSet::new();
    for f in &m.files {
        match parse_file_entry(&f.path) {
            Some((sha, _)) if sha == f.sha256 && f.size <= MAX_FILE && seen.insert(sha.clone()) => {
            }
            _ => return Err(not_a_package(format!("unexpected entry {}", f.path))),
        }
    }
    Ok(m)
}

fn read_content<R: Read + Seek>(zip: &mut zip::ZipArchive<R>, m: &Manifest) -> AppResult<Content> {
    let mut raw = Vec::with_capacity(m.content.size as usize);
    verify_entry(zip, &m.content, Some(&mut raw))?;
    serde_json::from_slice(&raw)
        .map_err(|e| not_a_package(format!("its contents cannot be read: {e}")))
}

/// What the import dialog shows about a package before anything is changed.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub file_name: String,
    pub package_id: String,
    pub title: String,
    pub created_at: String,
    pub app_version: String,
    pub source: Source,
    pub options: Options,
    pub counts: BTreeMap<String, usize>,
    pub files: usize,
    pub total_bytes: u64,
    /// Files this computer already has (not copied again).
    pub files_present: usize,
    /// Library items matching one here by their file (used instead of a second copy, if chosen).
    pub library_matches: usize,
    /// Frameworks with the same name as one here.
    pub frameworks_matching: Vec<String>,
    /// Questions in the shared bank (not tied to a course) that come with the package.
    pub shared_questions: usize,
    /// Earlier imports of the same course that are still here.
    pub previous: Vec<PreviousImport>,
    /// The course on this computer the package was made from, if it is here.
    pub original_here: Option<String>,
    /// When this very package file was imported before.
    pub same_package_imported_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PreviousImport {
    pub import_id: String,
    pub course_id: String,
    pub course_name: String,
    pub imported_at: String,
    /// Lessons, units and chapters changed here since that import.
    pub changed_since: i64,
}

/// The teacher's choices for an import.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Choices {
    /// Term to put the course in; none makes it a master course.
    pub term_id: Option<String>,
    /// Course name (the package's when empty).
    pub name: Option<String>,
    /// Replace this earlier import (its course goes to the Trash). Must be one the preview offered.
    pub replace_import_id: Option<String>,
    /// Use library items already here (same file) instead of adding a second copy.
    pub reuse_library: bool,
    /// Use frameworks of the same name already here (standards matched by code, or text).
    pub reuse_frameworks: bool,
}

impl Default for Choices {
    fn default() -> Self {
        Self {
            term_id: None,
            name: None,
            replace_import_id: None,
            reuse_library: true,
            reuse_frameworks: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    pub course_id: String,
    pub course_name: String,
    pub counts: BTreeMap<String, usize>,
    pub library_reused: usize,
    pub files_added: usize,
    pub replaced_course_id: Option<String>,
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn previous_imports(conn: &Connection, source_course_id: &str) -> AppResult<Vec<PreviousImport>> {
    let rows = conn
        .prepare(
            "SELECT p.id, c.id, c.name, p.imported_at,
                    (SELECT count(*) FROM curriculum_nodes n WHERE n.course_id = c.id AND n.updated_at > p.imported_at)
               FROM package_imports p JOIN courses c ON c.id = p.course_id
              WHERE p.source_course_id = ?1 AND c.deleted_at IS NULL
              ORDER BY p.imported_at DESC",
        )?
        .query_map([source_course_id], |r| {
            Ok(PreviousImport {
                import_id: r.get(0)?,
                course_id: r.get(1)?,
                course_name: r.get(2)?,
                imported_at: r.get(3)?,
                changed_since: r.get(4)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

/// Check a package completely (manifest, every checksum, a dry run of the import) and describe it.
pub fn inspect(conn: &mut Connection, path: &Path) -> AppResult<Preview> {
    let mut zip = open_zip(path)?;
    let m = read_manifest(&mut zip)?;
    let content = read_content(&mut zip, &m)?;
    for f in &m.files {
        verify_entry(&mut zip, f, None)?;
    }
    check_files_listed(&m, &content)?;
    // The dry run: every row through the same code as the import, then rolled back.
    {
        let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Deferred)?;
        apply_rows(&tx, &m, &content, &Choices::default())?;
        drop(tx);
    }

    let files_present = m
        .files
        .iter()
        .filter(|f| {
            conn.query_row(
                "SELECT EXISTS (SELECT 1 FROM file_blobs WHERE sha256 = ?1)",
                [&f.sha256],
                |r| r.get::<_, bool>(0),
            )
            .unwrap_or(false)
        })
        .count();
    let library_matches = content
        .rows("resources")
        .iter()
        .filter(|r| {
            str_of(r, "blob_sha256")
                .is_some_and(|sha| local_resource(conn, sha).ok().flatten().is_some())
        })
        .count();
    let frameworks_matching = content
        .rows("standards_frameworks")
        .iter()
        .filter_map(|f| str_of(f, "name"))
        .filter(|n| local_framework(conn, n).ok().flatten().is_some())
        .map(String::from)
        .collect();
    let original_here = conn
        .query_row(
            "SELECT name FROM courses WHERE id = ?1 AND deleted_at IS NULL",
            [&m.source.course_id],
            |r| r.get(0),
        )
        .optional()?;
    let same_package_imported_at = conn
        .query_row(
            "SELECT max(imported_at) FROM package_imports WHERE package_id = ?1",
            [&m.package_id],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    Ok(Preview {
        file_name: file_name(path),
        package_id: m.package_id.clone(),
        title: m.title.clone(),
        created_at: m.created_at.clone(),
        app_version: m.app_version.clone(),
        source: m.source.clone(),
        options: m.options.clone(),
        counts: counts(&content),
        files: m.files.len(),
        total_bytes: m.content.size + m.files.iter().map(|f| f.size).sum::<u64>(),
        files_present,
        library_matches,
        frameworks_matching,
        shared_questions: content
            .rows("questions")
            .iter()
            .filter(|q| q.get("course_id").is_none_or(Value::is_null))
            .count(),
        previous: previous_imports(conn, &m.source.course_id)?,
        original_here,
        same_package_imported_at,
    })
}

/// Every file the content names must be in the package (or the package is refused).
fn check_files_listed(m: &Manifest, content: &Content) -> AppResult<()> {
    let listed: HashSet<&str> = m.files.iter().map(|f| f.sha256.as_str()).collect();
    let rows = content.rows("file_blobs");
    if rows.len() != listed.len()
        || rows
            .iter()
            .any(|r| str_of(r, "sha256").is_none_or(|s| !listed.contains(s)))
    {
        return Err(not_a_package("its files do not match its contents"));
    }
    Ok(())
}

fn local_resource(conn: &Connection, sha: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT id FROM resources WHERE blob_sha256 = ?1 AND deleted_at IS NULL ORDER BY created_at LIMIT 1",
            [sha],
            |r| r.get(0),
        )
        .optional()?)
}

fn local_framework(conn: &Connection, name: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT id FROM standards_frameworks WHERE deleted_at IS NULL AND lower(trim(name)) = lower(trim(?1))
             ORDER BY created_at LIMIT 1",
            [name],
            |r| r.get(0),
        )
        .optional()?)
}

/// Import a package: files into the store (verified again), then every row in one transaction.
pub fn import(
    conn: &mut Connection,
    data_dir: &Path,
    path: &Path,
    choices: &Choices,
) -> AppResult<Imported> {
    let mut zip = open_zip(path)?;
    let m = read_manifest(&mut zip)?;
    let content = read_content(&mut zip, &m)?;
    check_files_listed(&m, &content)?;
    if let Some(id) = &choices.replace_import_id
        && !previous_imports(conn, &m.source.course_id)?
            .iter()
            .any(|p| &p.import_id == id)
    {
        return invalid("the course to replace is not an earlier import of this course");
    }
    if let Some(term) = &choices.term_id {
        let ok: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM terms WHERE id = ?1)",
            [term],
            |r| r.get(0),
        )?;
        if !ok {
            return invalid("the chosen term does not exist");
        }
    }

    // Files first: adding unused files is harmless if the rest fails (the Library's clean-up
    // removes files nothing uses).
    let store = files_dir(data_dir);
    let mut files_added = 0;
    for f in &m.files {
        let (sha, ext) = parse_file_entry(&f.path).expect("checked in read_manifest");
        let dest = blob_path(&store, &sha, &ext);
        if dest.exists() && hash_file(&dest).map(|(_, h)| h == sha).unwrap_or(false) {
            continue;
        }
        fs::create_dir_all(dest.parent().unwrap())?;
        let tmp = temp_path(&dest, "incoming");
        let written = (|| {
            let mut out = fs::File::create(&tmp)?;
            verify_entry(&mut zip, f, Some(&mut out))?;
            out.sync_all()?;
            drop(out);
            fs::rename(&tmp, &dest)?;
            Ok::<_, AppError>(())
        })();
        if let Err(e) = written {
            let _ = fs::remove_file(&tmp);
            return Err(e);
        }
        files_added += 1;
    }

    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let applied = apply_rows(&tx, &m, &content, choices)?;
    let mut replaced = None;
    if let Some(import_id) = &choices.replace_import_id {
        let old: String = tx.query_row(
            "SELECT course_id FROM package_imports WHERE id = ?1",
            [import_id],
            |r| r.get(0),
        )?;
        tx.execute(
            "UPDATE courses SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
            params![old, now()],
        )?;
        replaced = Some(old);
    }
    let course_name: String = tx.query_row(
        "SELECT name FROM courses WHERE id = ?1",
        [&applied.course_id],
        |r| r.get(0),
    )?;
    tx.execute(
        "INSERT INTO package_imports (id, package_id, source_course_id, title, file_name, course_id, replaced_course_id, counts_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            new_id("imp"),
            m.package_id,
            m.source.course_id,
            course_name,
            file_name(path),
            applied.course_id,
            replaced,
            serde_json::to_string(&counts(&content))?
        ],
    )?;
    crate::search::rebuild(&tx)?;
    tx.commit()?;
    log::info!(
        "course package imported: {} rows, {} files added, {} library items reused",
        counts(&content).values().sum::<usize>(),
        files_added,
        applied.library_reused
    );
    Ok(Imported {
        course_id: applied.course_id,
        course_name,
        counts: counts(&content),
        library_reused: applied.library_reused,
        files_added,
        replaced_course_id: replaced,
    })
}

struct Applied {
    course_id: String,
    library_reused: usize,
}

/// Columns of a table here, and those that point at another table.
fn schema(conn: &Connection, t: &str) -> AppResult<(HashSet<String>, HashSet<String>)> {
    let cols = conn
        .prepare(&format!("SELECT name FROM pragma_table_info('{t}')"))?
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<Result<_, _>>()?;
    let fks = conn
        .prepare(&format!(
            "SELECT \"from\" FROM pragma_foreign_key_list('{t}')"
        ))?
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<Result<_, _>>()?;
    Ok((cols, fks))
}

fn broken(t: &str, col: &str) -> AppError {
    not_a_package(format!(
        "{t}.{col} points at something the package does not hold"
    ))
}

/// Insert every row of the package with new ids. Runs inside the caller's transaction.
fn apply_rows(
    tx: &Transaction<'_>,
    m: &Manifest,
    content: &Content,
    choices: &Choices,
) -> AppResult<Applied> {
    tx.execute_batch("PRAGMA defer_foreign_keys = ON")?;
    for name in content.tables.keys() {
        match table(name) {
            None => return Err(not_a_package(format!("unknown table {name}"))),
            Some(t) if !t.part.included(&m.options) => {
                return Err(not_a_package(format!(
                    "it holds {name}, which its manifest says it leaves out"
                )));
            }
            Some(_) => {}
        }
    }
    if content.rows("courses").len() != 1
        || str_of(&content.rows("courses")[0], "id") != Some(m.source.course_id.as_str())
    {
        return Err(not_a_package(
            "it must hold exactly the one course it names",
        ));
    }
    let ts = now();
    let mut ids: HashMap<&'static str, HashMap<String, String>> = HashMap::new();
    let mut library_reused = 0;
    let mut reused_frameworks: HashSet<String> = HashSet::new();
    let position: i64 = tx.query_row(
        "SELECT coalesce(max(position), 0) + 1 FROM courses",
        [],
        |r| r.get(0),
    )?;

    for t in TABLES {
        let rows = content.rows(t.name);
        if rows.is_empty() {
            continue;
        }
        let (cols, fks) = schema(tx, t.name)?;

        // 1. Keys.
        let mut skip = vec![false; rows.len()];
        let mut keys: Vec<Option<String>> = vec![None; rows.len()];
        for (i, row) in rows.iter().enumerate() {
            let id = || {
                str_of(row, "id")
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| not_a_package(format!("a row of {} has no id", t.name)))
            };
            let new = match t.key {
                Key::Link => None,
                Key::Hash => {
                    let sha = str_of(row, "sha256").unwrap_or_default();
                    if sha.len() != 64
                        || !sha
                            .bytes()
                            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                    {
                        return Err(not_a_package("a file has no valid checksum"));
                    }
                    skip[i] = tx.query_row(
                        "SELECT EXISTS (SELECT 1 FROM file_blobs WHERE sha256 = ?1)",
                        [sha],
                        |r| r.get(0),
                    )?;
                    ids.entry(t.name)
                        .or_default()
                        .insert(sha.into(), sha.into());
                    continue;
                }
                Key::New(prefix) => {
                    let old = id()?;
                    let reuse = match t.name {
                        "resources" if choices.reuse_library => match str_of(row, "blob_sha256") {
                            Some(sha) => local_resource(tx, sha)?,
                            None => None,
                        },
                        "standards" => match str_of(row, "framework_id")
                            .and_then(|f| ids.get("standards_frameworks")?.get(f))
                        {
                            Some(fw) if reused_frameworks.contains(fw) => {
                                local_standard(tx, fw, row)?
                            }
                            _ => None,
                        },
                        _ => None,
                    };
                    let new = match reuse {
                        Some(local) => {
                            skip[i] = true;
                            if t.name == "resources" {
                                library_reused += 1;
                            }
                            local
                        }
                        None => new_id(prefix),
                    };
                    Some((old.to_string(), new))
                }
                Key::SameAs(other) => {
                    let old = id()?;
                    let new = ids
                        .get(other)
                        .and_then(|m| m.get(old))
                        .cloned()
                        .ok_or_else(|| broken(t.name, "id"))?;
                    Some((old.to_string(), new))
                }
                Key::Section => {
                    let old = id()?;
                    let lesson = str_of(row, "lesson_id")
                        .and_then(|l| ids.get("curriculum_nodes")?.get(l))
                        .ok_or_else(|| broken(t.name, "lesson_id"))?;
                    let kind = str_of(row, "kind").unwrap_or("custom");
                    let new = if kind == "custom" {
                        new_id("sec")
                    } else {
                        format!("{lesson}:{kind}")
                    };
                    Some((old.to_string(), new))
                }
                Key::ByName(col) => {
                    let old = id()?;
                    let name = str_of(row, col).unwrap_or_default();
                    let local = match t.name {
                        "tags" => tx
                            .query_row(
                                "SELECT id FROM tags WHERE name = ?1 COLLATE NOCASE",
                                [name],
                                |r| r.get::<_, String>(0),
                            )
                            .optional()?,
                        _ if choices.reuse_frameworks => local_framework(tx, name)?,
                        _ => None,
                    };
                    let new = match local {
                        Some(l) => {
                            skip[i] = true;
                            if t.name == "standards_frameworks" {
                                // Its standards are matched with the ones here too.
                                reused_frameworks.insert(l.clone());
                            }
                            l
                        }
                        None => new_id(if t.name == "tags" { "tag" } else { "fw" }),
                    };
                    Some((old.to_string(), new))
                }
            };
            if let Some((old, new)) = new {
                let map = ids.entry(t.name).or_default();
                if map.insert(old, new.clone()).is_some() {
                    return Err(not_a_package(format!("two rows of {} share an id", t.name)));
                }
                keys[i] = Some(new);
            }
        }

        // 2. Rows.
        for (i, row) in rows.iter().enumerate() {
            if skip[i] {
                continue;
            }
            let mut values: Vec<(String, Sql)> = Vec::new();
            let mut drop_row = false;
            for (col, v) in row {
                if !cols.contains(col) {
                    return Err(not_a_package(format!(
                        "{}.{col} is not a column EduDesk knows",
                        t.name
                    )));
                }
                let key_col = match t.key {
                    Key::Hash => col == "sha256",
                    Key::Link => false,
                    _ => col == "id",
                };
                let value = if key_col {
                    Value::String(
                        keys[i]
                            .clone()
                            .unwrap_or_else(|| str_of(row, col).unwrap_or_default().to_string()),
                    )
                } else if let Some(rf) = t.refs.iter().find(|r| r.col == col) {
                    match v.as_str() {
                        None if v.is_null() => Value::Null,
                        None => return Err(broken(t.name, col)),
                        Some(old) => match ids.get(rf.to).and_then(|m| m.get(old)) {
                            Some(new) => Value::String(new.clone()),
                            None => match rf.missing {
                                Missing::Refuse => return Err(broken(t.name, col)),
                                Missing::Null => Value::Null,
                                Missing::Skip => {
                                    drop_row = true;
                                    break;
                                }
                            },
                        },
                    }
                } else if fks.contains(col) {
                    // A link the package has no business setting (to a term, a template...).
                    Value::Null
                } else {
                    match col.as_str() {
                        "is_sample" => Value::from(0),
                        "deleted_at" | "archived_at" => Value::Null,
                        "created_at" | "updated_at" => Value::String(ts.clone()),
                        "revision" => Value::from(1),
                        "origin_id" => Value::Null,
                        _ => v.clone(),
                    }
                };
                values.push((
                    col.clone(),
                    value_for(t.name, col, value, row, &ids, choices, m)?,
                ));
            }
            if drop_row {
                continue;
            }
            // Columns the package lacks take this database's defaults; a course's placement is set here.
            if t.name == "courses" {
                for (c, v) in [
                    (
                        "term_id",
                        choices
                            .term_id
                            .clone()
                            .map(Value::String)
                            .unwrap_or(Value::Null),
                    ),
                    ("is_master", Value::from(choices.term_id.is_none() as i64)),
                    (
                        "source_course_id",
                        Value::String(m.source.course_id.clone()),
                    ),
                    ("position", Value::from(position)),
                ] {
                    values.retain(|(k, _)| k != c);
                    values.push((c.into(), to_sql(&v)?));
                }
            }
            let names: Vec<&str> = values.iter().map(|(c, _)| c.as_str()).collect();
            let marks: Vec<String> = (1..=values.len()).map(|n| format!("?{n}")).collect();
            let conflict = match t.key {
                Key::Link => " ON CONFLICT DO NOTHING",
                Key::Hash => " ON CONFLICT(sha256) DO NOTHING",
                _ => "",
            };
            let sql = format!(
                "INSERT INTO {} ({}) VALUES ({}){conflict}",
                t.name,
                names.join(", "),
                marks.join(", ")
            );
            tx.execute(
                &sql,
                rusqlite::params_from_iter(values.iter().map(|(_, v)| v)),
            )
            .map_err(|e| not_a_package(format!("a row of {} is not valid: {e}", t.name)))?;
        }
    }

    let broken_links: i64 =
        tx.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| {
            r.get(0)
        })?;
    if broken_links > 0 {
        return Err(not_a_package(
            "some of its rows point at rows it does not hold",
        ));
    }
    let course_id = ids["courses"][&m.source.course_id].clone();
    Ok(Applied {
        course_id,
        library_reused,
    })
}

/// The final value of one column (JSON content that names other rows is remapped and checked).
fn value_for(
    t: &str,
    col: &str,
    v: Value,
    row: &Row,
    ids: &HashMap<&'static str, HashMap<String, String>>,
    choices: &Choices,
    m: &Manifest,
) -> AppResult<Sql> {
    let remap = |table: &str, old: &str| ids.get(table).and_then(|m| m.get(old)).cloned();
    let out = match (t, col) {
        ("courses", "name") => {
            let name = choices
                .name
                .as_deref()
                .map(str::trim)
                .filter(|n| !n.is_empty());
            Value::String(
                name.map(String::from)
                    .unwrap_or_else(|| v.as_str().unwrap_or(&m.source.name).to_string()),
            )
        }
        ("file_blobs", "text_content") => Value::Null,
        ("file_blobs", "text_status") => {
            let ext = str_of(row, "ext").unwrap_or_default();
            Value::String(
                if crate::extract::has_extractor(ext) {
                    "pending"
                } else {
                    "none"
                }
                .into(),
            )
        }
        ("concept_nodes", "resource_ids_json") => {
            let old: Vec<String> = v
                .as_str()
                .and_then(|s| serde_json::from_str(s).ok())
                .unwrap_or_default();
            let new: Vec<String> = old.iter().filter_map(|o| remap("resources", o)).collect();
            Value::String(serde_json::to_string(&new)?)
        }
        ("lesson_adaptations", "content_json") => {
            let mut c: crate::differentiation::AdaptationContent = v
                .as_str()
                .and_then(|s| serde_json::from_str(s).ok())
                .ok_or_else(|| not_a_package("an adapted lesson cannot be read"))?;
            for o in &mut c.objectives {
                o.based_on = o
                    .based_on
                    .as_deref()
                    .and_then(|b| remap("lesson_objectives", b));
            }
            crate::differentiation::check_content(&mut c)
                .map_err(|e| not_a_package(format!("an adapted lesson is not valid: {e}")))?;
            Value::String(serde_json::to_string(&c)?)
        }
        ("slides", "content_json") => {
            let ok = v.as_str().is_some_and(|s| {
                serde_json::from_str::<BTreeMap<String, crate::documents::Slot>>(s).is_ok()
            });
            if !ok {
                return Err(not_a_package("a slide cannot be read"));
            }
            v
        }
        _ => v,
    };
    to_sql(&out)
}

/// A standard of a framework here with the same code (or, without a code, the same text).
fn local_standard(conn: &Connection, framework_id: &str, row: &Row) -> AppResult<Option<String>> {
    let code = str_of(row, "code").unwrap_or_default().trim();
    let text = str_of(row, "text").unwrap_or_default().trim();
    let found = if code.is_empty() {
        conn.query_row(
            "SELECT id FROM standards WHERE framework_id = ?1 AND trim(code) = '' AND lower(trim(text)) = lower(?2) LIMIT 1",
            params![framework_id, text],
            |r| r.get(0),
        )
    } else {
        conn.query_row(
            "SELECT id FROM standards WHERE framework_id = ?1 AND lower(trim(code)) = lower(?2) LIMIT 1",
            params![framework_id, code],
            |r| r.get(0),
        )
    };
    Ok(found.optional()?)
}

// ───────────────────────────── history ─────────────────────────────

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImportRecord {
    pub id: String,
    pub title: String,
    pub file_name: String,
    pub course_id: Option<String>,
    /// The course is still here (not in the Trash).
    pub course_present: bool,
    pub replaced_course_id: Option<String>,
    pub imported_at: String,
}

pub fn history(conn: &Connection) -> AppResult<Vec<ImportRecord>> {
    let rows = conn
        .prepare(
            "SELECT p.id, p.title, p.file_name, p.course_id,
                    EXISTS (SELECT 1 FROM courses c WHERE c.id = p.course_id AND c.deleted_at IS NULL),
                    p.replaced_course_id, p.imported_at
               FROM package_imports p ORDER BY p.imported_at DESC LIMIT 200",
        )?
        .query_map([], |r| {
            Ok(ImportRecord {
                id: r.get(0)?,
                title: r.get(1)?,
                file_name: r.get(2)?,
                course_id: r.get(3)?,
                course_present: r.get(4)?,
                replaced_course_id: r.get(5)?,
                imported_at: r.get(6)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}
