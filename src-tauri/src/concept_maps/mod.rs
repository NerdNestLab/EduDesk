//! Milestone 12: the Concept Map Builder (`0014_differentiation_maps.sql`, ADR 0012).
//!
//! A map is concepts (nodes with a position) and links between them (edges, each with a linking
//! phrase such as "is made of"). The editor runs in the window; a save replaces the map's nodes
//! and edges in one transaction and must name the revision it was based on. Node and edge ids
//! come from the window (random), so its Undo history stays valid after a save. A map may belong
//! to a course and to one unit, chapter or lesson of it; a node may link to a course outcome and
//! to library resources.

pub mod commands;
mod samples;
#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};

use crate::db::now;
use crate::error::{AppError, AppResult, invalid};

pub const KINDS: [&str; 4] = ["concept", "example", "question", "note"];
const MAX_NODES: usize = 500;
const MAX_EDGES: usize = 2_000;
const MAX_LABEL: usize = 200;
const MAX_TEXT: usize = 4_000;
const MAX_REFS: usize = 20;
const MAX_COORD: f64 = 100_000.0;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapMeta {
    pub id: String,
    pub course_id: Option<String>,
    pub curriculum_node_id: Option<String>,
    pub title: String,
    pub description: String,
    pub revision: i64,
    pub is_sample: bool,
    pub node_count: i64,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Node {
    pub id: String,
    pub label: String,
    pub description: String,
    pub kind: String,
    /// `#RRGGBB`, or empty for the kind's colour.
    pub color: String,
    pub x: f64,
    pub y: f64,
    pub outcome_id: Option<String>,
    pub resource_ids: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Edge {
    pub id: String,
    pub from_id: String,
    pub to_id: String,
    /// The linking phrase ("is made of", "leads to").
    pub label: String,
    pub directed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapFull {
    #[serde(flatten)]
    pub meta: MapMeta,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct MapInput {
    pub title: String,
    pub description: String,
    pub course_id: Option<String>,
    pub curriculum_node_id: Option<String>,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
}

fn too_long(what: &str, s: &str, max: usize) -> AppResult<()> {
    if s.chars().count() > max {
        return invalid(format!("{what} is too long (at most {max} characters)"));
    }
    Ok(())
}

fn is_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn is_color(s: &str) -> bool {
    s.is_empty()
        || (s.len() == 7 && s.starts_with('#') && s[1..].chars().all(|c| c.is_ascii_hexdigit()))
}

/// Validate and tidy a map: trimmed text, links to missing outcomes dropped, the course and
/// curriculum item checked, every edge between two of the map's own nodes.
fn check_input(conn: &Connection, m: &mut MapInput) -> AppResult<()> {
    m.title = m.title.trim().to_string();
    if m.title.is_empty() {
        return invalid("a concept map needs a title");
    }
    too_long("The title", &m.title, MAX_LABEL)?;
    m.description = m.description.trim().to_string();
    too_long("The description", &m.description, MAX_TEXT)?;
    if let Some(c) = &m.course_id {
        let ok: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM courses WHERE id = ?1 AND deleted_at IS NULL)",
            [c],
            |r| r.get(0),
        )?;
        if !ok {
            return Err(AppError::NotFound(format!("course {c}")));
        }
    }
    if let Some(n) = &m.curriculum_node_id {
        let course: Option<String> = conn
            .query_row(
                "SELECT course_id FROM curriculum_nodes WHERE id = ?1 AND deleted_at IS NULL",
                [n],
                |r| r.get(0),
            )
            .optional()?;
        match course {
            None => return Err(AppError::NotFound(format!("curriculum item {n}"))),
            Some(c) if m.course_id.as_deref() != Some(c.as_str()) => {
                return invalid("the unit, chapter or lesson belongs to another course");
            }
            _ => {}
        }
    }
    if m.nodes.len() > MAX_NODES {
        return invalid(format!("a map holds at most {MAX_NODES} concepts"));
    }
    if m.edges.len() > MAX_EDGES {
        return invalid(format!("a map holds at most {MAX_EDGES} links"));
    }
    let outcomes: HashSet<String> = match &m.course_id {
        Some(c) => conn
            .prepare("SELECT id FROM outcomes WHERE course_id = ?1")?
            .query_map([c], |r| r.get(0))?
            .collect::<Result<_, _>>()?,
        None => HashSet::new(),
    };
    let mut ids = HashSet::new();
    for n in &mut m.nodes {
        if !is_id(&n.id) || !ids.insert(n.id.clone()) {
            return invalid("every concept needs its own id");
        }
        n.label = n.label.trim().to_string();
        if n.label.is_empty() {
            return invalid("every concept needs a name");
        }
        too_long("A concept name", &n.label, MAX_LABEL)?;
        n.description = n.description.trim().to_string();
        too_long("A concept description", &n.description, MAX_TEXT)?;
        if n.kind.is_empty() {
            n.kind = "concept".into();
        }
        if !KINDS.contains(&n.kind.as_str()) {
            return invalid(format!("unknown kind of concept {}", n.kind));
        }
        if !is_color(&n.color) {
            return invalid("a colour is written #RRGGBB");
        }
        if !n.x.is_finite() || !n.y.is_finite() || n.x.abs() > MAX_COORD || n.y.abs() > MAX_COORD {
            return invalid("a concept is placed too far out");
        }
        // A course outcome removed since (or of another course) is simply unlinked.
        if n.outcome_id.as_ref().is_some_and(|o| !outcomes.contains(o)) {
            n.outcome_id = None;
        }
        let mut seen = HashSet::new();
        n.resource_ids
            .retain(|r| is_id(r) && seen.insert(r.clone()));
        if n.resource_ids.len() > MAX_REFS {
            return invalid(format!("a concept lists at most {MAX_REFS} references"));
        }
    }
    let mut edge_ids = HashSet::new();
    let mut pairs = HashSet::new();
    for e in &mut m.edges {
        if !is_id(&e.id) || !edge_ids.insert(e.id.clone()) || ids.contains(&e.id) {
            return invalid("every link needs its own id");
        }
        if !ids.contains(&e.from_id) || !ids.contains(&e.to_id) {
            return invalid("a link must join two concepts of the map");
        }
        if e.from_id == e.to_id {
            return invalid("a concept cannot link to itself");
        }
        if !pairs.insert((e.from_id.clone(), e.to_id.clone())) {
            return invalid("two concepts are linked twice in the same direction");
        }
        e.label = e.label.trim().to_string();
        too_long("A linking phrase", &e.label, MAX_LABEL)?;
    }
    Ok(())
}

const META: &str = "m.id, m.course_id, m.curriculum_node_id, m.title, m.description, m.revision, m.is_sample,
                    (SELECT count(*) FROM concept_nodes n WHERE n.map_id = m.id), m.created_at, m.updated_at";

fn row_to_meta(r: &rusqlite::Row<'_>) -> rusqlite::Result<MapMeta> {
    Ok(MapMeta {
        id: r.get(0)?,
        course_id: r.get(1)?,
        curriculum_node_id: r.get(2)?,
        title: r.get(3)?,
        description: r.get(4)?,
        revision: r.get(5)?,
        is_sample: r.get(6)?,
        node_count: r.get(7)?,
        created_at: r.get(8)?,
        updated_at: r.get(9)?,
    })
}

/// Maps not in the Trash, of live courses or of none; for one course when `course_id` is given.
pub fn list(conn: &Connection, course_id: Option<&str>) -> AppResult<Vec<MapMeta>> {
    Ok(conn
        .prepare(&format!(
            "SELECT {META} FROM concept_maps m LEFT JOIN courses c ON c.id = m.course_id
             WHERE m.deleted_at IS NULL AND (m.course_id IS NULL OR c.deleted_at IS NULL)
               AND (?1 IS NULL OR m.course_id = ?1)
             ORDER BY m.updated_at DESC, m.id"
        ))?
        .query_map([course_id], row_to_meta)?
        .collect::<Result<Vec<_>, _>>()?)
}

pub fn get(conn: &Connection, id: &str) -> AppResult<MapFull> {
    let meta = conn
        .query_row(
            &format!("SELECT {META} FROM concept_maps m WHERE m.id = ?1 AND m.deleted_at IS NULL"),
            [id],
            row_to_meta,
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound(format!("concept map {id}")))?;
    let nodes = conn
        .prepare(
            "SELECT id, label, description, kind, color, x, y, outcome_id, resource_ids_json
             FROM concept_nodes WHERE map_id = ?1 ORDER BY position, id",
        )?
        .query_map([id], |r| {
            let refs: String = r.get(8)?;
            Ok(Node {
                id: r.get(0)?,
                label: r.get(1)?,
                description: r.get(2)?,
                kind: r.get(3)?,
                color: r.get(4)?,
                x: r.get(5)?,
                y: r.get(6)?,
                outcome_id: r.get(7)?,
                resource_ids: serde_json::from_str(&refs).unwrap_or_default(),
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let edges = conn
        .prepare(
            "SELECT id, from_id, to_id, label, directed FROM concept_edges WHERE map_id = ?1 ORDER BY position, id",
        )?
        .query_map([id], |r| {
            Ok(Edge {
                id: r.get(0)?,
                from_id: r.get(1)?,
                to_id: r.get(2)?,
                label: r.get(3)?,
                directed: r.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(MapFull { meta, nodes, edges })
}

/// Replace a map's nodes and edges. Ids used by another map are refused.
fn write_graph(tx: &Transaction<'_>, map_id: &str, m: &MapInput) -> AppResult<()> {
    let mut taken = tx.prepare(
        "SELECT EXISTS (SELECT 1 FROM concept_nodes WHERE id = ?1 AND map_id <> ?2)
             OR EXISTS (SELECT 1 FROM concept_edges WHERE id = ?1 AND map_id <> ?2)",
    )?;
    for id in m
        .nodes
        .iter()
        .map(|n| &n.id)
        .chain(m.edges.iter().map(|e| &e.id))
    {
        if taken.query_row(params![id, map_id], |r| r.get::<_, bool>(0))? {
            return invalid("a concept or link id is already used by another map");
        }
    }
    tx.execute("DELETE FROM concept_edges WHERE map_id = ?1", [map_id])?;
    tx.execute("DELETE FROM concept_nodes WHERE map_id = ?1", [map_id])?;
    let mut ins = tx.prepare(
        "INSERT INTO concept_nodes (id, map_id, label, description, kind, color, x, y, outcome_id, resource_ids_json, position)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
    )?;
    for (i, n) in m.nodes.iter().enumerate() {
        ins.execute(params![
            n.id,
            map_id,
            n.label,
            n.description,
            n.kind,
            n.color,
            n.x,
            n.y,
            n.outcome_id,
            serde_json::to_string(&n.resource_ids)?,
            i as i64
        ])?;
    }
    let mut ins = tx.prepare(
        "INSERT INTO concept_edges (id, map_id, from_id, to_id, label, directed, position)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?;
    for (i, e) in m.edges.iter().enumerate() {
        ins.execute(params![
            e.id, map_id, e.from_id, e.to_id, e.label, e.directed, i as i64
        ])?;
    }
    Ok(())
}

pub fn create(conn: &mut Connection, mut input: MapInput) -> AppResult<MapFull> {
    check_input(conn, &mut input)?;
    let id = crate::ai::new_id("map");
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let ts = now();
    tx.execute(
        "INSERT INTO concept_maps (id, course_id, curriculum_node_id, title, description, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
        params![
            id,
            input.course_id,
            input.curriculum_node_id,
            input.title,
            input.description,
            ts
        ],
    )?;
    write_graph(&tx, &id, &input)?;
    tx.commit()?;
    get(conn, &id)
}

/// Save the whole map. `base_revision` is the revision the window edited; a map changed since
/// (another window, a restore) is not overwritten (`Conflict`).
pub fn save(
    conn: &mut Connection,
    id: &str,
    base_revision: i64,
    mut input: MapInput,
) -> AppResult<MapFull> {
    check_input(conn, &mut input)?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let revision: Option<i64> = tx
        .query_row(
            "SELECT revision FROM concept_maps WHERE id = ?1 AND deleted_at IS NULL",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    match revision {
        None => return Err(AppError::NotFound(format!("concept map {id}"))),
        Some(r) if r != base_revision => {
            return Err(AppError::Conflict(
                "This map was changed elsewhere. It has been reloaded; make your change again."
                    .into(),
            ));
        }
        _ => {}
    }
    tx.execute(
        "UPDATE concept_maps SET course_id = ?2, curriculum_node_id = ?3, title = ?4, description = ?5,
                revision = revision + 1, updated_at = ?6 WHERE id = ?1",
        params![
            id,
            input.course_id,
            input.curriculum_node_id,
            input.title,
            input.description,
            now()
        ],
    )?;
    write_graph(&tx, id, &input)?;
    tx.commit()?;
    get(conn, id)
}

/// A copy of a map with new ids, titled "… (copy)".
pub fn duplicate(conn: &mut Connection, id: &str) -> AppResult<MapFull> {
    let src = get(conn, id)?;
    let mut ids: HashMap<String, String> = HashMap::new();
    let nodes = src
        .nodes
        .into_iter()
        .map(|mut n| {
            let new = crate::ai::new_id("cn");
            ids.insert(n.id.clone(), new.clone());
            n.id = new;
            n
        })
        .collect();
    let edges = src
        .edges
        .into_iter()
        .map(|mut e| {
            e.id = crate::ai::new_id("ce");
            e.from_id = ids[&e.from_id].clone();
            e.to_id = ids[&e.to_id].clone();
            e
        })
        .collect();
    let mut title = format!("{} (copy)", src.meta.title);
    if title.chars().count() > MAX_LABEL {
        title = title.chars().take(MAX_LABEL).collect();
    }
    create(
        conn,
        MapInput {
            title,
            description: src.meta.description,
            course_id: src.meta.course_id,
            curriculum_node_id: src.meta.curriculum_node_id,
            nodes,
            edges,
        },
    )
}

/// A sample map for the first sample course; none when there is no sample course or it already
/// has a map.
pub fn add_samples(conn: &mut Connection) -> AppResult<usize> {
    let course: Option<String> = conn
        .query_row(
            "SELECT id FROM courses WHERE is_sample = 1 AND deleted_at IS NULL ORDER BY created_at, id LIMIT 1",
            [],
            |r| r.get(0),
        )
        .optional()?;
    let Some(course) = course else { return Ok(0) };
    let has: bool = conn.query_row(
        "SELECT EXISTS (SELECT 1 FROM concept_maps WHERE course_id = ?1)",
        [&course],
        |r| r.get(0),
    )?;
    if has {
        return Ok(0);
    }
    let outcome: Option<String> = conn
        .query_row(
            "SELECT id FROM outcomes WHERE course_id = ?1 AND lower(text) LIKE '%respiration%' ORDER BY position LIMIT 1",
            [&course],
            |r| r.get(0),
        )
        .optional()?;
    let map = create(conn, samples::sample_map(&course, outcome))?;
    conn.execute(
        "UPDATE concept_maps SET is_sample = 1 WHERE id = ?1",
        [&map.meta.id],
    )?;
    Ok(1)
}

/// A PDF of the map: the title, then the drawing (an SVG the window made from the editor) on an
/// A4 or US Letter page in landscape, scaled to fit.
pub fn pdf(title: &str, svg: &str, paper: crate::export::Paper) -> AppResult<Vec<u8>> {
    if svg.len() > 20_000_000 || !svg.trim_start().starts_with("<svg") {
        return invalid("the drawing is not an SVG picture");
    }
    let paper = match paper {
        crate::export::Paper::UsLetter => "us-letter",
        crate::export::Paper::A4 => "a4",
    };
    let fonts = crate::export::FONTS
        .iter()
        .map(|f| crate::export::lit(f))
        .collect::<Vec<_>>()
        .join(", ");
    let src = format!(
        "#set document(title: {t})\n#set page(paper: \"{paper}\", flipped: true, margin: 1.5cm)\n#set text(font: ({fonts}), size: 10pt)\n\
         #text(size: 16pt, weight: \"bold\", {t})\n#v(8pt)\n#align(center, image(\"/map.svg\", width: 100%, height: 88%, fit: \"contain\"))\n",
        t = crate::export::lit(title)
    );
    let mut files = HashMap::new();
    files.insert(
        "/map.svg".to_string(),
        typst::foundations::Bytes::new(svg.as_bytes().to_vec()),
    );
    crate::export::compile_pdf(src, files)
}
