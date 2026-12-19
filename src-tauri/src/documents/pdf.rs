//! A deck as PDF, laid out by the same embedded Typst as the other exports: the slides
//! themselves (one per page), a handout (six slides a page) or notes pages (a slide above its
//! speaker notes). Positions and sizes come from the shared layouts, shrink-to-fit from `fit`,
//! so the PDF matches the editor. Text only ever enters Typst as quoted strings.

use std::collections::HashMap;

use typst::foundations::Bytes;

use super::{Deck, Fit, ListStyle, Para, Slide, Slot, SlotDef, Theme, fit, layout};
use crate::error::AppResult;
use crate::export::{FONTS, Paper, compile_pdf, lit};

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PdfMode {
    Slides,
    Handout,
    Notes,
}

#[derive(Debug, Clone, Copy)]
pub struct PdfOptions {
    pub mode: PdfMode,
    pub include_hidden: bool,
    pub paper: Paper,
}

fn n(v: f64) -> String {
    let s = format!("{v:.2}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s.is_empty() || s == "-" {
        "0".into()
    } else {
        s.to_string()
    }
}

fn color(c: &str) -> String {
    format!("rgb({})", lit(&format!("#{c}")))
}

fn runs(p: &Para) -> String {
    let mut out = String::new();
    for r in &p.runs {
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

fn font_list(first: &str) -> String {
    let mut fonts = vec![lit(first)];
    fonts.extend(FONTS.iter().map(|f| lit(f)));
    format!("({})", fonts.join(", "))
}

fn text_slot(s: &SlotDef, list: ListStyle, paras: &[Para], t: &Theme, k: f64) -> String {
    let scale = fit::fit_scale(s, list, paras);
    let color = color(if s.role == "title" {
        &t.heading
    } else if s.accent {
        &t.accent
    } else if s.muted {
        &t.muted
    } else {
        &t.text
    });
    let font = font_list(if s.role == "title" || s.role == "head" {
        &t.heading_font
    } else {
        &t.body_font
    });
    let valign = match s.anchor.as_str() {
        "b" => "bottom",
        "ctr" => "horizon",
        _ => "top",
    };
    let halign = match s.align.as_str() {
        "ctr" => "center",
        "r" => "right",
        _ => "left",
    };
    let mut counters = [0u32; 5];
    let mut body = String::new();
    for (i, p) in paras.iter().enumerate() {
        let level = usize::from(p.level.min(4));
        let size = f64::from(s.sizes[level]) * scale * k;
        let above = if i == 0 {
            0.0
        } else {
            size * fit::SPACE_BEFORE
        };
        counters[level] += 1;
        for c in counters.iter_mut().skip(level + 1) {
            *c = 0;
        }
        let indent = f64::from(p.level.min(4)) * fit::LEVEL_INDENT * k;
        let weight = format!(
            "{}{}",
            if s.bold { r#", weight: "bold""# } else { "" },
            if s.italic { r#", style: "italic""# } else { "" },
        );
        let text = format!(
            "#text(size: {}pt, fill: {color}, font: {font}{weight})[{}]",
            n(size),
            runs(p)
        );
        let line = match list {
            ListStyle::None => text,
            _ => {
                let marker = if list == ListStyle::Number {
                    format!("{}.", counters[level])
                } else {
                    "•".to_string()
                };
                format!(
                    "#grid(columns: ({}pt, 1fr), align(left, text(size: {}pt, fill: {}, font: {font}, {})), [{text}])",
                    n(fit::MARKER_INDENT * k),
                    n(size),
                    self::color(&t.accent),
                    lit(&marker)
                )
            }
        };
        body.push_str(&format!(
            "#block(above: {}pt, below: 0pt, width: 100%, pad(left: {}pt)[#set par(leading: {}pt)\n{line}])\n",
            n(above),
            n(indent),
            // Lines are ascender-to-descender boxes (about 1.2 em in the theme fonts), so no
            // extra leading is needed to match PowerPoint's single line spacing.
            n(size * (fit::LINE - 1.2))
        ));
    }
    format!(
        "#place(top + left, dx: {}pt, dy: {}pt, box(width: {}pt, height: {}pt, inset: (x: {}pt, y: {}pt), clip: true, align({valign} + {halign}, block(width: 100%)[\n{body}])))\n",
        n(f64::from(s.x) * k),
        n(f64::from(s.y) * k),
        n(f64::from(s.w) * k),
        n(f64::from(s.h) * k),
        n(fit::INSET_X * k),
        n(fit::INSET_Y * k),
    )
}

fn image_slot(s: &SlotDef, path: &str, alt: &str, fit: Fit, k: f64) -> String {
    format!(
        "#place(top + left, dx: {}pt, dy: {}pt, box(width: {}pt, height: {}pt, clip: true, image({}, width: 100%, height: 100%, fit: {}, alt: {})))\n",
        n(f64::from(s.x) * k),
        n(f64::from(s.y) * k),
        n(f64::from(s.w) * k),
        n(f64::from(s.h) * k),
        lit(path),
        if fit == Fit::Cover {
            "\"cover\""
        } else {
            "\"contain\""
        },
        lit(alt)
    )
}

/// One slide as a Typst box, `k` times its 960 × 540 pt size.
fn slide_box(
    slide: &Slide,
    t: &Theme,
    k: f64,
    paths: &HashMap<String, String>,
    border: bool,
) -> String {
    let mut inner = String::new();
    if let Some(def) = layout(&slide.layout) {
        for s in &def.slots {
            match slide.slots.get(&s.name) {
                Some(Slot::Text { list, paras }) if s.kind == "text" && !paras.is_empty() => {
                    inner.push_str(&text_slot(s, *list, paras, t, k));
                }
                Some(Slot::Image {
                    sha256, alt, fit, ..
                }) if s.kind == "image" => {
                    if let Some(p) = paths.get(sha256) {
                        inner.push_str(&image_slot(s, p, alt, *fit, k));
                    }
                }
                _ => {}
            }
        }
    }
    format!(
        "#box(width: {}pt, height: {}pt, fill: {}, clip: true{})[\n{inner}]",
        n(960.0 * k),
        n(540.0 * k),
        color(&t.background),
        if border {
            ", stroke: 0.5pt + luma(170)"
        } else {
            ""
        }
    )
}

/// The Typst source of a deck, and the files (pictures) it reads.
pub fn typst_source(
    deck: &Deck,
    media: &HashMap<String, Vec<u8>>,
    opts: PdfOptions,
) -> (String, HashMap<String, Bytes>) {
    let t = super::theme(&deck.theme_id);
    let mut files = HashMap::new();
    let mut paths = HashMap::new();
    for s in &deck.slides {
        for slot in s.slots.values() {
            if let Slot::Image { sha256, ext, .. } = slot
                && let Some(b) = media.get(sha256)
                && super::image_info(b).is_some()
            {
                let p = format!("/media/{sha256}.{ext}");
                files.insert(p.clone(), Bytes::new(b.clone()));
                paths.insert(sha256.clone(), p);
            }
        }
    }
    let slides: Vec<&Slide> = deck
        .slides
        .iter()
        .filter(|s| opts.include_hidden || !s.hidden)
        .collect();
    let paper = match opts.paper {
        Paper::A4 => "a4",
        Paper::UsLetter => "us-letter",
    };
    let fonts = font_list(&t.body_font);
    let mut src = format!(
        "#set document(title: {})\n#set text(font: {fonts}, size: 11pt, top-edge: \"ascender\", bottom-edge: \"descender\")\n#set par(spacing: 0pt)\n",
        lit(&deck.title)
    );
    let footer = format!(
        "footer: context align(right, text(size: 8pt, fill: luma(110), {} + \"  ·  \" + counter(page).display(\"1 / 1\", both: true)))",
        lit(&deck.title)
    );
    match opts.mode {
        PdfMode::Slides => {
            src.push_str(&format!(
                "#set page(width: 960pt, height: 540pt, margin: 0pt, fill: {})\n",
                color(&t.background)
            ));
            if slides.is_empty() {
                src.push_str("#box[]\n");
            }
            for (i, s) in slides.iter().enumerate() {
                if i > 0 {
                    src.push_str("#pagebreak()\n");
                }
                src.push_str(&slide_box(s, t, 1.0, &paths, false));
                src.push('\n');
            }
        }
        PdfMode::Handout => {
            // Content width: A4 595.3pt, Letter 612pt, less 2 × 1.5 cm margins and a 16pt gutter.
            let page_w = if opts.paper == Paper::A4 {
                595.28
            } else {
                612.0
            };
            let k = ((page_w - 2.0 * 42.52 - 16.0) / 2.0) / 960.0;
            src.push_str(&format!(
                "#set page(paper: \"{paper}\", margin: 1.5cm, header: align(left, text(size: 9pt, fill: luma(90), {})), {footer})\n",
                lit(&deck.title)
            ));
            if slides.is_empty() {
                src.push_str("#box[]\n");
            }
            for (p, chunk) in slides.chunks(6).enumerate() {
                if p > 0 {
                    src.push_str("#pagebreak()\n");
                }
                src.push_str("#grid(columns: 2, column-gutter: 16pt, row-gutter: 22pt,\n");
                for s in chunk {
                    src.push_str(&format!("[{}],\n", slide_box(s, t, k, &paths, true)));
                }
                src.push_str(")\n");
            }
        }
        PdfMode::Notes => {
            let page_w = if opts.paper == Paper::A4 {
                595.28
            } else {
                612.0
            };
            let k = (page_w - 2.0 * 56.69) / 960.0;
            src.push_str(&format!(
                "#set page(paper: \"{paper}\", margin: 2cm, {footer})\n"
            ));
            if slides.is_empty() {
                src.push_str("#box[]\n");
            }
            for (i, s) in slides.iter().enumerate() {
                if i > 0 {
                    src.push_str("#pagebreak()\n");
                }
                src.push_str(&slide_box(s, t, k, &paths, true));
                src.push_str(&format!(
                    "\n#v(18pt)\n#text(size: 9pt, fill: luma(110), \"Slide {}\")\n#v(6pt)\n",
                    i + 1
                ));
                for line in s.notes.split('\n') {
                    if line.trim().is_empty() {
                        src.push_str("#v(8pt)\n");
                    } else {
                        src.push_str(&format!(
                            "#block(below: 6pt)[#set par(leading: 0.55em)\n#text(size: 11pt, {})]\n",
                            lit(line.trim_end_matches('\r'))
                        ));
                    }
                }
            }
        }
    }
    (src, files)
}

pub fn to_pdf(
    deck: &Deck,
    media: &HashMap<String, Vec<u8>>,
    opts: PdfOptions,
) -> AppResult<Vec<u8>> {
    let (src, files) = typst_source(deck, media, opts);
    compile_pdf(src, files)
}
