use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::{Cursor, Read, Write};

use rusqlite::Connection;

use super::pdf::{PdfMode, PdfOptions};
use super::*;
use crate::export::Paper;

fn db() -> Connection {
    let c = crate::ai::test_db();
    c.execute_batch(
        "INSERT INTO courses (id, code, name) VALUES ('c1', 'BIO 201', 'Cell Biology');",
    )
    .unwrap();
    c
}

fn text(list: ListStyle, lines: &[(u8, &str)]) -> Slot {
    Slot::Text {
        list,
        paras: lines.iter().map(|(l, t)| Para::plain(*l, t)).collect(),
    }
}

fn slide(layout: &str, slots: Vec<(&str, Slot)>) -> Slide {
    Slide {
        id: String::new(),
        layout: layout.into(),
        slots: slots.into_iter().map(|(k, v)| (k.to_string(), v)).collect(),
        notes: String::new(),
        hidden: false,
    }
}

fn deck_new(title: &str, slides: Vec<Slide>) -> NewDocument {
    NewDocument {
        kind: "presentation".into(),
        title: title.into(),
        course_id: Some("c1".into()),
        lesson_id: None,
        theme_id: None,
        paper: Paper::A4,
        source: None,
        source_hash: String::new(),
        is_sample: false,
        slides,
        body: Vec::new(),
    }
}

// ───────────────────────────── a tiny PNG for tests ─────────────────────────────

fn crc32(data: &[u8]) -> u32 {
    let mut c = 0xFFFF_FFFFu32;
    for b in data {
        c ^= u32::from(*b);
        for _ in 0..8 {
            c = if c & 1 != 0 {
                0xEDB8_8320 ^ (c >> 1)
            } else {
                c >> 1
            };
        }
    }
    !c
}

/// A valid w × h RGB PNG filled with one colour (zlib "stored" blocks, no compression).
pub(crate) fn png(w: u32, h: u32, rgb: [u8; 3]) -> Vec<u8> {
    // Each row: filter byte 0, then the pixels.
    let row: Vec<u8> = std::iter::once(0).chain((0..w).flat_map(|_| rgb)).collect();
    let raw: Vec<u8> = (0..h).flat_map(|_| row.iter().copied()).collect();
    let mut z = vec![0x78, 0x01];
    for (i, chunk) in raw.chunks(65_535).enumerate() {
        let last = (i + 1) * 65_535 >= raw.len();
        z.push(u8::from(last));
        let len = chunk.len() as u16;
        z.extend_from_slice(&len.to_le_bytes());
        z.extend_from_slice(&(!len).to_le_bytes());
        z.extend_from_slice(chunk);
    }
    let (mut a, mut b) = (1u32, 0u32);
    for x in &raw {
        a = (a + u32::from(*x)) % 65_521;
        b = (b + a) % 65_521;
    }
    z.extend_from_slice(&((b << 16) | a).to_be_bytes());
    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut chunk = |kind: &[u8], data: &[u8]| {
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        let mut body = kind.to_vec();
        body.extend_from_slice(data);
        out.extend_from_slice(&body);
        out.extend_from_slice(&crc32(&body).to_be_bytes());
    };
    let mut ihdr = Vec::new();
    ihdr.extend_from_slice(&w.to_be_bytes());
    ihdr.extend_from_slice(&h.to_be_bytes());
    ihdr.extend_from_slice(&[8, 2, 0, 0, 0]);
    chunk(b"IHDR", &ihdr);
    chunk(b"IDAT", &z);
    chunk(b"IEND", &[]);
    out
}

fn full_deck(img: &StoredImage) -> Vec<Slide> {
    let mut s = vec![
        slide(
            "title",
            vec![
                (
                    "title",
                    text(ListStyle::None, &[(0, "Cellular respiration")]),
                ),
                (
                    "subtitle",
                    text(ListStyle::None, &[(0, "Mitochondria & ATP <intro>")]),
                ),
            ],
        ),
        slide(
            "title_content",
            vec![
                ("title", text(ListStyle::None, &[(0, "Goals")])),
                (
                    "body",
                    Slot::Text {
                        list: ListStyle::Bullet,
                        paras: vec![
                            Para {
                                level: 0,
                                runs: vec![
                                    Run {
                                        text: "Name ".into(),
                                        ..Default::default()
                                    },
                                    Run {
                                        text: "three".into(),
                                        bold: true,
                                        italic: false,
                                    },
                                    Run {
                                        text: " stages".into(),
                                        ..Default::default()
                                    },
                                ],
                            },
                            Para::plain(1, "Where does each happen?"),
                        ],
                    },
                ),
            ],
        ),
        slide(
            "two_content",
            vec![
                ("title", text(ListStyle::None, &[(0, "Compare")])),
                (
                    "body",
                    text(ListStyle::Number, &[(0, "Aerobic"), (0, "36 ATP")]),
                ),
                (
                    "body2",
                    text(ListStyle::Number, &[(0, "Anaerobic"), (0, "2 ATP")]),
                ),
            ],
        ),
        slide(
            "comparison",
            vec![
                ("title", text(ListStyle::None, &[(0, "Plants and animals")])),
                ("head", text(ListStyle::None, &[(0, "Plants")])),
                (
                    "body",
                    text(
                        ListStyle::Bullet,
                        &[(0, "Chloroplasts"), (0, "Mitochondria")],
                    ),
                ),
                ("head2", text(ListStyle::None, &[(0, "Animals")])),
                (
                    "body2",
                    text(ListStyle::Bullet, &[(0, "Mitochondria only")]),
                ),
            ],
        ),
        slide(
            "content_image",
            vec![
                ("title", text(ListStyle::None, &[(0, "A mitochondrion")])),
                (
                    "body",
                    text(ListStyle::Bullet, &[(0, "Outer membrane"), (0, "Cristae")]),
                ),
                (
                    "image",
                    Slot::Image {
                        sha256: img.sha256.clone(),
                        ext: img.ext.clone(),
                        w: img.w,
                        h: img.h,
                        alt: "Diagram of a mitochondrion".into(),
                        fit: Fit::Contain,
                    },
                ),
            ],
        ),
        slide(
            "image_caption",
            vec![
                (
                    "title",
                    text(ListStyle::None, &[(0, "Under the microscope")]),
                ),
                (
                    "image",
                    Slot::Image {
                        sha256: img.sha256.clone(),
                        ext: img.ext.clone(),
                        w: img.w,
                        h: img.h,
                        alt: String::new(),
                        fit: Fit::Cover,
                    },
                ),
                (
                    "caption",
                    text(ListStyle::None, &[(0, "Magnified 10 000 times")]),
                ),
            ],
        ),
        slide(
            "title_only",
            vec![(
                "title",
                text(ListStyle::None, &[(0, "Discuss with a partner")]),
            )],
        ),
        slide(
            "quote",
            vec![
                (
                    "quote",
                    text(ListStyle::None, &[(0, "Every breath feeds your cells.")]),
                ),
                ("attribution", text(ListStyle::None, &[(0, "A teacher")])),
            ],
        ),
        slide(
            "section",
            vec![
                ("title", text(ListStyle::None, &[(0, "Part two")])),
                ("subtitle", text(ListStyle::None, &[(0, "Fermentation")])),
            ],
        ),
        slide("blank", vec![]),
    ];
    s[1].notes = "Ask the class first.\nThen show the diagram.".into();
    s[6].hidden = true;
    s[6].notes = "Only if there is time.".into();
    s
}

fn stored_image(c: &Connection, dir: &std::path::Path) -> StoredImage {
    add_image(c, dir, &png(40, 20, [200, 80, 40])).unwrap()
}

// ───────────────────────────── storage ─────────────────────────────

#[test]
fn create_save_and_conflicts() {
    let mut c = db();
    let d = create(
        &mut c,
        deck_new(
            "  Respiration ",
            vec![slide(
                "title",
                vec![("title", text(ListStyle::None, &[(0, "Hi")]))],
            )],
        ),
    )
    .unwrap();
    assert_eq!(d.meta.title, "Respiration");
    assert_eq!(d.meta.slide_count, 1);
    assert_eq!(d.meta.revision, 1);
    assert!(!d.slides[0].id.is_empty());
    assert_eq!(list(&c).unwrap().len(), 1);
    assert_eq!(
        list(&c).unwrap()[0].first_slide.as_ref().unwrap().title(),
        "Hi"
    );

    // Add a slide, reorder, retitle.
    let mut slides = d.slides.clone();
    slides.insert(0, slide("blank", vec![]));
    let saved = save(
        &mut c,
        &d.meta.id,
        1,
        Changes {
            title: Some("Respiration 2".into()),
            slides: Some(slides),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(saved.revision, 2);
    assert_eq!(saved.slide_ids.len(), 1, "the new slide got an id");
    let got = get(&c, &d.meta.id).unwrap();
    assert_eq!(got.meta.title, "Respiration 2");
    assert_eq!(got.slides.len(), 2);
    assert_eq!(got.slides[0].layout, "blank");
    assert_eq!(got.slides[0].id, saved.slide_ids[0]);
    assert_eq!(
        got.slides[1].id, d.slides[0].id,
        "existing slide keeps its id"
    );

    // A save based on an old revision is refused and changes nothing.
    let err = save(
        &mut c,
        &d.meta.id,
        1,
        Changes {
            title: Some("Stale".into()),
            ..Default::default()
        },
    )
    .unwrap_err();
    assert_eq!(err.code(), "conflict");
    assert_eq!(get(&c, &d.meta.id).unwrap().meta.title, "Respiration 2");

    // Deleting a slide.
    let saved = save(
        &mut c,
        &d.meta.id,
        2,
        Changes {
            slides: Some(vec![got.slides[1].clone()]),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(saved.revision, 3);
    let got = get(&c, &d.meta.id).unwrap();
    assert_eq!(got.slides.len(), 1);
    assert_eq!(got.meta.slide_count, 1);
    let n: i64 = c
        .query_row("SELECT count(*) FROM slides", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 1);
}

#[test]
fn slides_are_checked_against_their_layout() {
    let mut c = db();
    let bad =
        |c: &mut Connection, s: Slide| create(c, deck_new("x", vec![s])).unwrap_err().to_string();
    assert!(bad(&mut c, slide("nope", vec![])).contains("unknown layout"));
    assert!(
        bad(
            &mut c,
            slide(
                "title",
                vec![("body", text(ListStyle::Bullet, &[(0, "x")]))]
            )
        )
        .contains("no “body” box")
    );
    assert!(
        bad(
            &mut c,
            slide(
                "content_image",
                vec![(
                    "image",
                    Slot::Image {
                        sha256: "0".repeat(64),
                        ext: "png".into(),
                        w: 1,
                        h: 1,
                        alt: String::new(),
                        fit: Fit::Contain
                    }
                )]
            )
        )
        .contains("picture is missing")
    );
    assert!(
        bad(
            &mut c,
            slide(
                "content_image",
                vec![("image", text(ListStyle::None, &[(0, "x")]))]
            )
        )
        .contains("holds a picture")
    );
    // Control characters are stripped, line breaks inside a paragraph become spaces, levels clamp,
    // empty boxes are dropped.
    let d = create(
        &mut c,
        deck_new(
            "x",
            vec![slide(
                "title_content",
                vec![
                    ("title", text(ListStyle::None, &[(9, "A\u{1}B\nC")])),
                    (
                        "body",
                        Slot::Text {
                            list: ListStyle::Bullet,
                            paras: vec![Para::default()],
                        },
                    ),
                ],
            )],
        ),
    )
    .unwrap();
    let s = &d.slides[0];
    assert_eq!(s.paras("title")[0].text(), "AB C");
    assert_eq!(s.paras("title")[0].level, 4);
    assert!(!s.slots.contains_key("body"));
    // Unknown kind and theme.
    let mut n = deck_new("x", vec![]);
    n.kind = "poster".into();
    assert!(create(&mut c, n).is_err());
    let mut n = deck_new("x", vec![]);
    n.theme_id = Some("neon".into());
    assert!(create(&mut c, n).is_err());
    assert!(create(&mut c, deck_new("   ", vec![])).is_err());
}

#[test]
fn printables_keep_their_blocks_and_have_no_slides() {
    let mut c = db();
    let mut n = deck_new("Exit ticket", vec![slide("blank", vec![])]);
    n.kind = "worksheet".into();
    n.paper = Paper::UsLetter;
    n.body = samples::sample_handout();
    let d = create(&mut c, n).unwrap();
    assert!(d.slides.is_empty());
    assert_eq!(d.body, samples::sample_handout());
    assert_eq!(d.meta.paper, Paper::UsLetter);
    let err = save(
        &mut c,
        &d.meta.id,
        1,
        Changes {
            slides: Some(vec![]),
            ..Default::default()
        },
    )
    .unwrap_err();
    assert!(err.to_string().contains("Only presentations"));
    save(
        &mut c,
        &d.meta.id,
        1,
        Changes {
            body: Some(vec![Block::Lines { count: 3 }]),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        get(&c, &d.meta.id).unwrap().body,
        vec![Block::Lines { count: 3 }]
    );
}

#[test]
fn duplicate_trash_restore_and_purge() {
    let mut c = db();
    let d = create(&mut c, deck_new("Deck", samples::sample_slides())).unwrap();
    let copy = duplicate(&mut c, &d.meta.id).unwrap();
    assert_eq!(copy.meta.title, "Deck (copy)");
    assert_eq!(copy.slides.len(), d.slides.len());
    assert!(
        copy.slides
            .iter()
            .all(|s| d.slides.iter().all(|o| o.id != s.id))
    );

    use crate::trash::{self, Kind};
    trash::move_to_trash(&mut c, Kind::parse("document").unwrap(), &d.meta.id).unwrap();
    assert_eq!(list(&c).unwrap().len(), 1);
    assert!(get(&c, &d.meta.id).is_err());
    let items = trash::list(&c).unwrap();
    assert!(
        items
            .iter()
            .any(|i| i.kind == "document" && i.title == "Deck")
    );
    trash::restore(&mut c, Kind::Document, &d.meta.id).unwrap();
    assert_eq!(list(&c).unwrap().len(), 2);
    trash::move_to_trash(&mut c, Kind::Document, &d.meta.id).unwrap();
    trash::purge(&mut c, None).unwrap();
    let n: i64 = c
        .query_row(
            "SELECT count(*) FROM slides WHERE document_id = ?1",
            [&d.meta.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(n, 0, "slides go with their document");
    // A course in the Trash hides its documents; deleting it deletes them.
    trash::move_to_trash(&mut c, Kind::Course, "c1").unwrap();
    assert!(list(&c).unwrap().is_empty());
    trash::purge(&mut c, None).unwrap();
    let n: i64 = c
        .query_row("SELECT count(*) FROM documents", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

#[test]
fn versions_snapshot_restore_and_prune() {
    let mut c = db();
    let d = create(&mut c, deck_new("Deck", samples::sample_slides())).unwrap();
    let v = save_version(&mut c, &d.meta.id, " Before class ").unwrap();
    assert_eq!(v.label, "Before class");
    assert_eq!(v.slide_count, 6);
    save(
        &mut c,
        &d.meta.id,
        1,
        Changes {
            title: Some("Changed".into()),
            slides: Some(vec![]),
            ..Default::default()
        },
    )
    .unwrap();
    let back = restore_version(&mut c, &d.meta.id, &v.id).unwrap();
    assert_eq!(back.meta.title, "Deck");
    assert_eq!(back.slides.len(), 6);
    assert_eq!(back.meta.revision, 3);
    let vs = versions(&c, &d.meta.id).unwrap();
    assert_eq!(vs.len(), 2);
    assert!(
        vs.iter()
            .any(|x| x.reason == "before_restore" && x.slide_count == 0)
    );
    // Automatic snapshots are capped; manual ones are kept.
    for _ in 0..25 {
        restore_version(&mut c, &d.meta.id, &v.id).unwrap();
    }
    let vs = versions(&c, &d.meta.id).unwrap();
    assert_eq!(vs.iter().filter(|x| x.reason == "manual").count(), 1);
    assert_eq!(vs.iter().filter(|x| x.reason != "manual").count(), 20);
    delete_version(&mut c, &d.meta.id, &v.id).unwrap();
    assert!(delete_version(&mut c, &d.meta.id, &v.id).is_err());
}

#[test]
fn pictures_are_stored_once_and_kept_while_used() {
    let dir = tempfile::tempdir().unwrap();
    let mut c = db();
    let img = stored_image(&c, dir.path());
    assert_eq!((img.ext.as_str(), img.w, img.h), ("png", 40, 20));
    let again = stored_image(&c, dir.path());
    assert_eq!(again.sha256, img.sha256);
    assert!(add_image(&c, dir.path(), b"not a picture").is_err());

    let d = create(&mut c, deck_new("Deck", full_deck(&img))).unwrap();
    assert_eq!(d.media.get(&img.sha256).map(String::as_str), Some("png"));
    let shas: BTreeSet<String> = [img.sha256.clone()].into();
    assert_eq!(read_images(&c, dir.path(), &shas).unwrap().len(), 1);
    // Cleanup keeps it while a slide or a version uses it.
    assert_eq!(
        crate::library::remove_unused_files(&c, dir.path()).unwrap(),
        0
    );
    save_version(&mut c, &d.meta.id, "v").unwrap();
    save(
        &mut c,
        &d.meta.id,
        1,
        Changes {
            slides: Some(vec![]),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(
        crate::library::remove_unused_files(&c, dir.path()).unwrap(),
        0,
        "a version still uses it"
    );
    let v = versions(&c, &d.meta.id).unwrap();
    delete_version(&mut c, &d.meta.id, &v[0].id).unwrap();
    assert_eq!(
        crate::library::remove_unused_files(&c, dir.path()).unwrap(),
        1
    );
}

#[test]
fn image_headers() {
    assert_eq!(image_info(&png(3, 7, [0, 0, 0])), Some(("png", 3, 7)));
    let mut gif = b"GIF89a".to_vec();
    gif.extend_from_slice(&[10, 0, 5, 0, 0, 0, 0]);
    assert_eq!(image_info(&gif), Some(("gif", 10, 5)));
    // A JPEG: SOI, an APP0 segment, then SOF0 with height 300 and width 400.
    let jpg = [
        0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00, 0xFF, 0xC0, 0x00, 0x11, 0x08, 0x01, 0x2C,
        0x01, 0x90, 0x03,
    ];
    assert_eq!(image_info(&jpg), Some(("jpg", 400, 300)));
    assert_eq!(image_info(b"\xFF\xD8\xFF"), None);
    assert_eq!(image_info(b"<svg/>"), None);
}

#[test]
fn samples_are_added_once_and_removed_with_sample_data() {
    let mut c = db();
    assert_eq!(samples::add_samples(&mut c).unwrap(), 0, "no sample course");
    c.execute("UPDATE courses SET is_sample = 1", []).unwrap();
    assert_eq!(samples::add_samples(&mut c).unwrap(), 2);
    assert_eq!(samples::add_samples(&mut c).unwrap(), 0);
    assert!(crate::repo::has_sample_data(&c).unwrap());
    crate::repo::remove_sample(&mut c).unwrap();
    let n: i64 = c
        .query_row("SELECT count(*) FROM documents", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

// ───────────────────────────── shrink to fit ─────────────────────────────

#[test]
fn fit_matches_the_shared_cases() {
    #[derive(serde::Deserialize)]
    struct P {
        level: u8,
        text: String,
    }
    #[derive(serde::Deserialize)]
    struct Case {
        name: String,
        layout: String,
        slot: String,
        list: ListStyle,
        paras: Vec<P>,
        lines: Vec<u32>,
        scale: f64,
    }
    #[derive(serde::Deserialize)]
    struct File {
        cases: Vec<Case>,
    }
    let f: File =
        serde_json::from_str(include_str!("../../../src/core/documents/fit-cases.json")).unwrap();
    assert!(f.cases.len() >= 10);
    for case in f.cases {
        let def = layout(&case.layout).unwrap().slot(&case.slot).unwrap();
        let paras: Vec<Para> = case
            .paras
            .iter()
            .map(|p| Para::plain(p.level, &p.text))
            .collect();
        for (p, want) in paras.iter().zip(&case.lines) {
            let size = f64::from(def.sizes[usize::from(p.level)]);
            let avail = f64::from(def.w) - 2.0 * fit::INSET_X - fit::indent(case.list, p.level);
            assert_eq!(
                fit::lines(&p.text(), avail.max(size), size),
                *want,
                "{}",
                case.name
            );
        }
        assert_eq!(
            fit::fit_scale(def, case.list, &paras),
            case.scale,
            "{}",
            case.name
        );
    }
}

#[test]
fn layouts_and_themes_are_consistent() {
    let ids: BTreeSet<&str> = layouts().iter().map(|l| l.id.as_str()).collect();
    assert_eq!(ids.len(), 10);
    for l in layouts() {
        let mut idx = BTreeSet::new();
        for s in &l.slots {
            assert!(idx.insert(s.idx), "{}: idx {} twice", l.id, s.idx);
            assert!(
                s.x >= 0.0 && s.y >= 0.0 && s.x + s.w <= 960.0 && s.y + s.h <= 540.0,
                "{} {}",
                l.id,
                s.name
            );
            assert!(matches!(s.kind.as_str(), "text" | "image"));
            assert!(matches!(s.anchor.as_str(), "t" | "ctr" | "b"));
            assert!(matches!(s.align.as_str(), "l" | "ctr" | "r"));
        }
    }
    assert_eq!(themes().len(), 6);
    for t in themes() {
        for c in [&t.background, &t.text, &t.heading, &t.accent, &t.muted] {
            assert!(
                c.len() == 6 && c.chars().all(|x| x.is_ascii_hexdigit()),
                "{}",
                t.id
            );
        }
    }
    assert_eq!(theme("missing").id, "clean");
}

// ───────────────────────────── PowerPoint ─────────────────────────────

fn unzip(bytes: &[u8]) -> BTreeMap<String, Vec<u8>> {
    let mut z = zip::ZipArchive::new(Cursor::new(bytes.to_vec())).unwrap();
    let mut out = BTreeMap::new();
    for i in 0..z.len() {
        let mut f = z.by_index(i).unwrap();
        let mut b = Vec::new();
        f.read_to_end(&mut b).unwrap();
        out.insert(f.name().unwrap().to_string(), b);
    }
    out
}

fn well_formed(name: &str, xml: &str) {
    let mut r = quick_xml::Reader::from_str(xml);
    let mut depth = 0i32;
    loop {
        match r.read_event() {
            Ok(quick_xml::events::Event::Start(_)) => depth += 1,
            Ok(quick_xml::events::Event::End(_)) => depth -= 1,
            Ok(quick_xml::events::Event::Eof) => break,
            Err(e) => panic!("{name}: {e}"),
            _ => {}
        }
    }
    assert_eq!(depth, 0, "{name}");
}

fn attr_values(xml: &str, attr: &str) -> Vec<String> {
    let re = regex::Regex::new(&format!(r#"\s{}="([^"]*)""#, regex::escape(attr))).unwrap();
    re.captures_iter(xml).map(|c| c[1].to_string()).collect()
}

fn media_for(c: &Connection, dir: &std::path::Path, deck: &Deck) -> HashMap<String, Vec<u8>> {
    read_images(c, dir, &deck.image_shas()).unwrap()
}

#[test]
fn pptx_package_is_valid() {
    let dir = tempfile::tempdir().unwrap();
    let mut c = db();
    let img = stored_image(&c, dir.path());
    let d = create(&mut c, deck_new("Respiration & <ATP>", full_deck(&img))).unwrap();
    let deck = d.deck();
    let media = media_for(&c, dir.path(), &deck);
    let bytes = pptx_write::write(&deck, &media, "2026-12-18T10:00:00Z").unwrap();
    assert_eq!(
        bytes,
        pptx_write::write(&deck, &media, "2026-12-18T10:00:00Z").unwrap(),
        "same bytes every time"
    );
    let parts = unzip(&bytes);
    assert_eq!(
        parts.keys().next().map(String::as_str),
        Some("[Content_Types].xml")
    );

    // Every XML part is well formed.
    for (name, b) in &parts {
        if name.ends_with(".xml") || name.ends_with(".rels") {
            well_formed(name, std::str::from_utf8(b).unwrap());
        }
    }
    // Every part has a content type, by override or by extension.
    let types = String::from_utf8(parts["[Content_Types].xml"].clone()).unwrap();
    let overrides: BTreeSet<String> = attr_values(&types, "PartName").into_iter().collect();
    let defaults: BTreeSet<String> = attr_values(&types, "Extension").into_iter().collect();
    for name in parts.keys() {
        if name == "[Content_Types].xml" {
            continue;
        }
        let ext = name.rsplit('.').next().unwrap();
        assert!(
            overrides.contains(&format!("/{name}")) || defaults.contains(ext),
            "no content type for {name}"
        );
    }
    for o in &overrides {
        assert!(
            parts.contains_key(&o[1..]),
            "override for a missing part {o}"
        );
    }
    // Every relationship points at a part that exists.
    for (name, b) in &parts {
        if !name.ends_with(".rels") {
            continue;
        }
        let xml = std::str::from_utf8(b).unwrap();
        let dir = name
            .trim_end_matches(".rels")
            .rsplit_once("_rels/")
            .map(|(d, _)| d.trim_end_matches('/'))
            .unwrap_or("");
        for t in attr_values(xml, "Target") {
            let mut path: Vec<&str> = dir.split('/').filter(|p| !p.is_empty()).collect();
            for p in t.split('/') {
                if p == ".." {
                    path.pop();
                } else {
                    path.push(p);
                }
            }
            let full = path.join("/");
            assert!(parts.contains_key(&full), "{name} points at missing {full}");
        }
        let ids = attr_values(xml, "Id");
        assert_eq!(
            ids.len(),
            ids.iter().collect::<BTreeSet<_>>().len(),
            "{name}: repeated Id"
        );
    }
    // Ids: shapes unique per slide, layout ids unique and large, slide ids ≥ 256.
    let shape_id = regex::Regex::new(r#"<p:cNvPr id="(\d+)""#).unwrap();
    for (name, b) in &parts {
        if name.starts_with("ppt/slides/slide")
            || name.starts_with("ppt/slideLayouts/slideLayout") && name.ends_with(".xml")
        {
            let xml = std::str::from_utf8(b).unwrap();
            let ids: Vec<String> = shape_id
                .captures_iter(xml)
                .map(|c| c[1].to_string())
                .collect();
            assert_eq!(
                ids.len(),
                ids.iter().collect::<BTreeSet<_>>().len(),
                "{name}: repeated shape id"
            );
        }
    }
    let master = std::str::from_utf8(&parts["ppt/slideMasters/slideMaster1.xml"]).unwrap();
    let layout_ids: Vec<u64> = regex::Regex::new(r#"<p:sldLayoutId id="(\d+)""#)
        .unwrap()
        .captures_iter(master)
        .map(|c| c[1].parse().unwrap())
        .collect();
    assert_eq!(layout_ids.len(), 10);
    assert!(layout_ids.iter().all(|i| *i > 2_147_483_648));
    let pres = std::str::from_utf8(&parts["ppt/presentation.xml"]).unwrap();
    let sld: Vec<u64> = regex::Regex::new(r#"<p:sldId id="(\d+)""#)
        .unwrap()
        .captures_iter(pres)
        .map(|c| c[1].parse().unwrap())
        .collect();
    assert_eq!(sld, (256..266).collect::<Vec<_>>());
    // Hidden slide, notes, picture, escaping.
    let s7 = std::str::from_utf8(&parts["ppt/slides/slide7.xml"]).unwrap();
    assert!(s7.contains(r#"<p:sld "#) && s7.contains(r#" show="0""#));
    assert!(parts.contains_key("ppt/notesSlides/notesSlide2.xml"));
    assert!(!parts.contains_key("ppt/notesSlides/notesSlide1.xml"));
    assert!(parts.contains_key("ppt/media/image1.png"));
    assert_eq!(
        parts.keys().filter(|k| k.starts_with("ppt/media/")).count(),
        1,
        "one copy of the picture"
    );
    let s1 = std::str::from_utf8(&parts["ppt/slides/slide1.xml"]).unwrap();
    assert!(s1.contains("Mitochondria &amp; ATP &lt;intro&gt;"));
    let core = std::str::from_utf8(&parts["docProps/core.xml"]).unwrap();
    assert!(
        core.contains("Respiration &amp; &lt;ATP&gt;") && core.contains("2026-12-18T10:00:00Z")
    );
    // Theme: three of each style, fonts for all scripts.
    let theme = std::str::from_utf8(&parts["ppt/theme/theme1.xml"]).unwrap();
    for list in ["fillStyleLst", "bgFillStyleLst"] {
        let inner = theme
            .split(&format!("<a:{list}>"))
            .nth(1)
            .unwrap()
            .split(&format!("</a:{list}>"))
            .next()
            .unwrap();
        assert_eq!(inner.matches("<a:solidFill>").count(), 3, "{list}");
    }
    assert_eq!(theme.matches("<a:ln ").count(), 3);
    assert_eq!(theme.matches("<a:effectStyle>").count(), 3);
    assert_eq!(theme.matches("<a:ea ").count(), 2);
}

#[test]
fn pptx_round_trip_keeps_the_content() {
    let dir = tempfile::tempdir().unwrap();
    let mut c = db();
    let img = stored_image(&c, dir.path());
    let d = create(&mut c, deck_new("Respiration", full_deck(&img))).unwrap();
    let deck = d.deck();
    let bytes = pptx_write::write(
        &deck,
        &media_for(&c, dir.path(), &deck),
        "2026-12-18T10:00:00Z",
    )
    .unwrap();
    let back = pptx_read::read(bytes).unwrap();
    assert_eq!(back.title, "Respiration");
    assert_eq!(back.slides.len(), deck.slides.len());
    assert_eq!(back.images.len(), 1);
    assert_eq!(back.images[0].sha256, img.sha256);
    for (a, b) in deck.slides.iter().zip(&back.slides) {
        assert_eq!(b.layout, a.layout, "layout of {:?}", a.title());
        assert_eq!(a.notes, b.notes);
        assert_eq!(a.hidden, b.hidden);
        assert_eq!(
            a.slots.keys().collect::<Vec<_>>(),
            b.slots.keys().collect::<Vec<_>>(),
            "{}",
            a.layout
        );
        for (name, slot) in &a.slots {
            match (slot, b.slots.get(name)) {
                (
                    Slot::Text { list, paras },
                    Some(Slot::Text {
                        list: l2,
                        paras: p2,
                    }),
                ) => {
                    assert_eq!(paras, p2, "{} {name}", a.layout);
                    if paras.len() > 1 {
                        assert_eq!(list, l2, "{} {name}", a.layout);
                    }
                }
                (
                    Slot::Image { sha256, alt, .. },
                    Some(Slot::Image {
                        sha256: s2,
                        alt: a2,
                        ..
                    }),
                ) => {
                    assert_eq!(sha256, s2);
                    assert_eq!(alt, a2);
                }
                (_, other) => panic!("{} {name}: {other:?}", a.layout),
            }
        }
    }
    let kinds: Vec<&str> = back.report.iter().map(|r| r.kind.as_str()).collect();
    assert_eq!(
        kinds,
        vec!["master_replaced"],
        "nothing lost on our own files"
    );
}

/// A presentation the way other programs write it: odd paths, a group, a table, a chart,
/// SmartArt, a loose text box, an EMF picture, animations and a 4:3 page.
fn foreign_pptx() -> Vec<u8> {
    let p = r#"xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main""#;
    let sp = |id: u32, ph: &str, x: i64, y: i64, paras: &str| {
        format!(
            r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="s{id}"/><p:cNvSpPr/><p:nvPr>{ph}</p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="3000000" cy="2000000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/>{paras}</p:txBody></p:sp>"#
        )
    };
    let para = |t: &str| {
        format!(
            r#"<a:p><a:r><a:rPr lang="en-US" sz="2000"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></a:rPr><a:t>{t}</a:t></a:r></a:p>"#
        )
    };
    let slide1 = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><p:sld {p}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{t}{b}<p:grpSp><p:nvGrpSpPr><p:cNvPr id="9" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{loose}<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="10" name="line"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr/></p:cxnSp></p:grpSp><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="t"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="5000000"/><a:ext cx="100" cy="100"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tr h="1"><a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>Stage</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:t>ATP</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="6" name="c"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></p:graphicFrame><p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="7" name="d"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"/></a:graphic></p:graphicFrame><p:pic><p:nvPicPr><p:cNvPr id="8" name="emf"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId9"/></p:blipFill><p:spPr/></p:pic></p:spTree></p:cSld><p:timing><p:tnLst><p:par/></p:tnLst></p:timing></p:sld>"#,
        t = sp(
            2,
            r#"<p:ph type="title"/>"#,
            0,
            0,
            &para("Foreign &amp; old")
        ),
        b = sp(
            3,
            r#"<p:ph idx="1"/>"#,
            0,
            1000000,
            &format!("{}{}", para("Left one"), para("Left two"))
        ),
        loose = sp(4, "", 6000000, 1000000, &para("Right box")),
    );
    let slide2 = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><p:sld {p} show="0"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>{t}</p:spTree></p:cSld></p:sld>"#,
        t = sp(2, r#"<p:ph type="ctrTitle"/>"#, 0, 0, &para("The end")),
    );
    let layout = format!(
        r#"<?xml version="1.0"?><p:sldLayout {p} type="obj"><p:cSld><p:spTree/></p:cSld></p:sldLayout>"#
    );
    let rels = |items: &[(&str, &str, &str)]| {
        let mut s = String::from(
            r#"<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
        );
        for (id, ty, t) in items {
            s.push_str(&format!(r#"<Relationship Id="{id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{ty}" Target="{t}"/>"#));
        }
        s.push_str("</Relationships>");
        s
    };
    let files: Vec<(&str, Vec<u8>)> = vec![
        ("[Content_Types].xml", b"<?xml version=\"1.0\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"/>".to_vec()),
        ("_rels/.rels", rels(&[("rId1", "officeDocument", "/deck/main.xml")]).into_bytes()),
        ("deck/main.xml", format!(r#"<?xml version="1.0"?><p:presentation {p}><p:sldIdLst><p:sldId id="300" r:id="rId7"/><p:sldId id="301" r:id="rId8"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>"#).into_bytes()),
        ("deck/_rels/main.xml.rels", rels(&[("rId7", "slide", "s/one.xml"), ("rId8", "slide", "s/two.xml")]).into_bytes()),
        ("deck/s/one.xml", slide1.into_bytes()),
        ("deck/s/_rels/one.xml.rels", rels(&[("rId1", "slideLayout", "../l/l1.xml"), ("rId9", "image", "../m/pic.emf"), ("rId3", "notesSlide", "../n/n1.xml")]).into_bytes()),
        ("deck/s/two.xml", slide2.into_bytes()),
        ("deck/l/l1.xml", layout.into_bytes()),
        ("deck/m/pic.emf", vec![1, 0, 0, 0, 0, 0]),
        ("deck/n/n1.xml", format!(r#"<?xml version="1.0"?><p:notes {p}><p:cSld><p:spTree><p:sp><p:nvSpPr><p:cNvPr id="2" name="n"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Say hello</a:t></a:r></a:p><a:p><a:r><a:t>then wave</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>"#).into_bytes()),
    ];
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in files {
        z.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        z.write_all(&data).unwrap();
    }
    z.finish().unwrap().into_inner()
}

#[test]
fn pptx_import_reports_what_it_could_not_keep() {
    let got = pptx_read::read(foreign_pptx()).unwrap();
    assert_eq!(got.slides.len(), 2);
    assert_eq!(got.title, "Foreign & old");
    let s1 = &got.slides[0];
    assert_eq!(s1.layout, "two_content");
    assert_eq!(s1.paras("title")[0].text(), "Foreign & old");
    let left: Vec<String> = s1.paras("body").iter().map(Para::text).collect();
    assert_eq!(left, vec!["Left one", "Left two", "Stage | ATP"]);
    assert_eq!(s1.paras("body2")[0].text(), "Right box");
    assert_eq!(s1.notes, "Say hello\nthen wave");
    assert!(!s1.hidden);
    let s2 = &got.slides[1];
    assert_eq!(s2.layout, "title");
    assert!(s2.hidden);
    assert!(got.images.is_empty());
    let report: BTreeMap<&str, Vec<usize>> = got
        .report
        .iter()
        .map(|r| (r.kind.as_str(), r.slides.clone()))
        .collect();
    assert_eq!(
        report.get("formatting_simplified"),
        Some(&vec![1, 2]),
        "red text on both slides"
    );
    for kind in [
        "table_flattened",
        "chart_dropped",
        "smartart_dropped",
        "shape_dropped",
        "animations_ignored",
        "image_dropped",
        "text_boxes_merged",
    ] {
        assert_eq!(report.get(kind), Some(&vec![1]), "{kind}: {report:?}");
    }
    assert!(report.contains_key("aspect_converted"));
    assert!(report.contains_key("master_replaced"));
}

#[test]
fn pptx_import_refuses_bad_files() {
    let msg = |b: Vec<u8>| pptx_read::read(b).unwrap_err().to_string();
    assert!(msg(vec![0xD0, 0xCF, 0x11, 0xE0, 0, 0]).contains(".ppt"));
    assert!(msg(b"hello".to_vec()).contains("not a PowerPoint"));
    assert!(msg(b"PK\x03\x04broken".to_vec()).contains("damaged"));
    // A DOCTYPE (entity expansion attacks) is refused.
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let o = zip::write::SimpleFileOptions::default();
    z.start_file("_rels/.rels", o).unwrap();
    z.write_all(br#"<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><Relationships/>"#)
        .unwrap();
    let bytes = z.finish().unwrap().into_inner();
    assert!(msg(bytes).contains("document type"));
    // A zip that is not a presentation.
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    z.start_file("word/document.xml", o).unwrap();
    z.write_all(b"<w/>").unwrap();
    assert!(msg(z.finish().unwrap().into_inner()).contains("not a PowerPoint presentation"));
}

// ───────────────────────────── PDF ─────────────────────────────

#[test]
fn slide_pdfs_in_all_three_modes() {
    let dir = tempfile::tempdir().unwrap();
    let mut c = db();
    let img = stored_image(&c, dir.path());
    let d = create(&mut c, deck_new("Respiration", full_deck(&img))).unwrap();
    let deck = d.deck();
    let media = media_for(&c, dir.path(), &deck);
    let pdf = |mode, include_hidden| {
        pdf::to_pdf(
            &deck,
            &media,
            PdfOptions {
                mode,
                include_hidden,
                paper: Paper::A4,
            },
        )
        .unwrap()
    };
    let pages = |b: &[u8]| {
        let f = dir.path().join("x.pdf");
        std::fs::write(&f, b).unwrap();
        crate::extract::pages(&f, "pdf").unwrap().1
    };
    let slides = pdf(PdfMode::Slides, false);
    let p = pages(&slides);
    assert_eq!(p.len(), 9, "the hidden slide is left out");
    assert!(p[0].contains("Cellular respiration"));
    assert!(
        p[1].contains("three") && p[1].contains("Where does each happen?"),
        "{:?}",
        p[1]
    );
    assert!(!p.iter().any(|t| t.contains("Discuss with a partner")));
    assert_eq!(pages(&pdf(PdfMode::Slides, true)).len(), 10);
    let handout = pages(&pdf(PdfMode::Handout, false));
    assert_eq!(handout.len(), 2, "six slides a page");
    let notes = pages(&pdf(PdfMode::Notes, false));
    assert_eq!(notes.len(), 9);
    assert!(notes[1].contains("Ask the class first."));
    // Typst code in the text stays text.
    let mut evil = deck.clone();
    evil.slides[0].slots.insert(
        "title".into(),
        text(
            ListStyle::None,
            &[(0, "#set page(width: 1pt) $x$ \\ \"q\"")],
        ),
    );
    let b = pdf::to_pdf(
        &evil,
        &media,
        PdfOptions {
            mode: PdfMode::Slides,
            include_hidden: false,
            paper: Paper::UsLetter,
        },
    )
    .unwrap();
    assert!(pages(&b)[0].contains("#set page"));
}

/// Writes the sample deck to EDUDESK_PPTX_SAMPLE (a folder) as .pptx and the three PDFs, to look
/// at in PowerPoint (scripts/verify-pptx.ps1). Run with `cargo test export_deck_sample -- --ignored`.
#[test]
#[ignore]
fn export_deck_sample() {
    let out = std::path::PathBuf::from(
        std::env::var("EDUDESK_PPTX_SAMPLE").expect("EDUDESK_PPTX_SAMPLE"),
    );
    std::fs::create_dir_all(&out).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let mut c = db();
    // The small deck PowerPoint re-saves for the import fixture (src/documents/fixtures).
    let small_img = add_image(&c, dir.path(), &png(8, 5, [40, 120, 200])).unwrap();
    let small = create(
        &mut c,
        deck_new("Saved by PowerPoint", full_deck(&small_img)),
    )
    .unwrap()
    .deck();
    let media = media_for(&c, dir.path(), &small);
    std::fs::write(
        out.join("deck-small.pptx"),
        pptx_write::write(&small, &media, "2026-12-18T10:00:00Z").unwrap(),
    )
    .unwrap();
    let img = add_image(&c, dir.path(), &png(320, 200, [40, 120, 200])).unwrap();
    let mut slides = samples::sample_slides();
    slides.extend(full_deck(&img));
    for theme in themes() {
        let mut n = deck_new(&format!("Sample deck ({})", theme.name), slides.clone());
        n.theme_id = Some(theme.id.clone());
        let d = create(&mut c, n).unwrap();
        let deck = d.deck();
        let media = media_for(&c, dir.path(), &deck);
        std::fs::write(
            out.join(format!("deck-{}.pptx", theme.id)),
            pptx_write::write(&deck, &media, "2026-12-18T10:00:00Z").unwrap(),
        )
        .unwrap();
        if theme.id == "clean" || theme.id == "dark" {
            for (mode, name) in [
                (PdfMode::Slides, "slides"),
                (PdfMode::Handout, "handout"),
                (PdfMode::Notes, "notes"),
            ] {
                let b = pdf::to_pdf(
                    &deck,
                    &media,
                    PdfOptions {
                        mode,
                        include_hidden: true,
                        paper: Paper::A4,
                    },
                )
                .unwrap();
                std::fs::write(out.join(format!("deck-{}-{name}.pdf", theme.id)), b).unwrap();
            }
        }
    }
}

/// Our own export, edited and saved again by PowerPoint (scripts/verify-pptx.ps1): PowerPoint
/// rewrites every part in its own way; the slides must still come back on their layouts.
#[test]
fn pptx_saved_by_powerpoint_imports_cleanly() {
    let got =
        pptx_read::read(include_bytes!("fixtures/saved-by-powerpoint.pptx").to_vec()).unwrap();
    let layouts: Vec<&str> = got.slides.iter().map(|s| s.layout.as_str()).collect();
    assert_eq!(
        layouts,
        vec![
            "title",
            "title_content",
            "two_content",
            "comparison",
            "content_image",
            "image_caption",
            "title_only",
            "quote",
            "section",
            "blank"
        ]
    );
    assert_eq!(got.slides[2].title(), "Compare (edited in PowerPoint)");
    let body: Vec<String> = got.slides[1].paras("body").iter().map(Para::text).collect();
    // The edit left an empty paragraph (an extra paragraph mark); inner blank lines are kept.
    assert_eq!(
        body,
        vec!["Name all three stages", "", "Where does each happen?"]
    );
    assert_eq!(got.slides[1].paras("body")[2].level, 1);
    assert_eq!(
        got.slides[1].notes,
        "Ask the class first.\nThen show the diagram."
    );
    assert!(got.slides[6].hidden);
    assert_eq!(got.images.len(), 1);
    assert!(matches!(
        got.slides[4].slots.get("image"),
        Some(Slot::Image { w: 8, h: 5, .. })
    ));
    let kinds: Vec<&str> = got.report.iter().map(|r| r.kind.as_str()).collect();
    assert_eq!(kinds, vec!["master_replaced"], "{:?}", got.report);
}

#[test]
fn changes_tell_a_cleared_course_from_a_missing_one() {
    let left_out: Changes = serde_json::from_str("{}").unwrap();
    assert_eq!(left_out.course_id, None);
    let cleared: Changes = serde_json::from_str(r#"{"courseId": null}"#).unwrap();
    assert_eq!(cleared.course_id, Some(None));
    let set: Changes = serde_json::from_str(r#"{"courseId": "c1"}"#).unwrap();
    assert_eq!(set.course_id, Some(Some("c1".into())));
}
