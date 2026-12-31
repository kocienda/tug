//! `tugtool report` — a running command tells the block it runs under how far
//! it has got.
//!
//! The report goes to the instance that owns the calling session, as
//! `POST /api/session {op: "report"}`, which attaches it to the Bash
//! call the command is running under and shows it on that block. Reporting is
//! telemetry: it never prints, it always exits 0, it makes no network call at
//! all when there is no calling session, and every POST is bounded, so a
//! recipe that reports can never be slowed or failed by reporting.

use crate::session_identity::{have_calling_session, tell_calling_session};
use tugcore::run_shape::{RunShape, WaitReading};

/// One progress report, as a recipe or the `test run` wrapper composes it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RunReport {
    pub label: Option<String>,
    pub text: String,
    pub done: Option<u64>,
    pub total: Option<u64>,
    pub failures: Option<u64>,
    /// What the run counts (`file`, `test`, `phase`). A report that names
    /// none is drawn as a count of plain items.
    pub unit: Option<String>,
    /// How many units run at once.
    pub jobs: Option<u64>,
    /// The run's units, a JSON array of rows the deck narrows. Opaque here:
    /// the reporter writes it and the block reads it, and nothing between
    /// the two has a reason to know its fields.
    pub units: Option<serde_json::Value>,
    /// Substrings of the command this report expects to be running under,
    /// for when the session has several calls open.
    pub needles: Vec<String>,
    /// Whether this run is a parent whose units are themselves runs: a report
    /// under another label arriving while it holds the call is its running
    /// unit's child, drawn beneath it, rather than a report that replaces it.
    pub nests: bool,
    /// The reporter says the run is over: every unit it was going to report
    /// has reported. Sent only when true. A run that ends without saying so
    /// is not green, whatever its rows show, because nobody said it finished.
    pub finished: bool,
    /// The run this report belongs to. Two runs under one label are two
    /// runs, and a run's rows are its own: nothing another run reports can
    /// touch them.
    pub run_id: Option<String>,
    /// How long a wait may take in all, in ms. It is what a wait's progress
    /// is measured against, since its tries have no total.
    pub limit_ms: Option<u64>,
    /// One counter of a loop inside loops, and where it is now.
    pub level: Option<LevelMove>,
    /// What kind of progress this is, set by the verb that posts it and never
    /// by its caller, so the block draws the run without guessing from `unit`.
    pub shape: Option<RunShape>,
    /// Where a wait stands, beside the sentence in `text`.
    pub wait: Option<WaitReading>,
}

/// The shape of a run that counts units. `rows` says its unit rows are the
/// whole run in order, and `results` that it says how its units went. Phases
/// are stages under any verb; errors have no total to be measured against,
/// and bytes no results. This is the one place a unit's word decides a shape,
/// and it decides it once, before the report is sent.
pub(crate) fn counted_shape(
    unit: Option<&str>,
    total: Option<u64>,
    rows: bool,
    results: bool,
) -> RunShape {
    if unit == Some("phase") && rows {
        RunShape::Stages
    } else if total.unwrap_or(0) == 0 || unit == Some("error") {
        RunShape::Open
    } else if !results || unit == Some("byte") {
        RunShape::Amount
    } else {
        RunShape::Items
    }
}

/// One counter's report, as `tugtool report level` posts it. tugcast's fold
/// holds the run's other counters.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
pub struct LevelMove {
    /// What the counter counts, singular (`movie`).
    pub name: String,
    /// The one in hand, counting from 1; 0 before the first.
    pub n: u64,
    pub total: u64,
    /// What the one in hand is called; `<name> <n>` when the caller has no
    /// name for it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
    /// The one in hand failed.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub failed: bool,
    /// Why it failed, in a line.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

/// A fresh run id: the clock, the process and a per-process count, so two
/// runs minted in one millisecond, by one process or by two, never share one.
pub(crate) fn mint_run_id() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static MINTED: AtomicU64 = AtomicU64::new(0);
    let n = MINTED.fetch_add(1, Ordering::Relaxed);
    format!("{:x}-{:x}-{n:x}", now_ms(), std::process::id())
}

/// The units a reporter handed over, from a path or `-` for stdin: a JSON
/// array, or `None` for anything else. Telemetry, so a bad source is a
/// report without units rather than an error.
pub fn read_units(source: &str) -> Option<serde_json::Value> {
    let text = if source == "-" {
        let mut buf = String::new();
        std::io::Read::read_to_string(&mut std::io::stdin(), &mut buf).ok()?;
        buf
    } else {
        std::fs::read_to_string(source).ok()?
    };
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    value.is_array().then_some(value)
}

/// The call this process runs under: `TUG_TOOL_USE_ID` when a probe or a
/// harness exported it, else the id the nearest ancestor shell's command is
/// marked with (`tugcore::call_id`) — read here so attachment is exact with
/// no further change. A variable that is set, even to nothing, is the
/// spawner's word: an empty value says "under no call", which is how a test
/// run from a Bash call of its own keeps that call's mark out of its rows.
pub(crate) fn tool_use_id() -> Option<String> {
    let exported = ["TUG_TOOL_USE_ID", "CLAUDE_CODE_TOOL_USE_ID"]
        .iter()
        .find_map(|key| std::env::var(key).ok());
    match exported {
        Some(id) => Some(id).filter(|v| !v.is_empty()),
        None => tugcore::call_id::ancestor_call_id(),
    }
}

/// The surface a verify runs this report's check for, from the variable it
/// sets ([`tugarc_core::surfaces::REPORT_UNDER_ENV`]); `None` when it is unset
/// or empty.
fn under_unit() -> Option<String> {
    std::env::var(tugarc_core::surfaces::REPORT_UNDER_ENV)
        .ok()
        .filter(|surface| !surface.is_empty())
}

/// The report's fields, without the session — `session_identity` adds that.
fn report_fields(
    report: &RunReport,
    tool_use_id: Option<String>,
    under_unit: Option<String>,
) -> serde_json::Value {
    let mut fields = serde_json::Map::new();
    if let Some(id) = tool_use_id {
        fields.insert("tool_use_id".into(), id.into());
    }
    if let Some(label) = &report.label {
        fields.insert("label".into(), label.clone().into());
    }
    fields.insert("text".into(), report.text.clone().into());
    for (key, value) in [
        ("done", report.done),
        ("total", report.total),
        ("failures", report.failures),
        ("jobs", report.jobs),
        ("limit_ms", report.limit_ms),
    ] {
        if let Some(n) = value {
            fields.insert(key.into(), n.into());
        }
    }
    if let Some(unit) = &report.unit {
        fields.insert("unit".into(), unit.clone().into());
    }
    if let Some(units) = &report.units {
        fields.insert("units".into(), units.clone());
    }
    if let Some(level) = &report.level {
        let level = serde_json::to_value(level).expect("plain json");
        fields.insert("level".into(), level);
    }
    if report.nests {
        fields.insert("nests".into(), true.into());
    }
    if report.finished {
        fields.insert("finished".into(), true.into());
    }
    if let Some(run_id) = &report.run_id {
        fields.insert("run_id".into(), run_id.clone().into());
    }
    if let Some(shape) = report.shape {
        let shape = serde_json::to_value(shape).expect("plain json");
        fields.insert("shape".into(), shape);
    }
    if let Some(wait) = &report.wait {
        let wait = serde_json::to_value(wait).expect("plain json");
        fields.insert("wait".into(), wait);
    }
    // A check a verify started names the surface it runs for, so the block
    // nests this run under that surface's row even while others run.
    if let Some(surface) = under_unit {
        fields.insert("under_unit".into(), surface.into());
    }
    fields.insert("needles".into(), report.needles.clone().into());
    serde_json::Value::Object(fields)
}

/// Post one report. Answers the live session the owning instance attached it
/// under, or `None` when there was no session, no instance, or no `ok`.
pub fn post_report(report: &RunReport) -> Option<String> {
    let answer =
        tell_calling_session("report", report_fields(report, tool_use_id(), under_unit()))?;
    answer
        .ok()?
        .get("session_id")
        .and_then(|s| s.as_str())
        .map(str::to_string)
}

/// `tugtool report gaps`: the record of long Bash calls that reported no
/// unit, one line per command head, most frequent first. A reader of the
/// machine-global record, which tugcast writes; an absent record is an
/// empty listing rather than an error.
pub fn run_report_gaps(json: bool) {
    let path = tugcore::report_gaps::ReportGaps::default_path();
    let listing = gap_listing(tugcore::report_gaps::summarize(&path), |dir| {
        crate::runners::for_cwd(Some(dir))
    });
    if json {
        #[derive(serde::Serialize)]
        struct Report<'a> {
            path: String,
            #[serde(flatten)]
            listing: &'a GapListing,
        }
        crate::output::print_ok(
            "report gaps",
            Report {
                path: path.display().to_string(),
                listing: &listing,
            },
        );
        return;
    }
    if listing.gaps.is_empty() && listing.stalled.is_empty() {
        println!("no long unreported runs recorded");
        return;
    }
    if !listing.gaps.is_empty() {
        println!("{:<6} {:>9} {:>9}  head", "runs", "total", "median");
        for gap in &listing.gaps {
            println!(
                "{:<6} {:>9} {:>9}  {}{}",
                gap.summary.count,
                format_duration_ms(gap.summary.total_ms),
                format_duration_ms(gap.summary.median_ms),
                gap.summary.head,
                if gap.declared {
                    "  (declared, still silent)"
                } else {
                    ""
                }
            );
        }
    }
    if !listing.stalled.is_empty() {
        if !listing.gaps.is_empty() {
            println!();
        }
        println!("stalled calls — quick commands that hung, not reports due:");
        println!("{:<6} {:>9} {:>9}  head", "runs", "longest", "median");
        for gap in &listing.stalled {
            println!(
                "{:<6} {:>9} {:>9}  {}",
                gap.summary.count,
                format_duration_ms(gap.summary.max_ms),
                format_duration_ms(gap.summary.median_ms),
                gap.summary.head
            );
        }
    }
}

/// One head in the listing: its standing, and whether the runner table its
/// latest call ran under names it — a runner the hook knows that ran dark
/// all the same, behind a heredoc or by a row that does not report.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GapLine {
    #[serde(flatten)]
    pub summary: tugcore::report_gaps::GapSummary,
    pub declared: bool,
}

/// The record read two ways: the gaps, where the next report pays, and the
/// stalled calls, where a quick command hung.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
pub struct GapListing {
    pub gaps: Vec<GapLine>,
    pub stalled: Vec<GapLine>,
}

/// Split the summaries into gaps and stalled calls, marking each whose latest
/// command a runner in `runners_for(its project)` matches.
pub(crate) fn gap_listing(
    summaries: Vec<tugcore::report_gaps::GapSummary>,
    runners_for: impl Fn(&str) -> crate::runners::Runners,
) -> GapListing {
    let mut tables: std::collections::HashMap<String, crate::runners::Runners> =
        std::collections::HashMap::new();
    let mut listing = GapListing::default();
    for summary in summaries {
        let runners = tables
            .entry(summary.last_project_dir.clone())
            .or_insert_with(|| runners_for(&summary.last_project_dir));
        let words = tugcore::report_gaps::command_words(&summary.last_command);
        let declared = runners.find(&words).is_some();
        let stalled = summary.stalled();
        let line = GapLine { summary, declared };
        if stalled {
            listing.stalled.push(line);
        } else {
            listing.gaps.push(line);
        }
    }
    listing
}

/// A duration in whole seconds, minutes, or hours — a ranking is read at a
/// glance, not to the millisecond.
fn format_duration_ms(ms: i64) -> String {
    let secs = ms / 1000;
    if secs < 90 {
        format!("{secs}s")
    } else if secs < 90 * 60 {
        format!("{}m {:02}s", secs / 60, secs % 60)
    } else {
        format!("{}h {:02}m", secs / 3600, (secs % 3600) / 60)
    }
}

/// The longest probe line a wait's report carries.
const WAIT_LINE_CHARS: usize = 120;

/// The last non-empty line a probe printed — stdout's, else stderr's —
/// trimmed and cut to [`WAIT_LINE_CHARS`].
fn last_probe_line(stdout: &[u8], stderr: &[u8]) -> String {
    let last = |bytes: &[u8]| {
        String::from_utf8_lossy(bytes)
            .lines()
            .rev()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .map(str::to_string)
    };
    let line = last(stdout).or_else(|| last(stderr)).unwrap_or_default();
    match line.char_indices().nth(WAIT_LINE_CHARS) {
        Some((at, _)) => format!("{}…", &line[..at]),
        None => line,
    }
}

/// What a wait says of its last probe: the line it printed, or — for a
/// failed probe that printed nothing, such as `curl -sf` refused a
/// connection — `not yet · exit <n>`, so a silent probe still says why it
/// did not hold. A probe killed by a signal has no exit code and says
/// `not yet`.
fn probe_line(held: bool, code: Option<i32>, line: String) -> String {
    if held || !line.is_empty() {
        return line;
    }
    match code {
        Some(code) => format!("not yet · exit {code}"),
        None => "not yet".to_string(),
    }
}

/// What `tugtool report wait` was asked to do.
pub struct WaitArgs {
    pub label: String,
    /// The probe: a shell command that exits 0 once the condition holds.
    pub until: Option<String>,
    /// A file or directory whose size the wait reports as it grows.
    pub watch: Option<std::path::PathBuf>,
    /// The size `watch` is expected to reach, in bytes.
    pub expect: Option<u64>,
    /// Seconds between rounds.
    pub every: f64,
    /// Seconds to wait in all.
    pub limit: f64,
    pub needles: Vec<String>,
}

/// Run a wait's probe once: whether it held, and what it last said.
fn run_probe(until: &str) -> (bool, String) {
    let probe = std::process::Command::new("sh")
        .arg("-c")
        .arg(until)
        .stdin(std::process::Stdio::null())
        .output();
    match probe {
        Ok(out) => {
            let held = out.status.success();
            let line = last_probe_line(&out.stdout, &out.stderr);
            (held, probe_line(held, out.status.code(), line))
        }
        Err(err) => (false, format!("cannot run sh: {err}")),
    }
}

/// The size of a file, or the sum of every file under a directory, in
/// bytes; `None` when nothing is at the path yet. A symlink is never
/// followed and never counted, so a cache that links its snapshots to its
/// blobs (the Hugging Face cache does) counts each byte once.
pub(crate) fn path_size(path: &std::path::Path) -> Option<u64> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    if !meta.is_dir() {
        return Some(if meta.is_file() { meta.len() } else { 0 });
    }
    let mut total = 0u64;
    let mut dirs = vec![path.to_path_buf()];
    while let Some(dir) = dirs.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            // `DirEntry::metadata` does not traverse a symlink.
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_dir() {
                dirs.push(entry.path());
            } else if meta.is_file() {
                total += meta.len();
            }
        }
    }
    Some(total)
}

/// How far back a watched size's rate is read: long enough to smooth over
/// a download's pauses between chunks, short enough to follow a change.
const RATE_WINDOW_SECS: f64 = 10.0;

/// The sizes a wait has sampled inside the rate window.
#[derive(Default)]
struct SizeSamples {
    samples: std::collections::VecDeque<(std::time::Instant, u64)>,
}

impl SizeSamples {
    /// Record a size and return the rate over the window, in bytes per
    /// second: `None` until two samples half a second apart are in hand. A
    /// size that shrank (a file replaced, a cache cleaned) starts the window
    /// over rather than reading as a negative rate.
    fn push(&mut self, at: std::time::Instant, size: u64) -> Option<f64> {
        if self.samples.back().is_some_and(|&(_, last)| size < last) {
            self.samples.clear();
        }
        self.samples.push_back((at, size));
        while self.samples.len() > 2
            && at.duration_since(self.samples[1].0).as_secs_f64() >= RATE_WINDOW_SECS
        {
            self.samples.pop_front();
        }
        let &(first_at, first) = self.samples.front()?;
        let secs = at.duration_since(first_at).as_secs_f64();
        (secs >= 0.5).then(|| (size - first) as f64 / secs)
    }
}

/// A byte count as a person reads it, decimal like a download's own
/// readout: one decimal place below 100 and none above. The deck's
/// `formatBytes` says the same.
pub(crate) fn format_bytes(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["B", "kB", "MB", "GB", "TB"];
    let mut value = bytes as f64;
    let mut unit = 0;
    while value >= 1000.0 && unit < UNITS.len() - 1 {
        value /= 1000.0;
        unit += 1;
    }
    if unit == 0 {
        format!("{bytes} B")
    } else if value >= 100.0 {
        format!("{value:.0} {}", UNITS[unit])
    } else {
        format!("{value:.1} {}", UNITS[unit])
    }
}

/// A size as `--expect` takes it: a byte count, or a number with a decimal
/// (`k`, `M`, `G`, `T`, each with or without `B`) or binary (`KiB`, `MiB`,
/// `GiB`, `TiB`) suffix, any case: `8G`, `3.36GB`, `512MiB`.
pub fn parse_size(text: &str) -> Result<u64, String> {
    let text = text.trim();
    let split = text
        .find(|c: char| !(c.is_ascii_digit() || c == '.'))
        .unwrap_or(text.len());
    let (number, suffix) = text.split_at(split);
    let number: f64 = number
        .parse()
        .map_err(|_| format!("`{text}` is not a size: give bytes, or a number like 8G"))?;
    let scale: f64 = match suffix.trim().to_ascii_lowercase().as_str() {
        "" | "b" => 1.0,
        "k" | "kb" => 1e3,
        "m" | "mb" => 1e6,
        "g" | "gb" => 1e9,
        "t" | "tb" => 1e12,
        "ki" | "kib" => 1024.0,
        "mi" | "mib" => 1024.0 * 1024.0,
        "gi" | "gib" => 1024.0 * 1024.0 * 1024.0,
        "ti" | "tib" => 1024.0 * 1024.0 * 1024.0 * 1024.0,
        other => {
            return Err(format!(
                "`{other}` is not a size unit: use k, M, G, T or KiB, MiB, GiB, TiB"
            ));
        }
    };
    Ok((number * scale).round() as u64)
}

/// How long a watched size has to go before it is all there, at `rate`.
fn watch_left_ms(size: Option<u64>, expect: Option<u64>, rate: Option<f64>) -> Option<u64> {
    let left = expect?.checked_sub(size?).filter(|left| *left > 0)?;
    let rate = rate.filter(|r| *r > 0.0)?;
    Some((left as f64 / rate * 1000.0) as u64)
}

/// The last thing a wait heard: a watched size's rate, or that nothing is
/// there yet, then the probe's last output. The size and the times ride as
/// numbers.
fn wait_said(watched: bool, size: Option<u64>, rate: Option<f64>, probe: &str) -> Option<String> {
    let mut said = Vec::new();
    if watched && size.is_none() {
        said.push("nothing there yet".to_string());
    }
    if let Some(rate) = rate.filter(|r| *r > 0.0) {
        said.push(format!("{}/s", format_bytes(rate as u64)));
    }
    if !probe.is_empty() {
        said.push(probe.to_string());
    }
    (!said.is_empty()).then(|| said.join(" · "))
}

/// What a watched size says: `2.4 GB of 8.0 GB · 42.7 MB/s · ~2m 10s left`,
/// `2.4 GB · 42.7 MB/s` with nothing expected, or `nothing there yet`.
fn watch_text(size: Option<u64>, expect: Option<u64>, rate: Option<f64>) -> String {
    let Some(size) = size else {
        return "nothing there yet".to_string();
    };
    let mut parts = vec![match expect {
        Some(expect) => format!("{} of {}", format_bytes(size), format_bytes(expect)),
        None => format_bytes(size),
    }];
    if let Some(rate) = rate.filter(|r| *r > 0.0) {
        parts.push(format!("{}/s", format_bytes(rate as u64)));
        if let Some(left_ms) = watch_left_ms(Some(size), expect, Some(rate)) {
            parts.push(format!("~{} left", format_duration_ms(left_ms as i64)));
        }
    }
    parts.join(" · ")
}

/// A wait's line: how long it has waited or that the condition held, and
/// the probe's last output.
fn wait_text(elapsed: std::time::Duration, held: bool, last: &str) -> String {
    let took = format_duration_ms(elapsed.as_millis() as i64);
    let head = if held {
        format!("held after {took}")
    } else {
        format!("waiting {took}")
    };
    if last.is_empty() {
        head
    } else {
        format!("{head} · {last}")
    }
}

/// `tugtool report wait`: probe until the condition holds or the deadline
/// passes, posting each probe as a report with no total — unit `probe`,
/// `done` the probes run, `limit_ms` how long it may take — so the block
/// shows the wait as it goes and the call is not recorded as one that ran
/// silent. A probe is never a pass or a fail: a `probe` run is drawn as a
/// wait, against its limit. The exit code is the wait's, not telemetry's: 0
/// when the probe exits 0, 1 at the deadline.
/// The reports themselves stay telemetry, made only with a calling session.
///
/// With `watch`, each round also samples the size of that file or directory
/// and the report counts bytes instead — unit `byte`, `done` the size,
/// `total` the `expect`ed size when given, so the block draws a bar — and
/// its line says the size, the rate and, with `expect`, the time left. The
/// wait then ends when `until` holds, or, with no `until`, when the size
/// reaches `expect`.
pub fn run_wait(wait: WaitArgs) -> u8 {
    use std::time::{Duration, Instant};
    let WaitArgs {
        label,
        until,
        watch,
        expect,
        every,
        limit,
        needles,
    } = wait;
    if until.is_none() && (watch.is_none() || expect.is_none()) {
        eprintln!("report wait: {label} has no end: give --until, or --watch with --expect");
        return 2;
    }
    let every = Duration::from_secs_f64(every.max(0.05));
    let limit = Duration::from_secs_f64(limit.max(0.0));
    let reporting = have_calling_session();
    let started = Instant::now();
    let mut probes = 0u64;
    let mut samples = SizeSamples::default();
    loop {
        let (probe_held, probe_said) = match &until {
            Some(until) => run_probe(until),
            None => (false, String::new()),
        };
        probes += 1;
        let size = watch.as_deref().and_then(path_size);
        let rate = size.and_then(|s| samples.push(Instant::now(), s));
        let held = match (&until, size, expect) {
            (Some(_), _, _) => probe_held,
            (None, Some(size), Some(expect)) => size >= expect,
            (None, _, _) => false,
        };
        let mut said = Vec::new();
        if watch.is_some() {
            said.push(watch_text(size, expect, rate));
        }
        let heard = wait_said(watch.is_some(), size, rate, &probe_said);
        if !probe_said.is_empty() {
            said.push(probe_said);
        }
        let last = said.join(" · ");
        let elapsed = started.elapsed();
        if reporting {
            let (done, total, unit) = match watch {
                Some(_) => (size.unwrap_or(0), expect, "byte"),
                None => (probes, None, "probe"),
            };
            // A size with an end is how much of how much, as any amount is.
            let shape = match total {
                Some(_) => RunShape::Amount,
                None => RunShape::Wait,
            };
            let _ = post_report(&RunReport {
                label: Some(label.clone()),
                text: wait_text(elapsed, held, &last),
                done: Some(done),
                total,
                unit: Some(unit.into()),
                needles: needles.clone(),
                // The probe that held is the wait's last.
                finished: held,
                limit_ms: Some(limit.as_millis() as u64),
                shape: Some(shape),
                wait: Some(WaitReading {
                    elapsed_ms: elapsed.as_millis() as u64,
                    left_ms: watch_left_ms(size, expect, rate),
                    said: heard,
                }),
                ..RunReport::default()
            });
        }
        if held {
            return 0;
        }
        if elapsed >= limit {
            let limit = format_duration_ms(limit.as_millis() as i64);
            eprintln!(
                "report wait: {label} did not hold within {limit} ({probes} probes); last probe: {last}"
            );
            return 1;
        }
        std::thread::sleep(every.min(limit - elapsed));
    }
}

/// `tugtool report count`. Silent, and always `Ok`. A count that names its
/// failures or its rows reports results, and says so from its first report.
pub fn run_count(report: RunReport) {
    let rows = report
        .units
        .as_ref()
        .and_then(|units| units.as_array())
        .is_some_and(|rows| !rows.is_empty());
    let results = report.units.is_some() || report.failures.is_some();
    let shape = counted_shape(report.unit.as_deref(), report.total, rows, results);
    run(RunReport {
        shape: Some(shape),
        ..report
    });
}

fn run(report: RunReport) {
    if !have_calling_session() {
        return;
    }
    let _ = post_report(&report);
}

/// `tugtool report level`: one counter of a loop inside loops moves, or with
/// `finished` the whole run is over. Silent, and always `Ok`.
pub fn run_level(label: String, level: Option<LevelMove>, finished: bool, needles: Vec<String>) {
    let level = level.map(|mut level| {
        level.item = match level.item {
            Some(item) => Some(crate::report_unit::clip_title(&item)),
            None if level.n > 0 => Some(format!("{} {}", level.name, level.n)),
            None => None,
        };
        level.title = level.title.as_deref().map(crate::report_unit::clip_title);
        level
    });
    let text = match &level {
        Some(LevelMove {
            item: Some(item), ..
        }) => item.clone(),
        _ if finished => "done".to_string(),
        _ => String::new(),
    };
    run(RunReport {
        label: Some(label),
        text,
        unit: Some("level".into()),
        needles,
        finished,
        level,
        shape: Some(RunShape::Levels),
        ..RunReport::default()
    });
}

/// A phased run, as `report phase` keeps it between a recipe's calls: the
/// phase names, and when each phase so far began. The last start is the
/// running phase's; when there is one start per name plus one, the run is
/// finished and that last start is its end.
///
/// A recipe writes one line per phase (`report phase <label> <n> <name>`),
/// and this is what turns those lines into the rows the report panel draws —
/// the landed phases with their times, the running one since when, the
/// rest to come — so no recipe builds the JSON itself.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct PhaseRun {
    pub names: Vec<String>,
    pub started_ms: Vec<i64>,
    /// The run's id, minted when the run starts and kept while it is walked.
    #[serde(default)]
    pub run_id: String,
}

impl PhaseRun {
    /// Phase `n` begins now. `of` is the run's whole list of names when the
    /// recipe gives it, and it is kept from the call that gave it, so later
    /// calls need not repeat it; without one, `name` sets or adds the phase
    /// and the names accumulate as phases are reported. `n == 0` starts a
    /// fresh run whatever `prior` says, which is how a recipe run again
    /// under the same label replaces the last run rather than extending it.
    /// An `n` one past the names is the finish — every phase has landed —
    /// when the list was given or no `name` is passed; a `name` with no
    /// list is a phase, so a recipe that never lists its phases finishes
    /// with a bare `n`. A fresh run gets a fresh id, so a run re-walked
    /// under its label is a new run rather than an old one going back.
    pub fn advance(
        prior: Option<PhaseRun>,
        n: usize,
        name: Option<&str>,
        of: &[String],
        now_ms: i64,
    ) -> PhaseRun {
        let mut run = match prior {
            Some(prior) if n > 0 => prior,
            _ => PhaseRun::default(),
        };
        if run.run_id.is_empty() {
            run.run_id = mint_run_id();
        }
        // Phases this call did not see started are taken to begin now, and
        // starts past this phase belong to a run that is being re-walked.
        run.started_ms.truncate(n);
        run.started_ms.resize(n, now_ms);
        run.started_ms.push(now_ms);
        if !of.is_empty() {
            run.names = of.to_vec();
        } else if let Some(name) = name {
            if n < run.names.len() {
                run.names[n] = name.to_string();
            } else {
                run.names.resize(n, String::new());
                run.names.push(name.to_string());
            }
        } else if n > run.names.len() {
            run.names.resize(n, String::new());
        }
        run
    }

    /// Which phase is running: the index of the last start.
    fn running(&self) -> usize {
        self.started_ms.len().saturating_sub(1)
    }

    /// The rows the panel draws, one per name, in the shape `build-app`'s
    /// hand-built reporter sent: a landed phase with its seconds, the running
    /// one with when it began, the rest pending.
    pub fn rows(&self) -> serde_json::Value {
        let running = self.running();
        let rows: Vec<serde_json::Value> = self
            .names
            .iter()
            .enumerate()
            .map(|(i, name)| {
                if i < running {
                    let secs = (self.started_ms[i + 1] - self.started_ms[i]) / 1000;
                    serde_json::json!({"name": name, "status": "pass", "index": i, "secs": secs})
                } else if i == running {
                    serde_json::json!({
                        "name": name, "status": "running", "index": i,
                        "started_at_ms": self.started_ms[i],
                    })
                } else {
                    serde_json::json!({"name": name, "status": "pending", "index": i})
                }
            })
            .collect();
        serde_json::Value::Array(rows)
    }

    /// The report this state makes, under `label`, with `text` as its line.
    /// It says the run finished once every phase has landed.
    pub fn report(&self, label: &str, text: &str, needles: Vec<String>) -> RunReport {
        let total = self.names.len() as u64;
        RunReport {
            label: Some(label.to_string()),
            text: text.to_string(),
            done: Some((self.running() as u64).min(total)),
            total: Some(total),
            failures: None,
            unit: Some("phase".into()),
            jobs: None,
            units: Some(self.rows()),
            needles,
            nests: false,
            finished: self.running() >= self.names.len(),
            run_id: Some(self.run_id.clone()),
            limit_ms: None,
            level: None,
            shape: Some(RunShape::Stages),
            wait: None,
        }
    }

    /// The report of a run that stopped in its running phase rather than
    /// finishing: that row lands as `status` (`fail` for a red stop, `pass`
    /// for one that declined), the phases after it are `skipped`, and a red
    /// stop counts its one failure.
    pub fn stopped_report(
        &self,
        label: &str,
        text: &str,
        status: &str,
        needles: Vec<String>,
        now_ms: i64,
    ) -> RunReport {
        let running = self.running();
        let mut report = self.report(label, text, needles);
        if let Some(serde_json::Value::Array(rows)) = report.units.as_mut() {
            for (i, row) in rows.iter_mut().enumerate() {
                if i == running {
                    let started = self.started_ms.get(i).copied().unwrap_or(now_ms);
                    row["status"] = status.into();
                    row["secs"] = ((now_ms - started).max(0) / 1000).into();
                    if let Some(row) = row.as_object_mut() {
                        row.remove("started_at_ms");
                    }
                } else if i > running {
                    row["status"] = "skipped".into();
                }
            }
        }
        report.done = report.total;
        report.failures = (status == "fail").then_some(1);
        // A stop is the run's end.
        report.finished = true;
        report
    }
}

/// Where a phased run's state lives: a small file under the temp dir, keyed
/// by the calling session and the label, so two recipes in one session, or
/// one recipe in two sessions, never share a run.
fn phase_state_path(label: &str) -> Option<std::path::PathBuf> {
    let token = crate::session_identity::calling_session_token()?;
    Some(
        std::env::temp_dir()
            .join("tug-report-phase")
            .join(format!("{token}-{}.json", safe_label(label))),
    )
}

/// A label as a file name: letters, digits, `-` and `_` kept, the rest `_`.
pub(crate) fn safe_label(label: &str) -> String {
    label
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

pub(crate) fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// `tugtool report phase <label> <n> [<name>] [--of <names…>]`. Silent,
/// and always `Ok`: with no calling session nothing is kept and nothing is
/// sent. The report's line is the name, or the run's finish word.
pub fn run_phase(label: &str, n: usize, name: Option<&str>, of: &[String], needles: Vec<String>) {
    let Some(path) = phase_state_path(label) else {
        return;
    };
    let prior = std::fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<PhaseRun>(&bytes).ok());
    let run = PhaseRun::advance(prior, n, name, of, now_ms());
    let text = name.unwrap_or("done");
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(bytes) = serde_json::to_vec(&run) {
        let _ = std::fs::write(&path, bytes);
    }
    let _ = post_report(&run.report(label, text, needles));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn absent_numbers_and_ids_are_omitted_and_needles_always_ride() {
        let fields = report_fields(
            &RunReport {
                text: "compiling tugcast".into(),
                done: Some(3),
                ..RunReport::default()
            },
            None,
            None,
        );
        assert_eq!(
            fields,
            serde_json::json!({"text": "compiling tugcast", "done": 3, "needles": []})
        );
    }

    #[test]
    fn a_unit_report_carries_its_unit_jobs_and_rows() {
        let rows = serde_json::json!([{"name": "at0310", "status": "pass", "index": 0}]);
        let fields = report_fields(
            &RunReport {
                text: "at0310 PASS".into(),
                unit: Some("file".into()),
                jobs: Some(4),
                units: Some(rows.clone()),
                ..RunReport::default()
            },
            None,
            None,
        );
        assert_eq!(fields["unit"], "file");
        assert_eq!(fields["jobs"], 4);
        assert_eq!(fields["units"], rows);
        assert!(
            fields.get("nests").is_none(),
            "a run that does not nest says nothing"
        );
        let nesting = report_fields(
            &RunReport {
                text: "checking rust".into(),
                unit: Some("surface".into()),
                nests: true,
                ..RunReport::default()
            },
            None,
            None,
        );
        assert_eq!(nesting["nests"], true);
        let under = report_fields(
            &RunReport {
                text: "cargo nextest".into(),
                ..RunReport::default()
            },
            None,
            Some("rust".into()),
        );
        assert_eq!(under["under_unit"], "rust", "a verify's surface rides");
    }

    #[test]
    fn a_counting_runs_shape_is_what_its_numbers_can_show() {
        use RunShape::*;
        let shape = |unit, total, rows, results| counted_shape(Some(unit), total, rows, results);
        assert_eq!(counted_shape(None, Some(9), false, false), Amount);
        assert_eq!(counted_shape(None, None, false, false), Open);
        assert_eq!(shape("page", Some(0), false, false), Open);
        assert_eq!(shape("page", None, false, true), Open, "no total yet");
        assert_eq!(shape("page", Some(9), false, true), Items);
        assert_eq!(shape("file", Some(9), true, true), Items);
        assert_eq!(shape("phase", Some(3), true, true), Stages);
        assert_eq!(shape("phase", Some(3), false, false), Amount);
        assert_eq!(shape("error", Some(2), false, true), Open);
        assert_eq!(shape("byte", Some(9), false, true), Amount);
        let run = PhaseRun::advance(None, 0, Some("a"), &[], 0);
        assert_eq!(run.report("x", "a", vec![]).shape, Some(Stages));
    }

    #[test]
    fn a_shape_and_a_waits_reading_are_posted_as_fields() {
        let fields = report_fields(
            &RunReport {
                text: "waiting 2s · not yet".into(),
                shape: Some(RunShape::Wait),
                wait: Some(WaitReading {
                    elapsed_ms: 2000,
                    left_ms: None,
                    said: Some("not yet".into()),
                }),
                ..RunReport::default()
            },
            None,
            None,
        );
        assert_eq!(fields["shape"], "wait");
        assert_eq!(
            fields["wait"],
            serde_json::json!({"elapsed_ms": 2000, "said": "not yet"})
        );
    }

    #[test]
    fn a_watched_size_says_its_rate_and_its_time_left_apart() {
        assert_eq!(
            watch_left_ms(Some(2_000), Some(6_000), Some(1_000.0)),
            Some(4_000)
        );
        assert_eq!(watch_left_ms(Some(6_000), Some(6_000), Some(1.0)), None);
        assert_eq!(watch_left_ms(Some(1), None, Some(1.0)), None);
        assert_eq!(watch_left_ms(Some(1), Some(2), None), None);

        let said = |size, rate, probe| wait_said(true, size, rate, probe);
        assert_eq!(
            said(Some(9), Some(42_700_000.0), "loading").as_deref(),
            Some("42.7 MB/s · loading")
        );
        assert_eq!(said(None, None, "").as_deref(), Some("nothing there yet"));
        assert_eq!(said(Some(9), Some(0.0), ""), None);
        assert_eq!(
            wait_said(false, None, None, "not yet · exit 7").as_deref(),
            Some("not yet · exit 7")
        );
    }

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn a_gap_listing_splits_stalled_calls_and_marks_declared_runners() {
        let summary = |head: &str, command: &str, median_ms: i64, max_ms: i64| {
            tugcore::report_gaps::GapSummary {
                head: head.into(),
                count: 3,
                total_ms: max_ms * 3,
                last_ended_at_ms: 1,
                max_ms,
                median_ms,
                calls: 3,
                last_command: command.into(),
                last_project_dir: "/p".into(),
            }
        };
        let listing = gap_listing(
            vec![
                // A built-in runner, behind a heredoc the hook could not read.
                summary(
                    "cargo nextest",
                    "# tug-call: t\ncd tugrust && cargo nextest run -p x",
                    40_000,
                    60_000,
                ),
                summary(
                    "until grep",
                    "until grep -q ready log; do sleep 1; done",
                    90_000,
                    240_000,
                ),
                summary("time cargo", "time cargo build", 30_000, 30_000),
                summary("grep -rn", "grep -rn needle .", 800, 420_000),
            ],
            |_| crate::runners::built_in(),
        );
        let heads = |lines: &[GapLine]| -> Vec<(String, bool)> {
            lines
                .iter()
                .map(|l| (l.summary.head.clone(), l.declared))
                .collect()
        };
        assert_eq!(
            heads(&listing.gaps),
            vec![
                ("cargo nextest".into(), true),
                ("until grep".into(), false),
                ("time cargo".into(), true),
            ]
        );
        assert_eq!(heads(&listing.stalled), vec![("grep -rn".into(), false)]);
        let json = serde_json::to_value(&listing).unwrap();
        assert_eq!(json["gaps"][0]["declared"], true);
        assert_eq!(json["gaps"][0]["medianMs"], 40_000);
        assert_eq!(json["stalled"][0]["head"], "grep -rn");
    }

    #[test]
    fn a_run_stopped_in_a_phase_lands_that_phase_and_skips_the_rest() {
        let of = names(&["check", "replay", "land"]);
        let run = PhaseRun::advance(None, 0, Some("check"), &of, 1_000);
        let run = PhaseRun::advance(Some(run), 1, Some("replay"), &of, 2_000);

        let red = run.stopped_report("arc replay", "conflicts at add g", "fail", vec![], 5_500);
        assert_eq!(
            red.units.unwrap(),
            serde_json::json!([
                {"name": "check", "status": "pass", "index": 0, "secs": 1},
                {"name": "replay", "status": "fail", "index": 1, "secs": 3},
                {"name": "land", "status": "skipped", "index": 2},
            ])
        );
        assert_eq!(
            (red.done, red.total, red.failures),
            (Some(3), Some(3), Some(1))
        );

        let declined = PhaseRun::advance(None, 0, Some("check"), &of, 1_000).stopped_report(
            "arc replay",
            "deferred: dirty",
            "pass",
            vec![],
            1_200,
        );
        assert_eq!(declined.failures, None);
        assert_eq!(declined.units.unwrap()[2]["status"], "skipped");
    }

    #[test]
    fn a_phased_run_says_it_finished_at_its_finish_and_at_a_stop() {
        let of = names(&["build", "sign"]);
        let run = PhaseRun::advance(None, 0, Some("build"), &of, 1_000);
        assert!(!run.report("x", "build", vec![]).finished);
        let run = PhaseRun::advance(Some(run), 1, Some("sign"), &of, 2_000);
        assert!(!run.report("x", "sign", vec![]).finished);
        assert!(
            run.stopped_report("x", "stopped", "fail", vec![], 3_000)
                .finished,
            "a stop is the run's end"
        );
        let run = PhaseRun::advance(Some(run), 2, None, &of, 3_000);
        let finished = run.report("x", "done", vec![]);
        assert!(finished.finished);
        assert_eq!(report_fields(&finished, None, None)["finished"], true);
        assert!(
            report_fields(&RunReport::default(), None, None)
                .get("finished")
                .is_none(),
            "never sent as false"
        );
    }

    #[test]
    fn a_phased_run_starts_lands_and_finishes() {
        let of = names(&["build", "sign"]);
        let run = PhaseRun::advance(None, 0, Some("build"), &of, 1_000);
        assert_eq!(
            run.rows(),
            serde_json::json!([
                {"name": "build", "status": "running", "index": 0, "started_at_ms": 1_000},
                {"name": "sign", "status": "pending", "index": 1},
            ])
        );
        let report = run.report("build-app", "build", vec!["just x".into()]);
        assert_eq!(report.unit.as_deref(), Some("phase"));
        assert_eq!((report.done, report.total), (Some(0), Some(2)));
        assert_eq!(report.needles, vec!["just x".to_string()]);

        let run = PhaseRun::advance(Some(run), 1, Some("sign"), &of, 4_500);
        assert_eq!(
            run.rows(),
            serde_json::json!([
                {"name": "build", "status": "pass", "index": 0, "secs": 3},
                {"name": "sign", "status": "running", "index": 1, "started_at_ms": 4_500},
            ])
        );
        assert_eq!(run.report("build-app", "sign", vec![]).done, Some(1));

        // The finish: one start past the names, and every phase has landed.
        let run = PhaseRun::advance(Some(run), 2, Some("built"), &of, 6_000);
        assert_eq!(
            run.rows(),
            serde_json::json!([
                {"name": "build", "status": "pass", "index": 0, "secs": 3},
                {"name": "sign", "status": "pass", "index": 1, "secs": 1},
            ])
        );
        let report = run.report("build-app", "built", vec![]);
        assert_eq!((report.done, report.total), (Some(2), Some(2)));
    }

    #[test]
    fn a_rerun_under_the_same_label_starts_over() {
        let of = names(&["build", "sign"]);
        let run = PhaseRun::advance(None, 0, Some("build"), &of, 1_000);
        let run = PhaseRun::advance(Some(run), 1, Some("sign"), &of, 2_000);
        let run = PhaseRun::advance(Some(run), 2, Some("built"), &of, 3_000);
        let again = PhaseRun::advance(Some(run), 0, Some("build"), &of, 9_000);
        assert_eq!(again.started_ms, vec![9_000]);
        assert_eq!(again.rows()[0]["status"], "running");
        assert_eq!(again.rows()[1]["status"], "pending");
    }

    #[test]
    fn a_rewalked_phase_run_is_a_new_run() {
        let of = names(&["build", "sign"]);
        let first = PhaseRun::advance(None, 0, Some("build"), &of, 1_000);
        assert!(!first.run_id.is_empty());
        let walked = PhaseRun::advance(Some(first.clone()), 1, Some("sign"), &of, 2_000);
        assert_eq!(walked.run_id, first.run_id, "a later phase keeps the run");
        let report = walked.report("build-app", "sign", vec![]);
        assert_eq!(report.run_id.as_deref(), Some(first.run_id.as_str()));
        let again = PhaseRun::advance(Some(walked), 0, Some("build"), &of, 9_000);
        assert_ne!(again.run_id, first.run_id, "a re-walk is a new run");
    }

    #[test]
    fn names_accumulate_when_the_list_is_not_given() {
        let run = PhaseRun::advance(None, 0, Some("fetch"), &[], 1_000);
        let run = PhaseRun::advance(Some(run), 1, Some("compile"), &[], 2_000);
        assert_eq!(run.names, names(&["fetch", "compile"]));
        assert_eq!(run.report("x", "compile", vec![]).total, Some(2));
        // A phase the recipe never reported as started is taken to begin now.
        let run = PhaseRun::advance(None, 2, Some("link"), &[], 5_000);
        assert_eq!(run.started_ms, vec![5_000, 5_000, 5_000]);
        assert_eq!(run.names, names(&["", "", "link"]));
        // Finishing with a bare `n`: no name is added, every phase lands.
        let run = PhaseRun::advance(Some(run), 3, None, &[], 6_000);
        assert_eq!(run.names.len(), 3);
        assert_eq!(run.report("x", "done", vec![]).done, Some(3));
    }

    #[test]
    fn the_list_given_once_is_kept_by_the_calls_after_it() {
        let of = names(&["a", "b", "c"]);
        let run = PhaseRun::advance(None, 0, Some("a"), &of, 1_000);
        let run = PhaseRun::advance(Some(run), 1, Some("b"), &[], 2_000);
        assert_eq!(run.names, of, "a name with no list sets, never cuts");
        assert_eq!(run.rows()[2]["status"], "pending");
        let run = PhaseRun::advance(Some(run), 3, None, &[], 4_000);
        assert_eq!(run.names, of);
        assert_eq!(run.report("x", "done", vec![]).done, Some(3));
    }

    #[test]
    fn a_wait_says_how_long_and_what_the_probe_last_said() {
        use std::time::Duration;
        assert_eq!(
            wait_text(Duration::from_secs(12), false, "2 of 3 ready"),
            "waiting 12s · 2 of 3 ready"
        );
        assert_eq!(
            wait_text(Duration::from_secs(95), true, ""),
            "held after 1m 35s"
        );
        assert_eq!(last_probe_line(b"a\nb\n\n", b"err"), "b");
        assert_eq!(last_probe_line(b"", b"only on stderr\n"), "only on stderr");
        let long = "x".repeat(200);
        let cut = last_probe_line(long.as_bytes(), b"");
        assert_eq!(cut.chars().count(), WAIT_LINE_CHARS + 1);
        assert!(cut.ends_with('…'));
    }

    #[test]
    fn a_silent_probe_that_failed_names_its_exit() {
        assert_eq!(
            probe_line(false, Some(7), String::new()),
            "not yet · exit 7"
        );
        assert_eq!(probe_line(false, None, String::new()), "not yet");
        assert_eq!(
            probe_line(false, Some(1), "2 of 3 ready".into()),
            "2 of 3 ready"
        );
        assert_eq!(probe_line(true, Some(0), String::new()), "");
        use std::time::Duration;
        assert_eq!(
            wait_text(
                Duration::from_secs(315),
                false,
                &probe_line(false, Some(7), String::new())
            ),
            "waiting 5m 15s · not yet · exit 7"
        );
    }

    #[test]
    fn a_size_reads_as_a_person_says_it() {
        assert_eq!(format_bytes(0), "0 B");
        assert_eq!(format_bytes(999), "999 B");
        assert_eq!(format_bytes(1_020_000_000), "1.0 GB");
        assert_eq!(format_bytes(2_360_000_000), "2.4 GB");
        assert_eq!(format_bytes(165_000), "165 kB");
        assert_eq!(format_bytes(42_700_000), "42.7 MB");
        assert_eq!(parse_size("8G"), Ok(8_000_000_000));
        assert_eq!(parse_size("3.36GB"), Ok(3_360_000_000));
        assert_eq!(parse_size("512MiB"), Ok(512 * 1024 * 1024));
        assert_eq!(parse_size("1024"), Ok(1024));
        assert_eq!(parse_size(" 2 kb "), Ok(2000));
        assert!(parse_size("lots").is_err());
        assert!(parse_size("3 parsecs").is_err());
    }

    #[test]
    fn a_watched_size_says_bytes_rate_and_time_left() {
        assert_eq!(
            watch_text(None, Some(8_000_000_000), None),
            "nothing there yet"
        );
        assert_eq!(watch_text(Some(2_360_000_000), None, None), "2.4 GB");
        assert_eq!(
            watch_text(Some(2_360_000_000), None, Some(42_700_000.0)),
            "2.4 GB · 42.7 MB/s"
        );
        assert_eq!(
            watch_text(Some(2_360_000_000), Some(3_360_000_000), Some(40_000_000.0)),
            "2.4 GB of 3.4 GB · 40.0 MB/s · ~25s left"
        );
        // A stalled download shows no rate and claims no time left.
        assert_eq!(
            watch_text(Some(2_360_000_000), Some(3_360_000_000), Some(0.0)),
            "2.4 GB of 3.4 GB"
        );
    }

    #[test]
    fn the_rate_is_read_over_the_window_and_starts_over_when_a_size_shrinks() {
        use std::time::{Duration, Instant};
        let t0 = Instant::now();
        let mut s = SizeSamples::default();
        assert_eq!(s.push(t0, 0), None, "one sample is no rate");
        assert_eq!(
            s.push(t0 + Duration::from_millis(200), 100),
            None,
            "too soon"
        );
        assert_eq!(s.push(t0 + Duration::from_secs(2), 2_000), Some(1_000.0));
        // Past the window the oldest samples drop and the rate follows the change.
        assert_eq!(s.push(t0 + Duration::from_secs(12), 2_000), Some(0.0));
        assert_eq!(
            s.push(t0 + Duration::from_secs(13), 500),
            None,
            "shrank: a new window"
        );
        assert_eq!(s.push(t0 + Duration::from_secs(15), 4_500), Some(2_000.0));
    }

    #[test]
    fn a_directory_counts_its_files_once_and_follows_no_symlink() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("cache");
        assert_eq!(path_size(&root), None, "nothing there yet");
        std::fs::create_dir_all(root.join("blobs")).unwrap();
        std::fs::create_dir_all(root.join("snapshots/main")).unwrap();
        std::fs::write(root.join("blobs/a"), vec![0u8; 1500]).unwrap();
        std::fs::write(root.join("blobs/b.incomplete"), vec![0u8; 500]).unwrap();
        std::os::unix::fs::symlink(root.join("blobs/a"), root.join("snapshots/main/model.ckpt"))
            .unwrap();
        assert_eq!(path_size(&root), Some(2000));
        assert_eq!(path_size(&root.join("blobs/a")), Some(1500));
    }

    #[test]
    fn units_that_are_not_an_array_are_left_off() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("units.json");
        std::fs::write(&path, r#"[{"name": "a", "status": "pass"}]"#).unwrap();
        assert!(read_units(path.to_str().unwrap()).is_some());
        std::fs::write(&path, r#"{"name": "a"}"#).unwrap();
        assert_eq!(read_units(path.to_str().unwrap()), None);
        std::fs::write(&path, "not json").unwrap();
        assert_eq!(read_units(path.to_str().unwrap()), None);
        assert_eq!(
            read_units(dir.path().join("missing").to_str().unwrap()),
            None
        );
    }
}
