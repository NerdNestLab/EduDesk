//! Shrink-to-fit: how much a text box's font must shrink so its text fits the box.
//!
//! The same estimate runs in the window (`src/core/documents/fit.ts`), so the editor, the PDF
//! and the PowerPoint file (`normAutofit fontScale`) agree. Both are checked against the shared
//! cases in `src/core/documents/fit-cases.json`. It is an estimate from character counts, not
//! real font metrics: good enough to keep text inside its box.

use super::{ListStyle, Para, SlotDef};

pub const SCALES: [f64; 5] = [1.0, 0.9, 0.8, 0.7, 0.6];
/// Inner margin of a text box, as in PowerPoint (0.1" left/right, 0.05" top/bottom).
pub const INSET_X: f64 = 7.2;
pub const INSET_Y: f64 = 3.6;
/// Average character width, as a share of the font size.
pub const CHAR_W: f64 = 0.52;
pub const LINE: f64 = 1.2;
/// Space before every paragraph but the first, as a share of its font size.
pub const SPACE_BEFORE: f64 = 0.3;
/// Indent per list level, and the extra room a bullet or number takes (pt, not scaled).
pub const LEVEL_INDENT: f64 = 36.0;
pub const MARKER_INDENT: f64 = 27.0;

pub fn indent(list: ListStyle, level: u8) -> f64 {
    let marker = if list == ListStyle::None {
        0.0
    } else {
        MARKER_INDENT
    };
    marker + f64::from(level.min(4)) * LEVEL_INDENT
}

/// Lines a paragraph takes at this width, wrapping at spaces.
pub fn lines(text: &str, avail: f64, size: f64) -> u32 {
    let capacity = ((avail / (size * CHAR_W)).floor() as i64).max(1);
    let mut lines: i64 = 1;
    let mut cur: i64 = 0;
    let mut first = true;
    for word in text.split(' ') {
        let len = word.chars().count() as i64;
        if first {
            cur = len;
            first = false;
        } else if cur + 1 + len <= capacity {
            cur += 1 + len;
        } else {
            lines += 1;
            cur = len;
        }
        while cur > capacity {
            lines += 1;
            cur -= capacity;
        }
    }
    lines as u32
}

/// Height (pt) the paragraphs take at `scale`.
pub fn height(def: &SlotDef, list: ListStyle, paras: &[Para], scale: f64) -> f64 {
    let mut h = 0.0;
    for (i, p) in paras.iter().enumerate() {
        let level = usize::from(p.level.min(4));
        let size = f64::from(def.sizes[level]) * scale;
        let avail = f64::from(def.w) - 2.0 * INSET_X - indent(list, p.level);
        let n = lines(&p.text(), avail.max(size), size);
        h += f64::from(n) * size * LINE;
        if i > 0 {
            h += size * SPACE_BEFORE;
        }
    }
    h
}

/// The largest of `SCALES` at which the text fits (the smallest if none does).
pub fn fit_scale(def: &SlotDef, list: ListStyle, paras: &[Para]) -> f64 {
    let avail = f64::from(def.h) - 2.0 * INSET_Y;
    for s in SCALES {
        if height(def, list, paras, s) <= avail {
            return s;
        }
    }
    SCALES[SCALES.len() - 1]
}
