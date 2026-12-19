//! Write a deck as a PowerPoint file (.pptx, Office Open XML), by hand on top of `zip`.
//!
//! Every slide layout becomes a real PowerPoint layout with placeholders, so the file opens as
//! an ordinary, editable presentation: text sits in title/body placeholders (not loose text
//! boxes), notes are real speaker notes and hidden slides stay hidden. The output is
//! byte-for-byte the same for the same deck (fixed zip times, no random ids).

use std::collections::{BTreeMap, HashMap};
use std::io::{Cursor, Write};

use zip::CompressionMethod;
use zip::write::SimpleFileOptions;

use super::fit::{self, MARKER_INDENT};
use super::{Deck, Fit, LayoutDef, ListStyle, Para, Slide, Slot, SlotDef, Theme, layout, layouts};
use crate::error::AppResult;

pub const EMU_PER_PT: i64 = 12_700;
pub const SLIDE_W: i64 = 12_192_000;
pub const SLIDE_H: i64 = 6_858_000;
const NOTES_W: i64 = 6_858_000;
const NOTES_H: i64 = 9_144_000;

const NS: &str = r#"xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main""#;
const HEAD: &str = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
"#;
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const MASTER_ID: u32 = 2_147_483_648;

pub fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            c if (c as u32) < 0x20 && !matches!(c, '\t' | '\n' | '\r') => {}
            '\u{FFFE}' | '\u{FFFF}' => {}
            c => out.push(c),
        }
    }
    out
}

fn emu(pt: f32) -> i64 {
    (f64::from(pt) * EMU_PER_PT as f64).round() as i64
}

fn xfrm(x: i64, y: i64, w: i64, h: i64) -> String {
    format!(r#"<a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{w}" cy="{h}"/></a:xfrm>"#)
}

fn slot_xfrm(s: &SlotDef) -> String {
    xfrm(emu(s.x), emu(s.y), emu(s.w), emu(s.h))
}

/// `<p:ph …/>` for a slot. Titles have no index; everything else is matched by index.
fn ph(s: &SlotDef) -> String {
    match s.ph.as_str() {
        "title" | "ctrTitle" => format!(r#"<p:ph type="{}"/>"#, s.ph),
        other => format!(r#"<p:ph type="{other}" idx="{}"/>"#, s.idx),
    }
}

fn srgb(c: &str) -> String {
    format!(
        r#"<a:solidFill><a:srgbClr val="{}"/></a:solidFill>"#,
        esc(c)
    )
}

fn slot_color<'a>(s: &SlotDef, t: &'a Theme) -> &'a str {
    if s.role == "title" {
        &t.heading
    } else if s.accent {
        &t.accent
    } else if s.muted {
        &t.muted
    } else {
        &t.text
    }
}

fn bullet(list: ListStyle) -> &'static str {
    match list {
        ListStyle::Bullet => r#"<a:buFont typeface="Arial"/><a:buChar char="•"/>"#,
        ListStyle::Number => r#"<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/>"#,
        ListStyle::None => "<a:buNone/>",
    }
}

fn para_props(list: ListStyle, level: u8) -> String {
    let mar = (fit::indent(list, level) * EMU_PER_PT as f64).round() as i64;
    let ind = if list == ListStyle::None {
        0
    } else {
        -(MARKER_INDENT * EMU_PER_PT as f64).round() as i64
    };
    let lvl = if level > 0 {
        format!(r#" lvl="{level}""#)
    } else {
        String::new()
    };
    format!(
        r#"<a:pPr marL="{mar}"{lvl} indent="{ind}"><a:spcBef><a:spcPts val="{}"/></a:spcBef>{}</a:pPr>"#,
        if level == 0 { 600 } else { 300 },
        bullet(list)
    )
}

/// `<a:lstStyle>` of a placeholder: alignment, size, colour and font for each level.
fn lst_style(s: &SlotDef, t: &Theme) -> String {
    let font = if s.role == "title" || s.role == "head" {
        "+mj-lt"
    } else {
        "+mn-lt"
    };
    let mut out = String::from("<a:lstStyle>");
    for (i, size) in s.sizes.iter().enumerate() {
        let n = i + 1;
        out.push_str(&format!(
            r#"<a:lvl{n}pPr algn="{}"><a:defRPr sz="{}"{}{}>{}<a:latin typeface="{font}"/></a:defRPr></a:lvl{n}pPr>"#,
            s.align,
            (size * 100.0).round() as i64,
            if s.bold { r#" b="1""# } else { "" },
            if s.italic { r#" i="1""# } else { "" },
            srgb(slot_color(s, t)),
        ));
    }
    out.push_str("</a:lstStyle>");
    out
}

fn runs_xml(p: &Para) -> String {
    let mut out = String::new();
    for r in &p.runs {
        if r.text.is_empty() {
            continue;
        }
        out.push_str(&format!(
            r#"<a:r><a:rPr lang="en-US"{}{} dirty="0"/><a:t>{}</a:t></a:r>"#,
            if r.bold { r#" b="1""# } else { "" },
            if r.italic { r#" i="1""# } else { "" },
            esc(&r.text)
        ));
    }
    out
}

fn text_body(list: ListStyle, paras: &[Para], scale: f64) -> String {
    let autofit = if scale < 1.0 {
        format!(
            r#"<a:normAutofit fontScale="{}"/>"#,
            (scale * 100_000.0).round() as i64
        )
    } else {
        "<a:normAutofit/>".to_string()
    };
    let mut out = format!(r#"<p:txBody><a:bodyPr>{autofit}</a:bodyPr><a:lstStyle/>"#);
    if paras.is_empty() {
        out.push_str(r#"<a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p>"#);
    }
    for p in paras {
        out.push_str("<a:p>");
        out.push_str(&para_props(list, p.level));
        out.push_str(&runs_xml(p));
        out.push_str(r#"<a:endParaRPr lang="en-US" dirty="0"/></a:p>"#);
    }
    out.push_str("</p:txBody>");
    out
}

fn sp_tree_open() -> &'static str {
    r#"<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>"#
}

fn placeholder_name(s: &SlotDef, id: u32) -> String {
    let kind = match s.ph.as_str() {
        "title" | "ctrTitle" => "Title",
        "subTitle" => "Subtitle",
        "pic" => "Picture Placeholder",
        _ => "Text Placeholder",
    };
    format!("{kind} {}", id - 1)
}

// ───────────────────────────── layouts and master ─────────────────────────────

fn layout_xml(l: &LayoutDef, t: &Theme) -> String {
    let mut out = format!(
        r#"{HEAD}<p:sldLayout {NS} type="{}" preserve="1"><p:cSld name="{}">{}"#,
        l.ppt_type,
        esc(&l.name),
        sp_tree_open()
    );
    for (i, s) in l.slots.iter().enumerate() {
        let id = i as u32 + 2;
        let prompt = match s.role.as_str() {
            "title" => "Click to add title",
            "image" => "Click the icon to add a picture",
            _ => "Click to add text",
        };
        let anchor = format!(
            r#"<a:bodyPr anchor="{}"><a:normAutofit/></a:bodyPr>"#,
            s.anchor
        );
        out.push_str(&format!(
            r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>{}</p:nvPr></p:nvSpPr><p:spPr>{}</p:spPr><p:txBody>{anchor}{}<a:p><a:r><a:rPr lang="en-US"/><a:t>{prompt}</a:t></a:r></a:p></p:txBody></p:sp>"#,
            esc(&placeholder_name(s, id)),
            ph(s),
            slot_xfrm(s),
            lst_style(s, t),
        ));
    }
    out.push_str(
        "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>",
    );
    out
}

fn body_levels(t: &Theme) -> String {
    let sizes = [2400, 2000, 1800, 1600, 1600];
    let mut out = String::new();
    for (i, sz) in sizes.iter().enumerate() {
        let n = i + 1;
        let mar = 342_900 + 457_200 * i as i64;
        out.push_str(&format!(
            r#"<a:lvl{n}pPr marL="{mar}" indent="-342900" algn="l"><a:spcBef><a:spcPts val="600"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="{sz}">{}<a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl{n}pPr>"#,
            srgb(&t.text)
        ));
    }
    out
}

fn master_xml(t: &Theme, layout_count: usize) -> String {
    let title = &layout("title_content").expect("title_content layout").slots;
    let mut ids = String::new();
    for i in 0..layout_count {
        ids.push_str(&format!(
            r#"<p:sldLayoutId id="{}" r:id="rId{}"/>"#,
            MASTER_ID + 1 + i as u32,
            i + 1
        ));
    }
    let clr = if t.dark {
        r#"<p:clrMap bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>"#
    } else {
        r#"<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>"#
    };
    format!(
        r#"{HEAD}<p:sldMaster {NS}><p:cSld><p:bg><p:bgPr>{bg}<a:effectLst/></p:bgPr></p:bg>{tree}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr>{tx}</p:spPr><p:txBody><a:bodyPr anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Click to edit Master title style</a:t></a:r></a:p></p:txBody></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Text Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr>{bx}</p:spPr><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr lvl="0"/><a:r><a:rPr lang="en-US"/><a:t>Click to edit Master text styles</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld>{clr}<p:sldLayoutIdLst>{ids}</p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="3200" b="1">{head}<a:latin typeface="+mj-lt"/><a:ea typeface="+mj-ea"/><a:cs typeface="+mj-cs"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>{body}</p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800">{txt}<a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>"#,
        bg = srgb(&t.background),
        tree = sp_tree_open(),
        tx = slot_xfrm(&title[0]),
        bx = slot_xfrm(&title[1]),
        head = srgb(&t.heading),
        body = body_levels(t),
        txt = srgb(&t.text),
    )
}

/// A theme part. `fonts` = (heading, body).
fn theme_xml(t: &Theme, name: &str) -> String {
    // Light themes: dk1 = text, lt1 = background. Dark themes swap them (and the master's
    // colour map swaps back), so "text" and "background" mean the same thing in both.
    let (dk1, lt1, dk2, lt2) = if t.dark {
        (&t.background, &t.text, &t.muted, &t.heading)
    } else {
        (&t.text, &t.background, &t.heading, &t.muted)
    };
    let font = |f: &str| {
        format!(
            r#"<a:latin typeface="{}"/><a:ea typeface=""/><a:cs typeface=""/>"#,
            esc(f)
        )
    };
    let fill3 = r#"<a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill>"#;
    format!(
        r#"{HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="{name}"><a:themeElements><a:clrScheme name="{cname}"><a:dk1><a:srgbClr val="{dk1}"/></a:dk1><a:lt1><a:srgbClr val="{lt1}"/></a:lt1><a:dk2><a:srgbClr val="{dk2}"/></a:dk2><a:lt2><a:srgbClr val="{lt2}"/></a:lt2><a:accent1><a:srgbClr val="{acc}"/></a:accent1><a:accent2><a:srgbClr val="{head}"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="{acc}"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="{cname}"><a:majorFont>{major}</a:majorFont><a:minorFont>{minor}</a:minorFont></a:fontScheme><a:fmtScheme name="{cname}"><a:fillStyleLst>{fill3}</a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>{fill3}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>"#,
        cname = esc(&t.name),
        acc = esc(&t.accent),
        head = esc(&t.heading),
        major = font(&t.heading_font),
        minor = font(&t.body_font),
    )
}

fn notes_master_xml() -> String {
    format!(
        r#"{HEAD}<p:notesMaster {NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>{tree}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr>{img}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln></p:spPr></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" sz="quarter" idx="3"/></p:nvPr></p:nvSpPr><p:spPr>{body}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Click to edit Master text styles</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>"#,
        tree = sp_tree_open(),
        img = xfrm(685_800, 1_143_000, 5_486_400, 3_086_100),
        body = xfrm(685_800, 4_400_550, 5_486_400, 3_600_450),
    )
}

fn notes_xml(notes: &str) -> String {
    let mut paras = String::new();
    for line in notes.split('\n') {
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            paras.push_str(r#"<a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p>"#);
        } else {
            paras.push_str(&format!(
                r#"<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>{}</a:t></a:r></a:p>"#,
                esc(line)
            ));
        }
    }
    format!(
        r#"{HEAD}<p:notes {NS}><p:cSld>{tree}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>{paras}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>"#,
        tree = sp_tree_open(),
    )
}

// ───────────────────────────── slides ─────────────────────────────

/// Where a picture goes inside its box, and how much of it to crop (srcRect, in 1/1000 %).
pub fn place_image(s: &SlotDef, w: u32, h: u32, fit: Fit) -> ((i64, i64, i64, i64), [i64; 4]) {
    let (bx, by, bw, bh) = (emu(s.x), emu(s.y), emu(s.w), emu(s.h));
    let img = f64::from(w) / f64::from(h.max(1));
    let boxr = bw as f64 / bh as f64;
    match fit {
        Fit::Contain => {
            let (dw, dh) = if img > boxr {
                (bw, (bw as f64 / img).round() as i64)
            } else {
                ((bh as f64 * img).round() as i64, bh)
            };
            ((bx + (bw - dw) / 2, by + (bh - dh) / 2, dw, dh), [0; 4])
        }
        Fit::Cover => {
            let crop = if img > boxr {
                let c = ((1.0 - boxr / img) / 2.0 * 100_000.0).round() as i64;
                [c, 0, c, 0]
            } else {
                let c = ((1.0 - img / boxr) / 2.0 * 100_000.0).round() as i64;
                [0, c, 0, c]
            };
            ((bx, by, bw, bh), crop)
        }
    }
}

struct SlideOut {
    xml: String,
    /// (rId, target) of the pictures it uses.
    images: Vec<(String, String)>,
}

fn slide_xml(slide: &Slide, media_names: &HashMap<String, String>) -> SlideOut {
    let def = layout(&slide.layout).unwrap_or_else(|| layout("blank").expect("blank layout"));
    let mut out = format!(
        r#"{HEAD}<p:sld {NS}{}><p:cSld>{}"#,
        if slide.hidden { r#" show="0""# } else { "" },
        sp_tree_open()
    );
    let mut images = Vec::new();
    for (i, s) in def.slots.iter().enumerate() {
        let id = i as u32 + 2;
        let name = esc(&placeholder_name(s, id));
        match slide.slots.get(&s.name) {
            Some(Slot::Image {
                sha256,
                w,
                h,
                alt,
                fit,
                ..
            }) if media_names.contains_key(sha256) => {
                let rid = format!("rId{}", images.len() + 3);
                images.push((rid.clone(), format!("../media/{}", media_names[sha256])));
                let ((x, y, cx, cy), crop) = place_image(s, *w, *h, *fit);
                let src = if crop == [0; 4] {
                    String::new()
                } else {
                    format!(
                        r#"<a:srcRect l="{}" t="{}" r="{}" b="{}"/>"#,
                        crop[0], crop[1], crop[2], crop[3]
                    )
                };
                out.push_str(&format!(
                    r#"<p:pic><p:nvPicPr><p:cNvPr id="{id}" name="{name}" descr="{}"/><p:cNvPicPr><a:picLocks noGrp="1" noChangeAspect="1"/></p:cNvPicPr><p:nvPr>{}</p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="{rid}"/>{src}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>"#,
                    esc(alt),
                    ph(s),
                    xfrm(x, y, cx, cy)
                ));
            }
            Some(Slot::Text { list, paras }) if s.kind == "text" => {
                let scale = fit::fit_scale(s, *list, paras);
                out.push_str(&format!(
                    r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>{}</p:nvPr></p:nvSpPr><p:spPr/>{}</p:sp>"#,
                    ph(s),
                    text_body(*list, paras, scale)
                ));
            }
            _ => {
                // An empty placeholder, so the box can be filled in PowerPoint.
                let body = if s.kind == "text" {
                    text_body(s.list, &[], 1.0)
                } else {
                    String::new()
                };
                out.push_str(&format!(
                    r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr>{}</p:nvPr></p:nvSpPr><p:spPr/>{body}</p:sp>"#,
                    ph(s)
                ));
            }
        }
    }
    out.push_str("</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>");
    SlideOut { xml: out, images }
}

fn rels(items: &[(String, &str, String)]) -> String {
    let mut out = format!(
        r#"{HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#
    );
    for (id, kind, target) in items {
        out.push_str(&format!(
            r#"<Relationship Id="{id}" Type="{kind}" Target="{}"/>"#,
            esc(target)
        ));
    }
    out.push_str("</Relationships>");
    out
}

fn media_ext(ext: &str) -> (&'static str, &'static str) {
    match ext {
        "png" => ("png", "image/png"),
        "gif" => ("gif", "image/gif"),
        _ => ("jpeg", "image/jpeg"),
    }
}

/// The .pptx bytes of a deck. `media` holds the bytes of its pictures by sha256 (a picture
/// whose bytes are missing leaves its placeholder empty). `created` is an ISO time.
pub fn write(deck: &Deck, media: &HashMap<String, Vec<u8>>, created: &str) -> AppResult<Vec<u8>> {
    let theme = super::theme(&deck.theme_id);
    let all_layouts = layouts();
    let layout_index: HashMap<&str, usize> = all_layouts
        .iter()
        .enumerate()
        .map(|(i, l)| (l.id.as_str(), i + 1))
        .collect();

    // Pictures, once each, in first-use order.
    let mut media_names: HashMap<String, String> = HashMap::new();
    let mut media_files: Vec<(String, &Vec<u8>)> = Vec::new();
    let mut exts: BTreeMap<&str, &str> = BTreeMap::new();
    for s in &deck.slides {
        for slot in s.slots.values() {
            if let Slot::Image { sha256, ext, .. } = slot
                && !media_names.contains_key(sha256)
                && let Some(bytes) = media.get(sha256)
            {
                let (e, mime) = media_ext(ext);
                exts.insert(e, mime);
                let name = format!("image{}.{e}", media_files.len() + 1);
                media_names.insert(sha256.clone(), name.clone());
                media_files.push((name, bytes));
            }
        }
    }

    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let opts = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .last_modified_time(zip::DateTime::default());
    let put =
        |zip: &mut zip::ZipWriter<Cursor<Vec<u8>>>, name: &str, data: &[u8]| -> AppResult<()> {
            zip.start_file(name, opts)?;
            zip.write_all(data)?;
            Ok(())
        };

    // [Content_Types].xml comes first, as Office writes it.
    let mut types = format!(
        r#"{HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>"#
    );
    for (e, mime) in &exts {
        types.push_str(&format!(
            r#"<Default Extension="{e}" ContentType="{mime}"/>"#
        ));
    }
    let ov = |part: &str, ct: &str| {
        format!(
            r#"<Override PartName="{part}" ContentType="application/vnd.openxmlformats-officedocument.{ct}"/>"#
        )
    };
    types.push_str(&ov(
        "/ppt/presentation.xml",
        "presentationml.presentation.main+xml",
    ));
    types.push_str(&ov(
        "/ppt/slideMasters/slideMaster1.xml",
        "presentationml.slideMaster+xml",
    ));
    types.push_str(&ov(
        "/ppt/notesMasters/notesMaster1.xml",
        "presentationml.notesMaster+xml",
    ));
    for i in 1..=all_layouts.len() {
        types.push_str(&ov(
            &format!("/ppt/slideLayouts/slideLayout{i}.xml"),
            "presentationml.slideLayout+xml",
        ));
    }
    let mut notes_count = 0;
    for (i, s) in deck.slides.iter().enumerate() {
        types.push_str(&ov(
            &format!("/ppt/slides/slide{}.xml", i + 1),
            "presentationml.slide+xml",
        ));
        if !s.notes.trim().is_empty() {
            notes_count += 1;
            types.push_str(&ov(
                &format!("/ppt/notesSlides/notesSlide{}.xml", i + 1),
                "presentationml.notesSlide+xml",
            ));
        }
    }
    types.push_str(&ov("/ppt/theme/theme1.xml", "theme+xml"));
    types.push_str(&ov("/ppt/theme/theme2.xml", "theme+xml"));
    types.push_str(&ov("/ppt/presProps.xml", "presentationml.presProps+xml"));
    types.push_str(&ov("/ppt/viewProps.xml", "presentationml.viewProps+xml"));
    types.push_str(&ov(
        "/ppt/tableStyles.xml",
        "presentationml.tableStyles+xml",
    ));
    types.push_str(r#"<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>"#);
    types.push_str(&ov("/docProps/app.xml", "extended-properties+xml"));
    types.push_str("</Types>");
    put(&mut zip, "[Content_Types].xml", types.as_bytes())?;

    put(
        &mut zip,
        "_rels/.rels",
        rels(&[
            ("rId1".into(), &format!("{REL}/officeDocument"), "ppt/presentation.xml".into()),
            (
                "rId2".into(),
                "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
                "docProps/core.xml".into(),
            ),
            ("rId3".into(), &format!("{REL}/extended-properties"), "docProps/app.xml".into()),
        ])
        .as_bytes(),
    )?;

    let created = esc(created);
    let core = format!(
        r#"{HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>{}</dc:title><dc:creator>EduDesk</dc:creator><cp:lastModifiedBy>EduDesk</cp:lastModifiedBy><cp:revision>1</cp:revision><dcterms:created xsi:type="dcterms:W3CDTF">{created}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">{created}</dcterms:modified></cp:coreProperties>"#,
        esc(&deck.title)
    );
    put(&mut zip, "docProps/core.xml", core.as_bytes())?;
    let hidden = deck.slides.iter().filter(|s| s.hidden).count();
    let app = format!(
        r#"{HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>EduDesk</Application><PresentationFormat>Widescreen</PresentationFormat><Slides>{}</Slides><Notes>{notes_count}</Notes><HiddenSlides>{hidden}</HiddenSlides></Properties>"#,
        deck.slides.len()
    );
    put(&mut zip, "docProps/app.xml", app.as_bytes())?;

    // presentation.xml and its relationships.
    let mut pres_rels: Vec<(String, &str, String)> = Vec::new();
    let master_rel = format!("{REL}/slideMaster");
    let notes_master_rel = format!("{REL}/notesMaster");
    let props_rel = format!("{REL}/presProps");
    let view_rel = format!("{REL}/viewProps");
    let theme_rel = format!("{REL}/theme");
    let table_rel = format!("{REL}/tableStyles");
    let slide_rel = format!("{REL}/slide");
    pres_rels.push((
        "rId1".into(),
        &master_rel,
        "slideMasters/slideMaster1.xml".into(),
    ));
    pres_rels.push((
        "rId2".into(),
        &notes_master_rel,
        "notesMasters/notesMaster1.xml".into(),
    ));
    pres_rels.push(("rId3".into(), &props_rel, "presProps.xml".into()));
    pres_rels.push(("rId4".into(), &view_rel, "viewProps.xml".into()));
    pres_rels.push(("rId5".into(), &theme_rel, "theme/theme1.xml".into()));
    pres_rels.push(("rId6".into(), &table_rel, "tableStyles.xml".into()));
    let mut sld_ids = String::new();
    for i in 0..deck.slides.len() {
        let rid = format!("rId{}", i + 10);
        sld_ids.push_str(&format!(r#"<p:sldId id="{}" r:id="{rid}"/>"#, 256 + i));
        pres_rels.push((rid, &slide_rel, format!("slides/slide{}.xml", i + 1)));
    }
    let sld_list = if sld_ids.is_empty() {
        String::new()
    } else {
        format!("<p:sldIdLst>{sld_ids}</p:sldIdLst>")
    };
    let pres = format!(
        r#"{HEAD}<p:presentation {NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="{MASTER_ID}" r:id="rId1"/></p:sldMasterIdLst><p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>{sld_list}<p:sldSz cx="{SLIDE_W}" cy="{SLIDE_H}"/><p:notesSz cx="{NOTES_W}" cy="{NOTES_H}"/><p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr></p:defaultTextStyle></p:presentation>"#
    );
    put(&mut zip, "ppt/presentation.xml", pres.as_bytes())?;
    put(
        &mut zip,
        "ppt/_rels/presentation.xml.rels",
        rels(&pres_rels).as_bytes(),
    )?;
    put(
        &mut zip,
        "ppt/presProps.xml",
        format!(r#"{HEAD}<p:presentationPr {NS}/>"#).as_bytes(),
    )?;
    put(
        &mut zip,
        "ppt/viewProps.xml",
        format!(r#"{HEAD}<p:viewPr {NS}><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>"#).as_bytes(),
    )?;
    put(
        &mut zip,
        "ppt/tableStyles.xml",
        format!(r#"{HEAD}<a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}}"/>"#).as_bytes(),
    )?;
    put(
        &mut zip,
        "ppt/theme/theme1.xml",
        theme_xml(theme, &theme.name).as_bytes(),
    )?;
    let notes_theme = super::theme("clean");
    put(
        &mut zip,
        "ppt/theme/theme2.xml",
        theme_xml(notes_theme, "Notes").as_bytes(),
    )?;

    // Master and layouts.
    put(
        &mut zip,
        "ppt/slideMasters/slideMaster1.xml",
        master_xml(theme, all_layouts.len()).as_bytes(),
    )?;
    let layout_rel = format!("{REL}/slideLayout");
    let mut master_rels: Vec<(String, &str, String)> = (1..=all_layouts.len())
        .map(|i| {
            (
                format!("rId{i}"),
                layout_rel.as_str(),
                format!("../slideLayouts/slideLayout{i}.xml"),
            )
        })
        .collect();
    master_rels.push((
        format!("rId{}", all_layouts.len() + 1),
        &theme_rel,
        "../theme/theme1.xml".into(),
    ));
    put(
        &mut zip,
        "ppt/slideMasters/_rels/slideMaster1.xml.rels",
        rels(&master_rels).as_bytes(),
    )?;
    for (i, l) in all_layouts.iter().enumerate() {
        let n = i + 1;
        put(
            &mut zip,
            &format!("ppt/slideLayouts/slideLayout{n}.xml"),
            layout_xml(l, theme).as_bytes(),
        )?;
        put(
            &mut zip,
            &format!("ppt/slideLayouts/_rels/slideLayout{n}.xml.rels"),
            rels(&[(
                "rId1".into(),
                &master_rel,
                "../slideMasters/slideMaster1.xml".into(),
            )])
            .as_bytes(),
        )?;
    }
    put(
        &mut zip,
        "ppt/notesMasters/notesMaster1.xml",
        notes_master_xml().as_bytes(),
    )?;
    put(
        &mut zip,
        "ppt/notesMasters/_rels/notesMaster1.xml.rels",
        rels(&[("rId1".into(), &theme_rel, "../theme/theme2.xml".into())]).as_bytes(),
    )?;

    // Slides, their notes and pictures.
    let notes_rel = format!("{REL}/notesSlide");
    let image_rel = format!("{REL}/image");
    for (i, s) in deck.slides.iter().enumerate() {
        let n = i + 1;
        let out = slide_xml(s, &media_names);
        put(
            &mut zip,
            &format!("ppt/slides/slide{n}.xml"),
            out.xml.as_bytes(),
        )?;
        let li = layout_index
            .get(s.layout.as_str())
            .copied()
            .unwrap_or_else(|| layout_index["blank"]);
        let mut srels: Vec<(String, &str, String)> = vec![(
            "rId1".into(),
            &layout_rel,
            format!("../slideLayouts/slideLayout{li}.xml"),
        )];
        let has_notes = !s.notes.trim().is_empty();
        if has_notes {
            srels.push((
                "rId2".into(),
                &notes_rel,
                format!("../notesSlides/notesSlide{n}.xml"),
            ));
        }
        for (rid, target) in &out.images {
            srels.push((rid.clone(), &image_rel, target.clone()));
        }
        put(
            &mut zip,
            &format!("ppt/slides/_rels/slide{n}.xml.rels"),
            rels(&srels).as_bytes(),
        )?;
        if has_notes {
            put(
                &mut zip,
                &format!("ppt/notesSlides/notesSlide{n}.xml"),
                notes_xml(&s.notes).as_bytes(),
            )?;
            put(
                &mut zip,
                &format!("ppt/notesSlides/_rels/notesSlide{n}.xml.rels"),
                rels(&[
                    (
                        "rId1".into(),
                        &notes_master_rel,
                        "../notesMasters/notesMaster1.xml".into(),
                    ),
                    ("rId2".into(), &slide_rel, format!("../slides/slide{n}.xml")),
                ])
                .as_bytes(),
            )?;
        }
    }
    for (name, bytes) in &media_files {
        zip.start_file(
            format!("ppt/media/{name}"),
            SimpleFileOptions::default()
                .compression_method(CompressionMethod::Stored)
                .last_modified_time(zip::DateTime::default()),
        )?;
        zip.write_all(bytes)?;
    }
    Ok(zip.finish()?.into_inner())
}
