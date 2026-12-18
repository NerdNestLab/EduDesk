//! Read a PowerPoint file (.pptx) into EduDesk slides, and say what could not come along.
//!
//! EduDesk slides use fixed layouts, so an imported slide is matched to the closest one: its
//! title, its text frames (in reading order), its first picture and its speaker notes come
//! across; tables become text; charts, SmartArt, video, free shapes, animations and the design
//! do not. Every such loss goes into the report the teacher sees after the import. The file is
//! untrusted: sizes, counts and XML are all limited, and DOCTYPEs are refused.

use std::collections::{BTreeMap, HashMap};
use std::io::{Cursor, Read};

use quick_xml::XmlVersion;
use quick_xml::events::{BytesStart, Event};
use serde::Serialize;

use super::{
    LayoutDef, ListStyle, MAX_SLIDES, Para, Slide, Slot, image_info, layout, layouts, sha256_hex,
};
use crate::error::{AppError, AppResult, invalid};
use crate::export::Run;

pub const MAX_FILE_BYTES: usize = 200 * 1024 * 1024;
const MAX_ENTRIES: usize = 20_000;
const MAX_XML_BYTES: u64 = 40 * 1024 * 1024;
const MAX_IMAGE_BYTES: u64 = 30 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_DEPTH: usize = 256;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportItem {
    /// text_boxes_merged, table_flattened, image_dropped, chart_dropped, smartart_dropped,
    /// media_dropped, shape_dropped, formatting_simplified, animations_ignored,
    /// master_replaced, aspect_converted, notes_trimmed.
    pub kind: String,
    /// Slides it happened on (1-based); empty for the whole file.
    pub slides: Vec<usize>,
}

#[derive(Debug)]
pub struct ImportedImage {
    pub sha256: String,
    pub ext: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug)]
pub struct Imported {
    pub title: String,
    pub slides: Vec<Slide>,
    pub images: Vec<ImportedImage>,
    pub report: Vec<ReportItem>,
}

// ───────────────────────────── a small XML tree ─────────────────────────────

#[derive(Debug, Default)]
struct Node {
    /// Local name (prefix removed).
    name: String,
    attrs: Vec<(String, String)>,
    children: Vec<Node>,
    text: String,
}

impl Node {
    /// An attribute by its local name ("embed" finds "r:embed"), or by its full name.
    fn attr(&self, k: &str) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(n, _)| n == k || n.rsplit_once(':').is_some_and(|(_, l)| l == k))
            .map(|(_, v)| v.as_str())
    }
    /// The relationship id (r:id) of an element that may also have a plain `id`.
    fn rel_id(&self) -> Option<&str> {
        self.attrs
            .iter()
            .find(|(n, _)| n.ends_with(":id"))
            .map(|(_, v)| v.as_str())
    }
    fn child(&self, n: &str) -> Option<&Node> {
        self.children.iter().find(|c| c.name == n)
    }
    fn children_named<'a>(&'a self, n: &'a str) -> impl Iterator<Item = &'a Node> + 'a {
        self.children.iter().filter(move |c| c.name == n)
    }
    fn find(&self, n: &str) -> Option<&Node> {
        if self.name == n {
            return Some(self);
        }
        self.children.iter().find_map(|c| c.find(n))
    }
    fn path(&self, names: &[&str]) -> Option<&Node> {
        let mut cur = self;
        for n in names {
            cur = cur.child(n)?;
        }
        Some(cur)
    }
}

fn open_node(e: &BytesStart) -> Node {
    let mut node = Node {
        name: e.local_name().as_ref().to_string(),
        ..Default::default()
    };
    for a in e.attributes().flatten() {
        let key = a.key.as_ref().to_string();
        let val = a
            .normalized_value(XmlVersion::Implicit1_0)
            .map(|v| v.into_owned())
            .unwrap_or_default();
        node.attrs.push((key, val));
    }
    node
}

fn parse_xml(xml: &str) -> AppResult<Node> {
    let mut reader = quick_xml::Reader::from_str(xml);
    let mut stack: Vec<Node> = vec![Node::default()];
    loop {
        match reader.read_event() {
            Ok(Event::DocType(_)) => {
                return invalid(
                    "This file contains a document type declaration, which is not allowed.",
                );
            }
            Ok(Event::Start(e)) => {
                if stack.len() > MAX_DEPTH {
                    return invalid("This presentation is nested too deeply to read.");
                }
                stack.push(open_node(&e));
            }
            Ok(Event::Empty(e)) => {
                let n = open_node(&e);
                stack.last_mut().expect("root").children.push(n);
            }
            Ok(Event::End(_)) => {
                if stack.len() > 1 {
                    let n = stack.pop().expect("open node");
                    stack.last_mut().expect("root").children.push(n);
                }
            }
            Ok(Event::Text(t)) => stack
                .last_mut()
                .expect("root")
                .text
                .push_str(&t.xml10_content()),
            Ok(Event::CData(t)) => stack
                .last_mut()
                .expect("root")
                .text
                .push_str(&t.into_inner()),
            Ok(Event::GeneralRef(r)) => {
                let s = if let Ok(Some(c)) = r.resolve_char_ref() {
                    c.to_string()
                } else {
                    match &*r {
                        "amp" => "&",
                        "lt" => "<",
                        "gt" => ">",
                        "quot" => "\"",
                        "apos" => "'",
                        _ => "",
                    }
                    .to_string()
                };
                stack.last_mut().expect("root").text.push_str(&s);
            }
            Ok(Event::Eof) => break,
            Err(e) => return invalid(format!("This presentation has a damaged part ({e}).")),
            _ => {}
        }
    }
    while stack.len() > 1 {
        let n = stack.pop().expect("open node");
        stack.last_mut().expect("root").children.push(n);
    }
    let mut root = stack.pop().expect("root");
    Ok(root.children.pop().unwrap_or_default())
}

// ───────────────────────────── the package ─────────────────────────────

struct Package {
    zip: zip::ZipArchive<Cursor<Vec<u8>>>,
}

impl Package {
    fn read_limited(&mut self, name: &str, limit: u64) -> AppResult<Option<Vec<u8>>> {
        let mut f = match self.zip.by_name(name) {
            Ok(f) => f,
            Err(zip::result::ZipError::FileNotFound) => return Ok(None),
            Err(e) => return Err(e.into()),
        };
        if f.size() > limit {
            return Ok(None);
        }
        let mut out = Vec::new();
        (&mut f).take(limit + 1).read_to_end(&mut out)?;
        if out.len() as u64 > limit {
            return Ok(None);
        }
        Ok(Some(out))
    }
    fn xml(&mut self, name: &str) -> AppResult<Option<Node>> {
        match self.read_limited(name, MAX_XML_BYTES)? {
            Some(bytes) => {
                let s = String::from_utf8_lossy(&bytes);
                let s = s.trim_start_matches('\u{FEFF}');
                Ok(Some(parse_xml(s)?))
            }
            None => Ok(None),
        }
    }
    /// Relationships of a part: id → (type suffix, resolved target path).
    fn rels(&mut self, part: &str) -> AppResult<HashMap<String, (String, String)>> {
        let (dir, file) = part.rsplit_once('/').unwrap_or(("", part));
        let rels_name = if dir.is_empty() {
            format!("_rels/{file}.rels")
        } else {
            format!("{dir}/_rels/{file}.rels")
        };
        let mut out = HashMap::new();
        if let Some(root) = self.xml(&rels_name)? {
            for r in root.children_named("Relationship") {
                if r.attr("TargetMode") == Some("External") {
                    continue;
                }
                let (Some(id), Some(ty), Some(target)) =
                    (r.attr("Id"), r.attr("Type"), r.attr("Target"))
                else {
                    continue;
                };
                let kind = ty.rsplit('/').next().unwrap_or("").to_string();
                out.insert(id.to_string(), (kind, resolve(dir, target)));
            }
        }
        Ok(out)
    }
}

/// A relationship target relative to `dir` ("ppt/slides" + "../media/a.png" → "ppt/media/a.png").
fn resolve(dir: &str, target: &str) -> String {
    let mut parts: Vec<&str> = if let Some(abs) = target.strip_prefix('/') {
        return abs
            .split('/')
            .filter(|p| !p.is_empty() && *p != ".")
            .collect::<Vec<_>>()
            .join("/");
    } else {
        dir.split('/').filter(|p| !p.is_empty()).collect()
    };
    for p in target.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            p => parts.push(p),
        }
    }
    parts.join("/")
}

// ───────────────────────────── slides ─────────────────────────────

#[derive(Debug, Clone, Copy, Default)]
struct Rect {
    x: i64,
    y: i64,
    w: i64,
    h: i64,
}

fn xfrm_of(sp_pr: Option<&Node>) -> Option<Rect> {
    let x = sp_pr?.child("xfrm")?;
    let off = x.child("off")?;
    let ext = x.child("ext")?;
    let n = |node: &Node, k: &str| {
        node.attr(k)
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(0)
    };
    Some(Rect {
        x: n(off, "x"),
        y: n(off, "y"),
        w: n(ext, "cx"),
        h: n(ext, "cy"),
    })
}

/// A placeholder's (type, idx). Type defaults to "obj" as in the standard.
fn ph_of(nv_pr: Option<&Node>) -> Option<(String, String)> {
    let ph = nv_pr?.child("ph")?;
    Some((
        ph.attr("type").unwrap_or("obj").to_string(),
        ph.attr("idx").unwrap_or("0").to_string(),
    ))
}

/// Placeholder positions of a layout or master, by type and by idx.
#[derive(Default, Clone)]
struct Positions {
    by_idx: HashMap<String, Rect>,
    by_type: HashMap<String, Rect>,
}

fn positions(root: &Node) -> Positions {
    let mut p = Positions::default();
    if let Some(tree) = root.path(&["cSld", "spTree"]) {
        for sp in &tree.children {
            let nv = sp.children.iter().find(|c| c.name.starts_with("nv"));
            let ph = ph_of(nv.and_then(|n| n.child("nvPr")));
            let rect = xfrm_of(sp.child("spPr"));
            if let (Some((ty, idx)), Some(r)) = (ph, rect) {
                p.by_idx.insert(idx, r);
                p.by_type.entry(ty).or_insert(r);
            }
        }
    }
    p
}

#[derive(Debug, Clone, PartialEq)]
enum Role {
    Title,
    Subtitle,
    Body,
}

#[derive(Debug)]
struct Frame {
    role: Role,
    /// Placeholder (type, idx), if it is one.
    ph: Option<(String, String)>,
    rect: Rect,
    list: ListStyle,
    paras: Vec<Para>,
}

#[derive(Debug)]
struct Pic {
    ph: Option<(String, String)>,
    rect: Rect,
    target: String,
    alt: String,
}

#[derive(Default)]
struct SlideScan {
    frames: Vec<Frame>,
    pics: Vec<Pic>,
    tables: usize,
    charts: usize,
    smartart: usize,
    media: usize,
    shapes: usize,
    formatting: bool,
}

const PLAIN_RPR: &[&str] = &[
    "lang", "altLang", "dirty", "err", "noProof", "smtClean", "b", "i", "baseline", "spc", "kern",
    "bmk",
];

/// The paragraphs of a text body. `default_list` applies when a paragraph does not say.
fn read_paras(tx: &Node, default_list: ListStyle, scan: &mut SlideScan) -> (ListStyle, Vec<Para>) {
    let mut paras = Vec::new();
    let mut numbered = 0;
    let mut bulleted = 0;
    let mut plain = 0;
    for p in tx.children_named("p") {
        let ppr = p.child("pPr");
        let level = ppr
            .and_then(|x| x.attr("lvl"))
            .and_then(|v| v.parse::<u8>().ok())
            .unwrap_or(0)
            .min(4);
        if let Some(ppr) = ppr {
            if ppr.child("buAutoNum").is_some() {
                numbered += 1;
            } else if ppr.child("buChar").is_some() || ppr.child("buBlip").is_some() {
                bulleted += 1;
            } else if ppr.child("buNone").is_some() {
                plain += 1;
            }
        }
        let mut runs: Vec<Run> = Vec::new();
        for r in &p.children {
            match r.name.as_str() {
                "r" | "fld" => {
                    let text = r.child("t").map(|t| t.text.clone()).unwrap_or_default();
                    let rpr = r.child("rPr");
                    let on = |k: &str| {
                        rpr.and_then(|x| x.attr(k))
                            .is_some_and(|v| v == "1" || v == "true")
                    };
                    if let Some(rpr) = rpr
                        && (rpr
                            .attrs
                            .iter()
                            .any(|(k, _)| !PLAIN_RPR.contains(&k.as_str()))
                            || rpr
                                .children
                                .iter()
                                .any(|c| c.name != "latin" && c.name != "ea" && c.name != "cs"))
                    {
                        scan.formatting = true;
                    }
                    push_run(
                        &mut runs,
                        &super::clean_text(&text).replace(['\n', '\r'], " "),
                        on("b"),
                        on("i"),
                    );
                }
                "br" => push_run(&mut runs, " ", false, false),
                _ => {}
            }
        }
        paras.push(Para { level, runs });
    }
    // Trailing empty paragraphs are dropped; inner empty ones are kept as spacing.
    while paras
        .last()
        .is_some_and(|p: &Para| p.text().trim().is_empty())
    {
        paras.pop();
    }
    let list = if numbered > 0 && numbered >= bulleted {
        ListStyle::Number
    } else if bulleted > 0 {
        ListStyle::Bullet
    } else if plain > 0 && plain >= paras.len() {
        ListStyle::None
    } else {
        default_list
    };
    (list, paras)
}

fn push_run(runs: &mut Vec<Run>, text: &str, bold: bool, italic: bool) {
    if text.is_empty() {
        return;
    }
    if let Some(last) = runs.last_mut()
        && last.bold == bold
        && last.italic == italic
    {
        last.text.push_str(text);
        return;
    }
    runs.push(Run {
        text: text.to_string(),
        bold,
        italic,
    });
}

fn scan_tree(
    tree: &Node,
    layout_pos: &Positions,
    master_pos: &Positions,
    rels: &HashMap<String, (String, String)>,
    scan: &mut SlideScan,
    depth: usize,
) {
    if depth > 16 {
        return;
    }
    for el in &tree.children {
        match el.name.as_str() {
            "sp" => {
                let nv = el.child("nvSpPr");
                let ph = ph_of(nv.and_then(|n| n.child("nvPr")));
                let own = xfrm_of(el.child("spPr"));
                let rect = own
                    .or_else(|| {
                        ph.as_ref()
                            .and_then(|(_, idx)| layout_pos.by_idx.get(idx).copied())
                    })
                    .or_else(|| {
                        ph.as_ref()
                            .and_then(|(ty, _)| layout_pos.by_type.get(ty).copied())
                    })
                    .or_else(|| {
                        ph.as_ref()
                            .and_then(|(ty, _)| master_pos.by_type.get(ty).copied())
                    })
                    .unwrap_or_default();
                let role = match ph.as_ref().map(|(t, _)| t.as_str()) {
                    Some("title" | "ctrTitle") => Role::Title,
                    Some("subTitle") => Role::Subtitle,
                    // Footers, dates and slide numbers are not content.
                    Some("dt" | "ftr" | "sldNum" | "hdr") => continue,
                    _ => Role::Body,
                };
                let default_list = match (&role, &ph) {
                    (Role::Body, Some((ty, _))) if ty == "obj" || ty == "body" => ListStyle::Bullet,
                    _ => ListStyle::None,
                };
                let (list, paras) = match el.child("txBody") {
                    Some(tx) => read_paras(tx, default_list, scan),
                    None => (default_list, Vec::new()),
                };
                if paras.iter().all(|p| p.text().trim().is_empty()) {
                    // An empty placeholder is nothing; a shape with no text is a drawing.
                    if ph.is_none() {
                        scan.shapes += 1;
                    }
                    continue;
                }
                scan.frames.push(Frame {
                    role,
                    ph,
                    rect,
                    list,
                    paras,
                });
            }
            "pic" => {
                let nv = el.child("nvPicPr");
                let is_media = nv.and_then(|n| n.child("nvPr")).is_some_and(|n| {
                    n.find("media").is_some()
                        || n.children.iter().any(|c| {
                            matches!(
                                c.name.as_str(),
                                "videoFile" | "audioFile" | "wavAudioFile" | "quickTimeFile"
                            )
                        })
                });
                if is_media {
                    scan.media += 1;
                    continue;
                }
                let ph = ph_of(nv.and_then(|n| n.child("nvPr")));
                let rect = xfrm_of(el.child("spPr"))
                    .or_else(|| {
                        ph.as_ref()
                            .and_then(|(_, idx)| layout_pos.by_idx.get(idx).copied())
                    })
                    .unwrap_or_default();
                let alt = nv
                    .and_then(|n| n.child("cNvPr"))
                    .and_then(|c| c.attr("descr"))
                    .unwrap_or("")
                    .to_string();
                let embed = el.find("blip").and_then(|b| b.attr("embed"));
                match embed.and_then(|id| rels.get(id)) {
                    Some((_, target)) => scan.pics.push(Pic {
                        ph,
                        rect,
                        target: target.clone(),
                        alt: super::clean_text(&alt),
                    }),
                    None => scan.shapes += 1,
                }
            }
            "graphicFrame" => {
                let data = el.find("graphicData");
                let uri = data.and_then(|d| d.attr("uri")).unwrap_or("");
                if let Some(tbl) = data.and_then(|d| d.child("tbl")) {
                    scan.tables += 1;
                    let mut paras = Vec::new();
                    for tr in tbl.children_named("tr") {
                        let cells: Vec<String> = tr
                            .children_named("tc")
                            .map(|tc| {
                                tc.child("txBody")
                                    .map(|tx| {
                                        tx.children_named("p")
                                            .map(|p| p.find_text())
                                            .filter(|s| !s.trim().is_empty())
                                            .collect::<Vec<_>>()
                                            .join(" ")
                                    })
                                    .unwrap_or_default()
                            })
                            .collect();
                        if cells.iter().any(|c| !c.trim().is_empty()) {
                            paras.push(Para::plain(0, &super::clean_text(&cells.join(" | "))));
                        }
                    }
                    if !paras.is_empty() {
                        scan.frames.push(Frame {
                            role: Role::Body,
                            ph: None,
                            rect: xfrm_of(Some(el)).unwrap_or_default(),
                            list: ListStyle::None,
                            paras,
                        });
                    }
                } else if uri.contains("chart") {
                    scan.charts += 1;
                } else if uri.contains("diagram") {
                    scan.smartart += 1;
                } else {
                    scan.shapes += 1;
                }
            }
            "grpSp" => scan_tree(el, layout_pos, master_pos, rels, scan, depth + 1),
            "cxnSp" => scan.shapes += 1,
            "AlternateContent" => {
                // Newer content with a fallback: read the fallback, which older readers use.
                if let Some(fb) = el.child("Fallback") {
                    scan_tree(fb, layout_pos, master_pos, rels, scan, depth + 1);
                }
            }
            _ => {}
        }
    }
}

impl Node {
    /// All text below this node (for table cells).
    fn find_text(&self) -> String {
        let mut out = String::new();
        if self.name == "t" {
            out.push_str(&self.text);
        }
        for c in &self.children {
            out.push_str(&c.find_text());
        }
        out
    }
}

fn reading_order(a: &Rect, b: &Rect) -> std::cmp::Ordering {
    // Rows first (with some tolerance), then left to right.
    let row = |r: &Rect| r.y / 457_200;
    row(a).cmp(&row(b)).then(a.x.cmp(&b.x))
}

fn text_slot(list: ListStyle, paras: Vec<Para>) -> Slot {
    Slot::Text { list, paras }
}

/// Join frames into one slot's paragraphs.
fn merge(frames: Vec<Frame>) -> (ListStyle, Vec<Para>) {
    let list = frames.first().map_or(ListStyle::Bullet, |f| f.list);
    let paras = frames.into_iter().flat_map(|f| f.paras).collect();
    (list, paras)
}

struct Built {
    slide: Slide,
    merged: bool,
    dropped_pics: usize,
}

fn first_line(frames: Vec<Frame>) -> (Vec<Para>, Vec<Frame>) {
    let mut frames = frames;
    if frames.is_empty() {
        return (Vec::new(), frames);
    }
    let f = frames.remove(0);
    (f.paras, frames)
}

/// A slide on one of EduDesk's own layouts (an EduDesk export, perhaps edited in PowerPoint):
/// every placeholder goes back to its slot. `None` when something does not fit that layout.
fn own_layout(
    def: &LayoutDef,
    frames: &[Frame],
    pics: &[Pic],
    image: &Option<Slot>,
    notes: &str,
    hidden: bool,
) -> Option<Built> {
    let mut slots: BTreeMap<String, Slot> = BTreeMap::new();
    for f in frames {
        let (ty, idx) = f.ph.as_ref()?;
        let slot = def.slots.iter().find(|s| {
            s.kind == "text"
                && match ty.as_str() {
                    "title" | "ctrTitle" => s.ph == "title" || s.ph == "ctrTitle",
                    _ => s.ph != "title" && s.ph != "ctrTitle" && s.idx.to_string() == *idx,
                }
        })?;
        if slots.contains_key(&slot.name) {
            return None;
        }
        slots.insert(slot.name.clone(), text_slot(f.list, f.paras.clone()));
    }
    if pics.len() > 1 {
        return None;
    }
    if let Some(p) = pics.first() {
        let (_, idx) = p.ph.as_ref()?;
        let slot = def
            .slots
            .iter()
            .find(|s| s.kind == "image" && s.idx.to_string() == *idx)?;
        if let Some(img) = image {
            slots.insert(slot.name.clone(), img.clone());
        }
    }
    Some(Built {
        slide: Slide {
            id: String::new(),
            layout: def.id.clone(),
            slots,
            notes: notes.to_string(),
            hidden,
        },
        merged: false,
        dropped_pics: usize::from(!pics.is_empty() && image.is_none()),
    })
}

/// Fit what a slide holds into one of EduDesk's layouts.
fn build_slide(
    mut scan: SlideScan,
    layout_type: &str,
    layout_name: &str,
    image: Option<Slot>,
    notes: String,
    hidden: bool,
) -> Built {
    if let Some(def) = layouts().iter().find(|l| l.name == layout_name)
        && let Some(b) = own_layout(def, &scan.frames, &scan.pics, &image, &notes, hidden)
    {
        return b;
    }
    scan.frames.sort_by(|a, b| reading_order(&a.rect, &b.rect));
    let centered = scan
        .frames
        .iter()
        .any(|f| f.ph.as_ref().is_some_and(|(t, _)| t == "ctrTitle"));
    let mut titles: Vec<Frame> = Vec::new();
    let mut subs: Vec<Frame> = Vec::new();
    let mut bodies: Vec<Frame> = Vec::new();
    for f in scan.frames {
        match f.role {
            Role::Title => titles.push(f),
            Role::Subtitle => subs.push(f),
            Role::Body => bodies.push(f),
        }
    }
    let mut merged = titles.len() > 1;
    let title_paras: Vec<Para> = {
        let joined: Vec<String> = titles
            .iter()
            .flat_map(|f| f.paras.iter().map(Para::text))
            .collect();
        if joined.is_empty() {
            Vec::new()
        } else {
            // A title is one line; its runs keep their bold/italic.
            let mut runs: Vec<Run> = Vec::new();
            for (i, p) in titles.iter().flat_map(|f| f.paras.iter()).enumerate() {
                if i > 0 {
                    push_run(&mut runs, " ", false, false);
                }
                for r in &p.runs {
                    push_run(&mut runs, &r.text, r.bold, r.italic);
                }
            }
            vec![Para { level: 0, runs }]
        }
    };
    let mut slots: BTreeMap<String, Slot> = BTreeMap::new();
    let put_title = |slots: &mut BTreeMap<String, Slot>, name: &str| {
        if !title_paras.is_empty() {
            slots.insert(name.into(), text_slot(ListStyle::None, title_paras.clone()));
        }
    };
    let has_pic = image.is_some();
    let dropped_pics = scan.pics.len().saturating_sub(usize::from(has_pic));
    let layout_id: &str;
    if (layout_type == "title" || centered || !subs.is_empty()) && !has_pic && bodies.len() <= 1 {
        layout_id = "title";
        put_title(&mut slots, "title");
        let mut rest = subs;
        rest.extend(bodies);
        if !rest.is_empty() {
            let (_, mut paras) = merge(rest);
            for p in &mut paras {
                p.level = 0;
            }
            slots.insert("subtitle".into(), text_slot(ListStyle::None, paras));
        }
    } else if layout_type == "secHead" && !has_pic && bodies.len() <= 1 {
        layout_id = "section";
        put_title(&mut slots, "title");
        if !bodies.is_empty() || !subs.is_empty() {
            let mut rest = subs;
            rest.extend(bodies);
            let (_, paras) = merge(rest);
            slots.insert("subtitle".into(), text_slot(ListStyle::None, paras));
        }
    } else if has_pic {
        bodies.extend(subs);
        let body_chars: usize = bodies
            .iter()
            .flat_map(|f| f.paras.iter())
            .map(|p| p.text().len())
            .sum();
        if bodies.is_empty()
            || (bodies.len() == 1
                && bodies[0].paras.len() <= 2
                && body_chars <= 160
                && layout_type == "picTx")
        {
            layout_id = "image_caption";
            put_title(&mut slots, "title");
            if !bodies.is_empty() {
                let (_, paras) = merge(bodies);
                slots.insert("caption".into(), text_slot(ListStyle::None, paras));
            }
            slots.insert("image".into(), image.expect("picture"));
        } else {
            layout_id = "content_image";
            put_title(&mut slots, "title");
            merged |= bodies.len() > 1;
            let (list, paras) = merge(bodies);
            slots.insert("body".into(), text_slot(list, paras));
            slots.insert("image".into(), image.expect("picture"));
        }
    } else {
        bodies.extend(subs);
        bodies.sort_by(|a, b| reading_order(&a.rect, &b.rect));
        match bodies.len() {
            0 if title_paras.is_empty() => layout_id = "blank",
            0 => {
                layout_id = "title_only";
                put_title(&mut slots, "title");
            }
            1 => {
                layout_id = "title_content";
                put_title(&mut slots, "title");
                let (list, paras) = merge(bodies);
                slots.insert("body".into(), text_slot(list, paras));
            }
            4 if layout_type == "twoTxTwoObj" => {
                layout_id = "comparison";
                put_title(&mut slots, "title");
                // Two heads above two bodies: sort each column top to bottom.
                let mut cols: Vec<Frame> = bodies;
                cols.sort_by(|a, b| a.rect.x.cmp(&b.rect.x).then(a.rect.y.cmp(&b.rect.y)));
                let right = cols.split_off(2);
                for (frames, head, body) in [(cols, "head", "body"), (right, "head2", "body2")] {
                    let (h, rest) = first_line(frames);
                    if !h.is_empty() {
                        slots.insert(head.into(), text_slot(ListStyle::None, h));
                    }
                    let (list, paras) = merge(rest);
                    if !paras.is_empty() {
                        slots.insert(body.into(), text_slot(list, paras));
                    }
                }
            }
            _ => {
                layout_id = "two_content";
                put_title(&mut slots, "title");
                // Left and right halves of the slide.
                let mid = bodies
                    .iter()
                    .map(|f| f.rect.x + f.rect.w)
                    .max()
                    .unwrap_or(0)
                    / 2;
                let (left, right): (Vec<Frame>, Vec<Frame>) = bodies
                    .into_iter()
                    .partition(|f| f.rect.x + f.rect.w / 2 < mid.max(1));
                if left.is_empty() || right.is_empty() {
                    // Everything sits in one column: keep one text box.
                    let all: Vec<Frame> = left.into_iter().chain(right).collect();
                    merged |= all.len() > 1;
                    let (list, paras) = merge(all);
                    slots.insert("body".into(), text_slot(list, paras));
                    return Built {
                        slide: Slide {
                            id: String::new(),
                            layout: "title_content".into(),
                            slots,
                            notes,
                            hidden,
                        },
                        merged,
                        dropped_pics,
                    };
                }
                merged |= left.len() > 1 || right.len() > 1;
                let (l1, p1) = merge(left);
                let (l2, p2) = merge(right);
                slots.insert("body".into(), text_slot(l1, p1));
                slots.insert("body2".into(), text_slot(l2, p2));
            }
        }
    }
    // A box holds at most 200 paragraphs; the rest of a very long box is joined.
    for slot in slots.values_mut() {
        if let Slot::Text { paras, .. } = slot
            && paras.len() > 200
        {
            let tail: Vec<String> = paras.drain(199..).map(|p| p.text()).collect();
            paras.push(Para::plain(0, &tail.join(" ")));
            merged = true;
        }
    }
    debug_assert!(layout(layout_id).is_some());
    Built {
        slide: Slide {
            id: String::new(),
            layout: layout_id.into(),
            slots,
            notes,
            hidden,
        },
        merged,
        dropped_pics,
    }
}

fn notes_text(root: &Node) -> String {
    let Some(tree) = root.path(&["cSld", "spTree"]) else {
        return String::new();
    };
    let mut lines = Vec::new();
    for sp in tree.children_named("sp") {
        let ph = ph_of(sp.child("nvSpPr").and_then(|n| n.child("nvPr")));
        if ph.as_ref().map(|(t, _)| t.as_str()) != Some("body") {
            continue;
        }
        if let Some(tx) = sp.child("txBody") {
            for p in tx.children_named("p") {
                let mut line = String::new();
                for r in &p.children {
                    match r.name.as_str() {
                        "r" | "fld" => {
                            line.push_str(r.child("t").map(|t| t.text.as_str()).unwrap_or(""))
                        }
                        "br" => line.push(' '),
                        _ => {}
                    }
                }
                lines.push(super::clean_text(&line));
            }
        }
    }
    while lines.last().is_some_and(|l| l.trim().is_empty()) {
        lines.pop();
    }
    lines.join("\n")
}

fn note(report: &mut BTreeMap<&'static str, Vec<usize>>, kind: &'static str, slide: usize) {
    report.entry(kind).or_default().push(slide);
}

/// Read a .pptx file.
pub fn read(bytes: Vec<u8>) -> AppResult<Imported> {
    if bytes.len() > MAX_FILE_BYTES {
        return invalid("This file is larger than 200 MB.");
    }
    if bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        return invalid(
            "This is an older PowerPoint file (.ppt) or a password-protected one. Open it in PowerPoint and save it as a .pptx without a password, then import that.",
        );
    }
    if !bytes.starts_with(b"PK") {
        return invalid("This is not a PowerPoint (.pptx) file.");
    }
    let zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| {
        AppError::Validation("This PowerPoint file is damaged and cannot be read.".into())
    })?;
    if zip.len() > MAX_ENTRIES {
        return invalid("This file has too many parts to be a presentation.");
    }
    let mut total: u64 = 0;
    {
        let mut z = zip.clone();
        for i in 0..z.len() {
            if let Ok(f) = z.by_index_raw(i) {
                total = total.saturating_add(f.size());
            }
        }
    }
    if total > MAX_TOTAL_BYTES {
        return invalid("This file unpacks to more than 1 GB, which is too large to import.");
    }
    let mut pkg = Package { zip };

    // The main part, from the package relationships.
    let root_rels = pkg.rels("")?;
    let main = root_rels
        .values()
        .find(|(k, _)| k == "officeDocument")
        .map(|(_, t)| t.clone())
        .unwrap_or_else(|| "ppt/presentation.xml".into());
    if !main.ends_with(".xml") || pkg.zip.by_name(&main).is_err() {
        return invalid("This is not a PowerPoint presentation.");
    }
    let pres = pkg
        .xml(&main)?
        .ok_or_else(|| AppError::Validation("This presentation is damaged.".into()))?;
    if pres.name != "presentation" {
        return invalid("This is not a PowerPoint presentation.");
    }
    let pres_rels = pkg.rels(&main)?;
    let mut report: BTreeMap<&'static str, Vec<usize>> = BTreeMap::new();
    if let Some(sz) = pres.child("sldSz") {
        let cx: f64 = sz
            .attr("cx")
            .and_then(|v| v.parse().ok())
            .unwrap_or(12_192_000.0);
        let cy: f64 = sz
            .attr("cy")
            .and_then(|v| v.parse().ok())
            .unwrap_or(6_858_000.0);
        if cy > 0.0 && ((cx / cy) - 16.0 / 9.0).abs() > 0.02 {
            report.insert("aspect_converted", Vec::new());
        }
    }
    let slide_parts: Vec<String> = pres
        .child("sldIdLst")
        .map(|l| {
            l.children_named("sldId")
                .filter_map(|s| s.rel_id())
                .filter_map(|rid| pres_rels.get(rid).map(|(_, t)| t.clone()))
                .collect()
        })
        .unwrap_or_default();
    if slide_parts.len() > MAX_SLIDES {
        return invalid(format!(
            "This presentation has more than {MAX_SLIDES} slides."
        ));
    }

    let mut layout_cache: HashMap<String, (String, String, Positions, Positions)> = HashMap::new();
    let mut master_cache: HashMap<String, Positions> = HashMap::new();
    let mut images: Vec<ImportedImage> = Vec::new();
    let mut image_by_target: HashMap<String, Option<(String, String, u32, u32)>> = HashMap::new();
    let mut slides = Vec::new();
    let mut first_title = String::new();

    for (i, part) in slide_parts.iter().enumerate() {
        let n = i + 1;
        let Some(root) = pkg.xml(part)? else {
            continue;
        };
        let rels = pkg.rels(part)?;
        let hidden = root.attr("show") == Some("0") || root.attr("show") == Some("false");
        if root.child("timing").is_some_and(|t| !t.children.is_empty()) {
            note(&mut report, "animations_ignored", n);
        }
        // Its layout (type and placeholder positions) and the master behind it.
        let layout_part = rels
            .values()
            .find(|(k, _)| k == "slideLayout")
            .map(|(_, t)| t.clone());
        let (layout_type, layout_name, lpos, mpos) = match layout_part {
            Some(lp) => {
                if !layout_cache.contains_key(&lp) {
                    let lroot = pkg.xml(&lp)?;
                    let lrels = pkg.rels(&lp)?;
                    let mpart = lrels
                        .values()
                        .find(|(k, _)| k == "slideMaster")
                        .map(|(_, t)| t.clone());
                    let mpos = match mpart {
                        Some(mp) => {
                            if !master_cache.contains_key(&mp) {
                                let m = pkg.xml(&mp)?.map(|r| positions(&r)).unwrap_or_default();
                                master_cache.insert(mp.clone(), m);
                            }
                            master_cache[&mp].clone()
                        }
                        None => Positions::default(),
                    };
                    let ty = lroot
                        .as_ref()
                        .and_then(|r| r.attr("type"))
                        .unwrap_or("cust")
                        .to_string();
                    let name = lroot
                        .as_ref()
                        .and_then(|r| r.child("cSld"))
                        .and_then(|c| c.attr("name"))
                        .unwrap_or("")
                        .to_string();
                    let lpos = lroot.as_ref().map(positions).unwrap_or_default();
                    layout_cache.insert(lp.clone(), (ty, name, lpos, mpos));
                }
                let (t, name, l, m) = &layout_cache[&lp];
                (t.clone(), name.clone(), l.clone(), m.clone())
            }
            None => (
                "cust".to_string(),
                String::new(),
                Positions::default(),
                Positions::default(),
            ),
        };
        let mut scan = SlideScan::default();
        if let Some(tree) = root.path(&["cSld", "spTree"]) {
            scan_tree(tree, &lpos, &mpos, &rels, &mut scan, 0);
        }
        if scan.tables > 0 {
            note(&mut report, "table_flattened", n);
        }
        if scan.charts > 0 {
            note(&mut report, "chart_dropped", n);
        }
        if scan.smartart > 0 {
            note(&mut report, "smartart_dropped", n);
        }
        if scan.media > 0 {
            note(&mut report, "media_dropped", n);
        }
        if scan.shapes > 0 {
            note(&mut report, "shape_dropped", n);
        }
        if scan.formatting {
            note(&mut report, "formatting_simplified", n);
        }
        // The biggest usable picture.
        scan.pics
            .sort_by_key(|p| std::cmp::Reverse(p.rect.w.saturating_mul(p.rect.h)));
        let mut image = None;
        let mut unusable = 0;
        for pic in &scan.pics {
            if !image_by_target.contains_key(&pic.target) {
                let found = match pkg.read_limited(&pic.target, MAX_IMAGE_BYTES)? {
                    Some(b) => match image_info(&b) {
                        Some((ext, w, h)) => {
                            let sha = sha256_hex(&b);
                            if !images.iter().any(|im| im.sha256 == sha) {
                                images.push(ImportedImage {
                                    sha256: sha.clone(),
                                    ext: ext.into(),
                                    bytes: b,
                                });
                            }
                            Some((sha, ext.to_string(), w, h))
                        }
                        None => None,
                    },
                    None => None,
                };
                image_by_target.insert(pic.target.clone(), found);
            }
            match &image_by_target[&pic.target] {
                Some((sha, ext, w, h)) if image.is_none() => {
                    image = Some(Slot::Image {
                        sha256: sha.clone(),
                        ext: ext.clone(),
                        w: *w,
                        h: *h,
                        alt: pic.alt.clone(),
                        fit: super::Fit::Contain,
                    });
                }
                Some(_) => {}
                None => unusable += 1,
            }
        }
        let pics_total = scan.pics.len();
        // Notes.
        let notes = match rels
            .values()
            .find(|(k, _)| k == "notesSlide")
            .map(|(_, t)| t.clone())
        {
            Some(np) => pkg.xml(&np)?.map(|r| notes_text(&r)).unwrap_or_default(),
            None => String::new(),
        };
        let notes = if notes.chars().count() > 50_000 {
            note(&mut report, "notes_trimmed", n);
            notes.chars().take(50_000).collect()
        } else {
            notes
        };
        let built = build_slide(scan, &layout_type, &layout_name, image, notes, hidden);
        if built.merged {
            note(&mut report, "text_boxes_merged", n);
        }
        if built.dropped_pics > 0 || (unusable > 0 && pics_total > 0) {
            note(&mut report, "image_dropped", n);
        }
        if first_title.is_empty() {
            first_title = built.slide.title();
        }
        slides.push(built.slide);
    }
    report.insert("master_replaced", Vec::new());

    // Title: the file's own, else the first slide's.
    let mut title = String::new();
    if let Some(core) = root_rels
        .values()
        .find(|(k, _)| k == "core-properties")
        .map(|(_, t)| t.clone())
        && let Some(root) = pkg.xml(&core)?
        && let Some(t) = root.child("title")
    {
        title = super::clean_text(t.text.trim());
    }
    if title.is_empty() {
        title = first_title;
    }
    // Only images a slide still uses are kept.
    let used: std::collections::BTreeSet<String> = slides
        .iter()
        .flat_map(|s: &Slide| s.slots.values())
        .filter_map(|s| match s {
            Slot::Image { sha256, .. } => Some(sha256.clone()),
            _ => None,
        })
        .collect();
    images.retain(|im| used.contains(&im.sha256));
    Ok(Imported {
        title: title.chars().take(200).collect(),
        slides,
        images,
        report: report
            .into_iter()
            .map(|(kind, mut slides)| {
                slides.dedup();
                ReportItem {
                    kind: kind.into(),
                    slides,
                }
            })
            .collect(),
    })
}
