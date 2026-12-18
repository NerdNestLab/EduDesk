//! Documents and presentations (Milestone 10, ADR 0010).
//!
//! A document is a slide deck or a printable (handout, worksheet, other printable). Slides use
//! fixed layouts with named slots (`src/core/documents/layouts.json`, shared with the window),
//! so the editor stays simple and the PowerPoint file keeps real placeholders. Printables are
//! the export blocks lessons already print with. Everything is read on demand and written
//! straight to the database; images live in the content-addressed file store (Milestone 3).

pub mod commands;
pub mod fit;
pub mod pdf;
pub mod pptx_read;
pub mod pptx_write;
pub mod samples;
#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::Path;
use std::sync::OnceLock;

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::db::now;
use crate::error::{AppError, AppResult, invalid};
use crate::export::{Block, Paper, Run};

// ───────────────────────────── layouts and themes ─────────────────────────────

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlotDef {
    pub name: String,
    /// "text" or "image".
    pub kind: String,
    /// PowerPoint placeholder type: ctrTitle, subTitle, title, body, pic.
    pub ph: String,
    pub idx: u32,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    /// Font size (pt) for list levels 0–4.
    pub sizes: [f32; 5],
    /// t, ctr or b.
    pub anchor: String,
    /// l, ctr or r.
    pub align: String,
    #[serde(default)]
    pub bold: bool,
    #[serde(default)]
    pub italic: bool,
    /// The list style a new or imported slot starts with.
    pub list: ListStyle,
    /// title, body, head or image: how content moves when the layout changes.
    pub role: String,
    #[serde(default)]
    pub muted: bool,
    #[serde(default)]
    pub accent: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutDef {
    pub id: String,
    pub name: String,
    pub ppt_type: String,
    pub slots: Vec<SlotDef>,
}

impl LayoutDef {
    pub fn slot(&self, name: &str) -> Option<&SlotDef> {
        self.slots.iter().find(|s| s.name == name)
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Theme {
    pub id: String,
    pub name: String,
    pub dark: bool,
    pub background: String,
    pub text: String,
    pub heading: String,
    pub accent: String,
    pub muted: String,
    pub heading_font: String,
    pub body_font: String,
}

#[derive(Deserialize)]
struct LayoutFile {
    layouts: Vec<LayoutDef>,
}
#[derive(Deserialize)]
struct ThemeFile {
    themes: Vec<Theme>,
}

pub fn layouts() -> &'static [LayoutDef] {
    static L: OnceLock<Vec<LayoutDef>> = OnceLock::new();
    L.get_or_init(|| {
        serde_json::from_str::<LayoutFile>(include_str!("../../../src/core/documents/layouts.json"))
            .expect("layouts.json is valid")
            .layouts
    })
}

pub fn layout(id: &str) -> Option<&'static LayoutDef> {
    layouts().iter().find(|l| l.id == id)
}

pub fn themes() -> &'static [Theme] {
    static T: OnceLock<Vec<Theme>> = OnceLock::new();
    T.get_or_init(|| {
        serde_json::from_str::<ThemeFile>(include_str!("../../../src/core/documents/themes.json"))
            .expect("themes.json is valid")
            .themes
    })
}

/// The theme with this id, or the first one (an unknown id from a newer version still renders).
pub fn theme(id: &str) -> &'static Theme {
    themes().iter().find(|t| t.id == id).unwrap_or(&themes()[0])
}

// ───────────────────────────── slides ─────────────────────────────

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ListStyle {
    Bullet,
    Number,
    #[default]
    None,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Para {
    #[serde(default)]
    pub level: u8,
    #[serde(default)]
    pub runs: Vec<Run>,
}

impl Para {
    pub fn text(&self) -> String {
        self.runs.iter().map(|r| r.text.as_str()).collect()
    }
    pub fn plain(level: u8, text: &str) -> Self {
        Para {
            level,
            runs: vec![Run {
                text: text.into(),
                ..Default::default()
            }],
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Fit {
    #[default]
    Contain,
    Cover,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Slot {
    Text {
        #[serde(default)]
        list: ListStyle,
        #[serde(default)]
        paras: Vec<Para>,
    },
    #[serde(rename_all = "camelCase")]
    Image {
        sha256: String,
        ext: String,
        w: u32,
        h: u32,
        #[serde(default)]
        alt: String,
        #[serde(default)]
        fit: Fit,
    },
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Slide {
    #[serde(default)]
    pub id: String,
    pub layout: String,
    #[serde(default)]
    pub slots: BTreeMap<String, Slot>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub hidden: bool,
}

impl Slide {
    /// The paragraphs of a text slot (empty if absent or an image).
    pub fn paras(&self, slot: &str) -> &[Para] {
        match self.slots.get(slot) {
            Some(Slot::Text { paras, .. }) => paras,
            _ => &[],
        }
    }
    pub fn title(&self) -> String {
        let l = layout(&self.layout);
        let name = l
            .and_then(|l| l.slots.iter().find(|s| s.role == "title"))
            .map_or("title", |s| s.name.as_str());
        self.paras(name)
            .iter()
            .map(Para::text)
            .collect::<Vec<_>>()
            .join(" ")
    }
}

/// A deck as the exports see it.
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Deck {
    pub title: String,
    pub theme_id: String,
    pub slides: Vec<Slide>,
}

impl Deck {
    /// Every piece of text, for hiding student names before an export.
    pub fn texts_mut(&mut self) -> Vec<&mut String> {
        let mut out: Vec<&mut String> = vec![&mut self.title];
        for s in &mut self.slides {
            out.push(&mut s.notes);
            for slot in s.slots.values_mut() {
                match slot {
                    Slot::Text { paras, .. } => {
                        for p in paras {
                            out.extend(p.runs.iter_mut().map(|r| &mut r.text));
                        }
                    }
                    Slot::Image { alt, .. } => out.push(alt),
                }
            }
        }
        out
    }
    pub fn image_shas(&self) -> BTreeSet<String> {
        self.slides.iter().flat_map(slide_images).collect()
    }
}

fn slide_images(s: &Slide) -> Vec<String> {
    s.slots
        .values()
        .filter_map(|slot| match slot {
            Slot::Image { sha256, .. } => Some(sha256.clone()),
            _ => None,
        })
        .collect()
}

// ───────────────────────────── documents ─────────────────────────────

pub const KINDS: &[&str] = &["presentation", "handout", "worksheet", "printable"];
pub const SOURCES: &[&str] = &["manual", "lesson", "import", "sample", "deck"];
pub const MAX_SLIDES: usize = 500;
const MAX_PARAS: usize = 200;
const MAX_SLOT_CHARS: usize = 20_000;
const MAX_NOTES_CHARS: usize = 50_000;
const MAX_BLOCKS: usize = 2_000;
const KEEP_AUTOMATIC_VERSIONS: i64 = 20;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentMeta {
    pub id: String,
    pub course_id: Option<String>,
    pub lesson_id: Option<String>,
    pub kind: String,
    pub title: String,
    pub theme_id: String,
    pub paper: Paper,
    pub source: String,
    pub source_name: String,
    /// The imported original is kept and can be opened.
    pub has_original: bool,
    pub source_hash: String,
    pub slide_count: i64,
    pub revision: i64,
    pub is_sample: bool,
    pub created_at: String,
    pub updated_at: String,
    /// The first slide, for the list's thumbnail (decks only).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_slide: Option<Slide>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentFull {
    pub meta: DocumentMeta,
    pub slides: Vec<Slide>,
    pub body: Vec<Block>,
    /// The stored file extension of each picture the slides use (sha256 → ext), to show them.
    pub media: BTreeMap<String, String>,
}

impl DocumentFull {
    pub fn deck(&self) -> Deck {
        Deck {
            title: self.meta.title.clone(),
            theme_id: self.meta.theme_id.clone(),
            slides: self.slides.clone(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewDocument {
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub course_id: Option<String>,
    #[serde(default)]
    pub lesson_id: Option<String>,
    #[serde(default)]
    pub theme_id: Option<String>,
    #[serde(default)]
    pub paper: Paper,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub source_hash: String,
    #[serde(default)]
    pub is_sample: bool,
    #[serde(default)]
    pub slides: Vec<Slide>,
    #[serde(default)]
    pub body: Vec<Block>,
}

/// A save from the editor. Fields left out keep their value.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    pub title: Option<String>,
    pub theme_id: Option<String>,
    pub paper: Option<Paper>,
    /// Left out: unchanged; `null`: no course.
    #[serde(default, deserialize_with = "present")]
    pub course_id: Option<Option<String>>,
    /// The whole slide list, in order. Unchanged slides are not rewritten.
    pub slides: Option<Vec<Slide>>,
    pub body: Option<Vec<Block>>,
}

/// A field that is there, even as `null` (`Some(None)`), as opposed to left out (`None`).
fn present<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    T::deserialize(d).map(Some)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub revision: i64,
    pub updated_at: String,
    /// Ids given to slides that arrived without one, in order.
    pub slide_ids: Vec<String>,
}

const META_COLS: &str = "d.id, d.course_id, d.lesson_id, d.kind, d.title, d.theme_id, d.paper,
    d.source, d.source_name, d.source_sha256 IS NOT NULL, d.source_hash, d.slide_count, d.revision,
    d.is_sample, d.created_at, d.updated_at";

fn parse_paper(s: &str) -> Paper {
    if s == "us-letter" {
        Paper::UsLetter
    } else {
        Paper::A4
    }
}

fn paper_str(p: Paper) -> &'static str {
    match p {
        Paper::A4 => "a4",
        Paper::UsLetter => "us-letter",
    }
}

fn row_meta(r: &rusqlite::Row) -> rusqlite::Result<DocumentMeta> {
    Ok(DocumentMeta {
        id: r.get(0)?,
        course_id: r.get(1)?,
        lesson_id: r.get(2)?,
        kind: r.get(3)?,
        title: r.get(4)?,
        theme_id: r.get(5)?,
        paper: parse_paper(&r.get::<_, String>(6)?),
        source: r.get(7)?,
        source_name: r.get(8)?,
        has_original: r.get(9)?,
        source_hash: r.get(10)?,
        slide_count: r.get(11)?,
        revision: r.get(12)?,
        is_sample: r.get(13)?,
        created_at: r.get(14)?,
        updated_at: r.get(15)?,
        first_slide: None,
    })
}

fn not_found() -> AppError {
    AppError::NotFound("that document no longer exists".into())
}

/// Live documents, newest first, with each deck's first slide for the thumbnail. Documents of
/// courses in the Trash are left out.
pub fn list(conn: &Connection) -> AppResult<Vec<DocumentMeta>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT {META_COLS},
           (SELECT json_object('id', s.id, 'layout', s.layout, 'slots', json(s.content_json),
                               'notes', '', 'hidden', json(CASE s.hidden WHEN 1 THEN 'true' ELSE 'false' END))
              FROM slides s WHERE s.document_id = d.id ORDER BY s.position LIMIT 1)
         FROM documents d LEFT JOIN courses c ON c.id = d.course_id
         WHERE d.deleted_at IS NULL AND (d.course_id IS NULL OR c.deleted_at IS NULL)
         ORDER BY d.updated_at DESC, d.id"
    ))?;
    let rows = stmt.query_map([], |r| {
        let mut m = row_meta(r)?;
        let first: Option<String> = r.get(16)?;
        m.first_slide = first.and_then(|j| serde_json::from_str(&j).ok());
        Ok(m)
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<DocumentFull> {
    let (meta, body): (DocumentMeta, String) = conn
        .query_row(
            &format!(
                "SELECT {META_COLS}, d.body_json FROM documents d WHERE d.id = ?1 AND d.deleted_at IS NULL"
            ),
            [id],
            |r| Ok((row_meta(r)?, r.get(16)?)),
        )
        .optional()?
        .ok_or_else(not_found)?;
    let slides = load_slides(conn, id)?;
    let body: Vec<Block> = serde_json::from_str(&body).unwrap_or_default();
    let mut media = BTreeMap::new();
    for sha in slides.iter().flat_map(slide_images) {
        if let Some(ext) = stored_ext(conn, &sha)? {
            media.insert(sha, ext);
        }
    }
    Ok(DocumentFull {
        meta,
        slides,
        body,
        media,
    })
}

fn stored_ext(conn: &Connection, sha: &str) -> AppResult<Option<String>> {
    Ok(conn
        .query_row("SELECT ext FROM file_blobs WHERE sha256 = ?1", [sha], |r| {
            r.get(0)
        })
        .optional()?)
}

fn load_slides(conn: &Connection, doc: &str) -> AppResult<Vec<Slide>> {
    let mut stmt = conn.prepare(
        "SELECT id, layout, content_json, notes, hidden FROM slides
         WHERE document_id = ?1 ORDER BY position, id",
    )?;
    let rows = stmt.query_map([doc], |r| {
        let content: String = r.get(2)?;
        Ok(Slide {
            id: r.get(0)?,
            layout: r.get(1)?,
            slots: serde_json::from_str(&content).unwrap_or_default(),
            notes: r.get(3)?,
            hidden: r.get(4)?,
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Strip characters that cannot appear in XML (PowerPoint refuses the file otherwise).
pub fn clean_text(s: &str) -> String {
    s.chars()
        .filter(|c| {
            matches!(c, '\t' | '\n' | '\r')
                || (!c.is_control() && *c != '\u{FFFE}' && *c != '\u{FFFF}')
        })
        .collect()
}

/// Check a slide against its layout and tidy it. `known_image` says whether an image is stored.
fn normalize_slide(mut s: Slide, n: usize, known_image: &dyn Fn(&str) -> bool) -> AppResult<Slide> {
    let where_ = format!("Slide {n}");
    let Some(def) = layout(&s.layout) else {
        return invalid(format!("{where_}: unknown layout “{}”.", s.layout));
    };
    for (name, slot) in s.slots.iter_mut() {
        let Some(sd) = def.slot(name) else {
            return invalid(format!(
                "{where_}: the {} layout has no “{name}” box.",
                def.name
            ));
        };
        match slot {
            Slot::Text { paras, .. } => {
                if sd.kind != "text" {
                    return invalid(format!("{where_}: “{name}” holds a picture, not text."));
                }
                if paras.len() > MAX_PARAS {
                    return invalid(format!("{where_}: too many lines in one box."));
                }
                let mut chars = 0;
                for p in paras.iter_mut() {
                    p.level = p.level.min(4);
                    p.runs.retain(|r| !r.text.is_empty());
                    for r in p.runs.iter_mut() {
                        r.text = clean_text(&r.text).replace(['\n', '\r'], " ");
                        chars += r.text.chars().count();
                    }
                }
                if chars > MAX_SLOT_CHARS {
                    return invalid(format!("{where_}: too much text in one box."));
                }
            }
            Slot::Image {
                sha256, ext, w, h, ..
            } => {
                if sd.kind != "image" {
                    return invalid(format!("{where_}: “{name}” holds text, not a picture."));
                }
                if !matches!(ext.as_str(), "png" | "jpg" | "gif")
                    || *w == 0
                    || *h == 0
                    || !known_image(sha256)
                {
                    return invalid(format!("{where_}: the picture is missing. Add it again."));
                }
            }
        }
    }
    // Empty text boxes are not stored.
    s.slots
        .retain(|_, slot| !matches!(slot, Slot::Text { paras, .. } if paras.iter().all(|p| p.runs.is_empty())));
    s.notes = clean_text(&s.notes);
    if s.notes.chars().count() > MAX_NOTES_CHARS {
        return invalid(format!("{where_}: the speaker notes are too long."));
    }
    Ok(s)
}

fn check_body(body: &mut [Block]) -> AppResult<()> {
    if body.len() > MAX_BLOCKS {
        return invalid("This document is too long.");
    }
    Ok(())
}

fn known_image_fn(conn: &Connection) -> impl Fn(&str) -> bool + '_ {
    move |sha: &str| {
        conn.query_row("SELECT 1 FROM file_blobs WHERE sha256 = ?1", [sha], |_| {
            Ok(())
        })
        .optional()
        .ok()
        .flatten()
        .is_some()
    }
}

fn check_refs(tx: &Connection, course_id: Option<&str>, lesson_id: Option<&str>) -> AppResult<()> {
    if let Some(c) = course_id {
        let ok: Option<i64> = tx
            .query_row(
                "SELECT 1 FROM courses WHERE id = ?1 AND deleted_at IS NULL",
                [c],
                |r| r.get(0),
            )
            .optional()?;
        if ok.is_none() {
            return invalid("That course no longer exists.");
        }
    }
    if let Some(l) = lesson_id {
        let ok: Option<i64> = tx
            .query_row(
                "SELECT 1 FROM curriculum_nodes WHERE id = ?1 AND kind = 'lesson'",
                [l],
                |r| r.get(0),
            )
            .optional()?;
        if ok.is_none() {
            return invalid("That lesson no longer exists.");
        }
    }
    Ok(())
}

fn insert_slides(tx: &Transaction, doc: &str, slides: &[Slide]) -> AppResult<()> {
    let mut stmt = tx.prepare(
        "INSERT INTO slides (id, document_id, position, layout, content_json, notes, hidden)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?;
    for (i, s) in slides.iter().enumerate() {
        stmt.execute(params![
            s.id,
            doc,
            i as i64,
            s.layout,
            serde_json::to_string(&s.slots)?,
            s.notes,
            s.hidden
        ])?;
    }
    Ok(())
}

/// Give slides without an id (or with a repeated one) a new id; returns the slides.
fn assign_ids(slides: Vec<Slide>, fresh: &mut Vec<String>) -> Vec<Slide> {
    let mut seen = BTreeSet::new();
    slides
        .into_iter()
        .map(|mut s| {
            if s.id.trim().is_empty() || !seen.insert(s.id.clone()) {
                s.id = crate::ai::new_id("sld");
                seen.insert(s.id.clone());
                fresh.push(s.id.clone());
            }
            s
        })
        .collect()
}

fn prepare_slides(
    conn: &Connection,
    slides: Vec<Slide>,
    fresh: &mut Vec<String>,
) -> AppResult<Vec<Slide>> {
    if slides.len() > MAX_SLIDES {
        return invalid(format!(
            "A presentation can have at most {MAX_SLIDES} slides."
        ));
    }
    let known = known_image_fn(conn);
    assign_ids(slides, fresh)
        .into_iter()
        .enumerate()
        .map(|(i, s)| normalize_slide(s, i + 1, &known))
        .collect()
}

pub fn create(conn: &mut Connection, new: NewDocument) -> AppResult<DocumentFull> {
    let id = crate::ai::new_id("doc");
    create_with_id(conn, &id, new, None, "")?;
    get(conn, &id)
}

/// Insert a document. `original` = (sha256 of a stored file, its name) for imports.
pub(crate) fn create_with_id(
    conn: &mut Connection,
    id: &str,
    mut new: NewDocument,
    original: Option<&str>,
    source_name: &str,
) -> AppResult<()> {
    if !KINDS.contains(&new.kind.as_str()) {
        return invalid("Unknown kind of document.");
    }
    let title = clean_text(new.title.trim());
    if title.is_empty() {
        return invalid("A document needs a title.");
    }
    let source = new.source.clone().unwrap_or_else(|| "manual".into());
    if !SOURCES.contains(&source.as_str()) {
        return invalid("Unknown document source.");
    }
    let theme_id = new.theme_id.clone().unwrap_or_else(|| "clean".into());
    if !themes().iter().any(|t| t.id == theme_id) {
        return invalid("Unknown theme.");
    }
    if new.kind != "presentation" {
        new.slides.clear();
    }
    check_body(&mut new.body)?;
    let mut fresh = Vec::new();
    let slides = prepare_slides(conn, std::mem::take(&mut new.slides), &mut fresh)?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    check_refs(&tx, new.course_id.as_deref(), new.lesson_id.as_deref())?;
    let ts = now();
    tx.execute(
        "INSERT INTO documents (id, course_id, lesson_id, kind, title, theme_id, paper, body_json,
            source, source_name, source_sha256, source_hash, slide_count, revision, is_sample,
            created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 1, ?14, ?15, ?15)",
        params![
            id,
            new.course_id,
            new.lesson_id,
            new.kind,
            title,
            theme_id,
            paper_str(new.paper),
            serde_json::to_string(&new.body)?,
            source,
            source_name,
            original,
            new.source_hash,
            slides.len() as i64,
            new.is_sample,
            ts
        ],
    )?;
    insert_slides(&tx, id, &slides)?;
    refresh_media(&tx, id)?;
    tx.commit()?;
    Ok(())
}

/// Save the editor's changes. Refused if someone else saved since `base_revision`.
pub fn save(
    conn: &mut Connection,
    id: &str,
    base_revision: i64,
    changes: Changes,
) -> AppResult<Saved> {
    let (revision, kind): (i64, String) = conn
        .query_row(
            "SELECT revision, kind FROM documents WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or_else(not_found)?;
    if revision != base_revision {
        return Err(AppError::Conflict(
            "This document was changed elsewhere. It has been reloaded.".into(),
        ));
    }
    let mut fresh = Vec::new();
    let slides = match changes.slides {
        Some(s) if kind == "presentation" => Some(prepare_slides(conn, s, &mut fresh)?),
        Some(_) => return invalid("Only presentations have slides."),
        None => None,
    };
    let mut body = changes.body;
    if let Some(b) = body.as_mut() {
        check_body(b)?;
    }
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if let Some(t) = &changes.title {
        let t = clean_text(t.trim());
        if t.is_empty() {
            return invalid("A document needs a title.");
        }
        tx.execute(
            "UPDATE documents SET title = ?2 WHERE id = ?1",
            params![id, t],
        )?;
    }
    if let Some(t) = &changes.theme_id {
        if !themes().iter().any(|x| &x.id == t) {
            return invalid("Unknown theme.");
        }
        tx.execute(
            "UPDATE documents SET theme_id = ?2 WHERE id = ?1",
            params![id, t],
        )?;
    }
    if let Some(p) = changes.paper {
        tx.execute(
            "UPDATE documents SET paper = ?2 WHERE id = ?1",
            params![id, paper_str(p)],
        )?;
    }
    if let Some(c) = &changes.course_id {
        check_refs(&tx, c.as_deref(), None)?;
        tx.execute(
            "UPDATE documents SET course_id = ?2 WHERE id = ?1",
            params![id, c],
        )?;
    }
    if let Some(b) = &body {
        tx.execute(
            "UPDATE documents SET body_json = ?2 WHERE id = ?1",
            params![id, serde_json::to_string(b)?],
        )?;
    }
    if let Some(slides) = &slides {
        write_slides(&tx, id, slides)?;
        refresh_media(&tx, id)?;
    }
    let ts = now();
    let revision = revision + 1;
    tx.execute(
        "UPDATE documents SET revision = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, revision, ts],
    )?;
    tx.commit()?;
    Ok(Saved {
        revision,
        updated_at: ts,
        slide_ids: fresh,
    })
}

/// Make the stored slides equal `slides`, rewriting only rows that changed.
fn write_slides(tx: &Transaction, doc: &str, slides: &[Slide]) -> AppResult<()> {
    let mut stored: HashMap<String, (i64, String, String, String, bool)> = HashMap::new();
    {
        let mut stmt = tx.prepare(
            "SELECT id, position, layout, content_json, notes, hidden FROM slides WHERE document_id = ?1",
        )?;
        for row in stmt.query_map([doc], |r| {
            Ok((
                r.get::<_, String>(0)?,
                (r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?),
            ))
        })? {
            let (id, v) = row?;
            stored.insert(id, v);
        }
    }
    let keep: BTreeSet<&str> = slides.iter().map(|s| s.id.as_str()).collect();
    for id in stored.keys() {
        if !keep.contains(id.as_str()) {
            tx.execute("DELETE FROM slides WHERE id = ?1", [id])?;
        }
    }
    let ts = now();
    for (i, s) in slides.iter().enumerate() {
        let content = serde_json::to_string(&s.slots)?;
        match stored.get(&s.id) {
            Some((pos, layout, c, notes, hidden))
                if *pos == i as i64
                    && *layout == s.layout
                    && *c == content
                    && *notes == s.notes
                    && *hidden == s.hidden => {}
            Some(_) => {
                tx.execute(
                    "UPDATE slides SET position = ?2, layout = ?3, content_json = ?4, notes = ?5,
                        hidden = ?6, updated_at = ?7 WHERE id = ?1 AND document_id = ?8",
                    params![
                        s.id, i as i64, s.layout, content, s.notes, s.hidden, ts, doc
                    ],
                )?;
            }
            None => {
                // An id used by another document's slide (copied between decks) gets a fresh row id.
                let taken: Option<i64> = tx
                    .query_row("SELECT 1 FROM slides WHERE id = ?1", [&s.id], |r| r.get(0))
                    .optional()?;
                if taken.is_some() {
                    return invalid("Two slides have the same id. Reload the document.");
                }
                tx.execute(
                    "INSERT INTO slides (id, document_id, position, layout, content_json, notes, hidden)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![s.id, doc, i as i64, s.layout, content, s.notes, s.hidden],
                )?;
            }
        }
    }
    tx.execute(
        "UPDATE documents SET slide_count = ?2 WHERE id = ?1",
        params![doc, slides.len() as i64],
    )?;
    Ok(())
}

/// Recompute which stored images the document uses (its slides and its saved versions).
fn refresh_media(tx: &Connection, doc: &str) -> AppResult<()> {
    let mut shas: BTreeSet<String> = BTreeSet::new();
    {
        let mut stmt = tx.prepare("SELECT content_json FROM slides WHERE document_id = ?1")?;
        for c in stmt.query_map([doc], |r| r.get::<_, String>(0))? {
            let slots: BTreeMap<String, Slot> = serde_json::from_str(&c?).unwrap_or_default();
            for s in slots.values() {
                if let Slot::Image { sha256, .. } = s {
                    shas.insert(sha256.clone());
                }
            }
        }
        let mut stmt =
            tx.prepare("SELECT snapshot_json FROM document_versions WHERE document_id = ?1")?;
        for j in stmt.query_map([doc], |r| r.get::<_, String>(0))? {
            if let Ok(snap) = serde_json::from_str::<Snapshot>(&j?) {
                for s in &snap.slides {
                    shas.extend(slide_images(s));
                }
            }
        }
    }
    tx.execute("DELETE FROM document_media WHERE document_id = ?1", [doc])?;
    for sha in shas {
        tx.execute(
            "INSERT OR IGNORE INTO document_media (document_id, sha256)
             SELECT ?1, sha256 FROM file_blobs WHERE sha256 = ?2",
            params![doc, sha],
        )?;
    }
    Ok(())
}

/// A copy with new slide ids, titled "… (copy)".
pub fn duplicate(conn: &mut Connection, id: &str) -> AppResult<DocumentFull> {
    let d = get(conn, id)?;
    let new = NewDocument {
        kind: d.meta.kind.clone(),
        title: format!("{} (copy)", d.meta.title),
        course_id: d.meta.course_id.clone(),
        lesson_id: d.meta.lesson_id.clone(),
        theme_id: Some(d.meta.theme_id.clone()),
        paper: d.meta.paper,
        source: Some("manual".into()),
        source_hash: d.meta.source_hash.clone(),
        is_sample: d.meta.is_sample,
        slides: d
            .slides
            .into_iter()
            .map(|s| Slide {
                id: String::new(),
                ..s
            })
            .collect(),
        body: d.body,
    };
    create(conn, new)
}

// ───────────────────────────── versions ─────────────────────────────

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    title: String,
    theme_id: String,
    #[serde(default)]
    slides: Vec<Slide>,
    #[serde(default)]
    body: Vec<Block>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionInfo {
    pub id: String,
    pub label: String,
    pub reason: String,
    pub created_at: String,
    pub slide_count: i64,
}

pub fn versions(conn: &Connection, doc: &str) -> AppResult<Vec<VersionInfo>> {
    let mut stmt = conn.prepare(
        "SELECT id, label, reason, created_at, json_array_length(snapshot_json, '$.slides')
         FROM document_versions WHERE document_id = ?1 ORDER BY created_at DESC, id DESC",
    )?;
    let rows = stmt.query_map([doc], |r| {
        Ok(VersionInfo {
            id: r.get(0)?,
            label: r.get(1)?,
            reason: r.get(2)?,
            created_at: r.get(3)?,
            slide_count: r.get::<_, Option<i64>>(4)?.unwrap_or(0),
        })
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

fn snapshot(tx: &Connection, doc: &str, label: &str, reason: &str) -> AppResult<String> {
    let (title, theme_id, body): (String, String, String) = tx
        .query_row(
            "SELECT title, theme_id, body_json FROM documents WHERE id = ?1",
            [doc],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?
        .ok_or_else(not_found)?;
    let snap = Snapshot {
        title,
        theme_id,
        slides: load_slides(tx, doc)?,
        body: serde_json::from_str(&body).unwrap_or_default(),
    };
    let vid = crate::ai::new_id("ver");
    tx.execute(
        "INSERT INTO document_versions (id, document_id, label, reason, snapshot_json, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            vid,
            doc,
            label,
            reason,
            serde_json::to_string(&snap)?,
            now()
        ],
    )?;
    // Keep the newest automatic snapshots only.
    tx.execute(
        "DELETE FROM document_versions WHERE document_id = ?1 AND reason <> 'manual' AND id NOT IN (
           SELECT id FROM document_versions WHERE document_id = ?1 AND reason <> 'manual'
           ORDER BY created_at DESC, id DESC LIMIT ?2)",
        params![doc, KEEP_AUTOMATIC_VERSIONS],
    )?;
    Ok(vid)
}

pub fn save_version(conn: &mut Connection, doc: &str, label: &str) -> AppResult<VersionInfo> {
    let label = clean_text(label.trim());
    let label = if label.is_empty() {
        "Saved version".to_string()
    } else {
        label.chars().take(120).collect()
    };
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let vid = snapshot(&tx, doc, &label, "manual")?;
    tx.commit()?;
    versions(conn, doc)?
        .into_iter()
        .find(|v| v.id == vid)
        .ok_or_else(not_found)
}

/// Put a saved version back. The current state is saved as a version first.
pub fn restore_version(conn: &mut Connection, doc: &str, version: &str) -> AppResult<DocumentFull> {
    let json: String = conn
        .query_row(
            "SELECT snapshot_json FROM document_versions WHERE id = ?1 AND document_id = ?2",
            params![version, doc],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound("that version no longer exists".into()))?;
    let snap: Snapshot = serde_json::from_str(&json)?;
    let mut fresh = Vec::new();
    let slides = prepare_slides(conn, snap.slides, &mut fresh)?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    snapshot(&tx, doc, "Before restoring a version", "before_restore")?;
    let theme_id = if themes().iter().any(|t| t.id == snap.theme_id) {
        snap.theme_id
    } else {
        "clean".into()
    };
    tx.execute(
        "UPDATE documents SET title = ?2, theme_id = ?3, body_json = ?4, revision = revision + 1,
            updated_at = ?5 WHERE id = ?1",
        params![
            doc,
            snap.title,
            theme_id,
            serde_json::to_string(&snap.body)?,
            now()
        ],
    )?;
    tx.execute("DELETE FROM slides WHERE document_id = ?1", [doc])?;
    // Slides keep their ids unless another document uses them now.
    let slides: Vec<Slide> = slides
        .into_iter()
        .map(|mut s| {
            let taken = tx
                .query_row("SELECT 1 FROM slides WHERE id = ?1", [&s.id], |_| Ok(()))
                .optional()
                .ok()
                .flatten()
                .is_some();
            if taken {
                s.id = crate::ai::new_id("sld");
            }
            s
        })
        .collect();
    insert_slides(&tx, doc, &slides)?;
    tx.execute(
        "UPDATE documents SET slide_count = ?2 WHERE id = ?1",
        params![doc, slides.len() as i64],
    )?;
    refresh_media(&tx, doc)?;
    tx.commit()?;
    get(conn, doc)
}

pub fn delete_version(conn: &mut Connection, doc: &str, version: &str) -> AppResult<()> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let n = tx.execute(
        "DELETE FROM document_versions WHERE id = ?1 AND document_id = ?2",
        params![version, doc],
    )?;
    if n == 0 {
        return Err(AppError::NotFound("that version no longer exists".into()));
    }
    refresh_media(&tx, doc)?;
    tx.commit()?;
    Ok(())
}

// ───────────────────────────── images ─────────────────────────────

pub const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredImage {
    pub sha256: String,
    /// The picture's kind: png, jpg or gif.
    pub ext: String,
    /// The extension of its file in the store (to show it).
    pub stored_ext: String,
    pub w: u32,
    pub h: u32,
}

/// The kind and pixel size of a PNG, JPEG or GIF, read from its header. `None` for anything else.
pub fn image_info(b: &[u8]) -> Option<(&'static str, u32, u32)> {
    if b.len() >= 24 && b.starts_with(b"\x89PNG\r\n\x1a\n") && &b[12..16] == b"IHDR" {
        let w = u32::from_be_bytes([b[16], b[17], b[18], b[19]]);
        let h = u32::from_be_bytes([b[20], b[21], b[22], b[23]]);
        return (w > 0 && h > 0).then_some(("png", w, h));
    }
    if b.len() >= 10 && (b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a")) {
        let w = u16::from_le_bytes([b[6], b[7]]) as u32;
        let h = u16::from_le_bytes([b[8], b[9]]) as u32;
        return (w > 0 && h > 0).then_some(("gif", w, h));
    }
    if b.len() >= 4 && b[0] == 0xFF && b[1] == 0xD8 {
        let mut i = 2;
        while i + 9 < b.len() {
            if b[i] != 0xFF {
                i += 1;
                continue;
            }
            let marker = b[i + 1];
            if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) || marker == 0xFF
            {
                i += if marker == 0xFF { 1 } else { 2 };
                continue;
            }
            let len = u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize;
            // Start-of-frame markers (not DHT C4, JPG C8, DAC CC) carry the size.
            if (0xC0..=0xCF).contains(&marker) && !matches!(marker, 0xC4 | 0xC8 | 0xCC) {
                let h = u16::from_be_bytes([b[i + 5], b[i + 6]]) as u32;
                let w = u16::from_be_bytes([b[i + 7], b[i + 8]]) as u32;
                return (w > 0 && h > 0).then_some(("jpg", w, h));
            }
            if len < 2 {
                return None;
            }
            i += 2 + len;
        }
    }
    None
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Put bytes into the file store (once) and record them. Returns (sha256, stored extension).
pub(crate) fn store_bytes(
    conn: &Connection,
    data_dir: &Path,
    bytes: &[u8],
    ext: &str,
    mime: &str,
) -> AppResult<(String, String)> {
    let sha = sha256_hex(bytes);
    // A file already stored keeps the extension it was stored under (its path depends on it).
    let ext: String = conn
        .query_row(
            "SELECT ext FROM file_blobs WHERE sha256 = ?1",
            [&sha],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_else(|| ext.to_string());
    let path = crate::library::blob_path(&crate::library::files_dir(data_dir), &sha, &ext);
    if !path.exists() {
        std::fs::create_dir_all(path.parent().expect("blob parent"))?;
        let tmp = path.with_extension(format!("{ext}.part"));
        std::fs::write(&tmp, bytes)?;
        std::fs::rename(&tmp, &path)?;
    }
    conn.execute(
        "INSERT INTO file_blobs (sha256, size_bytes, ext, mime, text_status) VALUES (?1, ?2, ?3, ?4, 'none')
         ON CONFLICT(sha256) DO NOTHING",
        params![sha, bytes.len() as i64, ext, mime],
    )?;
    Ok((sha, ext))
}

/// Store a picture for a slide (PNG, JPEG or GIF).
pub fn add_image(conn: &Connection, data_dir: &Path, bytes: &[u8]) -> AppResult<StoredImage> {
    if bytes.len() > MAX_IMAGE_BYTES {
        return invalid("Pictures can be at most 20 MB.");
    }
    let Some((kind, w, h)) = image_info(bytes) else {
        return invalid("Use a PNG, JPEG or GIF picture.");
    };
    let mime = match kind {
        "png" => "image/png",
        "gif" => "image/gif",
        _ => "image/jpeg",
    };
    let (sha256, stored_ext) = store_bytes(conn, data_dir, bytes, kind, mime)?;
    Ok(StoredImage {
        sha256,
        ext: kind.into(),
        stored_ext,
        w,
        h,
    })
}

/// The bytes of stored pictures, by sha256 (missing ones are left out).
pub fn read_images(
    conn: &Connection,
    data_dir: &Path,
    shas: &BTreeSet<String>,
) -> AppResult<HashMap<String, Vec<u8>>> {
    let dir = crate::library::files_dir(data_dir);
    let mut out = HashMap::new();
    for sha in shas {
        let ext: Option<String> = conn
            .query_row("SELECT ext FROM file_blobs WHERE sha256 = ?1", [sha], |r| {
                r.get(0)
            })
            .optional()?;
        if let Some(ext) = ext
            && let Ok(bytes) = std::fs::read(crate::library::blob_path(&dir, sha, &ext))
        {
            out.insert(sha.clone(), bytes);
        }
    }
    Ok(out)
}

/// The stored original of an imported file: (path, name).
pub fn original_file(
    conn: &Connection,
    data_dir: &Path,
    id: &str,
) -> AppResult<(std::path::PathBuf, String)> {
    let row: Option<(Option<String>, String, String)> = conn
        .query_row(
            "SELECT d.source_sha256, b.ext, d.source_name FROM documents d
             LEFT JOIN file_blobs b ON b.sha256 = d.source_sha256 WHERE d.id = ?1",
            [id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    r.get(2)?,
                ))
            },
        )
        .optional()?;
    let Some((Some(sha), ext, name)) = row else {
        return Err(AppError::NotFound(
            "this document has no original file".into(),
        ));
    };
    let path = crate::library::blob_path(&crate::library::files_dir(data_dir), &sha, &ext);
    if !path.exists() {
        return Err(AppError::NotFound("the stored original is missing".into()));
    }
    Ok((path, name))
}
