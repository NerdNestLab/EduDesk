//! Grade sheets as CSV or Excel. An export is always deliberate (the teacher picks it from the
//! Grades tab) and the teacher chooses how students are named in it: full names, names with
//! student numbers, student numbers only, or anonymous labels. Contact details, notes and
//! support notes are never part of a grade export.

use std::collections::HashMap;

use serde::Deserialize;
use sha2::{Digest, Sha256};

use rusqlite::Connection;

use super::{Gradebook, RosterEntry, Score, StudentResult, fmt_points};
use crate::error::{AppResult, invalid};
use crate::xlsx::{self, Cell};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    /// `names`, `names_numbers`, `numbers` or `anonymous`.
    pub identify: String,
    /// Also students who left the course.
    #[serde(default)]
    pub include_left: bool,
    /// Excel only: a sheet with late marks and comments.
    #[serde(default)]
    pub include_comments: bool,
}

/// The sheet to export. In a file without names (student numbers only, anonymous), comments and
/// column titles go through the student name mask (ADR 0007 §4), so a name written in a comment
/// does not undo the choice.
pub fn prepare(conn: &Connection, course_id: &str, opts: &Options) -> AppResult<Gradebook> {
    ident_header(&opts.identify)?;
    let mut book = super::load(conn, course_id)?;
    if matches!(opts.identify.as_str(), "numbers" | "anonymous") {
        let mut texts: Vec<&mut String> = book
            .scores
            .iter_mut()
            .map(|s| &mut s.comment)
            .chain(book.columns.iter_mut().map(|c| &mut c.title))
            .collect();
        crate::students::hide_students(conn, &mut texts)?;
    }
    Ok(book)
}

fn ident_header(identify: &str) -> AppResult<&'static [&'static str]> {
    Ok(match identify {
        "names" => &["Last name", "First name"],
        "names_numbers" => &["Last name", "First name", "Student number"],
        "numbers" => &["Student number"],
        "anonymous" => &["Student"],
        _ => return invalid("Choose how students are named in the file."),
    })
}

fn hex_digest(s: &str) -> String {
    let d = Sha256::digest(s.as_bytes());
    d.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// The students in the file, each with the cells that identify them, in file order.
/// Numbers-only and anonymous files are ordered by a hash of the id, since alphabetical order
/// would give the names away.
fn identified<'a>(
    book: &'a Gradebook,
    opts: &Options,
) -> AppResult<Vec<(&'a RosterEntry, Vec<Cell>)>> {
    ident_header(&opts.identify)?;
    let mut students: Vec<&RosterEntry> = book
        .students
        .iter()
        .filter(|s| opts.include_left || s.left_on.is_none())
        .collect();
    if students.is_empty() {
        return invalid("There are no students to export.");
    }
    let named = matches!(opts.identify.as_str(), "names" | "names_numbers");
    if named {
        students.sort_by_key(|s| format!("{} {}", s.family_name, s.given_name).to_lowercase());
    } else {
        students.sort_by_key(|s| hex_digest(&s.id));
    }
    let mut unnumbered = 0;
    Ok(students
        .into_iter()
        .enumerate()
        .map(|(i, s)| {
            let cells: Vec<Cell> = match opts.identify.as_str() {
                "names" => vec![s.family_name.clone().into(), s.given_name.clone().into()],
                "names_numbers" => vec![
                    s.family_name.clone().into(),
                    s.given_name.clone().into(),
                    s.student_number.clone().into(),
                ],
                "numbers" if s.student_number.is_empty() => {
                    unnumbered += 1;
                    vec![format!("(no number {unnumbered})").into()]
                }
                "numbers" => vec![s.student_number.clone().into()],
                _ => vec![format!("Student {}", i + 1).into()],
            };
            (s, cells)
        })
        .collect())
}

/// The grade table: a header and one row per student.
pub fn table(book: &Gradebook, opts: &Options) -> AppResult<(Vec<String>, Vec<Vec<Cell>>)> {
    let students = identified(book, opts)?;
    let total_weight: f64 = book.categories.iter().map(|c| c.weight).sum();
    let mut header: Vec<String> = ident_header(&opts.identify)?
        .iter()
        .map(|s| s.to_string())
        .collect();
    for c in &book.columns {
        let mut h = format!("{} ({})", c.title, fmt_points(c.max_points));
        if c.extra_credit {
            h.push_str(" extra credit");
        } else if !c.counts {
            h.push_str(" not counted");
        }
        header.push(h);
    }
    for k in &book.categories {
        let share = if total_weight > 0.0 {
            k.weight / total_weight * 100.0
        } else {
            0.0
        };
        header.push(format!("{} % (weight {}%)", k.name, fmt_points(share)));
    }
    header.push("Final %".into());
    header.push("Grade".into());

    let cells: HashMap<(&str, &str), &Score> = book
        .scores
        .iter()
        .map(|s| ((s.student_id.as_str(), s.column_id.as_str()), s))
        .collect();
    let results: HashMap<&str, &StudentResult> = book
        .results
        .iter()
        .map(|r| (r.student_id.as_str(), r))
        .collect();
    let decimals = book.settings.decimals;
    let rows = students
        .into_iter()
        .map(|(s, mut row)| {
            for c in &book.columns {
                row.push(match cells.get(&(s.id.as_str(), c.id.as_str())) {
                    Some(x) if x.status == "missing" => "M".into(),
                    Some(x) if x.status == "excused" => "EX".into(),
                    Some(x) => x.points.into(),
                    None => Cell::Empty,
                });
            }
            let r = results.get(s.id.as_str());
            for k in &book.categories {
                let p = r
                    .and_then(|r| r.categories.iter().find(|x| x.category_id == k.id))
                    .and_then(|x| x.percent)
                    .map(|p| super::compute::round_to(p, decimals));
                row.push(p.into());
            }
            row.push(r.and_then(|r| r.rounded).into());
            row.push(
                r.and_then(|r| r.letter.clone())
                    .map_or(Cell::Empty, Cell::Text),
            );
            row
        })
        .collect();
    Ok((header, rows))
}

/// A CSV field: quoted when needed; text that a spreadsheet would run as a formula gets an
/// apostrophe in front.
fn csv_field(c: &Cell) -> String {
    match c {
        Cell::Empty => String::new(),
        Cell::Number(n) if n.is_finite() => format!("{}", (n * 10000.0).round() / 10000.0),
        Cell::Number(_) => String::new(),
        Cell::Text(t) => {
            let mut t = t.clone();
            if t.starts_with(['=', '+', '-', '@', '\t', '\r']) {
                t.insert(0, '\'');
            }
            if t.contains([',', '"', '\n', '\r']) {
                format!("\"{}\"", t.replace('"', "\"\""))
            } else {
                t
            }
        }
    }
}

/// CSV with a byte-order mark, so Excel reads accented names correctly.
pub fn to_csv(book: &Gradebook, opts: &Options) -> AppResult<String> {
    let (header, rows) = table(book, opts)?;
    let line = |cells: &[Cell]| cells.iter().map(csv_field).collect::<Vec<_>>().join(",");
    let mut out = String::from("\u{feff}");
    out.push_str(&line(
        &header.into_iter().map(Cell::Text).collect::<Vec<_>>(),
    ));
    out.push_str("\r\n");
    for r in rows {
        out.push_str(&line(&r));
        out.push_str("\r\n");
    }
    Ok(out)
}

pub fn to_xlsx(book: &Gradebook, course_label: &str, opts: &Options) -> AppResult<Vec<u8>> {
    let (header, rows) = table(book, opts)?;
    let ident_cols = ident_header(&opts.identify)?.len();
    let mut widths = vec![18.0; ident_cols];
    widths.extend(std::iter::repeat_n(12.0, header.len() - ident_cols));
    let mut grade_rows: Vec<Vec<Cell>> = vec![header.into_iter().map(Cell::Text).collect()];
    grade_rows.extend(rows);
    let mut sheets = vec![xlsx::Sheet {
        name: "Grades".into(),
        rows: grade_rows,
        freeze_rows: 1,
        freeze_cols: ident_cols as u32,
        widths,
    }];

    // How the grades were worked out, so the file explains itself.
    let mut about: Vec<Vec<Cell>> = vec![
        vec!["Course".into(), course_label.into()],
        vec![
            "Exported".into(),
            chrono::Local::now().format("%Y-%m-%d").to_string().into(),
        ],
        vec![],
        vec!["Category".into(), "Weight".into(), "Drop lowest".into()],
    ];
    for k in &book.categories {
        about.push(vec![
            k.name.clone().into(),
            k.weight.into(),
            f64::from(k.drop_lowest).into(),
        ]);
    }
    if book.categories.is_empty() {
        about.push(vec![
            "(no categories: the final grade is total points)".into(),
        ]);
    }
    about.push(vec![]);
    about.push(vec!["Grade".into(), "From %".into()]);
    for b in &book.settings.scale {
        about.push(vec![b.label.clone().into(), b.min.into()]);
    }
    about.push(vec![]);
    about.push(vec![
        "M = missing (counts as 0), EX = excused (left out), empty = not graded yet".into(),
    ]);
    sheets.push(xlsx::Sheet {
        name: "How grades are worked out".into(),
        rows: about,
        widths: vec![28.0, 12.0, 12.0],
        ..Default::default()
    });

    if opts.include_comments {
        let mut head: Vec<Cell> = ident_header(&opts.identify)?
            .iter()
            .map(|h| Cell::Text(h.to_string()))
            .collect();
        head.extend(["Column".into(), "Late".into(), "Comment".into()]);
        let cells: HashMap<(&str, &str), &Score> = book
            .scores
            .iter()
            .map(|s| ((s.student_id.as_str(), s.column_id.as_str()), s))
            .collect();
        let mut notes = vec![head];
        for (s, ident) in identified(book, opts)? {
            for c in &book.columns {
                if let Some(x) = cells
                    .get(&(s.id.as_str(), c.id.as_str()))
                    .filter(|x| x.late || !x.comment.is_empty())
                {
                    let mut row = ident.clone();
                    row.push(c.title.clone().into());
                    row.push(if x.late { "late".into() } else { Cell::Empty });
                    row.push(x.comment.clone().into());
                    notes.push(row);
                }
            }
        }
        let mut widths = vec![18.0; ident_cols];
        widths.extend([18.0, 8.0, 60.0]);
        sheets.push(xlsx::Sheet {
            name: "Late and comments".into(),
            rows: notes,
            freeze_rows: 1,
            freeze_cols: 0,
            widths,
        });
    }
    xlsx::write(&sheets)
}
