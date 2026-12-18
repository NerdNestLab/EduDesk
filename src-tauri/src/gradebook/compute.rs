//! Final grades from scores: the gradebook's arithmetic, in one place.
//!
//! The rules (ADR 0009 §3), as a teacher's spreadsheet would apply them:
//! - A column's score is `points / max_points`. An empty cell is not graded yet and is left out;
//!   *missing* counts as 0 of the maximum; *excused* is left out everywhere.
//! - Within a category, scores are added up (total points, not an average of percentages), so a
//!   50-point test weighs five times a 10-point quiz. *Extra credit* columns add their points but
//!   not their maximum. Columns marked *not counted* are shown but ignored.
//! - *Drop lowest n* removes the student's n lowest scores in the category by percentage (ties:
//!   the larger maximum first, then the earlier column). It never drops the last graded score,
//!   and extra-credit columns are never dropped.
//! - The final grade is the weighted mean of the category percentages. Categories with nothing
//!   graded yet are left out and the others share their weight; weights need not add up to 100.
//!   Categories with weight 0 are shown but do not count.
//! - With no categories at all, the final grade is total points over all counted columns.
//!   When categories exist, a column without one is not counted (the grid says so).
//! - Results are kept unrounded; `rounded` uses the course's decimals, and the letter comes from
//!   the rounded value, so the letter always agrees with the number shown.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Band {
    pub label: String,
    /// Lowest percentage that earns this band.
    pub min: f64,
}

pub fn default_scale() -> Vec<Band> {
    [
        ("A", 90.0),
        ("B", 80.0),
        ("C", 70.0),
        ("D", 60.0),
        ("F", 0.0),
    ]
    .into_iter()
    .map(|(label, min)| Band {
        label: label.into(),
        min,
    })
    .collect()
}

#[derive(Debug, Clone)]
pub struct CategoryRule {
    pub id: String,
    pub weight: f64,
    pub drop_lowest: u32,
}

#[derive(Debug, Clone)]
pub struct ColumnRule {
    pub id: String,
    pub category_id: Option<String>,
    pub max_points: f64,
    pub counts: bool,
    pub extra_credit: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Mark {
    Points(f64),
    Missing,
    Excused,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryResult {
    pub category_id: String,
    /// `None` when nothing in the category is graded yet.
    pub percent: Option<f64>,
    pub earned: f64,
    pub possible: f64,
    /// Columns dropped by *drop lowest* for this student.
    pub dropped: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StudentResult {
    pub student_id: String,
    /// Unrounded final percentage; `None` while nothing counted is graded.
    pub percent: Option<f64>,
    /// `percent` rounded to the course's decimals.
    pub rounded: Option<f64>,
    pub letter: Option<String>,
    pub categories: Vec<CategoryResult>,
    /// Counted columns with a score or a missing mark (excused ones not included).
    pub graded: u32,
    pub missing: u32,
    pub excused: u32,
}

pub fn round_to(v: f64, decimals: u32) -> f64 {
    let f = 10f64.powi(decimals as i32);
    // The small nudge keeps 89.95 (stored as 89.9499999…) rounding the way a person expects.
    ((v * f) + 1e-9_f64.copysign(v)).round() / f
}

pub fn letter_for(scale: &[Band], v: f64) -> Option<String> {
    let mut bands: Vec<&Band> = scale.iter().collect();
    bands.sort_by(|a, b| b.min.total_cmp(&a.min));
    bands
        .iter()
        .find(|b| v >= b.min)
        .or(bands.last())
        .map(|b| b.label.clone())
}

struct Item<'a> {
    column: &'a str,
    position: usize,
    earned: f64,
    max: f64,
    extra: bool,
}

fn group_result(id: &str, mut items: Vec<Item>, drop_lowest: u32) -> CategoryResult {
    let mut dropped = Vec::new();
    let droppable: Vec<usize> = items
        .iter()
        .enumerate()
        .filter(|(_, i)| !i.extra)
        .map(|(n, _)| n)
        .collect();
    let n = (drop_lowest as usize).min(droppable.len().saturating_sub(1));
    if n > 0 {
        let mut order = droppable;
        order.sort_by(|&a, &b| {
            let (x, y) = (&items[a], &items[b]);
            (x.earned / x.max)
                .total_cmp(&(y.earned / y.max))
                .then(y.max.total_cmp(&x.max))
                .then(x.position.cmp(&y.position))
        });
        let mut gone: Vec<usize> = order.into_iter().take(n).collect();
        gone.sort_unstable_by(|a, b| b.cmp(a));
        for g in gone {
            dropped.push(items.remove(g).column.to_string());
        }
        dropped.reverse();
    }
    let earned: f64 = items.iter().map(|i| i.earned).sum();
    let possible: f64 = items.iter().filter(|i| !i.extra).map(|i| i.max).sum();
    CategoryResult {
        category_id: id.to_string(),
        percent: (possible > 0.0).then(|| earned / possible * 100.0),
        earned,
        possible,
        dropped,
    }
}

/// The id used for the single group when a course has no categories.
pub const ALL: &str = "";

/// One student's result. `marks` holds the student's cells by column id (no entry: not graded).
pub fn student_result(
    student_id: &str,
    categories: &[CategoryRule],
    columns: &[ColumnRule],
    marks: &HashMap<&str, Mark>,
    scale: &[Band],
    decimals: u32,
) -> StudentResult {
    let weighted = !categories.is_empty();
    let mut groups: HashMap<&str, Vec<Item>> = HashMap::new();
    let (mut graded, mut missing, mut excused) = (0, 0, 0);
    for (position, col) in columns.iter().enumerate() {
        if !col.counts || col.max_points <= 0.0 {
            continue;
        }
        let group = if weighted {
            match col.category_id.as_deref() {
                Some(c) if categories.iter().any(|k| k.id == c) => c,
                _ => continue,
            }
        } else {
            ALL
        };
        let earned = match marks.get(col.id.as_str()) {
            None => continue,
            Some(Mark::Excused) => {
                excused += 1;
                continue;
            }
            Some(Mark::Missing) => {
                missing += 1;
                0.0
            }
            Some(Mark::Points(p)) => *p,
        };
        graded += 1;
        groups.entry(group).or_default().push(Item {
            column: &col.id,
            position,
            earned,
            max: col.max_points,
            extra: col.extra_credit,
        });
    }

    let (cats, percent) = if weighted {
        let mut out = Vec::new();
        let (mut sum, mut weight) = (0.0, 0.0);
        for k in categories {
            let r = group_result(
                &k.id,
                groups.remove(k.id.as_str()).unwrap_or_default(),
                k.drop_lowest,
            );
            if let Some(p) = r.percent
                && k.weight > 0.0
            {
                sum += p * k.weight;
                weight += k.weight;
            }
            out.push(r);
        }
        let percent = (weight > 0.0).then(|| sum / weight);
        (out, percent)
    } else {
        let r = group_result(ALL, groups.remove(ALL).unwrap_or_default(), 0);
        let p = r.percent;
        (vec![r], p)
    };
    let rounded = percent.map(|p| round_to(p, decimals));
    StudentResult {
        student_id: student_id.to_string(),
        percent,
        rounded,
        letter: rounded.and_then(|r| letter_for(scale, r)),
        categories: cats,
        graded,
        missing,
        excused,
    }
}
