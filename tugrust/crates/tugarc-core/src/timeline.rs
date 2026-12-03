//! An arc's time, as its log recorded it.
//!
//! When each stage rotated, when each step opened and closed, and the marks
//! between them — compactions, stops, resumes. The TIME popup places a card's
//! turns inside these windows to say what each stage and each step cost; this
//! module reads the windows and nothing else. Durations of *work* are the
//! deck's to compute from its turns, because only the turns know how much of a
//! window was the machine and how much was waiting on the user.
//!
//! One read of the log answers every arc in it, so a recompute that lists many
//! arcs pays for one file read rather than one per arc. The same walk also
//! measures every finished audit the log remembers, project-wide, which is the
//! only history an unstarted audit can be projected from.
//!
//! Beside it the walk learns the project's own pace ([`ArcHistory`]): the mean
//! of its recent step windows, how much of a step is typically left once it
//! has run a given multiple of its arc's median, how far a projection made at
//! each step boundary landed from the truth, and how an audit's length follows
//! the implement time before it. It is computed afresh at every read, from the
//! same lines, and cached nowhere.

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use serde::Serialize;
use tugcore::instance::Paths;

use crate::log::{is_terminal, read_step_fields, read_step_title, split_log_line};

/// How many recent audits the typical audit is the median of.
const AUDIT_HISTORY: usize = 5;
/// How many recent step windows the project's mean step is taken over.
const STEP_HISTORY: usize = 50;
/// A step window longer than this was left open across a break, not worked;
/// it never enters the mean, and its arc never enters the per-arc figures.
const LONG_WINDOW_MS: u64 = 3 * 60 * 60 * 1000;
/// Where the time-left curve is read, in units of an arc's median step.
const CURVE_AT: [f64; 7] = [0.0, 0.5, 1.0, 1.5, 2.0, 3.0, 4.0];
/// A curve point needs this many samples to be sent.
const CURVE_MIN_SAMPLES: usize = 10;
/// How many recent finished arcs the audit fit is taken over.
const FIT_HISTORY: usize = 100;
/// The audit fit needs this many arcs to be sent.
const FIT_MIN_PAIRS: usize = 8;
/// A spread band needs this many back-tested ratios to be sent.
const SPREAD_MIN_RATIOS: usize = 20;
/// How many steps the project's mean counts as in a blended pace.
const PROJECT_WEIGHT: f64 = 2.0;

/// One stage rotation: which stage, when, under which model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TimelineStage {
    pub stage: String,
    pub at_ms: u64,
    /// `None` is the account default, which the log spells `-`.
    pub model: Option<String>,
    /// The session the stage was seated on; `None` when the log spells `-`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
}

/// One open → close of a step. A reopened step has more than one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StepSpan {
    pub start_ms: u64,
    /// `None` while the step is open.
    pub end_ms: Option<u64>,
}

/// How a step's latest span closed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StepEnd {
    Done,
    Withdrawn,
    /// Parked: closed without finishing, still owed.
    Reset,
}

/// One step of the walk, as far as the log has seen it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TimelineStep {
    pub n: u32,
    /// The plan's step count, as the step's latest declaration said it.
    pub total: u32,
    pub title: Option<String>,
    pub spans: Vec<StepSpan>,
    /// How the latest span closed; `None` while it is open.
    pub end: Option<StepEnd>,
    /// The round a `step-done` named.
    pub commit: Option<String>,
}

/// What a mark between steps records.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MarkKind {
    Compact,
    Stop,
    Resume,
}

/// A moment the wheel acted on the arc without opening or closing a step.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TimelineMark {
    pub kind: MarkKind,
    pub at_ms: u64,
    /// The line's note verbatim: `397050 > 300000` for a compaction,
    /// `<stage> <reason>` for a stop, the stage for a resume.
    pub note: String,
}

/// One arc's current generation, in time.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct ArcTimeline {
    pub stages: Vec<TimelineStage>,
    /// In step order.
    pub steps: Vec<TimelineStep>,
    pub marks: Vec<TimelineMark>,
    /// The declared run's final step, when one was declared.
    pub run_through: Option<u32>,
    /// When the arc reached `arc-done`.
    pub done_at_ms: Option<u64>,
}

/// One point of the time-left curve: a step that has run `at` medians has a
/// typical `left` medians to go.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
pub struct CurvePoint {
    pub at: f64,
    pub left: f64,
}

/// How far projections made with `done` steps finished landed from the truth:
/// the 10th and 90th percentiles of actual over projected.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
pub struct SpreadBand {
    pub done: u32,
    pub lo: f64,
    pub hi: f64,
}

/// `ln(audit_ms) = a + b · ln(implement_ms)`, fitted over `n` finished arcs.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
pub struct AuditFit {
    pub a: f64,
    pub b: f64,
    pub n: u32,
}

/// What the project's own arc log says about how its arcs run.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct ArcHistory {
    /// The mean of the most recent step windows, wall time.
    pub mean_step_ms: Option<u64>,
    /// Ascending `at`; only the points with enough samples.
    pub left_curve: Vec<CurvePoint>,
    /// One band per steps-done bucket (0, 1, 2 for 2–3, 4 for 4+) with enough
    /// ratios.
    pub spread: Vec<SpreadBand>,
    pub audit_fit: Option<AuditFit>,
}

/// Every arc's timeline, and what an audit in this project typically takes.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Timelines {
    /// Keyed by arc name; current generation only.
    pub arcs: HashMap<String, ArcTimeline>,
    /// The median of the most recent finished audits, start to `audited` or
    /// `arc-done`. `None` when the log remembers none.
    pub typical_audit_ms: Option<u64>,
    /// The project's pace, learned from every generation the log holds.
    pub history: ArcHistory,
}

/// Read every arc's timeline from the project's arc log. A missing or
/// unreadable log is no timelines at all.
pub fn read_timelines(paths: &Paths, repo_root: &Path) -> Timelines {
    let path = tugtool_core::paths::arc_log_path_at(paths, repo_root);
    fs::read_to_string(&path)
        .map(|text| timelines_from_text(&text))
        .unwrap_or_default()
}

fn parse_ms(timestamp: &str) -> Option<u64> {
    let at = chrono::DateTime::parse_from_rfc3339(timestamp).ok()?;
    u64::try_from(at.timestamp_millis()).ok()
}

/// What a walk of the log has seen so far. A terminal line is the walker's to
/// read, since what it means differs between the two walks below.
#[derive(Default)]
struct Fold {
    arcs: HashMap<String, ArcTimeline>,
    // An audit in progress per arc, by its start; spent into `audits` when it
    // finishes and dropped when anything else interrupts it.
    audit_open: HashMap<String, u64>,
    audits: Vec<u64>,
}

impl Fold {
    /// Read one line that is not a terminal one.
    fn apply(&mut self, timestamp: &str, name: &str, marker: &str, note: &str) {
        let Self {
            arcs,
            audit_open,
            audits,
        } = self;
        let Some(at_ms) = parse_ms(timestamp) else {
            return;
        };
        let finish_audit = |audit_open: &mut HashMap<String, u64>, audits: &mut Vec<u64>| {
            if let Some(start) = audit_open.remove(name) {
                audits.push(at_ms.saturating_sub(start));
            }
        };
        match marker {
            "arc-start" => {
                // A new generation: whatever the name carried before is gone.
                arcs.insert(name.to_owned(), ArcTimeline::default());
                audit_open.remove(name);
            }
            "arc-stage" => {
                let mut fields = note.split_whitespace();
                let Some(stage) = fields.next() else { return };
                let session = fields.next().filter(|s| *s != "-").map(str::to_owned);
                let model = fields.next().filter(|m| *m != "-").map(str::to_owned);
                if stage == "audit" {
                    audit_open.insert(name.to_owned(), at_ms);
                } else {
                    audit_open.remove(name);
                }
                arcs.entry(name.to_owned())
                    .or_default()
                    .stages
                    .push(TimelineStage {
                        stage: stage.to_owned(),
                        at_ms,
                        model,
                        session,
                    });
            }
            "step-start" | "step-reopen" | "step-done" | "step-withdrawn" | "step-reset" => {
                let Some((n, total)) = read_step_fields(note) else {
                    return;
                };
                let timeline = arcs.entry(name.to_owned()).or_default();
                let index = match timeline.steps.iter().position(|s| s.n == n) {
                    Some(i) => i,
                    None => {
                        timeline.steps.push(TimelineStep {
                            n,
                            total,
                            title: None,
                            spans: Vec::new(),
                            end: None,
                            commit: None,
                        });
                        timeline.steps.len() - 1
                    }
                };
                let step = &mut timeline.steps[index];
                step.total = total;
                let open = step.spans.last_mut().filter(|s| s.end_ms.is_none());
                match marker {
                    "step-start" | "step-reopen" => {
                        if let Some(title) = read_step_title(note, n) {
                            step.title = Some(title);
                        }
                        // A start over an open span restarts it rather than
                        // nesting a second one inside it.
                        match open {
                            Some(span) => span.start_ms = at_ms,
                            None => step.spans.push(StepSpan {
                                start_ms: at_ms,
                                end_ms: None,
                            }),
                        }
                        step.end = None;
                    }
                    closing => {
                        if let Some(span) = open {
                            span.end_ms = Some(at_ms);
                        }
                        step.end = Some(match closing {
                            "step-done" => StepEnd::Done,
                            "step-withdrawn" => StepEnd::Withdrawn,
                            _ => StepEnd::Reset,
                        });
                        if closing == "step-done" {
                            // A done note's tail is the round's sha.
                            step.commit = read_step_title(note, n);
                        }
                    }
                }
            }
            "compact" | "arc-stop" | "arc-resume" | "arc-continue" => {
                let kind = match marker {
                    "compact" => MarkKind::Compact,
                    "arc-stop" => MarkKind::Stop,
                    _ => MarkKind::Resume,
                };
                if kind == MarkKind::Stop {
                    // A stopped audit's span measures the stop, not the audit.
                    audit_open.remove(name);
                }
                arcs.entry(name.to_owned())
                    .or_default()
                    .marks
                    .push(TimelineMark {
                        kind,
                        at_ms,
                        note: note.to_owned(),
                    });
            }
            "run-through" => {
                arcs.entry(name.to_owned()).or_default().run_through = note.trim().parse().ok();
            }
            "audited" => finish_audit(audit_open, audits),
            "arc-done" => {
                finish_audit(audit_open, audits);
                arcs.entry(name.to_owned()).or_default().done_at_ms = Some(at_ms);
            }
            _ => {}
        }
    }
}

/// The pure fold behind [`read_timelines`]: every arc's current generation, so
/// a terminal line drops its arc.
pub fn timelines_from_text(text: &str) -> Timelines {
    let mut fold = Fold::default();
    let mut history = HistoryFold::default();
    for line in text.lines() {
        let Some((timestamp, name, marker, note)) = split_log_line(line) else {
            continue;
        };
        history.apply(timestamp, name, marker, note);
        if is_terminal(marker, note) {
            fold.arcs.remove(name);
            fold.audit_open.remove(name);
            continue;
        }
        fold.apply(timestamp, name, marker, note);
    }
    let Fold {
        mut arcs, audits, ..
    } = fold;

    for timeline in arcs.values_mut() {
        timeline.steps.sort_by_key(|s| s.n);
    }
    let recent = &audits[audits.len().saturating_sub(AUDIT_HISTORY)..];
    let typical_audit_ms = median(recent);
    Timelines {
        arcs,
        typical_audit_ms,
        history: history.finish(typical_audit_ms),
    }
}

/// One arc's newest generation, whether or not it has ended: a terminal line
/// closes the generation and stamps `done_at_ms` if nothing has, and only a
/// later `arc-start` opens the name again. `None` when the log never saw the
/// arc. What the branch held is gone at a join, so this is what remains.
pub fn timeline_for(text: &str, name: &str) -> Option<ArcTimeline> {
    let mut fold = Fold::default();
    let mut closed = false;
    for line in text.lines() {
        let Some((timestamp, arc, marker, note)) = split_log_line(line) else {
            continue;
        };
        if arc != name {
            continue;
        }
        if is_terminal(marker, note) {
            if let Some(timeline) = fold.arcs.get_mut(name) {
                timeline.done_at_ms = timeline.done_at_ms.or(parse_ms(timestamp));
            }
            closed = true;
            continue;
        }
        if closed && marker != "arc-start" {
            continue;
        }
        closed = false;
        fold.apply(timestamp, name, marker, note);
    }
    let mut timeline = fold.arcs.remove(name)?;
    timeline.steps.sort_by_key(|s| s.n);
    Some(timeline)
}

/// The name on the log's last `arc-start` line.
pub fn newest_arc(text: &str) -> Option<String> {
    text.lines()
        .rev()
        .filter_map(split_log_line)
        .find(|(_, _, marker, _)| *marker == "arc-start")
        .map(|(_, name, _, _)| name.to_owned())
}

/// Every arc the log started, by its last `arc-start`, newest first.
pub fn arcs_newest_first(text: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for (_, name, marker, _) in text.lines().rev().filter_map(split_log_line) {
        if marker == "arc-start" && !names.iter().any(|known| known == name) {
            names.push(name.to_owned());
        }
    }
    names
}

/// One arc's generation as the history walk sees it: its implement windows,
/// each from the previous boundary to a `step-done`, and its audit.
#[derive(Default)]
struct HistoryGeneration {
    implement_start: Option<u64>,
    boundary: Option<u64>,
    windows: Vec<u64>,
    done_at: Vec<u64>,
    audit_start: Option<u64>,
    /// A window past [`LONG_WINDOW_MS`]: the generation is left out of the
    /// per-arc figures.
    long: bool,
    /// Finished: every later line is ignored until the next `arc-start`.
    closed: bool,
}

/// A generation that walked its steps and finished its audit.
struct FinishedGeneration {
    windows: Vec<u64>,
    done_at: Vec<u64>,
    implement_start: u64,
    implement_ms: u64,
    audit_ms: u64,
    /// The project's mean step as it stood when this arc's walk began.
    mean_before: Option<f64>,
}

/// The second accumulator of the one log walk: every generation, finished or
/// not, as history.
#[derive(Default)]
struct HistoryFold {
    open: HashMap<String, HistoryGeneration>,
    /// Every step window at most [`LONG_WINDOW_MS`] long, by its `step-done`,
    /// in log order.
    all_windows: Vec<(u64, u64)>,
    finished: Vec<FinishedGeneration>,
}

impl HistoryFold {
    fn apply(&mut self, timestamp: &str, name: &str, marker: &str, note: &str) {
        if is_terminal(marker, note) {
            self.open.remove(name);
            return;
        }
        let Some(at_ms) = parse_ms(timestamp) else {
            return;
        };
        if marker == "arc-start" {
            self.open
                .insert(name.to_owned(), HistoryGeneration::default());
            return;
        }
        let generation = self.open.entry(name.to_owned()).or_default();
        if generation.closed {
            return;
        }
        match marker {
            "arc-stage" => match note.split_whitespace().next() {
                Some("implement") => {
                    generation.implement_start.get_or_insert(at_ms);
                    generation.boundary = Some(at_ms);
                    generation.audit_start = None;
                }
                Some("audit") => generation.audit_start = Some(at_ms),
                _ => generation.audit_start = None,
            },
            "step-done" => {
                if let Some(boundary) = generation.boundary {
                    let window = at_ms.saturating_sub(boundary);
                    generation.windows.push(window);
                    generation.done_at.push(at_ms);
                    if window <= LONG_WINDOW_MS {
                        self.all_windows.push((at_ms, window));
                    } else {
                        generation.long = true;
                    }
                    generation.boundary = Some(at_ms);
                }
            }
            "step-withdrawn" | "step-reset" | "arc-resume" | "arc-continue" => {
                if generation.boundary.is_some() {
                    generation.boundary = Some(at_ms);
                }
            }
            "arc-stop" => generation.audit_start = None,
            "audited" | "arc-done" => {
                let Some(audit_start) = generation.audit_start else {
                    return;
                };
                generation.closed = true;
                let Some(implement_start) = generation.implement_start else {
                    return;
                };
                if generation.long {
                    return;
                }
                let before = self
                    .all_windows
                    .partition_point(|(done, _)| *done < implement_start);
                let recent = &self.all_windows[before.saturating_sub(STEP_HISTORY)..before];
                let mean_before = (!recent.is_empty()).then(|| {
                    recent.iter().map(|(_, w)| *w as f64).sum::<f64>() / recent.len() as f64
                });
                self.finished.push(FinishedGeneration {
                    windows: std::mem::take(&mut generation.windows),
                    done_at: std::mem::take(&mut generation.done_at),
                    implement_start,
                    implement_ms: audit_start.saturating_sub(implement_start),
                    audit_ms: at_ms.saturating_sub(audit_start),
                    mean_before,
                });
            }
            _ => {}
        }
    }

    fn finish(self, typical_audit_ms: Option<u64>) -> ArcHistory {
        let recent = &self.all_windows[self.all_windows.len().saturating_sub(STEP_HISTORY)..];
        let mean_step_ms = (!recent.is_empty()).then(|| {
            (recent.iter().map(|(_, w)| *w as f64).sum::<f64>() / recent.len() as f64).round()
                as u64
        });

        // The time-left curve, in units of each arc's own median step.
        let mut ratios: Vec<f64> = Vec::new();
        for generation in &self.finished {
            if generation.windows.len() < 2 {
                continue;
            }
            let windows: Vec<f64> = generation.windows.iter().map(|w| *w as f64).collect();
            let m = median_f64(&windows);
            if m > 0.0 {
                ratios.extend(windows.iter().map(|w| w / m));
            }
        }
        let left_curve = CURVE_AT
            .iter()
            .filter_map(|&at| {
                let left: Vec<f64> = ratios
                    .iter()
                    .filter(|r| **r >= at)
                    .map(|r| r - at)
                    .collect();
                (left.len() >= CURVE_MIN_SAMPLES).then(|| CurvePoint {
                    at,
                    left: median_f64(&left),
                })
            })
            .collect();

        // The audit's length against the implement time before it.
        let pairs: Vec<(f64, f64)> = self
            .finished
            .iter()
            .filter(|g| g.implement_ms > 0 && g.audit_ms > 0)
            .map(|g| ((g.implement_ms as f64).ln(), (g.audit_ms as f64).ln()))
            .collect();
        let pairs = &pairs[pairs.len().saturating_sub(FIT_HISTORY)..];
        let audit_fit = fit_line(pairs);

        // The spread: each finished arc's projection at each step boundary,
        // against what it actually took.
        let mut buckets: [Vec<f64>; 5] = Default::default();
        for generation in &self.finished {
            let Some(mean) = generation.mean_before else {
                continue;
            };
            let n = generation.windows.len();
            let actual = (generation.implement_ms + generation.audit_ms) as f64;
            for k in 0..n {
                let so_far = if k == 0 {
                    0
                } else {
                    generation.done_at[k - 1].saturating_sub(generation.implement_start)
                };
                let (_, implement, audit) = project_total(
                    &generation.windows[..k],
                    mean,
                    n,
                    so_far,
                    audit_fit.as_ref(),
                    typical_audit_ms,
                );
                let projected = implement + audit;
                if projected > 0.0 {
                    buckets[spread_bucket(k)].push(actual / projected);
                }
            }
        }
        let spread = buckets
            .iter_mut()
            .enumerate()
            .filter(|(_, ratios)| ratios.len() >= SPREAD_MIN_RATIOS)
            .map(|(done, ratios)| {
                ratios.sort_by(f64::total_cmp);
                SpreadBand {
                    done: done as u32,
                    lo: nearest_rank(ratios, 0.1),
                    hi: nearest_rank(ratios, 0.9),
                }
            })
            .collect();

        ArcHistory {
            mean_step_ms,
            left_curve,
            spread,
            audit_fit,
        }
    }
}

/// The projection made with `done.len()` of `n` steps finished: the pace,
/// blending the arc's own mean with the project's (which counts as
/// [`PROJECT_WEIGHT`] steps), the implement time it projects, and the audit
/// after it, from the fit or else the typical audit. The deck's projection
/// follows the same formulas.
fn project_total(
    done: &[u64],
    project_mean: f64,
    n: usize,
    so_far: u64,
    fit: Option<&AuditFit>,
    typical_audit_ms: Option<u64>,
) -> (f64, f64, f64) {
    let k = done.len();
    let own: f64 = done.iter().map(|w| *w as f64).sum();
    let pace = (own + PROJECT_WEIGHT * project_mean) / (k as f64 + PROJECT_WEIGHT);
    let implement = so_far as f64 + pace * n.saturating_sub(k) as f64;
    let audit = match fit {
        Some(fit) if implement > 0.0 => (fit.a + fit.b * implement.ln()).exp(),
        _ => typical_audit_ms.unwrap_or(0) as f64,
    };
    (pace, implement, audit)
}

/// Steps done → spread bucket: 0, 1, 2 for 2–3, 4 for 4 and more.
fn spread_bucket(done: usize) -> usize {
    match done {
        0 => 0,
        1 => 1,
        2 | 3 => 2,
        _ => 4,
    }
}

/// Least squares of `y` on `x`, when there are enough pairs and `x` varies.
fn fit_line(pairs: &[(f64, f64)]) -> Option<AuditFit> {
    if pairs.len() < FIT_MIN_PAIRS {
        return None;
    }
    let len = pairs.len() as f64;
    let mean_x = pairs.iter().map(|(x, _)| x).sum::<f64>() / len;
    let mean_y = pairs.iter().map(|(_, y)| y).sum::<f64>() / len;
    let var_x: f64 = pairs.iter().map(|(x, _)| (x - mean_x).powi(2)).sum();
    if var_x == 0.0 {
        return None;
    }
    let cov: f64 = pairs.iter().map(|(x, y)| (x - mean_x) * (y - mean_y)).sum();
    let b = cov / var_x;
    Some(AuditFit {
        a: mean_y - b * mean_x,
        b,
        n: pairs.len() as u32,
    })
}

/// The nearest-rank percentile of an ascending, non-empty slice.
fn nearest_rank(sorted: &[f64], p: f64) -> f64 {
    let rank = (p * sorted.len() as f64).ceil() as usize;
    sorted[rank.clamp(1, sorted.len()) - 1]
}

fn median_f64(xs: &[f64]) -> f64 {
    let mut sorted = xs.to_vec();
    sorted.sort_by(f64::total_cmp);
    let mid = sorted.len() / 2;
    if sorted.len() % 2 == 1 {
        sorted[mid]
    } else {
        (sorted[mid - 1] + sorted[mid]) / 2.0
    }
}

fn median(xs: &[u64]) -> Option<u64> {
    if xs.is_empty() {
        return None;
    }
    let mut sorted = xs.to_vec();
    sorted.sort_unstable();
    let mid = sorted.len() / 2;
    Some(if sorted.len() % 2 == 1 {
        sorted[mid]
    } else {
        (sorted[mid - 1] + sorted[mid]) / 2
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(at: &str, arc: &str, marker: &str, note: &str) -> String {
        format!("{at}  {arc}  {marker}  {note}\n")
    }

    const T0: &str = "2026-10-27T16:00:00.000Z";
    fn ms(at: &str) -> u64 {
        parse_ms(at).unwrap()
    }

    #[test]
    fn stages_and_steps_carry_their_times() {
        let log = [
            line(T0, "a", "arc-start", "brief.md"),
            line(
                "2026-10-27T16:00:01.000Z",
                "a",
                "arc-stage",
                "devise s1 opus",
            ),
            line(
                "2026-10-27T16:10:00.000Z",
                "a",
                "arc-stage",
                "implement s2 -",
            ),
            line("2026-10-27T16:10:05.000Z", "a", "run-through", "2"),
            line(
                "2026-10-27T16:10:06.000Z",
                "a",
                "step-start",
                "1/2 Step 1: First",
            ),
            line(
                "2026-10-27T16:17:00.000Z",
                "a",
                "step-done",
                "1/2 315f6074a",
            ),
            line(
                "2026-10-27T16:17:10.000Z",
                "a",
                "compact",
                "397050 > 300000",
            ),
            line(
                "2026-10-27T16:18:00.000Z",
                "a",
                "step-start",
                "2/2 Step 2: Second",
            ),
        ]
        .concat();
        let t = timelines_from_text(&log);
        let a = &t.arcs["a"];
        assert_eq!(a.stages.len(), 2);
        assert_eq!(a.stages[0].model.as_deref(), Some("opus"));
        assert_eq!(a.stages[1].model, None);
        assert_eq!(a.stages[0].session.as_deref(), Some("s1"));
        assert_eq!(a.stages[1].session.as_deref(), Some("s2"));
        assert_eq!(a.run_through, Some(2));
        assert_eq!(a.steps.len(), 2);
        let first = &a.steps[0];
        assert_eq!(first.title.as_deref(), Some("First"));
        assert_eq!(first.commit.as_deref(), Some("315f6074a"));
        assert_eq!(first.end, Some(StepEnd::Done));
        assert_eq!(
            first.spans,
            vec![StepSpan {
                start_ms: ms("2026-10-27T16:10:06.000Z"),
                end_ms: Some(ms("2026-10-27T16:17:00.000Z")),
            }]
        );
        let second = &a.steps[1];
        assert_eq!(second.end, None);
        assert_eq!(second.spans[0].end_ms, None);
        assert_eq!(a.marks.len(), 1);
        assert_eq!(a.marks[0].kind, MarkKind::Compact);
        assert_eq!(a.marks[0].note, "397050 > 300000");
    }

    #[test]
    fn a_reopened_step_keeps_both_spans() {
        let log = [
            line(T0, "a", "arc-start", "brief.md"),
            line(
                "2026-10-27T16:01:00.000Z",
                "a",
                "step-start",
                "1/1 Step 1: Only",
            ),
            line("2026-10-27T16:02:00.000Z", "a", "step-done", "1/1 aaa"),
            line(
                "2026-10-27T16:03:00.000Z",
                "a",
                "step-reopen",
                "1/1 Step 1: Only",
            ),
            line("2026-10-27T16:05:00.000Z", "a", "step-done", "1/1 bbb"),
        ]
        .concat();
        let step = &timelines_from_text(&log).arcs["a"].steps[0];
        assert_eq!(step.spans.len(), 2);
        assert_eq!(step.commit.as_deref(), Some("bbb"));
        assert_eq!(step.end, Some(StepEnd::Done));
    }

    #[test]
    fn a_terminal_line_ends_the_generation() {
        let log = [
            line(T0, "a", "arc-start", "brief.md"),
            line(
                "2026-10-27T16:01:00.000Z",
                "a",
                "step-start",
                "1/1 Step 1: Only",
            ),
            line(
                "2026-10-27T16:02:00.000Z",
                "a",
                "7d16f2ac6",
                "joined via card",
            ),
        ]
        .concat();
        assert!(!timelines_from_text(&log).arcs.contains_key("a"));
    }

    #[test]
    fn timeline_for_keeps_a_joined_arc_that_the_current_read_drops() {
        let joined_at = "2026-10-27T16:30:00.000Z";
        let log = [
            line(T0, "a", "arc-start", "brief.md"),
            line(T0, "b", "arc-start", "other.md"),
            line(
                "2026-10-27T16:00:01.000Z",
                "a",
                "arc-stage",
                "implement s1 opus",
            ),
            line(
                "2026-10-27T16:01:00.000Z",
                "a",
                "step-start",
                "1/2 Step 1: First",
            ),
            line("2026-10-27T16:02:00.000Z", "a", "step-done", "1/2 aaa"),
            line(
                "2026-10-27T16:03:00.000Z",
                "a",
                "step-start",
                "2/2 Step 2: Second",
            ),
            line("2026-10-27T16:04:00.000Z", "a", "step-done", "2/2 bbb"),
            line(joined_at, "a", "7d16f2ac6", "joined via card"),
        ]
        .concat();
        let a = timeline_for(&log, "a").expect("a joined arc keeps its timeline");
        assert_eq!(a.done_at_ms, Some(ms(joined_at)));
        assert_eq!(a.stages.len(), 1);
        assert_eq!(a.steps.len(), 2);
        assert!(!timelines_from_text(&log).arcs.contains_key("a"));

        // A line after the terminal one that does not open a new generation.
        let late = line("2026-10-27T16:31:00.000Z", "a", "compact", "1 > 0");
        let a = timeline_for(&(log + &late), "a").unwrap();
        assert!(a.marks.is_empty());
    }

    #[test]
    fn timeline_for_keeps_the_done_time_it_already_has() {
        let done_at = "2026-10-27T16:10:00.000Z";
        let log = [
            line(T0, "a", "arc-start", "brief.md"),
            line(done_at, "a", "arc-done", ""),
            line("2026-10-27T17:00:00.000Z", "a", "abc", "joined"),
        ]
        .concat();
        assert_eq!(
            timeline_for(&log, "a").unwrap().done_at_ms,
            Some(ms(done_at))
        );
    }

    #[test]
    fn timeline_for_starts_over_at_a_later_arc_start() {
        let log = [
            line(T0, "a", "arc-start", "brief.md"),
            line(
                "2026-10-27T16:01:00.000Z",
                "a",
                "step-start",
                "1/1 Step 1: Old",
            ),
            line("2026-10-27T16:02:00.000Z", "a", "discarded", ""),
            line("2026-10-27T16:03:00.000Z", "a", "arc-start", "brief.md"),
            line(
                "2026-10-27T16:04:00.000Z",
                "a",
                "step-start",
                "1/1 Step 1: New",
            ),
        ]
        .concat();
        let a = timeline_for(&log, "a").unwrap();
        assert_eq!(a.done_at_ms, None);
        assert_eq!(a.steps.len(), 1);
        assert_eq!(a.steps[0].title.as_deref(), Some("New"));
        assert_eq!(timeline_for(&log, "nobody"), None);
    }

    #[test]
    fn newest_arc_names_the_last_arc_start() {
        let log = [
            line(T0, "older", "arc-start", "brief.md"),
            line("2026-10-27T16:01:00.000Z", "newer", "arc-start", "brief.md"),
            line("2026-10-27T16:02:00.000Z", "older", "compact", "1 > 0"),
        ]
        .concat();
        assert_eq!(newest_arc(&log).as_deref(), Some("newer"));
        assert_eq!(newest_arc(""), None);
    }

    #[test]
    fn the_typical_audit_is_the_median_of_finished_ones() {
        let log = [
            // 10 minutes, ended by `audited`.
            line("2026-10-27T10:00:00.000Z", "a", "arc-stage", "audit s opus"),
            line("2026-10-27T10:10:00.000Z", "a", "audited", "fine"),
            line("2026-10-27T10:10:30.000Z", "a", "arc-done", ""),
            // 20 minutes, ended by `arc-done`.
            line("2026-10-27T11:00:00.000Z", "b", "arc-stage", "audit s opus"),
            line("2026-10-27T11:20:00.000Z", "b", "arc-done", ""),
            // Stopped: not an audit's length.
            line("2026-10-27T12:00:00.000Z", "c", "arc-stage", "audit s opus"),
            line(
                "2026-10-27T12:01:00.000Z",
                "c",
                "arc-stop",
                "audit you pressed stop",
            ),
            line("2026-10-27T13:00:00.000Z", "c", "arc-done", ""),
            // 30 minutes.
            line("2026-10-27T14:00:00.000Z", "d", "arc-stage", "audit s opus"),
            line("2026-10-27T14:30:00.000Z", "d", "audited", "fine"),
        ]
        .concat();
        assert_eq!(
            timelines_from_text(&log).typical_audit_ms,
            Some(20 * 60 * 1000)
        );
    }

    #[test]
    fn no_audits_is_no_typical_audit() {
        let log = line(T0, "a", "arc-start", "brief.md");
        assert_eq!(timelines_from_text(&log).typical_audit_ms, None);
    }

    const MIN_MS: u64 = 60_000;

    fn stamp(at_ms: u64) -> String {
        chrono::DateTime::from_timestamp_millis(at_ms as i64)
            .unwrap()
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
    }

    /// One generation from `start`: an implement stage whose steps close at
    /// the given windows, then, when `audit` is given, an audit of that long
    /// ended by `audited`. Returns the lines and when the last one is.
    fn generation(name: &str, start: u64, windows: &[u64], audit: Option<u64>) -> (String, u64) {
        let n = windows.len();
        let mut log = line(&stamp(start), name, "arc-start", "brief.md");
        log.push_str(&line(&stamp(start), name, "arc-stage", "implement s -"));
        let mut at = start;
        for (i, w) in windows.iter().enumerate() {
            at += w;
            log.push_str(&line(
                &stamp(at),
                name,
                "step-done",
                &format!("{}/{n} abc1234", i + 1),
            ));
        }
        if let Some(audit) = audit {
            log.push_str(&line(&stamp(at), name, "arc-stage", "audit s opus"));
            at += audit;
            log.push_str(&line(&stamp(at), name, "audited", "fine"));
        }
        (log, at)
    }

    fn fold(log: &str) -> HistoryFold {
        let mut history = HistoryFold::default();
        for (timestamp, name, marker, note) in log.lines().filter_map(split_log_line) {
            history.apply(timestamp, name, marker, note);
        }
        history
    }

    fn close(a: f64, b: f64) -> bool {
        ((a - b) / b).abs() < 1e-9
    }

    #[test]
    fn the_projection_blends_the_arcs_pace_with_the_projects() {
        let fit = AuditFit {
            a: 2.0,
            b: 0.8,
            n: 8,
        };
        let audit = (2.0 + 0.8 * 2_000_000f64.ln()).exp();

        let (pace, implement, projected) = project_total(&[], 400_000.0, 5, 0, Some(&fit), None);
        assert_eq!((pace, implement), (400_000.0, 2_000_000.0));
        assert!(close(projected, audit));

        let (pace, implement, projected) =
            project_total(&[300_000, 500_000], 400_000.0, 5, 800_000, Some(&fit), None);
        assert_eq!((pace, implement), (400_000.0, 2_000_000.0));
        assert!(close(projected, audit));

        let typical = 19 * MIN_MS;
        let (pace, implement, projected) = project_total(
            &[600_000, 600_000, 600_000],
            300_000.0,
            4,
            1_800_000,
            None,
            Some(typical),
        );
        assert_eq!((pace, implement), (480_000.0, 2_280_000.0));
        assert_eq!(projected, typical as f64);
    }

    #[test]
    fn the_mean_step_and_the_finished_arcs() {
        let t0 = ms(T0);
        let (a, end) = generation("a", t0, &[10 * MIN_MS, 20 * MIN_MS], Some(5 * MIN_MS));
        // An `arc-done` after `audited` finishes nothing a second time.
        let a = a + &line(&stamp(end + 1000), "a", "arc-done", "");
        let (b, end) = generation("b", end + MIN_MS, &[30 * MIN_MS], Some(5 * MIN_MS));
        // A four-hour window: out of the mean, and its arc out of the rest.
        let (c, end) = generation(
            "c",
            end + MIN_MS,
            &[240 * MIN_MS, 10 * MIN_MS],
            Some(5 * MIN_MS),
        );
        // Discarded before its audit: its window counts, the arc is not finished.
        let (d, end) = generation("d", end + MIN_MS, &[40 * MIN_MS], None);
        let d = d + &line(&stamp(end + 1000), "d", "discarded", "");
        let log = [a, b, c, d].concat();

        let history = fold(&log);
        assert_eq!(history.finished.len(), 2);
        assert_eq!(history.finished[0].implement_ms, 30 * MIN_MS);
        assert_eq!(history.finished[0].audit_ms, 5 * MIN_MS);
        assert_eq!(history.finished[0].mean_before, None);
        assert_eq!(history.finished[1].mean_before, Some(15.0 * MIN_MS as f64));

        let t = timelines_from_text(&log);
        assert_eq!(t.history.mean_step_ms, Some(22 * MIN_MS));
        assert!(t.history.left_curve.is_empty());
        assert_eq!(t.history.audit_fit, None);
    }

    #[test]
    fn the_time_left_curve_is_read_in_medians() {
        // Six arcs of three steps, each step at its arc's median but the last,
        // at twice it: twelve ratios of 1 and six of 2.
        let mut log = String::new();
        let mut at = ms(T0);
        for i in 0..6 {
            let m = (10 + i) * MIN_MS;
            let (g, end) = generation(&format!("a{i}"), at, &[m, m, 2 * m], Some(5 * MIN_MS));
            log.push_str(&g);
            at = end + MIN_MS;
        }
        let curve = timelines_from_text(&log).history.left_curve;
        let point = |x: f64| curve.iter().find(|p| p.at == x).map(|p| p.left);
        assert_eq!(point(0.0), Some(1.0));
        assert_eq!(point(1.0), Some(0.0));
        assert_eq!(point(1.5), None);
        assert_eq!(point(4.0), None);
    }

    #[test]
    fn the_audit_fit_is_a_log_linear_least_squares() {
        let pairs: Vec<(f64, f64)> = (1..=8)
            .map(|k| {
                let x = ((k * k) as f64 * 1e6).ln();
                (x, 1.0 + 0.5 * x)
            })
            .collect();
        let fit = fit_line(&pairs).unwrap();
        assert!((fit.a - 1.0).abs() < 1e-9 && (fit.b - 0.5).abs() < 1e-9);
        assert_eq!(fit.n, 8);
        assert_eq!(fit_line(&pairs[..7]), None);

        // The same shape through the walk, every step under three hours and
        // the audits rounded to the ms.
        let mut log = String::new();
        let mut at = ms(T0);
        for k in 1..=8u64 {
            let implement = k * k * 160_000;
            let audit = (std::f64::consts::E * (implement as f64).sqrt()).round() as u64;
            let (g, end) = generation(&format!("a{k}"), at, &[implement], Some(audit));
            log.push_str(&g);
            at = end + MIN_MS;
        }
        let fit = timelines_from_text(&log).history.audit_fit.unwrap();
        assert!((fit.a - 1.0).abs() < 1e-2 && (fit.b - 0.5).abs() < 1e-2);
    }

    #[test]
    fn a_spread_band_needs_twenty_ratios() {
        let mut few = String::new();
        let mut at = ms(T0);
        for i in 0..3 {
            let (g, end) = generation(&format!("a{i}"), at, &[10 * MIN_MS; 3], Some(5 * MIN_MS));
            few.push_str(&g);
            at = end + MIN_MS;
        }
        assert!(timelines_from_text(&few).history.spread.is_empty());

        // Twenty-one one-step arcs that each run exactly as projected: the
        // first has no project mean before it, the other twenty give ratio 1.
        let mut many = String::new();
        let mut at = ms(T0);
        for i in 0..21 {
            let (g, end) = generation(&format!("b{i}"), at, &[10 * MIN_MS], Some(5 * MIN_MS));
            many.push_str(&g);
            at = end + MIN_MS;
        }
        let spread = timelines_from_text(&many).history.spread;
        assert_eq!(spread.len(), 1);
        assert_eq!(spread[0].done, 0);
        assert!(close(spread[0].lo, 1.0) && close(spread[0].hi, 1.0));
    }
}
