//! Laying a window's callouts: which margin each stands in, where on it,
//! and whether its leader can be drawn without crossing another.
//!
//! The layout is pure geometry over blocks whose sizes the pen measured,
//! so it is tested without faces. A sheet names each callout's side; the
//! renderer keeps it unless that margin cannot hold its callouts, orders
//! each margin by the height of the dots, and refuses to draw a crossing.

use serde::Deserialize;

use super::{Grid, Pen, Rect};
use crate::num::fmt_num;

/// The margin a callout's words stand in.
#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub(super) enum Side {
    Left,
    Right,
}

impl Side {
    fn other(self) -> Side {
        match self {
            Side::Left => Side::Right,
            Side::Right => Side::Left,
        }
    }

    pub(super) fn name(self) -> &'static str {
        match self {
            Side::Left => "left",
            Side::Right => "right",
        }
    }
}

/// What the side assignment needs of a callout: the side the sheet gave,
/// how far across the drawing its dot is (0 at the left edge, 1 at the
/// right), and how tall its words stand.
#[derive(Clone, Copy, Debug)]
pub(super) struct Block {
    pub side: Side,
    pub across: f64,
    pub h: f64,
}

/// Keeps each callout on its own side while that margin can hold it.
/// While a margin's callouts stand taller than `room`, its furthest-in
/// callout — the one whose dot lies furthest toward the other margin — is
/// moved across if the other margin can take it, and otherwise is not
/// laid at all. Returns each callout's side, `None` for one that could not
/// be laid.
pub(super) fn assign_sides(callouts: &[Block], room: f64, spacing: f64) -> Vec<Option<Side>> {
    let mut sides: Vec<Option<Side>> = callouts.iter().map(|c| Some(c.side)).collect();
    let height = |sides: &[Option<Side>], side: Side| -> f64 {
        let (n, sum) = sides
            .iter()
            .zip(callouts)
            .filter(|(s, _)| **s == Some(side))
            .fold((0usize, 0.0), |(n, sum), (_, c)| (n + 1, sum + c.h));
        sum + spacing * n.saturating_sub(1) as f64
    };
    for side in [Side::Left, Side::Right] {
        while height(&sides, side) > room {
            // The furthest in from this margin: the largest `across` on the
            // left, the smallest on the right. Ties go to the later one.
            let inward = |c: &Block| match side {
                Side::Left => c.across,
                Side::Right => 1.0 - c.across,
            };
            let Some(i) = (0..callouts.len())
                .filter(|&i| sides[i] == Some(side))
                .max_by(|&a, &b| inward(&callouts[a]).total_cmp(&inward(&callouts[b])))
            else {
                break;
            };
            let other = side.other();
            let other_n = sides.iter().filter(|s| **s == Some(other)).count();
            let added = callouts[i].h + if other_n > 0 { spacing } else { 0.0 };
            sides[i] = if height(&sides, other) + added <= room {
                Some(other)
            } else {
                None
            };
        }
    }
    sides
}

/// Stacks blocks in one margin, each wanting its top at `ideal`, already
/// ordered by their dots' heights: no block above `top`, none past
/// `bottom`, and `spacing` between each. The order is kept, so a margin's
/// words read in the same order as its dots. Returns each block's top.
pub(super) fn stack(blocks: &[(f64, f64)], top: f64, bottom: f64, spacing: f64) -> Vec<f64> {
    let mut tops: Vec<f64> = Vec::with_capacity(blocks.len());
    for (i, &(ideal, _)) in blocks.iter().enumerate() {
        let floor = if i == 0 {
            top
        } else {
            tops[i - 1] + blocks[i - 1].1 + spacing
        };
        tops.push(ideal.max(floor));
    }
    // Back up from the foot so the last block stays inside.
    let mut ceiling = bottom;
    for i in (0..blocks.len()).rev() {
        let h = blocks[i].1;
        if tops[i] + h > ceiling {
            tops[i] = ceiling - h;
        }
        ceiling = tops[i] - spacing;
    }
    tops
}

/// A leader, from the words to the dot.
pub(super) type Segment = ([f64; 2], [f64; 2]);

/// Whether two leaders cross: each passes strictly between the other's
/// ends. Leaders that only touch, or run along one line, do not count.
pub(super) fn crosses(a: Segment, b: Segment) -> bool {
    let turn = |p: [f64; 2], q: [f64; 2], r: [f64; 2]| {
        (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
    };
    let d1 = turn(b.0, b.1, a.0);
    let d2 = turn(b.0, b.1, a.1);
    let d3 = turn(a.0, a.1, b.0);
    let d4 = turn(a.0, a.1, b.1);
    d1 * d2 < 0.0 && d3 * d4 < 0.0
}

/// A callout as a sheet gives it.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Callout {
    name: String,
    note: Option<String>,
    side: Side,
    at: [f64; 2],
}

/// One callout measured and given its margin.
struct Measured<'s> {
    callout: &'s Callout,
    /// The wider of its name and its note.
    w: f64,
    h: f64,
    side: Option<Side>,
}

/// A window's callouts, measured and sided before its drawing is placed,
/// since the margins they need are what the drawing is fitted between.
pub(super) struct Plan<'s> {
    callouts: Vec<Measured<'s>>,
    /// The window's area inside its pad: the margins and the drawing.
    area: Rect,
    /// How wide each margin's words stand, `[left, right]`.
    margins: [f64; 2],
    cap: f64,
}

impl<'s> Plan<'s> {
    /// Measures each callout, keeps it on its own side while its margin can
    /// hold it, and says why of any it moved or could not lay.
    pub(super) fn new(
        pen: &Pen<'_, '_, '_>,
        grid: &Grid,
        callouts: &'s [Callout],
        area: Rect,
        at: &str,
        warnings: &mut Vec<String>,
    ) -> Result<Plan<'s>, String> {
        let cg = &grid.callout;
        let cap = pen.cap_height("callout")?;
        let mut measured = Vec::with_capacity(callouts.len());
        for (i, callout) in callouts.iter().enumerate() {
            if callout.at.iter().any(|v| !(0.0..=1.0).contains(v)) {
                return Err(format!(
                    "{at}.callouts[{i}].at: a place in the drawing is two fractions from 0 to 1"
                ));
            }
            let mut w = pen.width("callout", &callout.name)?;
            let mut h = cap;
            if let Some(note) = &callout.note {
                w = w.max(pen.width("callout-note", note)?);
                h += cg.note_dy;
            }
            measured.push(Measured {
                callout,
                w,
                h,
                side: Some(callout.side),
            });
        }
        let blocks: Vec<Block> = measured
            .iter()
            .map(|m| Block {
                side: m.callout.side,
                across: m.callout.at[0],
                h: m.h,
            })
            .collect();
        let sides = assign_sides(&blocks, area.h, cg.spacing);
        for (i, (m, side)) in measured.iter_mut().zip(sides).enumerate() {
            match side {
                Some(s) if s != m.callout.side => warnings.push(format!(
                    "{at}.callouts[{i}]: moved to the {} margin, since the {} cannot hold it",
                    s.name(),
                    m.callout.side.name()
                )),
                None => warnings.push(format!(
                    "{at}.callouts[{i}]: not drawn, since neither margin can hold it"
                )),
                _ => {}
            }
            m.side = side;
        }
        let mut margins = [0.0, 0.0];
        for m in &measured {
            match m.side {
                Some(Side::Left) => margins[0] = f64::max(margins[0], m.w),
                Some(Side::Right) => margins[1] = f64::max(margins[1], m.w),
                None => {}
            }
        }
        let plan = Plan {
            callouts: measured,
            area,
            margins,
            cap,
        };
        if plan.drawing_area(grid).w <= 0.0 {
            return Err(format!(
                "{at}.callouts: the margins leave the drawing no room"
            ));
        }
        Ok(plan)
    }

    /// The area the drawing is fitted in: the window's, less each margin
    /// that holds words and the gap beside it.
    pub(super) fn drawing_area(&self, grid: &Grid) -> Rect {
        let gap = grid.callout.gap;
        let take = |w: f64| if w > 0.0 { w + gap } else { 0.0 };
        let (left, right) = (take(self.margins[0]), take(self.margins[1]));
        Rect {
            x: self.area.x + left,
            y: self.area.y,
            w: self.area.w - left - right,
            h: self.area.h,
        }
    }

    /// Lays the callouts against the drawing as placed, and draws them:
    /// their words in the margins, then every leader and every dot in
    /// front of the drawing. A callout whose leader would cross one laid
    /// before it is not drawn, and is warned of.
    pub(super) fn draw(
        &self,
        pen: &mut Pen<'_, '_, '_>,
        grid: &Grid,
        drawing: Rect,
        leader_ink: &str,
        at: &str,
        warnings: &mut Vec<String>,
    ) -> Result<(), String> {
        let cg = &grid.callout;
        let area = self.area;
        let mut laid: Vec<(usize, f64, f64, Segment)> = Vec::new();
        for side in [Side::Left, Side::Right] {
            let dot = |m: &Measured<'_>| {
                [
                    drawing.x + m.callout.at[0] * drawing.w,
                    drawing.y + m.callout.at[1] * drawing.h,
                ]
            };
            let mut order: Vec<usize> = (0..self.callouts.len())
                .filter(|&i| self.callouts[i].side == Some(side))
                .collect();
            order.sort_by(|&a, &b| dot(&self.callouts[a])[1].total_cmp(&dot(&self.callouts[b])[1]));
            let blocks: Vec<(f64, f64)> = order
                .iter()
                .map(|&i| {
                    let m = &self.callouts[i];
                    (dot(m)[1] - self.cap / 2.0, m.h)
                })
                .collect();
            let tops = stack(&blocks, area.y, area.y + area.h, cg.spacing);
            let cx = match side {
                Side::Left => area.x + self.margins[0] / 2.0,
                Side::Right => area.x + area.w - self.margins[1] / 2.0,
            };
            for (&i, top) in order.iter().zip(tops) {
                let m = &self.callouts[i];
                let start_x = match side {
                    Side::Left => cx + m.w / 2.0 + cg.standoff,
                    Side::Right => cx - m.w / 2.0 - cg.standoff,
                };
                let leader = ([start_x, top + self.cap / 2.0], dot(m));
                if laid.iter().any(|(_, _, _, other)| crosses(leader, *other)) {
                    warnings.push(format!(
                        "{at}.callouts[{i}]: not drawn, since its leader would cross another"
                    ));
                    continue;
                }
                laid.push((i, cx, top, leader));
            }
        }

        for &(i, cx, top, _) in &laid {
            let callout = self.callouts[i].callout;
            let baseline = top + self.cap;
            pen.set("callout", &callout.name, cx, baseline)?;
            if let Some(note) = &callout.note {
                pen.set("callout-note", note, cx, baseline + cg.note_dy)?;
            }
        }
        let leader = &grid.leader;
        for (_, _, _, (from, to)) in &laid {
            pen.body.push_str(&format!(
                "<line x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\" stroke=\"{leader_ink}\" stroke-width=\"{}\" stroke-linecap=\"round\"/>\n",
                fmt_num(from[0]),
                fmt_num(from[1]),
                fmt_num(to[0]),
                fmt_num(to[1]),
                fmt_num(leader.width)
            ));
        }
        for (_, _, _, (_, to)) in &laid {
            pen.body.push_str(&format!(
                "<circle cx=\"{}\" cy=\"{}\" r=\"{}\" fill=\"{leader_ink}\"/>\n",
                fmt_num(to[0]),
                fmt_num(to[1]),
                fmt_num(leader.dot / 2.0)
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn c(side: Side, across: f64, h: f64) -> Block {
        Block { side, across, h }
    }

    #[test]
    fn a_margin_that_holds_its_callouts_keeps_them() {
        let callouts = [
            c(Side::Left, 0.3, 50.0),
            c(Side::Right, 0.7, 50.0),
            c(Side::Left, 0.2, 50.0),
        ];
        let sides = assign_sides(&callouts, 200.0, 20.0);
        assert_eq!(
            sides,
            vec![Some(Side::Left), Some(Side::Right), Some(Side::Left)]
        );
    }

    #[test]
    fn an_overfull_margin_moves_its_furthest_in_callout_across() {
        // Three 80 px blocks need 280 px with spacing; the margin has 200.
        let callouts = [
            c(Side::Left, 0.1, 80.0),
            c(Side::Left, 0.45, 80.0),
            c(Side::Left, 0.3, 80.0),
        ];
        let sides = assign_sides(&callouts, 200.0, 20.0);
        assert_eq!(
            sides,
            vec![Some(Side::Left), Some(Side::Right), Some(Side::Left)]
        );
    }

    #[test]
    fn a_callout_neither_margin_can_hold_is_not_laid() {
        let callouts = [
            c(Side::Right, 0.9, 90.0),
            c(Side::Right, 0.8, 90.0),
            c(Side::Left, 0.1, 90.0),
            c(Side::Left, 0.2, 90.0),
        ];
        // Each margin holds two (200 px) of a 200 px room; a fifth fits
        // nowhere, and its side's furthest-in is the one dropped.
        let mut all = callouts.to_vec();
        all.push(c(Side::Right, 0.6, 90.0));
        let sides = assign_sides(&all, 200.0, 20.0);
        assert_eq!(
            sides,
            vec![
                Some(Side::Right),
                Some(Side::Right),
                Some(Side::Left),
                Some(Side::Left),
                None
            ]
        );
    }

    #[test]
    fn a_stack_keeps_its_order_spacing_and_bounds() {
        // Three blocks wanting the same height spread downward from it.
        let tops = stack(
            &[(100.0, 40.0), (100.0, 40.0), (100.0, 40.0)],
            0.0,
            1000.0,
            10.0,
        );
        assert_eq!(tops, vec![100.0, 150.0, 200.0]);
        // Wanting to sit past the foot, they back up to it.
        let tops = stack(&[(950.0, 40.0), (960.0, 40.0)], 0.0, 1000.0, 10.0);
        assert_eq!(tops, vec![910.0, 960.0]);
        // Wanting to sit above the head, they start at it.
        let tops = stack(&[(-50.0, 40.0), (10.0, 40.0)], 0.0, 1000.0, 10.0);
        assert_eq!(tops, vec![0.0, 50.0]);
    }

    #[test]
    fn leaders_cross_only_when_each_passes_between_the_others_ends() {
        assert!(crosses(
            ([0.0, 0.0], [10.0, 10.0]),
            ([0.0, 10.0], [10.0, 0.0])
        ));
        assert!(!crosses(
            ([0.0, 0.0], [10.0, 0.0]),
            ([0.0, 5.0], [10.0, 5.0])
        ));
        // Sharing an end is not a crossing.
        assert!(!crosses(
            ([0.0, 0.0], [10.0, 10.0]),
            ([10.0, 10.0], [20.0, 0.0])
        ));
    }
}
