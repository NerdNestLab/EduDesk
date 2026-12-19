use rusqlite::Connection;

use super::*;
use crate::export::Paper;
use crate::trash::{self, Kind};

fn db() -> Connection {
    let c = crate::ai::test_db();
    c.execute_batch(
        "INSERT INTO courses (id, code, name, room) VALUES ('c1', 'BIO 201', 'Cell Biology', 'Lab 3');
         INSERT INTO students (id, given_name, family_name, preferred_name, pronouns, support_notes, status) VALUES
           ('s1', 'Maria', 'López', '', 'she/her', 'Extra time on tests', 'active'),
           ('s2', 'Thomas', 'Chen', 'Tom', '', '', 'active'),
           ('s3', 'Ana', 'Gray', '', '', '', 'left');
         INSERT INTO enrollments (student_id, course_id, left_on) VALUES ('s1', 'c1', NULL), ('s2', 'c1', NULL), ('s3', 'c1', '2026-01-10');
         INSERT INTO student_groups (id, course_id, set_name, name) VALUES ('g1', 'c1', 'Lab pairs', 'Pair A');
         INSERT INTO group_members (group_id, student_id) VALUES ('g1', 's1');",
    )
    .unwrap();
    c
}

fn class(key: &str) -> PacketClass {
    PacketClass {
        key: key.into(),
        course_id: Some("c1".into()),
        lesson_id: None,
        start: Some("09:00".into()),
        end: Some("09:50".into()),
        title: " BIO 201 ".into(),
        location: "Lab 3".into(),
        instructions: "  Take the register.  ".into(),
        include: true,
    }
}

fn new(c: &mut Connection) -> Packet {
    create(
        c,
        NewPacket {
            title: " Substitute plan, 2026-03-02 ".into(),
            date: "2026-03-02".into(),
            content: PacketContent {
                message: " Thank you ".into(),
                classes: vec![class("event:e1:2026-03-02")],
                info_keys: vec!["arrival".into(), "nonsense".into(), "arrival".into()],
                ..PacketContent::default()
            },
            roster: RosterOptions::default(),
            is_sample: false,
        },
    )
    .unwrap()
}

#[test]
fn create_tidies_and_lists() {
    let mut c = db();
    let p = new(&mut c);
    assert_eq!(p.meta.title, "Substitute plan, 2026-03-02");
    assert_eq!(p.content.message, "Thank you");
    assert_eq!(p.content.classes[0].title, "BIO 201");
    assert_eq!(p.content.classes[0].instructions, "Take the register.");
    assert_eq!(p.content.info_keys, vec!["arrival".to_string()]);
    assert_eq!(p.meta.classes, 1);
    assert_eq!(p.meta.revision, 1);
    let all = list(&c).unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].id, p.meta.id);
}

#[test]
fn rejects_bad_input() {
    let mut c = db();
    let bad_date = create(
        &mut c,
        NewPacket {
            title: "x".into(),
            date: "2026-02-30".into(),
            content: PacketContent::default(),
            roster: RosterOptions::default(),
            is_sample: false,
        },
    );
    assert!(matches!(bad_date, Err(AppError::Validation(_))));
    let mut content = PacketContent {
        classes: vec![PacketClass {
            start: Some("10:00".into()),
            end: Some("09:00".into()),
            ..class("k")
        }],
        ..PacketContent::default()
    };
    assert!(check_content(&mut content).is_err());
    content.classes[0].start = Some("9am".into());
    assert!(check_content(&mut content).is_err());
    let mut roster = RosterOptions {
        names: "nicknames".into(),
        ..RosterOptions::default()
    };
    assert!(check_roster(&mut roster).is_err());
    assert!(matches!(
        create(
            &mut c,
            NewPacket {
                title: "  ".into(),
                date: "2026-03-02".into(),
                content: PacketContent::default(),
                roster: RosterOptions::default(),
                is_sample: false,
            }
        ),
        Err(AppError::Validation(_))
    ));
}

#[test]
fn save_checks_the_revision() {
    let mut c = db();
    let p = new(&mut c);
    let saved = save(
        &mut c,
        &p.meta.id,
        1,
        PacketPatch {
            date: Some("2026-03-03".into()),
            roster: Some(RosterOptions {
                courses: vec!["c1".into(), "c1".into()],
                ..RosterOptions::default()
            }),
            ..PacketPatch::default()
        },
    )
    .unwrap();
    assert_eq!(saved.meta.revision, 2);
    assert_eq!(saved.meta.date, "2026-03-03");
    assert_eq!(saved.roster.courses, vec!["c1".to_string()]);
    let stale = save(&mut c, &p.meta.id, 1, PacketPatch::default());
    assert!(matches!(stale, Err(AppError::Conflict(_))));
}

#[test]
fn duplicate_moves_the_date_into_the_title() {
    let mut c = db();
    let p = new(&mut c);
    let d = duplicate(&mut c, &p.meta.id, "2026-03-09").unwrap();
    assert_eq!(d.meta.title, "Substitute plan, 2026-03-09");
    assert_eq!(d.meta.date, "2026-03-09");
    assert_eq!(d.content.classes, p.content.classes);
    assert_ne!(d.meta.id, p.meta.id);
}

#[test]
fn info_keeps_every_section_and_checks_the_base() {
    let mut c = db();
    let empty = get_info(&c).unwrap();
    assert_eq!(empty.sections.len(), INFO_SECTIONS.len());
    assert_eq!(empty.updated_at, "");
    let saved = save_info(
        &mut c,
        vec![InfoSection {
            key: "emergency".into(),
            title: "ignored".into(),
            text: " Fire exit: back stairs. ".into(),
        }],
        "",
    )
    .unwrap();
    let emergency = saved
        .sections
        .iter()
        .find(|s| s.key == "emergency")
        .unwrap();
    assert_eq!(emergency.text, "Fire exit: back stairs.");
    assert_eq!(emergency.title, "Emergency procedures");
    // A save from a window that loaded the empty info does not overwrite this one.
    assert!(matches!(
        save_info(&mut c, vec![], ""),
        Err(AppError::Conflict(_))
    ));
    assert!(
        save_info(
            &mut c,
            vec![InfoSection {
                key: "passwords".into(),
                ..InfoSection::default()
            }],
            &saved.updated_at
        )
        .is_err()
    );
}

#[test]
fn roster_info_counts_without_names() {
    let c = db();
    let info = roster_info(&c, &["c1".into()]).unwrap();
    assert_eq!(info[0].students, 2, "a student who left is not counted");
    assert_eq!(info[0].with_support_notes, 1);
    assert_eq!(info[0].with_pronouns, 1);
    assert_eq!(info[0].group_sets, vec!["Lab pairs".to_string()]);
    let json = serde_json::to_string(&info).unwrap();
    assert!(!json.contains("Maria") && !json.contains("Chen"));
}

fn texts(blocks: &[Block]) -> String {
    let mut out = String::new();
    for b in blocks {
        match b {
            Block::Heading { text, .. } => out.push_str(text),
            Block::Paragraph { runs } => runs.iter().for_each(|r| out.push_str(&r.text)),
            Block::Table { header, rows, .. } => {
                out.push_str(&header.join("|"));
                rows.iter().for_each(|r| out.push_str(&r.join("|")));
            }
            _ => {}
        }
        out.push('\n');
    }
    out
}

#[test]
fn class_lists_follow_the_options() {
    let c = db();
    assert!(
        class_list_blocks(&c, &RosterOptions::default())
            .unwrap()
            .is_empty(),
        "no class lists unless a course is ticked"
    );
    let plain = texts(
        &class_list_blocks(
            &c,
            &RosterOptions {
                courses: vec!["c1".into()],
                register: false,
                ..RosterOptions::default()
            },
        )
        .unwrap(),
    );
    assert!(plain.contains("Maria López") && plain.contains("Tom Chen"));
    assert!(!plain.contains("Ana"), "students who left are not listed");
    assert!(
        !plain.contains("Extra time"),
        "support notes only when ticked"
    );
    assert!(!plain.contains("she/her") && !plain.contains("Attendance"));
    let full = texts(
        &class_list_blocks(
            &c,
            &RosterOptions {
                courses: vec!["c1".into()],
                names: "preferred_initial".into(),
                pronouns: true,
                group_set: Some("Lab pairs".into()),
                register: true,
                support: true,
            },
        )
        .unwrap(),
    );
    assert!(full.contains("Maria L.") && full.contains("Tom C."));
    assert!(!full.contains("López"));
    assert!(full.contains("she/her") && full.contains("Pair A"));
    assert!(full.contains("Extra time on tests") && full.contains("Attendance"));
    let named = texts(
        &class_list_blocks(
            &c,
            &RosterOptions {
                courses: vec!["c1".into()],
                names: "full".into(),
                register: false,
                ..RosterOptions::default()
            },
        )
        .unwrap(),
    );
    assert!(named.contains("Thomas Chen (\u{201c}Tom\u{201d})"));
}

#[test]
fn export_hides_names_then_adds_the_class_lists() {
    let c = db();
    let doc = Document {
        title: "Substitute plan".into(),
        subtitle: None,
        meta: vec![],
        blocks: vec![Block::Paragraph {
            runs: vec![Run {
                text: "Maria López may need help.".into(),
                bold: false,
                italic: false,
            }],
        }],
        paper: Paper::default(),
    };
    let out = prepare_export(
        &c,
        doc,
        &RosterOptions {
            courses: vec!["c1".into()],
            register: false,
            ..RosterOptions::default()
        },
    )
    .unwrap();
    let all = texts(&out.blocks);
    assert!(all.starts_with("[student] may need help."), "{all}");
    assert!(
        all.contains("Maria López"),
        "the class list still names her"
    );
    crate::export::to_pdf(&out).unwrap();
}

#[test]
fn trash_and_samples() {
    let mut c = db();
    let p = new(&mut c);
    trash::move_to_trash(&mut c, Kind::SubstitutePacket, &p.meta.id).unwrap();
    assert!(list(&c).unwrap().is_empty());
    let items = trash::list(&c).unwrap();
    assert_eq!(items[0].kind, "substitute_packet");
    assert_eq!(items[0].title, "Substitute plan, 2026-03-02 (2026-03-02)");
    trash::restore(&mut c, Kind::SubstitutePacket, &p.meta.id).unwrap();
    assert_eq!(list(&c).unwrap().len(), 1);

    // Samples need a sample course with a dated lesson.
    assert_eq!(add_samples(&mut c).unwrap(), 0);
    c.execute_batch(
        "UPDATE courses SET is_sample = 1;
         INSERT INTO curriculum_nodes (id, course_id, kind, title) VALUES ('l1', 'c1', 'lesson', 'Respiration');
         INSERT INTO lessons (id, planned_date, planned_minutes) VALUES ('l1', '2026-03-02T09:00:00Z', 50);",
    )
    .unwrap();
    assert_eq!(add_samples(&mut c).unwrap(), 1);
    assert_eq!(add_samples(&mut c).unwrap(), 0);
    let sample = list(&c).unwrap().into_iter().find(|p| p.is_sample).unwrap();
    let full = get(&c, &sample.id).unwrap();
    assert_eq!(full.content.classes[0].lesson_id.as_deref(), Some("l1"));
    assert_eq!(full.content.classes[0].location, "Lab 3");
    assert!(crate::repo::has_sample_data(&c).unwrap());
    crate::repo::remove_sample(&mut c).unwrap();
    assert!(list(&c).unwrap().iter().all(|p| !p.is_sample));
    assert_eq!(list(&c).unwrap().len(), 1, "the teacher's own packet stays");
}
