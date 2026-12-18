//! Documents for printing and sharing: Word (.docx) and PDF.
//!
//! The window describes a document as plain blocks (headings, paragraphs with bold or italic
//! runs, lists, tables) and this module renders it: Word files with `docx-rs`, PDF through an
//! embedded Typst compiler. Text never becomes Typst markup: every piece is a quoted string, so
//! nothing a teacher writes can change the layout or run code.

use std::io::Cursor;
use std::sync::OnceLock;

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use typst::diag::{FileError, FileResult, Severity};
use typst::foundations::{Bytes, Datetime};
use typst::syntax::{FileId, RootedPath, Source, VirtualPath, VirtualRoot};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, LibraryExt, World};
use typst_kit::fonts::FontStore;
use typst_layout::PagedDocument;

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub bold: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub italic: bool,
}

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Block {
    /// Level 1 or 2.
    Heading {
        level: u8,
        text: String,
    },
    Paragraph {
        runs: Vec<Run>,
    },
    List {
        ordered: bool,
        /// Ordered with A., B., C. (answer options) instead of 1., 2., 3.
        #[serde(default)]
        letters: bool,
        items: Vec<Vec<Run>>,
    },
    /// Ruled lines to write an answer on.
    Lines {
        count: u8,
    },
    PageBreak,
    /// `widths` are relative column widths (default: equal).
    Table {
        header: Vec<String>,
        rows: Vec<Vec<String>>,
        #[serde(default)]
        widths: Vec<f32>,
    },
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Paper {
    #[default]
    A4,
    UsLetter,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub title: String,
    #[serde(default)]
    pub subtitle: Option<String>,
    /// Label and value pairs shown under the title ("Course", "BIO 201").
    #[serde(default)]
    pub meta: Vec<(String, String)>,
    pub blocks: Vec<Block>,
    #[serde(default)]
    pub paper: Paper,
}

impl Document {
    /// Every piece of text in the document, for hiding student names before rendering.
    pub fn texts_mut(&mut self) -> Vec<&mut String> {
        let mut out: Vec<&mut String> = vec![&mut self.title];
        if let Some(s) = &mut self.subtitle {
            out.push(s);
        }
        for (_, v) in &mut self.meta {
            out.push(v);
        }
        for b in &mut self.blocks {
            match b {
                Block::Heading { text, .. } => out.push(text),
                Block::Paragraph { runs } => out.extend(runs.iter_mut().map(|r| &mut r.text)),
                Block::List { items, .. } => {
                    for item in items {
                        out.extend(item.iter_mut().map(|r| &mut r.text));
                    }
                }
                Block::Table { header, rows, .. } => {
                    out.extend(header.iter_mut());
                    for row in rows {
                        out.extend(row.iter_mut());
                    }
                }
                Block::Lines { .. } | Block::PageBreak => {}
            }
        }
        out
    }
}

/// Fonts tried in order: Word's default and its metric twin first, then common sans fonts,
/// then the serif font that is always built in.
pub(crate) const FONTS: &[&str] = &[
    "Calibri",
    "Carlito",
    "Segoe UI",
    "Helvetica Neue",
    "Arial",
    "Liberation Sans",
    "DejaVu Sans",
    "Libertinus Serif",
];
const ACCENT: &str = "1F4E79";

// ───────────────────────────── Word ─────────────────────────────

pub fn to_docx(doc: &Document) -> AppResult<Vec<u8>> {
    use docx_rs::{
        Docx, LineSpacing, PageMargin, Paragraph, Run as DRun, RunFonts, Shading,
        SpecialIndentType, Style, StyleType, Table, TableCell, TableRow, WidthType,
    };
    let font = RunFonts::new()
        .ascii("Calibri")
        .hi_ansi("Calibri")
        .cs("Calibri")
        .east_asia("Calibri");
    let (w, h) = match doc.paper {
        Paper::A4 => (11906, 16838),
        Paper::UsLetter => (12240, 15840),
    };
    let text_width = w as usize - 2 * 1134;
    let run = |r: &Run| {
        let mut x = DRun::new().add_text(&r.text);
        if r.bold {
            x = x.bold();
        }
        if r.italic {
            x = x.italic();
        }
        x
    };
    let mut d = Docx::new()
        .page_size(w, h)
        .page_margin(
            PageMargin::new()
                .top(1134)
                .bottom(1134)
                .left(1134)
                .right(1134),
        )
        .default_fonts(font.clone())
        .default_size(21)
        .add_style(
            Style::new("Title", StyleType::Paragraph)
                .name("Title")
                .size(40)
                .bold()
                .color(ACCENT)
                .line_spacing(LineSpacing::new().after(80)),
        )
        .add_style(
            Style::new("Subtitle", StyleType::Paragraph)
                .name("Subtitle")
                .size(24)
                .color("595959"),
        )
        .add_style(
            Style::new("Heading1", StyleType::Paragraph)
                .name("Heading 1")
                .size(30)
                .bold()
                .color(ACCENT)
                .outline_lvl(0)
                .line_spacing(LineSpacing::new().before(320).after(120)),
        )
        .add_style(
            Style::new("Heading2", StyleType::Paragraph)
                .name("Heading 2")
                .size(25)
                .bold()
                .color(ACCENT)
                .outline_lvl(1)
                .line_spacing(LineSpacing::new().before(240).after(80)),
        );

    d = d.add_paragraph(
        Paragraph::new()
            .style("Title")
            .add_run(DRun::new().add_text(&doc.title)),
    );
    if let Some(s) = doc.subtitle.as_deref().filter(|s| !s.trim().is_empty()) {
        d = d.add_paragraph(
            Paragraph::new()
                .style("Subtitle")
                .add_run(DRun::new().add_text(s)),
        );
    }
    for (label, value) in &doc.meta {
        d = d.add_paragraph(
            Paragraph::new()
                .line_spacing(LineSpacing::new().after(0))
                .add_run(
                    DRun::new()
                        .add_text(format!("{label}: "))
                        .bold()
                        .color("595959"),
                )
                .add_run(DRun::new().add_text(value)),
        );
    }

    for block in &doc.blocks {
        match block {
            Block::Heading { level, text } => {
                let style = if *level <= 1 { "Heading1" } else { "Heading2" };
                d = d.add_paragraph(
                    Paragraph::new()
                        .style(style)
                        .keep_next(true)
                        .add_run(DRun::new().add_text(text)),
                );
            }
            Block::Paragraph { runs } => {
                let mut p = Paragraph::new().line_spacing(LineSpacing::new().after(120));
                for r in runs {
                    p = p.add_run(run(r));
                }
                d = d.add_paragraph(p);
            }
            Block::Lines { count } => {
                for _ in 0..(*count).min(60) {
                    d = d.add_paragraph(
                        Paragraph::new()
                            .line_spacing(LineSpacing::new().before(160).after(0))
                            .add_run(DRun::new().add_text("_".repeat(84)).color("A6A6A6")),
                    );
                }
            }
            Block::PageBreak => {
                d = d.add_paragraph(
                    Paragraph::new().add_run(DRun::new().add_break(docx_rs::BreakType::Page)),
                );
            }
            Block::List {
                ordered,
                letters,
                items,
            } => {
                for (i, item) in items.iter().enumerate() {
                    let marker = if *ordered && *letters {
                        format!("{}.\t", crate::assessments::paper::letter(i))
                    } else if *ordered {
                        format!("{}.\t", i + 1)
                    } else {
                        "•\t".to_string()
                    };
                    let mut p = Paragraph::new()
                        .indent(Some(360), Some(SpecialIndentType::Hanging(360)), None, None)
                        .line_spacing(LineSpacing::new().after(60))
                        .add_run(DRun::new().add_text(marker));
                    for r in item {
                        p = p.add_run(run(r));
                    }
                    d = d.add_paragraph(p);
                }
            }
            Block::Table {
                header,
                rows,
                widths,
            } => {
                let cols = header
                    .len()
                    .max(rows.iter().map(Vec::len).max().unwrap_or(0))
                    .max(1);
                let weights: Vec<f32> = (0..cols)
                    .map(|i| widths.get(i).copied().filter(|w| *w > 0.0).unwrap_or(1.0))
                    .collect();
                let total: f32 = weights.iter().sum();
                let grid: Vec<usize> = weights
                    .iter()
                    .map(|w| ((w / total) * text_width as f32) as usize)
                    .collect();
                let cell = |text: &str, i: usize, head: bool| {
                    let mut r = DRun::new().add_text(text);
                    if head {
                        r = r.bold().color("FFFFFF");
                    }
                    let mut c = TableCell::new()
                        .width(grid[i], WidthType::Dxa)
                        .add_paragraph(
                            Paragraph::new()
                                .line_spacing(LineSpacing::new().after(0))
                                .add_run(r),
                        );
                    if head {
                        c = c.shading(Shading::new().fill(ACCENT));
                    }
                    c
                };
                let mut table_rows = Vec::new();
                if !header.is_empty() {
                    table_rows.push(TableRow::new(
                        (0..cols)
                            .map(|i| cell(header.get(i).map_or("", |s| s), i, true))
                            .collect(),
                    ));
                }
                for row in rows {
                    table_rows.push(TableRow::new(
                        (0..cols)
                            .map(|i| cell(row.get(i).map_or("", |s| s), i, false))
                            .collect(),
                    ));
                }
                d = d.add_table(
                    Table::new(table_rows)
                        .set_grid(grid.clone())
                        .width(text_width, WidthType::Dxa),
                );
                d = d.add_paragraph(Paragraph::new().line_spacing(LineSpacing::new().after(0)));
            }
        }
    }
    let mut out = Cursor::new(Vec::new());
    d.build()
        .pack(&mut out)
        .map_err(|e| AppError::Unavailable(format!("could not write the Word file: {e}")))?;
    Ok(out.into_inner())
}

// ───────────────────────────── PDF ─────────────────────────────

/// A Typst string literal: the text can never be read as markup or code.
pub(crate) fn lit(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn runs_markup(runs: &[Run]) -> String {
    let mut out = String::new();
    for r in runs {
        if r.text.is_empty() {
            continue;
        }
        let mut x = lit(&r.text);
        if r.italic {
            x = format!("emph({x})");
        }
        if r.bold {
            x = format!("strong({x})");
        }
        out.push_str(&format!("#{x}"));
    }
    out
}

/// The Typst source for `doc`.
pub fn typst_source(doc: &Document) -> String {
    let fonts = FONTS.iter().map(|f| lit(f)).collect::<Vec<_>>().join(", ");
    let paper = match doc.paper {
        Paper::A4 => "a4",
        Paper::UsLetter => "us-letter",
    };
    let mut s = format!(
        r##"#set document(title: {title})
#set page(paper: "{paper}", margin: 2cm, footer: context align(right, text(size: 8pt, fill: luma(110), {title} + "  ·  " + counter(page).display("1 / 1", both: true))))
#set text(font: ({fonts},), size: 10.5pt)
#set par(spacing: 0.75em, leading: 0.6em)
#show heading: set text(fill: rgb("#{ACCENT}"))
#show heading.where(level: 1): set text(size: 15pt)
#show heading.where(level: 1): set block(above: 1.4em, below: 0.6em)
#show heading.where(level: 2): set text(size: 12.5pt)
#show heading.where(level: 2): set block(above: 1.1em, below: 0.5em)
#text(size: 20pt, weight: "bold", fill: rgb("#{ACCENT}"), {title})
"##,
        title = lit(&doc.title),
    );
    if let Some(sub) = doc.subtitle.as_deref().filter(|s| !s.trim().is_empty()) {
        s.push_str(&format!(
            "\n#v(-0.4em)\n#text(size: 12pt, fill: luma(90), {})\n",
            lit(sub)
        ));
    }
    if !doc.meta.is_empty() {
        s.push_str("\n#grid(columns: (auto, 1fr), column-gutter: 1em, row-gutter: 0.45em,\n");
        for (label, value) in &doc.meta {
            s.push_str(&format!(
                "  text(fill: luma(90), weight: \"bold\", {}), {},\n",
                lit(label),
                lit(value)
            ));
        }
        s.push_str(")\n");
    }
    for block in &doc.blocks {
        s.push('\n');
        match block {
            Block::Heading { level, text } => {
                s.push_str(&format!(
                    "#heading(level: {}, {})\n",
                    (*level).clamp(1, 2),
                    lit(text)
                ));
            }
            Block::Paragraph { runs } => {
                s.push_str(&runs_markup(runs));
                s.push('\n');
            }
            Block::Lines { count } => {
                s.push_str(&format!(
                    "#for _ in range({}) [#v(1.3em, weak: false) #line(length: 100%, stroke: 0.5pt + luma(165))]\n",
                    (*count).min(60)
                ));
            }
            Block::PageBreak => s.push_str("#pagebreak(weak: true)\n"),
            Block::List {
                ordered,
                letters,
                items,
            } => {
                s.push_str(match (*ordered, *letters) {
                    (true, true) => "#enum(numbering: \"A.\",\n",
                    (true, false) => "#enum(\n",
                    _ => "#list(\n",
                });
                for item in items {
                    s.push_str(&format!("  [{}],\n", runs_markup(item)));
                }
                s.push_str(")\n");
            }
            Block::Table {
                header,
                rows,
                widths,
            } => {
                let cols = header
                    .len()
                    .max(rows.iter().map(Vec::len).max().unwrap_or(0))
                    .max(1);
                let cols_spec = (0..cols)
                    .map(|i| {
                        format!(
                            "{}fr",
                            widths.get(i).copied().filter(|w| *w > 0.0).unwrap_or(1.0)
                        )
                    })
                    .collect::<Vec<_>>()
                    .join(", ");
                s.push_str(&format!(
                    "#table(columns: ({cols_spec},), inset: 6pt, stroke: 0.5pt + luma(190), align: left,\n"
                ));
                if !header.is_empty() {
                    let cells = (0..cols)
                        .map(|i| {
                            format!(
                                "table.cell(fill: rgb(\"#{ACCENT}\"), text(fill: white, weight: \"bold\", {}))",
                                lit(header.get(i).map_or("", |s| s))
                            )
                        })
                        .collect::<Vec<_>>()
                        .join(", ");
                    s.push_str(&format!("  table.header({cells}),\n"));
                }
                for row in rows {
                    let cells = (0..cols)
                        .map(|i| lit(row.get(i).map_or("", |s| s)))
                        .collect::<Vec<_>>()
                        .join(", ");
                    s.push_str(&format!("  {cells},\n"));
                }
                s.push_str(")\n");
            }
        }
    }
    s
}

/// Fonts are found once per run of the app: the built-in ones plus those installed.
fn fonts() -> &'static FontStore {
    static FONTS: OnceLock<FontStore> = OnceLock::new();
    FONTS.get_or_init(|| {
        let mut store = FontStore::new();
        store.extend(typst_kit::fonts::system());
        store.extend(typst_kit::fonts::embedded());
        store
    })
}

/// Start finding fonts in the background so the first PDF export is quick.
pub fn warm_up() {
    std::thread::spawn(|| {
        let n = fonts().book().families().count();
        log::info!("{n} font families available for PDF export");
    });
}

/// One Typst source plus the images it may use (by virtual path, e.g. "/media/<sha>.png").
struct OneFile {
    library: LazyHash<Library>,
    main: FileId,
    source: Source,
    files: HashMap<String, Bytes>,
}

impl World for OneFile {
    fn library(&self) -> &LazyHash<Library> {
        &self.library
    }
    fn book(&self) -> &LazyHash<FontBook> {
        fonts().book()
    }
    fn main(&self) -> FileId {
        self.main
    }
    fn source(&self, id: FileId) -> FileResult<Source> {
        if id == self.main {
            Ok(self.source.clone())
        } else {
            Err(FileError::AccessDenied)
        }
    }
    fn file(&self, id: FileId) -> FileResult<Bytes> {
        if id == self.main {
            return Ok(Bytes::from_string(self.source.clone()));
        }
        let path = id.vpath().get_with_slash().to_string();
        self.files
            .get(&path)
            .cloned()
            .ok_or(FileError::AccessDenied)
    }
    fn font(&self, index: usize) -> Option<Font> {
        fonts().font(index)
    }
    fn today(&self, _offset: Option<typst::foundations::Duration>) -> Option<Datetime> {
        None
    }
}

pub fn to_pdf(doc: &Document) -> AppResult<Vec<u8>> {
    compile_pdf(typst_source(doc), HashMap::new())
}

/// Lay out a Typst source as PDF. `files` are the only other files it can read (images).
pub(crate) fn compile_pdf(source: String, files: HashMap<String, Bytes>) -> AppResult<Vec<u8>> {
    let path =
        VirtualPath::new("/main.typ").map_err(|e| AppError::Unavailable(format!("{e:?}")))?;
    let main = FileId::unique(RootedPath::new(VirtualRoot::Project, path));
    let world = OneFile {
        library: LazyHash::new(Library::builder().build()),
        main,
        source: Source::new(main, source),
        files,
    };
    let fail = |diags: &[typst::diag::SourceDiagnostic]| {
        let msg = diags
            .iter()
            .filter(|d| d.severity == Severity::Error)
            .map(|d| d.message.to_string())
            .collect::<Vec<_>>()
            .join("; ");
        AppError::Unavailable(format!("could not lay out the PDF: {msg}"))
    };
    let compiled = typst::compile::<PagedDocument>(&world);
    let document = compiled.output.map_err(|d| fail(&d))?;
    typst_pdf::pdf(&document, &typst_pdf::PdfOptions::default()).map_err(|d| fail(&d))
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn sample() -> Document {
        Document {
            title: "The Fluid Mosaic Model".into(),
            subtitle: Some("BIO 201 · Cell Biology".into()),
            meta: vec![
                ("Date".into(), "Monday 18 January 2027".into()),
                ("Duration".into(), "50 minutes".into()),
            ],
            blocks: vec![
                Block::Heading {
                    level: 1,
                    text: "Objectives".into(),
                },
                Block::List {
                    ordered: true,
                    letters: false,
                    items: vec![vec![Run {
                        text: "Explain membrane fluidity".into(),
                        ..Default::default()
                    }]],
                },
                Block::List {
                    ordered: true,
                    letters: true,
                    items: vec![
                        vec![Run {
                            text: "Mitochondrion".into(),
                            ..Default::default()
                        }],
                        vec![Run {
                            text: "Ribosome \"quoted\" #not-code".into(),
                            ..Default::default()
                        }],
                    ],
                },
                Block::Lines { count: 3 },
                Block::PageBreak,
                Block::Heading {
                    level: 1,
                    text: "Timeline".into(),
                },
                Block::Table {
                    header: vec!["Minutes".into(), "Part".into()],
                    rows: vec![vec!["0–10".into(), "Warm-up".into()]],
                    widths: vec![1.0, 4.0],
                },
                Block::Paragraph {
                    runs: vec![
                        Run {
                            text: "Singer, S. J. (1972). ".into(),
                            ..Default::default()
                        },
                        Run {
                            text: "Science".into(),
                            italic: true,
                            ..Default::default()
                        },
                        // Markup and code characters stay text.
                        Run {
                            text: " #set page(width: 1pt) [x] *y* $z$ \\ \"q\" <l> @r // c".into(),
                            bold: true,
                            ..Default::default()
                        },
                    ],
                },
            ],
            paper: Paper::A4,
        }
    }

    /// Writes the sample to `EDUDESK_EXPORT_SAMPLE` (a folder) to look at: `cargo test export_sample -- --ignored`.
    #[test]
    #[ignore]
    fn export_sample() {
        let dir = std::path::PathBuf::from(std::env::var("EDUDESK_EXPORT_SAMPLE").unwrap());
        std::fs::write(dir.join("sample.pdf"), to_pdf(&sample()).unwrap()).unwrap();
        std::fs::write(dir.join("sample.docx"), to_docx(&sample()).unwrap()).unwrap();
    }

    #[test]
    fn word_files_hold_the_text() {
        let bytes = to_docx(&sample()).unwrap();
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        let mut xml = String::new();
        std::io::Read::read_to_string(&mut zip.by_name("word/document.xml").unwrap(), &mut xml)
            .unwrap();
        assert!(xml.contains("The Fluid Mosaic Model"));
        assert!(xml.contains("Explain membrane fluidity"));
        assert!(xml.contains("Warm-up"));
        assert!(
            xml.contains("<w:i />") || xml.contains("<w:i/>"),
            "italics kept"
        );
    }

    #[test]
    fn text_cannot_become_typst_code() {
        let src = typst_source(&sample());
        assert!(src.contains(r#""Singer, S. J. (1972). ""#));
        assert!(
            src.contains(r#"strong(" #set page(width: 1pt) [x] *y* $z$ \\ \"q\" <l> @r // c")"#)
        );
    }

    /// AI modules cite pages: a long PDF must come back page by page, in order.
    #[test]
    fn pdfs_are_read_back_page_by_page() {
        let blocks: Vec<Block> = (1..=120)
            .map(|i| Block::Paragraph {
                runs: vec![Run {
                    text: format!(
                        "Paragraph number {i} about membrane transport and osmosis in cells."
                    ),
                    ..Default::default()
                }],
            })
            .collect();
        let pdf = to_pdf(&Document {
            title: "Long".into(),
            subtitle: None,
            meta: vec![],
            blocks,
            paper: Paper::A4,
        })
        .unwrap();
        let dir = std::env::temp_dir().join(format!("edudesk-pages-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("long.pdf");
        std::fs::write(&path, &pdf).unwrap();
        let (kind, pages) = crate::extract::pages(&path, "pdf").unwrap();
        std::fs::remove_dir_all(&dir).ok();
        assert_eq!(kind, crate::extract::PageKind::Pages);
        assert!(pages.len() >= 3, "{} pages", pages.len());
        let flat = |t: &str| t.split_whitespace().collect::<Vec<_>>().join(" ");
        assert!(flat(&pages[0]).contains("Paragraph number 1 about"));
        assert!(!flat(&pages[0]).contains("Paragraph number 120 about"));
        assert!(flat(pages.last().unwrap()).contains("Paragraph number 120 about"));
        // Every paragraph is on exactly one page.
        for i in [1, 40, 80, 120] {
            let needle = format!("Paragraph number {i} about");
            assert_eq!(
                pages.iter().filter(|p| flat(p).contains(&needle)).count(),
                1,
                "{needle}"
            );
        }
    }

    #[test]
    fn pdfs_are_laid_out_with_the_text() {
        let pdf = to_pdf(&sample()).unwrap();
        assert!(pdf.starts_with(b"%PDF"));
        let text = pdf_extract::extract_text_from_mem(&pdf).unwrap();
        let flat: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
        assert!(flat.contains("Fluid Mosaic Model"), "{flat}");
        assert!(
            flat.contains("#set page(width: 1pt)"),
            "code shown as text: {flat}"
        );
        let letter = to_pdf(&Document {
            paper: Paper::UsLetter,
            ..sample()
        })
        .unwrap();
        assert!(letter.starts_with(b"%PDF"));
    }
}
