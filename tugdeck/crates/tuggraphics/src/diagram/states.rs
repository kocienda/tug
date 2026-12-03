//! `states`: what a thing can be, and what moves it from one state to
//! another.
//!
//! The states without `under` stand on a main line, left to right in the
//! order given: the path when all goes well. A state `under` another hangs
//! beneath it, for a failure or a side exit. Every transition is placed by
//! where its two ends stand, so a spec always draws the same figure:
//!
//! - to the next state on the main line, a straight arrow between them;
//! - between any other two states on the main line, over the top, in a
//!   lane of its own, the shorter spans in the lanes nearer the line so the
//!   lanes nest;
//! - from a state down to the one beneath it, or back up, a short vertical
//!   arrow between the two rows;
//! - from a side state to another state on the main line, out of its side
//!   along the bottom row and up into the target's lower edge.
//!
//! States are round-ended, so a reader never takes one for a `flow` box.
//! The start is a dot with an arrow into its state; a state marked `end`
//! wears a second outline; a toned state is an outcome, with the wash and
//! the outline a lit row has. A transition's label sits on its arrow in a
//! chip, drawn after every arrow so none is crossed by one.
//!
//! The placement is written in two coordinates, along the main line and
//! across it, so one routine places the figure whichever way the line
//! runs. Lanes stand on the near side of the line and side states on the
//! far side: above and beneath when the line runs across the page, to the
//! left and the right when it runs down it, where the start dot stands
//! above the first state and a return from a side state comes into its
//! target's right edge.

use crate::chart::ChartError;
use crate::draw::{Anchor, Baseline, ColourRole, TypeRole};
use crate::measure::Measure;

use super::pen::{
    crossings, BoxPaint, LineHeights, Pen, Pt, Rect, Stroke, DISC, KEY_LEAD, LINE_GAP, MARGIN,
    ORIGIN_DOT,
};
use super::spec::{err, Move, Orient, States, Tone};
use super::wrap::{Lines, Texts};
use super::{budget, Laid, MAX_W};

/// The padding inside a state, either side of its text and above and
/// below it, and the radius its ends turn on.
const PAD_X: f64 = 18.0;
const PAD_Y: f64 = 12.0;
const RADIUS: f64 = 18.0;
/// The width a state's sub-label wraps at, unless its name is wider.
const SUB_WRAP: f64 = 130.0;
/// The widths a transition's label wraps at: over the top, where a lane
/// runs long, and everywhere else.
const OVER_WRAP: f64 = 160.0;
const LABEL_WRAP: f64 = 110.0;
/// The start: a dot this far from its state, of this radius.
const START_REACH: f64 = 28.0;
const START_DOT: f64 = 5.0;
/// The room the start takes left of the main line.
const START_ROOM: f64 = 34.0;
/// The least gap between two states on the main line, and the room a
/// step's label takes past its chip.
const GAP_MIN: f64 = 56.0;
const STEP_SPARE: f64 = 46.0;
/// The least room between two columns' widest states, and the room a
/// return along the bottom takes past its chip.
const COL_GAP: f64 = 20.0;
const BACK_SPARE: f64 = 40.0;
/// The least gap between the main line and the row beneath it, and the
/// room past the labels on the arrows between them.
const ROW_GAP: f64 = 66.0;
const ROW_SPARE: f64 = 30.0;
/// The gap between two side states beneath one state.
const SIDE_GAP: f64 = 16.0;
/// How far beyond the side row a return that goes round runs, and how far
/// past its target's far edge it turns in.
const ROUND_CLEAR: f64 = 16.0;
const ROUND_IN: f64 = 12.0;
/// How far a label beside its arrow stands from it.
const BESIDE: f64 = 6.0;
/// The first lane's height over the main line, and the pitch between
/// lanes, each grown to hold the chips on them.
const LANE0: f64 = 30.0;
const LANE: f64 = 36.0;
const LANE_CLEAR: f64 = 10.0;
/// Where transitions meet a state's top or bottom edge: this far apart,
/// and no nearer its ends than this; and on a side state's flank, this far
/// apart.
const PORT_STEP: f64 = 24.0;
const PORT_INSET: f64 = 20.0;
const FLANK_STEP: f64 = 16.0;
/// A toned state's wash and outline, as a lit row's.
const WASH: f64 = 0.14;
const OUTLINE: f64 = 0.9;
/// An end state's second outline: this far inside the first, this faint.
const END_INSET: f64 = 4.0;
const END_OPACITY: f64 = 0.6;

fn tone_colour(tone: Option<Tone>) -> ColourRole {
    tone.map_or(ColourRole::Ink, Tone::colour)
}

/// One end of a transition on an edge of a state, waiting for its place.
struct Port {
    /// The state whose edge it is on.
    state: usize,
    /// The order it takes along the edge.
    rank: (i64, i64),
    /// What stands there: a transition's start or end, or the start.
    of: PortOf,
}

#[derive(Clone, Copy, PartialEq)]
enum PortOf {
    From(usize),
    To(usize),
    Start,
}

/// Spreads `n` places about `mid`, `step` apart, inside `lo..=hi`.
fn spread(n: usize, mid: f64, step: f64, lo: f64, hi: f64) -> Vec<f64> {
    if n == 0 {
        return Vec::new();
    }
    let room = (hi - lo).max(0.0);
    let step = if n > 1 {
        step.min(room / (n - 1) as f64)
    } else {
        step
    };
    let first = (mid - step * (n - 1) as f64 / 2.0).max(lo);
    let first = first.min(hi - step * (n - 1) as f64).max(lo);
    (0..n).map(|j| (first + step * j as f64).round()).collect()
}

/// Places each group of ports along its edge, in rank order: `centre`
/// gives an edge's middle and its range.
fn place(
    mut ports: Vec<Port>,
    step: f64,
    edge: impl Fn(usize) -> (f64, f64, f64),
) -> Vec<(PortOf, f64)> {
    ports.sort_by_key(|p| (p.state, p.rank));
    let mut out = Vec::new();
    let mut i = 0;
    while i < ports.len() {
        let state = ports[i].state;
        let j = ports[i..]
            .iter()
            .position(|p| p.state != state)
            .map_or(ports.len(), |n| i + n);
        let (mid, lo, hi) = edge(state);
        for (p, at) in ports[i..j].iter().zip(spread(j - i, mid, step, lo, hi)) {
            out.push((p.of, at));
        }
        i = j;
    }
    out
}

fn at(placed: &[(PortOf, f64)], of: PortOf) -> Option<f64> {
    placed.iter().find(|(o, _)| *o == of).map(|(_, v)| *v)
}

/// The way the main line runs, and the map from the two coordinates the
/// placement is written in, along the line and across it, to the page's.
#[derive(Clone, Copy)]
struct Axis {
    /// The main line runs down the page rather than across it.
    down: bool,
}

impl Axis {
    /// The line runs left to right; lanes above it, side states beneath.
    const ACROSS: Axis = Axis { down: false };
    /// The line runs top to bottom; lanes to its left, side states to its
    /// right.
    const DOWN: Axis = Axis { down: true };

    /// The point `along` the line and `across` it, on the page.
    fn pt(self, along: f64, across: f64) -> Pt {
        if self.down {
            (across, along)
        } else {
            (along, across)
        }
    }

    fn along(self, p: Pt) -> f64 {
        if self.down {
            p.1
        } else {
            p.0
        }
    }

    fn across(self, p: Pt) -> f64 {
        if self.down {
            p.0
        } else {
            p.1
        }
    }

    /// A box `len` long along the line and `depth` deep across it.
    fn rect(self, along: f64, across: f64, len: f64, depth: f64) -> Rect {
        let (x, y) = self.pt(along, across);
        let (w, h) = self.pt(len, depth);
        Rect { x, y, w, h }
    }

    /// A box on the page, read along the line and across it.
    fn span(self, r: &Rect) -> Span {
        let (a0, c0) = (self.along((r.x, r.y)), self.across((r.x, r.y)));
        let (len, depth) = (self.along((r.w, r.h)), self.across((r.w, r.h)));
        Span { a0, len, c0, depth }
    }

    /// Moves a point `by` along the line.
    fn shift(self, p: &mut Pt, by: f64) {
        if self.down {
            p.1 += by;
        } else {
            p.0 += by;
        }
    }

    /// Moves a box `by` along the line.
    fn shift_rect(self, r: &mut Rect, by: f64) {
        if self.down {
            r.y += by;
        } else {
            r.x += by;
        }
    }
}

/// A box read along the main line and across it: where it starts along
/// the line and how long it is, where it starts across it and how deep.
#[derive(Clone, Copy)]
struct Span {
    a0: f64,
    len: f64,
    c0: f64,
    depth: f64,
}

impl Span {
    fn a1(&self) -> f64 {
        self.a0 + self.len
    }

    fn c1(&self) -> f64 {
        self.c0 + self.depth
    }

    /// Its middle along the line.
    fn a_mid(&self) -> f64 {
        self.a0 + self.len / 2.0
    }

    /// Its middle across the line, on a whole pixel.
    fn c_mid(&self) -> f64 {
        (self.c0 + self.depth / 2.0).round()
    }
}

/// Whether a run of a connector passes through the inside of `r`.
fn runs_through(a: Pt, b: Pt, r: &Rect) -> bool {
    let (x0, x1) = (a.0.min(b.0), a.0.max(b.0));
    let (y0, y1) = (a.1.min(b.1), a.1.max(b.1));
    x1 > r.x + 1.0 && x0 < r.x + r.w - 1.0 && y1 > r.y + 1.0 && y0 < r.y + r.h - 1.0
}

pub(crate) fn layout(spec: &States, title: Option<&str>, animate: bool, m: &dyn Measure) -> Laid {
    let (axis, mut laid) = match spec.orient {
        Some(Orient::Vertical) => (Axis::DOWN, layout_on(spec, Axis::DOWN, title, animate, m)),
        Some(Orient::Horizontal) => (
            Axis::ACROSS,
            layout_on(spec, Axis::ACROSS, title, animate, m),
        ),
        // Unpinned, the figure runs across the page when that fits the
        // width a diagram reads well at, and down it when it does not. The
        // choice follows from the measured text alone, so one spec still
        // draws one figure; the figure set aside raises no warning.
        None => {
            let across = layout_on(spec, Axis::ACROSS, title, animate, m);
            if across.program.frame.0 > MAX_W {
                (Axis::DOWN, layout_on(spec, Axis::DOWN, title, animate, m))
            } else {
                (Axis::ACROSS, across)
            }
        }
    };
    laid.warnings.extend(budget::states_main(spec, axis.down));
    laid
}

fn layout_on(
    spec: &States,
    axis: Axis,
    title: Option<&str>,
    animate: bool,
    m: &dyn Measure,
) -> Laid {
    let mut t = Texts::new(m);
    let lh = LineHeights::measure(m);
    let mut pen = Pen::new(animate);

    let mut top = MARGIN;
    let mut title_w = 0.0;
    if let Some(title) = title {
        title_w = t.width(TypeRole::Title, title);
        pen.text(
            MARGIN,
            MARGIN,
            title,
            TypeRole::Title,
            ColourRole::Ink,
            Anchor::Start,
            Baseline::Top,
            0,
        );
        top += lh.title + 12.0;
    }
    // Where the figure starts, along the line and across it.
    let origin = (MARGIN, top);
    let (along0, across0) = (axis.along(origin), axis.across(origin));

    // Each state's size: one height for all, so the rows read as rows.
    let n = spec.states.len();
    let mut name_w = vec![0.0; n];
    let mut subs: Vec<Lines> = Vec::new();
    let mut w = vec![0.0; n];
    for (i, s) in spec.states.iter().enumerate() {
        let base = format!("/states/{i}");
        name_w[i] = t.name(TypeRole::Title, &s.name, &format!("{base}/name"));
        let sub = t.wrap_opt(
            TypeRole::Value,
            s.sub.as_deref(),
            name_w[i].max(SUB_WRAP),
            &format!("{base}/sub"),
        );
        let lead = if s.key.is_some() { KEY_LEAD } else { 0.0 };
        w[i] = (lead + name_w[i].max(sub.w) + 2.0 * PAD_X).ceil();
        subs.push(sub);
    }
    let band1 = lh.title.max(DISC * 2.0);
    let sub_lines = subs.iter().map(Lines::count).max().unwrap_or(0);
    let sh = 2.0 * PAD_Y
        + band1
        + if sub_lines > 0 {
            LINE_GAP + lh.block(sub_lines)
        } else {
            0.0
        };
    // Each state's length along the line and depth across it.
    let mut len: Vec<f64> = (0..n).map(|i| axis.along((w[i], sh))).collect();
    let depth: Vec<f64> = (0..n).map(|i| axis.across((w[i], sh))).collect();

    // Each transition's move, label and chip.
    let moves = spec.moves();
    let labels: Vec<Lines> = spec
        .transitions
        .iter()
        .enumerate()
        .map(|(k, tr)| {
            // A lane across the page runs long, so its label may too; a
            // lane down the page spends its label's width across it.
            let wrap = if moves[k] == Move::Over && !axis.down {
                OVER_WRAP
            } else {
                LABEL_WRAP
            };
            t.wrap_opt(
                TypeRole::Value,
                tr.label.as_deref(),
                wrap,
                &format!("/transitions/{k}/label"),
            )
        })
        .collect();
    let chip: Vec<(f64, f64)> = labels
        .iter()
        .map(|l| {
            if l.count() == 0 {
                (0.0, 0.0)
            } else {
                Pen::chip_size(l.count(), l.w, TypeRole::Value, &lh)
            }
        })
        .collect();
    // A chip's length along the line and depth across it.
    let chip_len = |k: usize| axis.along(chip[k]);
    let chip_depth = |k: usize| axis.across(chip[k]);
    let labelled = |k: usize| chip[k].1 > 0.0;

    // Columns: one per state on the main line, its side states on the far
    // side of it.
    let main = spec.main();
    let starts_on_top = spec.states[spec.start].under.is_none() && spec.start != main[0];
    // A state is at least long enough for the ends meeting its near or its
    // far edge to stand a port's step apart, so a short name that several
    // transitions reach keeps their heads apart.
    let mut near_ends = vec![0usize; n];
    let mut far_ends = vec![0usize; n];
    if starts_on_top {
        near_ends[spec.start] += 1;
    }
    for (k, tr) in spec.transitions.iter().enumerate() {
        match moves[k] {
            Move::Step => {}
            Move::Over => {
                near_ends[tr.from] += 1;
                near_ends[tr.to] += 1;
            }
            // An arrow between the rows meets the far edge of the state on
            // the line and the near edge of the side state.
            Move::Drop => {
                far_ends[tr.from] += 1;
                near_ends[tr.to] += 1;
            }
            Move::Rise => {
                far_ends[tr.to] += 1;
                near_ends[tr.from] += 1;
            }
            Move::Back => far_ends[tr.to] += 1,
        }
    }
    for i in 0..n {
        let ends = near_ends[i].max(far_ends[i]);
        if ends > 1 {
            len[i] = len[i].max(2.0 * PORT_INSET + PORT_STEP * (ends - 1) as f64);
        }
    }
    let col_of = |s: usize| -> usize {
        let s = spec.states[s].under.unwrap_or(s);
        main.iter().position(|&m| m == s).unwrap_or(0)
    };
    let sides: Vec<Vec<usize>> = main
        .iter()
        .map(|&m| {
            (0..n)
                .filter(|&s| spec.states[s].under == Some(m))
                .collect()
        })
        .collect();
    let sides_len = |c: usize| -> f64 {
        let s = &sides[c];
        s.iter().map(|&i| len[i]).sum::<f64>() + SIDE_GAP * s.len().saturating_sub(1) as f64
    };
    // A return from a side state runs along the side row, which a side state
    // in a column it crosses, or beneath its target, would stand in. Such a
    // return goes round instead: out of its source's far edge, along a
    // channel beyond the side row, in through the gap beside its target's
    // column, and into the target's far edge from close by.
    let round: Vec<bool> = spec
        .transitions
        .iter()
        .enumerate()
        .map(|(k, tr)| {
            let (u, j) = (col_of(tr.from), col_of(tr.to));
            moves[k] == Move::Back
                && (u.min(j)..=u.max(j))
                    .filter(|&c| c != u)
                    .any(|c| !sides[c].is_empty())
        })
        .collect();
    // The transitions between the rows in each column, in the order they
    // stand.
    let verticals: Vec<Vec<usize>> = (0..main.len())
        .map(|c| {
            (0..spec.transitions.len())
                .filter(|&k| matches!(moves[k], Move::Drop | Move::Rise))
                .filter(|&k| col_of(spec.transitions[k].from) == c)
                .collect()
        })
        .collect();
    let col_len: Vec<f64> = (0..main.len())
        .map(|c| {
            let chips = verticals[c]
                .iter()
                .map(|&k| chip_len(k))
                .fold(0.0, f64::max);
            // Down the page, two labelled arrows between a state and its
            // side state stack: each label stands past its own arrow, so
            // the column holds both labels and the step between the arrows.
            let stacked: Vec<f64> = verticals[c]
                .iter()
                .filter(|&&k| labelled(k))
                .map(|&k| chip_len(k))
                .collect();
            let stacked = if axis.down && stacked.len() == 2 {
                stacked.iter().sum::<f64>() + 2.0 * BESIDE + PORT_STEP
            } else {
                0.0
            };
            len[main[c]].max(sides_len(c)).max(chips).max(stacked)
        })
        .collect();
    let mut ca: Vec<f64> = vec![(along0 + START_ROOM + col_len[0] / 2.0).round()];
    for c in 1..main.len() {
        let mut gap = GAP_MIN;
        for (k, tr) in spec.transitions.iter().enumerate() {
            if moves[k] == Move::Step && col_of(tr.from) == c - 1 {
                gap = gap.max(chip_len(k) + STEP_SPARE);
            }
        }
        let mut between = (col_len[c - 1] / 2.0 + col_len[c] / 2.0 + COL_GAP)
            .max(len[main[c - 1]] / 2.0 + len[main[c]] / 2.0 + gap);
        // A return along the far row between neighbours needs room for its
        // label on the way.
        for (k, tr) in spec.transitions.iter().enumerate() {
            let (u, j) = (col_of(tr.from), col_of(tr.to));
            if moves[k] == Move::Back && u.min(j) == c - 1 && u.max(j) == c && chip_len(k) > 0.0 {
                between = between.max(len[tr.from] / 2.0 + chip_len(k) + BACK_SPARE);
            }
        }
        ca.push((ca[c - 1] + between).round());
    }

    // Lanes on the near side: the shorter spans nearer the line, so they
    // nest.
    let mut overs: Vec<usize> = (0..spec.transitions.len())
        .filter(|&k| moves[k] == Move::Over)
        .collect();
    let span = |k: usize| {
        let tr = &spec.transitions[k];
        col_of(tr.from).abs_diff(col_of(tr.to))
    };
    overs.sort_by_key(|&k| (span(k), k));
    let lane_of = |k: usize| overs.iter().position(|&o| o == k);
    let over_d = overs.iter().map(|&k| chip_depth(k)).fold(0.0, f64::max);
    let mut lane0 = LANE0.max((over_d / 2.0 + LANE_CLEAR).ceil());
    if starts_on_top {
        lane0 = lane0.max(START_REACH + START_DOT + LANE_CLEAR);
    }
    let pitch = LANE.max(over_d + LANE_CLEAR);
    // The main line's near edge, across.
    let main_c = if overs.is_empty() {
        across0
            + if starts_on_top {
                START_REACH + START_DOT
            } else {
                0.0
            }
    } else {
        (across0 + lane0 + pitch * (overs.len() - 1) as f64 + (over_d / 2.0).ceil()).round()
    };
    let lane_c = |lane: usize| main_c - lane0 - pitch * lane as f64;

    // The rows: the gap between them holds the labels on the arrows there.
    let row_gap = (0..main.len())
        .map(|c| {
            let labelled: Vec<f64> = verticals[c]
                .iter()
                .map(|&k| chip_depth(k))
                .filter(|d| *d > 0.0)
                .collect();
            // Two labels stand side by side; more stand one after another.
            if labelled.len() == 2 {
                labelled.iter().copied().fold(0.0, f64::max) + ROW_SPARE
            } else {
                labelled.iter().sum::<f64>()
                    + ROW_SPARE
                    + 8.0 * labelled.len().saturating_sub(1) as f64
            }
        })
        .fold(ROW_GAP, f64::max)
        .round();
    // The main line is as deep as its deepest state; each stands on its
    // middle.
    let main_depth = main.iter().map(|&s| depth[s]).fold(0.0, f64::max);
    let side_c = main_c + main_depth + row_gap;

    let mut rects = vec![Rect::default(); n];
    for (c, &s) in main.iter().enumerate() {
        rects[s] = axis.rect(
            (ca[c] - len[s] / 2.0).round(),
            main_c + ((main_depth - depth[s]) / 2.0).round(),
            len[s],
            depth[s],
        );
        let mut a = (ca[c] - sides_len(c) / 2.0).round();
        for &side in &sides[c] {
            rects[side] = axis.rect(a, side_c, len[side], depth[side]);
            a += len[side] + SIDE_GAP;
        }
    }
    let at_span = |s: usize| axis.span(&rects[s]);

    // Where each transition meets each edge.
    let mut nears: Vec<Port> = Vec::new();
    let mut fars: Vec<Port> = Vec::new();
    let mut flanks: Vec<Port> = Vec::new();
    let mut outs: Vec<Port> = Vec::new();
    if starts_on_top {
        nears.push(Port {
            state: spec.start,
            rank: (-1, 0),
            of: PortOf::Start,
        });
    } else if spec.states[spec.start].under.is_some() {
        flanks.push(Port {
            state: spec.start,
            rank: (-1, 0),
            of: PortOf::Start,
        });
    }
    for (k, tr) in spec.transitions.iter().enumerate() {
        let (u, j) = (col_of(tr.from) as i64, col_of(tr.to) as i64);
        match moves[k] {
            Move::Step => {}
            Move::Over => {
                let lane = lane_of(k).unwrap_or(0) as i64;
                // Along a near edge: the ends leading back first, the inner
                // lanes first; then those leading on, the inner lanes last.
                // Every lane then clears every other's ends.
                let rank = |toward: i64| {
                    if toward < 0 {
                        (0, lane)
                    } else {
                        (1, -lane)
                    }
                };
                nears.push(Port {
                    state: tr.from,
                    rank: rank(j - u),
                    of: PortOf::From(k),
                });
                nears.push(Port {
                    state: tr.to,
                    rank: rank(u - j),
                    of: PortOf::To(k),
                });
            }
            Move::Drop | Move::Rise => {
                let (on_line, side) = if moves[k] == Move::Drop {
                    (tr.from, tr.to)
                } else {
                    (tr.to, tr.from)
                };
                let of = if moves[k] == Move::Drop {
                    PortOf::From(k)
                } else {
                    PortOf::To(k)
                };
                fars.push(Port {
                    state: on_line,
                    rank: (
                        1,
                        (at_span(side).a0 as i64) * 2 + i64::from(moves[k] == Move::Rise),
                    ),
                    of,
                });
            }
            Move::Back => {
                // Into the target's far edge from the side it comes from;
                // out of the source's flank, the nearer targets nearer the
                // line.
                fars.push(Port {
                    state: tr.to,
                    rank: if u < j { (0, -u) } else { (2, -u) },
                    of: PortOf::To(k),
                });
                if round[k] {
                    outs.push(Port {
                        state: tr.from,
                        rank: (0, j),
                        of: PortOf::From(k),
                    });
                } else {
                    flanks.push(Port {
                        state: tr.from,
                        rank: (if j > u { 1 } else { 0 }, (j - u).abs()),
                        of: PortOf::From(k),
                    });
                }
            }
        }
    }
    let edge_along = |s: usize| {
        let r = at_span(s);
        (r.a_mid(), r.a0 + PORT_INSET, r.a1() - PORT_INSET)
    };
    let nears = place(nears, PORT_STEP, edge_along);
    let fars = place(fars, PORT_STEP, edge_along);
    let outs = place(outs, PORT_STEP, edge_along);
    // A flank holds the ends leaving it on one side; the two sides are
    // spread apart.
    let mut back: Vec<Port> = Vec::new();
    let mut on: Vec<Port> = Vec::new();
    for p in flanks {
        if p.rank.0 == 1 {
            on.push(p);
        } else {
            back.push(p);
        }
    }
    let edge_across = |s: usize| {
        let r = at_span(s);
        (r.c_mid(), r.c0 + RADIUS / 2.0, r.c1() - RADIUS / 2.0)
    };
    let mut flank = place(back, FLANK_STEP, edge_across);
    flank.extend(place(on, FLANK_STEP, edge_across));

    // Each column's reach along the line, its side states included, and the
    // channels beyond the side row, one per return that goes round.
    let col_reach = |c: usize| {
        let r = at_span(main[c]);
        sides[c].iter().fold((r.a0, r.a1()), |(lo, hi), &s| {
            let r = at_span(s);
            (lo.min(r.a0), hi.max(r.a1()))
        })
    };
    let side_far = (0..n)
        .filter(|&s| spec.states[s].under.is_some())
        .map(|s| at_span(s).c1())
        .fold(side_c, f64::max);
    let mut channel: Vec<f64> = vec![0.0; spec.transitions.len()];
    let mut reach = side_far + ROUND_CLEAR;
    for k in (0..spec.transitions.len()).filter(|&k| round[k]) {
        channel[k] = (reach + chip_depth(k) / 2.0).round();
        reach += chip_depth(k) + ROUND_CLEAR;
    }

    // Each transition's path and where its chip sits.
    let mut paths: Vec<Vec<Pt>> = Vec::new();
    let mut chips: Vec<Option<Pt>> = Vec::new();
    for (k, tr) in spec.transitions.iter().enumerate() {
        let (a, b) = (at_span(tr.from), at_span(tr.to));
        let (pts, at_chip): (Vec<Pt>, Pt) = match moves[k] {
            Move::Step => {
                let c = a.c_mid();
                let (a0, a1) = if b.a0 > a.a0 {
                    (a.a1(), b.a0)
                } else {
                    (a.a0, b.a1())
                };
                (
                    vec![axis.pt(a0, c), axis.pt(a1, c)],
                    axis.pt(((a0 + a1) / 2.0).round(), c),
                )
            }
            Move::Over => {
                let lc = lane_c(lane_of(k).unwrap_or(0));
                let sa = at(&nears, PortOf::From(k)).unwrap_or(a.a_mid());
                let ta = at(&nears, PortOf::To(k)).unwrap_or(b.a_mid());
                (
                    vec![
                        axis.pt(sa, a.c0),
                        axis.pt(sa, lc),
                        axis.pt(ta, lc),
                        axis.pt(ta, b.c0),
                    ],
                    axis.pt(((sa + ta) / 2.0).round(), lc),
                )
            }
            Move::Drop | Move::Rise => {
                let (on_line, side) = if moves[k] == Move::Drop {
                    (a, b)
                } else {
                    (b, a)
                };
                let of = if moves[k] == Move::Drop {
                    PortOf::From(k)
                } else {
                    PortOf::To(k)
                };
                let p = at(&fars, of).unwrap_or(on_line.a_mid());
                // Clamped by hand: a side state shorter than two insets
                // has no range, while its text is still unmeasured.
                let ps = p.min(side.a1() - PORT_INSET).max(side.a0 + PORT_INSET);
                let (c0, c1) = (on_line.c1(), side.c0);
                let mut pts = if p == ps {
                    vec![axis.pt(p, c0), axis.pt(p, c1)]
                } else {
                    let mid = ((c0 + c1) / 2.0).round();
                    vec![
                        axis.pt(p, c0),
                        axis.pt(p, mid),
                        axis.pt(ps, mid),
                        axis.pt(ps, c1),
                    ]
                };
                if moves[k] == Move::Rise {
                    pts.reverse();
                }
                let c = col_of(tr.from);
                let labelled: Vec<usize> = verticals[c]
                    .iter()
                    .copied()
                    .filter(|&v| labelled(v))
                    .collect();
                // Two labels in one gap stand beside their arrows, each on
                // its outer side, so neither covers the other's arrow.
                if let [p0, q0] = labelled[..] {
                    let port = |v: usize| {
                        let of = if moves[v] == Move::Drop {
                            PortOf::From(v)
                        } else {
                            PortOf::To(v)
                        };
                        at(&fars, of).unwrap_or(0.0)
                    };
                    let other = if p0 == k { q0 } else { p0 };
                    let outward = if port(k) <= port(other) { -1.0 } else { 1.0 };
                    let ca = p + outward * (chip_len(k) / 2.0 + BESIDE);
                    (pts, axis.pt(ca.round(), ((c0 + c1) / 2.0).round()))
                } else {
                    // Otherwise the labels stand one after another.
                    let total: f64 = labelled.iter().map(|&v| chip_depth(v)).sum();
                    let space = (c1 - c0 - total) / (labelled.len() + 1) as f64;
                    let before = labelled.iter().take_while(|&&v| v != k);
                    let slot = before.clone().count() as f64;
                    let ahead: f64 = before.map(|&v| chip_depth(v)).sum();
                    let cc = c0 + space * (slot + 1.0) + ahead + chip_depth(k) / 2.0;
                    (pts, axis.pt(p, cc.round()))
                }
            }
            Move::Back => {
                if round[k] {
                    let (u, j) = (col_of(tr.from), col_of(tr.to));
                    let sa = at(&outs, PortOf::From(k)).unwrap_or(a.a_mid());
                    let ta = at(&fars, PortOf::To(k)).unwrap_or(b.a_mid());
                    // The gap between the target's column and the next one
                    // toward the source.
                    let g = if u > j {
                        (col_reach(j).1 + col_reach(j + 1).0) / 2.0
                    } else {
                        (col_reach(j - 1).1 + col_reach(j).0) / 2.0
                    }
                    .round();
                    let (cf, ci) = (channel[k], b.c1() + ROUND_IN);
                    (
                        vec![
                            axis.pt(sa, a.c1()),
                            axis.pt(sa, cf),
                            axis.pt(g, cf),
                            axis.pt(g, ci),
                            axis.pt(ta, ci),
                            axis.pt(ta, b.c1()),
                        ],
                        axis.pt(((sa + g) / 2.0).round(), cf),
                    )
                } else {
                    let onward = b.a0 > a.a0;
                    let sa = if onward { a.a1() } else { a.a0 };
                    let c = at(&flank, PortOf::From(k)).unwrap_or(a.c_mid());
                    let ta = at(&fars, PortOf::To(k)).unwrap_or(b.a_mid());
                    (
                        vec![axis.pt(sa, c), axis.pt(ta, c), axis.pt(ta, b.c1())],
                        axis.pt(((sa + ta) / 2.0).round(), c),
                    )
                }
            }
        };
        paths.push(pts);
        chips.push(labelled(k).then_some(at_chip));
    }

    // The start: a dot and a short arrow into its state.
    let s = at_span(spec.start);
    let start: Vec<Pt> = if starts_on_top {
        let a = at(&nears, PortOf::Start).unwrap_or(s.a_mid());
        vec![axis.pt(a, s.c0 - START_REACH), axis.pt(a, s.c0)]
    } else {
        let c = at(&flank, PortOf::Start).unwrap_or(s.c_mid());
        vec![axis.pt(s.a0 - START_REACH, c), axis.pt(s.a0, c)]
    };

    // A wide chip may reach back past the first state: the figure moves on
    // along the line to keep it in.
    let chip_rect = |k: usize, c: Pt| Rect {
        x: c.0 - chip[k].0 / 2.0,
        y: c.1 - chip[k].1 / 2.0,
        w: chip[k].0,
        h: chip[k].1,
    };
    let mut extents: Vec<Rect> = rects.clone();
    extents.extend(
        chips
            .iter()
            .enumerate()
            .filter_map(|(k, c)| c.map(|c| chip_rect(k, c))),
    );
    // A channel beyond the side row is part of the figure, labelled or not.
    for (_, pts) in paths.iter().enumerate().filter(|(k, _)| round[*k]) {
        extents.extend(pts.iter().map(|p| Rect {
            x: p.0,
            y: p.1,
            w: 0.0,
            h: 0.0,
        }));
    }
    let first = extents
        .iter()
        .map(|r| axis.span(r).a0)
        .fold(f64::INFINITY, f64::min);
    let first = first.min(axis.along(start[0]) - START_DOT);
    let by = (along0 - first).max(0.0).round();
    if by > 0.0 {
        for r in rects.iter_mut().chain(extents.iter_mut()) {
            axis.shift_rect(r, by);
        }
        for p in paths.iter_mut().flatten() {
            axis.shift(p, by);
        }
        for c in chips.iter_mut().flatten() {
            axis.shift(c, by);
        }
    }
    let start: Vec<Pt> = start
        .iter()
        .map(|&p| {
            let mut p = p;
            axis.shift(&mut p, by);
            p
        })
        .collect();

    // A transition that runs through a state it does not join hides it.
    let mut warnings: Vec<ChartError> = Vec::new();
    for (k, (tr, pts)) in spec.transitions.iter().zip(&paths).enumerate() {
        let hidden = (0..n).filter(|&s| s != tr.from && s != tr.to).find(|&s| {
            pts.windows(2)
                .any(|run| runs_through(run[0], run[1], &rects[s]))
        });
        if let Some(s) = hidden {
            warnings.push(err(
                format!("/transitions/{k}"),
                format!(
                    "the transition from \"{}\" to \"{}\" runs through \"{}\"; reorder the main line or split the figure",
                    spec.states[tr.from].name, spec.states[tr.to].name, spec.states[s].name
                ),
            ));
        }
    }

    // The states.
    let mut keys: Vec<u64> = spec
        .states
        .iter()
        .filter_map(|s| s.key.as_ref().map(|k| k.n))
        .collect();
    keys.sort_unstable();
    for (i, st) in spec.states.iter().enumerate() {
        let r = rects[i];
        let delay = col_of(i) + usize::from(st.under.is_some());
        let radius = RADIUS.min(sh / 2.0);
        pen.boxed(r, radius, BoxPaint::PLAIN, delay);
        if let Some(tone) = st.tone {
            let paint = BoxPaint {
                fill: Some((tone.colour(), WASH)),
                stroke: Some((tone.colour(), OUTLINE)),
            };
            pen.boxed(r, radius, paint, delay);
        }
        if st.end {
            let inner = Rect {
                x: r.x + END_INSET,
                y: r.y + END_INSET,
                w: r.w - 2.0 * END_INSET,
                h: r.h - 2.0 * END_INSET,
            };
            let colour = st.tone.map_or(ColourRole::InkMuted, Tone::colour);
            let paint = BoxPaint {
                fill: None,
                stroke: Some((colour, END_OPACITY)),
            };
            pen.boxed(inner, radius - END_INSET, paint, delay);
        }
        let sub = &subs[i];
        let text_h = band1
            + if sub.count() > 0 {
                LINE_GAP + lh.block(sub.count())
            } else {
                0.0
            };
        let text_top = r.y + ((r.h - text_h) / 2.0).round();
        let line_y = text_top + (band1 / 2.0).round();
        let mid = (r.x + r.w / 2.0).round();
        let lead = if st.key.is_some() { KEY_LEAD } else { 0.0 };
        let left = (mid - (lead + name_w[i]) / 2.0).round();
        if let Some(key) = &st.key {
            pen.key(left + DISC, line_y, key.n, delay, m);
            if let Some(at) = keys.iter().position(|n| *n == key.n) {
                pen.hit(r.x, r.y, r.w, r.h, at);
            }
        }
        pen.text(
            left + lead,
            line_y,
            t.shown(TypeRole::Title, &st.name),
            TypeRole::Title,
            ColourRole::Ink,
            Anchor::Start,
            Baseline::Middle,
            delay,
        );
        for (j, line) in sub.lines.iter().enumerate() {
            pen.text(
                mid,
                text_top + band1 + LINE_GAP + j as f64 * (lh.value + LINE_GAP),
                line,
                TypeRole::Value,
                ColourRole::InkMuted,
                Anchor::Middle,
                Baseline::Top,
                delay,
            );
        }
    }

    pen.dot(start[0].0, start[0].1, START_DOT, ColourRole::Ink, 0);
    let from_dot = Stroke::arrow(ColourRole::Ink, false);
    let d = if starts_on_top {
        axis.pt(0.0, 1.0)
    } else {
        axis.pt(1.0, 0.0)
    };
    pen.connector(
        &[
            (start[0].0 + d.0 * START_DOT, start[0].1 + d.1 * START_DOT),
            start[1],
        ],
        from_dot,
        0,
    );

    // The transitions, then their labels over them.
    let cols = main.len();
    for (k, tr) in spec.transitions.iter().enumerate() {
        let colour = tone_colour(tr.tone);
        let pts = &paths[k];
        pen.edge(pts, colour, tr.dashed, cols + k);
        pen.dot(pts[0].0, pts[0].1, ORIGIN_DOT, colour, cols + k);
    }
    for (k, tr) in spec.transitions.iter().enumerate() {
        if let Some((x, y)) = chips[k] {
            pen.chip(
                x,
                y,
                &labels[k].lines,
                labels[k].w,
                TypeRole::Value,
                tr.tone.map(Tone::colour),
                &lh,
                cols + k,
            );
        }
    }

    let right = extents.iter().map(|r| r.x + r.w).fold(0.0, f64::max);
    let width = (right + MARGIN).max(MARGIN + title_w + MARGIN);
    let bottom = extents.iter().map(|r| r.y + r.h).fold(0.0, f64::max);
    warnings.extend(t.warnings);
    Laid {
        crossings: crossings(&paths),
        program: pen.finish(width, bottom + MARGIN),
        warnings,
    }
}
