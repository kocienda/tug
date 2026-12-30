//! The runners the PreToolUse hook knows: tugtool's own, and the ones a
//! project declares as `[[tugtool.report.runner]]` in `.tugtool/config.toml`.
//!
//! A runner is one row in one shape whichever list it came from — the words
//! its command starts with, and what the hook does in front of it. A row with
//! a kind is wrapped in `tugtool test run --kind <kind>`, which parses the
//! run's output into the block's report panel. A row with only a unit is a
//! command that reports itself through `tugtool report`, so the hook puts
//! the call id in front of it and nothing else, and its reports attach to the
//! block exactly instead of by needle.
//!
//! A row also says how its command asks burse how much of the Mac it may
//! use, its [`Width`]. `tugtool test run` reads that when it starts the
//! command (`burse.rs`); the hook writes nothing of it into the line.
//!
//! Beside the runners are the commands that run another command: `time`,
//! `env` and their like, `tugtool file probe`, and what a project declares as
//! `[[tugtool.report.wrapper]]`. [`Runners::find`] looks through them, so the
//! runner behind one is the runner every reader sees.
//!
//! `tugtool report runners` prints the table the hook would use from the current
//! directory, and it is where a refused config is shown: the hook itself
//! falls back to the built-ins in silence, because a hook that failed would
//! block the call it was asked about.

use std::path::PathBuf;

use clap::ValueEnum;
use serde::Serialize;
use tugtool_core::config::{Config, Runner, find_project_root, find_project_root_from};

use crate::burse::Width;
use crate::changes::AppError;
use crate::output::print_ok;
use crate::run_parsers::default_unit;
use crate::test_run::RunKind;

/// What names the test ledger's suite for a wrapped run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum SuiteRule {
    /// Always this name.
    Fixed(String),
    /// The directory the command runs in — the last `cd <dir>` before it,
    /// else the call's own — or this name when that cannot be read.
    DirName(String),
}

/// What the hook puts in front of a matching command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum RunnerAction {
    /// `tugtool test run --kind <kind> … --`, with the flags a declared row
    /// carries.
    Wrap { kind: RunKind, flags: WrapFlags },
    /// Nothing: the call id every readable call already carries is all a
    /// command that reports itself needs.
    ExportId,
}

/// What a declared row adds to its wrap: a `lines` row's rule, and the unit
/// word a row names. A built-in row adds nothing — its rule is in the binary.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct WrapFlags {
    pub item: Option<String>,
    pub total: Option<String>,
    pub stream: Option<String>,
    pub unit: Option<String>,
}

impl WrapFlags {
    /// The flags in the order `test run` documents them, each a flag and its
    /// value.
    pub fn pairs(&self) -> Vec<(&'static str, &str)> {
        [
            ("--item", &self.item),
            ("--total", &self.total),
            ("--stream", &self.stream),
            ("--unit", &self.unit),
        ]
        .into_iter()
        .filter_map(|(flag, value)| value.as_deref().map(|v| (flag, v)))
        .collect()
    }
}

/// Where a row came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Source {
    BuiltIn,
    Config,
}

impl Source {
    fn name(self) -> &'static str {
        match self {
            Source::BuiltIn => "built-in",
            Source::Config => "config",
        }
    }
}

/// One runner.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RunnerSpec {
    /// The command's leading words, matched whole after any environment
    /// assignments.
    pub head: Vec<String>,
    pub action: RunnerAction,
    /// What the run counts.
    pub unit: String,
    pub suite: SuiteRule,
    /// The panel's label; the head when absent.
    pub label: Option<String>,
    pub source: Source,
    /// Arguments that make the command a question answered at once rather
    /// than a run, such as `swift build --show-bin-path`.
    pub asks: &'static [&'static str],
    /// Whether its arguments name targets that may run any command, as
    /// `ninja install` does: such a line is never approved for being a run.
    pub runs_any_target: bool,
    /// Whether the command is a general one, for which a build is only one
    /// use: `make serve` starts a server. It is wrapped where a run can report,
    /// and left as typed where another runner would be refused: in the
    /// background, on a line that does not read, in front of a filter.
    pub general: bool,
    /// How `tugtool test run` asks burse when it starts the command.
    pub width: Width,
}

impl RunnerSpec {
    /// The head as one string, the way it is typed.
    pub fn head_text(&self) -> String {
        self.head.join(" ")
    }

    /// The panel's label for the run.
    pub fn label_text(&self) -> String {
        self.label.clone().unwrap_or_else(|| self.head_text())
    }

    /// Whether these words start with this runner's head, and ask for a run.
    pub fn matches(&self, words: &[&str]) -> bool {
        words.len() >= self.head.len()
            && self.head.iter().zip(words).all(|(h, w)| h == w)
            && !words.iter().any(|w| self.asks.contains(w))
    }
}

/// The table: the runners, longest head first, and the heads of the declared
/// commands to look through. The built-in ones are [`SYSTEM_WRAPPERS`] and
/// the probe, the same in every project.
#[derive(Debug, Clone)]
pub(crate) struct Runners {
    rows: Vec<RunnerSpec>,
    wrappers: Vec<Vec<String>>,
}

impl std::ops::Deref for Runners {
    type Target = [RunnerSpec];

    fn deref(&self) -> &[RunnerSpec] {
        &self.rows
    }
}

/// A runner found in a simple command.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Found<'r> {
    /// The index of the runner's own first word.
    pub first: usize,
    pub spec: &'r RunnerSpec,
    /// Whether what stands in front of the runner does nothing of its own: it
    /// is no command the project declared, and it writes no file.
    pub vouched: bool,
}

/// A command of the system's that runs the command after its options.
struct SystemWrapper {
    name: &'static str,
    /// Its options that take no value, and the ones that take one.
    flags: &'static str,
    valued: &'static str,
    /// The valued option that names a file to write.
    writes: Option<char>,
}

/// The commands looked through on every machine, bare or in `/usr/bin`. An
/// option not listed here leaves the line as typed. Three of `env`'s are left
/// out on purpose: `-P` finds the command on a path the wrap would not search,
/// `-C` moves the run to a directory its suite would not be named for, and
/// `-S` holds the command inside a string.
const SYSTEM_WRAPPERS: &[SystemWrapper] = &[
    SystemWrapper {
        name: "time",
        flags: "ahlp",
        valued: "o",
        writes: Some('o'),
    },
    SystemWrapper {
        name: "env",
        flags: "iv",
        valued: "u",
        writes: None,
    },
    SystemWrapper {
        name: "nice",
        flags: "0123456789",
        valued: "n",
        writes: None,
    },
    SystemWrapper {
        name: "caffeinate",
        flags: "dimsu",
        valued: "tw",
        writes: None,
    },
];

/// The command `tugtool` itself runs another command behind.
const PROBE: [&str; 3] = ["tugtool", "file", "probe"];

impl SystemWrapper {
    /// Where the command these words run begins, and whether an option on the
    /// way writes a file. `None` when they are not this wrapper, run no
    /// command, or carry an option it is not known to take.
    fn inner(&self, words: &[&str]) -> Option<(usize, bool)> {
        let first = words.first()?;
        if first.strip_prefix("/usr/bin/").unwrap_or(first) != self.name {
            return None;
        }
        let mut writes = false;
        let mut at = 1;
        while let Some(options) = words.get(at)?.strip_prefix('-') {
            at += 1;
            if options == "-" {
                break;
            }
            if options.is_empty() {
                return None;
            }
            for (i, option) in options.char_indices() {
                if self.flags.contains(option) {
                    continue;
                }
                if !self.valued.contains(option) {
                    return None;
                }
                writes |= self.writes == Some(option);
                // The value is the rest of the word, or the next one.
                let value = match &options[i + option.len_utf8()..] {
                    "" => {
                        at += 1;
                        words.get(at - 1)?
                    }
                    rest => rest,
                };
                // A quoted value may hold spaces the word split cut through.
                if value.contains(['\'', '"']) {
                    return None;
                }
                break;
            }
        }
        (at < words.len()).then_some((at, writes))
    }
}

/// Where the command after the first `--` past `head` words begins, or `None`
/// when there is none, or when that `--` is inside a quoted argument.
fn after_dashes(words: &[&str], head: usize) -> Option<usize> {
    let dashes = head + words[head..].iter().position(|w| *w == "--")?;
    (dashes + 1 < words.len() && quotes_close(&words[head..dashes])).then_some(dashes + 1)
}

/// Whether every quote these words open is closed among them.
fn quotes_close(words: &[&str]) -> bool {
    let mut open: Option<char> = None;
    for word in words {
        let mut chars = word.chars();
        while let Some(c) = chars.next() {
            match (open, c) {
                (Some('\''), '\'') | (Some('"'), '"') => open = None,
                (Some('\''), _) => {}
                (_, '\\') => {
                    chars.next();
                }
                (None, '\'' | '"') => open = Some(c),
                _ => {}
            }
        }
    }
    open.is_none()
}

/// `NAME=value` with a plain value — an environment assignment the wrap can
/// leave standing in front of it. A quoted value may hold spaces the word
/// split cut through, so it is not read as one.
pub(crate) fn is_assignment(word: &str) -> bool {
    assigned_value(word).is_some_and(|value| !value.contains(['\'', '"']))
}

/// What follows the `=` in a word that opens `NAME=`, quotes and all.
pub(crate) fn assigned_value(word: &str) -> Option<&str> {
    let (name, value) = word.split_once('=')?;
    let named = !name.is_empty()
        && !name.starts_with(|c: char| c.is_ascii_digit())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    named.then_some(value)
}

impl Runners {
    /// The runner a simple command's words run, past any environment
    /// assignments and through any commands that run another, one behind the
    /// next. The row is the first whose head the words start with, which is
    /// the longest, since the table is sorted so.
    pub fn find(&self, words: &[&str]) -> Option<Found<'_>> {
        let mut first = 0;
        let mut vouched = true;
        loop {
            first += words[first..].iter().position(|w| !is_assignment(w))?;
            let rest = &words[first..];
            if let Some(spec) = self.rows.iter().find(|spec| spec.matches(rest)) {
                return Some(Found {
                    first,
                    spec,
                    vouched,
                });
            }
            let (inner, safe) = self.look_through(rest)?;
            first += inner;
            vouched &= safe;
        }
    }

    /// Where the command that these words run begins, when they are a command
    /// that runs another, and whether that command is one to vouch for.
    fn look_through(&self, words: &[&str]) -> Option<(usize, bool)> {
        let declared = self
            .wrappers
            .iter()
            .filter(|head| words.len() >= head.len() && head.iter().zip(words).all(|(h, w)| h == w))
            .find_map(|head| after_dashes(words, head.len()));
        if let Some(at) = declared {
            return Some((at, false));
        }
        // `tugtool` by any path.
        if let [tool, "file", "probe", ..] = words
            && tool.rsplit('/').next() == Some(PROBE[0])
        {
            return after_dashes(words, PROBE.len()).map(|at| (at, true));
        }
        SYSTEM_WRAPPERS
            .iter()
            .find_map(|wrapper| wrapper.inner(words))
            .map(|(at, writes)| (at, !writes))
    }

    /// Every command looked through, as `tugtool report runners` lists them.
    fn wrapper_rows(&self) -> Vec<WrapperRow> {
        let declared = self.wrappers.iter().map(|head| WrapperRow {
            head: head.join(" "),
            source: Source::Config,
        });
        let built_in = std::iter::once(PROBE.join(" "))
            .chain(SYSTEM_WRAPPERS.iter().map(|w| w.name.to_string()))
            .map(|head| WrapperRow {
                head,
                source: Source::BuiltIn,
            });
        declared.chain(built_in).collect()
    }
}

/// A kind's `--kind` spelling.
pub(crate) fn kind_name(kind: RunKind) -> String {
    kind.to_possible_value()
        .map(|v| v.get_name().to_string())
        .unwrap_or_default()
}

fn built_in_row(head: &[&str], kind: RunKind, suite: SuiteRule) -> RunnerSpec {
    RunnerSpec {
        head: head.iter().map(|w| w.to_string()).collect(),
        action: RunnerAction::Wrap {
            kind,
            flags: WrapFlags::default(),
        },
        unit: "test".into(),
        suite,
        label: None,
        source: Source::BuiltIn,
        asks: &[],
        runs_any_target: false,
        general: false,
        width: Width::One,
    }
}

/// The runners tugtool knows without being told, each read by a parser
/// tested against the runner's own captured output. Rust runs share the
/// `rust` suite with the workspace recipe, so a crate run and the workspace
/// run are one history; every other run takes the name of the directory it
/// runs in.
///
/// Each asks burse for what it uses with no burse. A cargo test run and the
/// builds that take a number of jobs are as wide as the Mac, and are told
/// what they may use: cargo's builds and ninja by job slots, cargo's test
/// runs by environment, `swift` and `xcodebuild` by their flag. `make` and
/// `cmake --build` do one job at a time unless the line says otherwise, and
/// a line that names its width is asked for by that number. The rest are one
/// core.
pub(crate) fn built_in() -> Runners {
    let rust = || SuiteRule::Fixed("rust".into());
    let dir = |name: &str| SuiteRule::DirName(name.into());
    let cargo_test = |head: &[&str], kind| RunnerSpec {
        width: Width::CargoTest,
        ..built_in_row(head, kind, rust())
    };
    let mut rows = vec![
        cargo_test(&["cargo", "nextest", "run"], RunKind::Nextest),
        cargo_test(&["cargo", "test"], RunKind::CargoTest),
        built_in_row(&["bun", "test"], RunKind::Bun, dir("bun")),
    ];
    let named: &[(&[&str], RunKind, &str)] = &[
        (&["go", "test"], RunKind::Go, "go"),
        (&["pytest"], RunKind::Pytest, "pytest"),
        (&["python", "-m", "pytest"], RunKind::Pytest, "pytest"),
        (&["python3", "-m", "pytest"], RunKind::Pytest, "pytest"),
        (&["jest"], RunKind::Jest, "jest"),
        (&["npx", "jest"], RunKind::Jest, "jest"),
        (&["bunx", "jest"], RunKind::Jest, "jest"),
        (&["vitest"], RunKind::Vitest, "vitest"),
        (&["vitest", "run"], RunKind::Vitest, "vitest"),
        (&["npx", "vitest"], RunKind::Vitest, "vitest"),
        (&["bunx", "vitest"], RunKind::Vitest, "vitest"),
        (&["mocha"], RunKind::Mocha, "mocha"),
        (&["npx", "mocha"], RunKind::Mocha, "mocha"),
        (&["node", "--test"], RunKind::Tap, "node"),
        (&["swift", "test"], RunKind::Swift, "swift"),
        (&["ctest"], RunKind::Ctest, "ctest"),
    ];
    for (head, kind, suite) in named {
        rows.push(RunnerSpec {
            unit: default_unit(*kind).into(),
            width: match kind {
                RunKind::Swift => Width::Flag("-j"),
                _ => Width::One,
            },
            ..built_in_row(head, *kind, dir(suite))
        });
    }
    // Builds and checks: no tests, so the units are what the tool reads —
    // crates, type errors, the build — and each records under its own
    // suite, never the directory's, so a check never stands as the last
    // run of a project's tests.
    let builds: &[(&[&str], RunKind, &str)] = &[
        (&["cargo", "build"], RunKind::Cargo, "cargo"),
        (&["cargo", "check"], RunKind::Cargo, "cargo"),
        (&["cargo", "clippy"], RunKind::Cargo, "cargo"),
        (&["tsc"], RunKind::Tsc, "tsc"),
        (&["bunx", "tsc"], RunKind::Tsc, "tsc"),
        (&["npx", "tsc"], RunKind::Tsc, "tsc"),
        (&["vite", "build"], RunKind::Vite, "vite"),
        (&["bunx", "vite", "build"], RunKind::Vite, "vite"),
        (&["npx", "vite", "build"], RunKind::Vite, "vite"),
    ];
    for (head, kind, suite) in builds {
        rows.push(RunnerSpec {
            unit: default_unit(*kind).into(),
            width: match kind {
                RunKind::Cargo => Width::Jobs,
                _ => Width::One,
            },
            ..built_in_row(head, *kind, SuiteRule::Fixed((*suite).into()))
        });
    }
    rows.push(RunnerSpec {
        unit: default_unit(RunKind::SwiftBuild).into(),
        asks: &["--show-bin-path", "--help", "-h", "-help", "--version"],
        width: Width::Flag("-j"),
        ..built_in_row(
            &["swift", "build"],
            RunKind::SwiftBuild,
            SuiteRule::Fixed("swift-build".into()),
        )
    });
    // `-t` is ninja's door to its other tools, `clean` among them, and `-n`
    // builds nothing.
    rows.push(RunnerSpec {
        unit: default_unit(RunKind::Ninja).into(),
        asks: &["-t", "-n", "--help", "-h", "--version"],
        runs_any_target: true,
        width: Width::Jobs,
        ..built_in_row(&["ninja"], RunKind::Ninja, SuiteRule::Fixed("ninja".into()))
    });
    // `cmake` without `--build` configures, and is no runner. Its own `-t`
    // names a target; a `-n` can only be for the tool behind its `--`.
    rows.push(RunnerSpec {
        unit: default_unit(RunKind::Cmake).into(),
        asks: &["-n", "--list-presets", "--help", "-h"],
        runs_any_target: true,
        ..built_in_row(
            &["cmake", "--build"],
            RunKind::Cmake,
            SuiteRule::Fixed("cmake".into()),
        )
    });
    // Without an action it builds. These are what it does that compiles
    // nothing: answer a question, or work on what is already built.
    rows.push(RunnerSpec {
        unit: default_unit(RunKind::Xcodebuild).into(),
        asks: &[
            "-list",
            "-version",
            "-help",
            "-usage",
            "-license",
            "-showsdks",
            "-showBuildSettings",
            "-showdestinations",
            "-showTestPlans",
            "-checkFirstLaunchStatus",
            "-runFirstLaunch",
            "-downloadPlatform",
            "-resolvePackageDependencies",
            "-exportArchive",
            "-create-xcframework",
            "-exportLocalizations",
            "-importLocalizations",
            "-dry-run",
            "-n",
        ],
        runs_any_target: true,
        width: Width::Flag("-jobs"),
        ..built_in_row(
            &["xcodebuild"],
            RunKind::Xcodebuild,
            SuiteRule::Fixed("xcodebuild".into()),
        )
    });
    rows.push(RunnerSpec {
        unit: default_unit(RunKind::Make).into(),
        asks: &[
            "-n",
            "--dry-run",
            "--just-print",
            "--recon",
            "-q",
            "--question",
            "-p",
            "--print-data-base",
            "-v",
            "--version",
            "-h",
            "--help",
        ],
        runs_any_target: true,
        general: true,
        ..built_in_row(&["make"], RunKind::Make, SuiteRule::Fixed("make".into()))
    });
    // Longest head first, as `merged` orders the table, so `vitest run` is
    // found before `vitest`.
    rows.sort_by_key(|r| std::cmp::Reverse(r.head.len()));
    Runners {
        rows,
        wrappers: Vec::new(),
    }
}

/// A declared row as a runner, or `None` for one the loader should already
/// have refused.
fn declared(runner: &Runner) -> Option<RunnerSpec> {
    let head: Vec<String> = runner
        .r#match
        .split_whitespace()
        .map(String::from)
        .collect();
    let last = head.last()?.clone();
    let action = match &runner.kind {
        Some(kind) => {
            let kind = <RunKind as ValueEnum>::from_str(kind, false).ok()?;
            // `item`, `total` and `stream` are a `lines` row's alone, and the
            // loader refuses them on any other kind, so what a row carries
            // here is what its wrap passes on.
            RunnerAction::Wrap {
                kind,
                flags: WrapFlags {
                    item: runner.item.clone(),
                    total: runner.total.clone(),
                    stream: runner.stream.clone(),
                    unit: runner.unit.clone(),
                },
            }
        }
        None => {
            runner.unit.as_ref()?;
            RunnerAction::ExportId
        }
    };
    Some(RunnerSpec {
        head,
        action,
        unit: runner.unit.clone().unwrap_or_else(|| "test".into()),
        suite: SuiteRule::Fixed(runner.suite.clone().unwrap_or(last)),
        label: runner.label.clone(),
        source: Source::Config,
        asks: &[],
        runs_any_target: false,
        general: false,
        // A row with a kind asks for the cores it names, and one that names
        // none, or reports for itself, is started with nothing asked.
        width: match (&runner.kind, runner.cores) {
            (Some(_), Some(cores)) => Width::Cores(cores),
            _ => Width::Unasked,
        },
    })
}

/// The project's declared rows and the built-ins as one table, longest head
/// first so the most specific row wins. A declared head equal to a built-in's
/// replaces it, and among equal lengths a declared row comes first.
pub(crate) fn merged(config: &Config) -> Runners {
    let mut rows: Vec<RunnerSpec> = config
        .tugtool
        .report
        .runners
        .iter()
        .filter_map(declared)
        .collect();
    for row in built_in().rows {
        if !rows.iter().any(|r| r.head == row.head) {
            rows.push(row);
        }
    }
    rows.sort_by_key(|r| std::cmp::Reverse(r.head.len()));
    let wrappers = config
        .tugtool
        .report
        .wrappers
        .iter()
        .map(|w| w.r#match.split_whitespace().map(String::from).collect())
        .collect();
    Runners { rows, wrappers }
}

/// The table for a call made from `cwd`: its project's declarations beside
/// the built-ins. A directory in no project, or a project whose config does
/// not load, gets the built-ins alone and no word about it — the hook must
/// never fail the call it was asked about.
pub(crate) fn for_cwd(cwd: Option<&str>) -> Runners {
    let Some(cwd) = cwd else {
        return built_in();
    };
    let Ok(root) = find_project_root_from(PathBuf::from(cwd)) else {
        return built_in();
    };
    match Config::load_from_project(&root) {
        Ok(config) => merged(&config),
        Err(_) => built_in(),
    }
}

/// One row of `tugtool report runners --json`.
#[derive(Serialize)]
struct Row {
    head: String,
    /// The `--kind` a wrapped row runs under; absent on a self-reporting row.
    kind: Option<String>,
    unit: String,
    /// The suite a wrapped row records under; absent when it is the
    /// directory the command runs in, and on a self-reporting row.
    suite: Option<String>,
    label: String,
    source: Source,
    /// How `tugtool test run` asks burse when it starts the command; absent
    /// when it asks for nothing.
    burse: Option<String>,
}

impl Row {
    fn of(spec: &RunnerSpec) -> Self {
        let (kind, suite) = match &spec.action {
            RunnerAction::Wrap { kind, .. } => (
                Some(kind_name(*kind)),
                match &spec.suite {
                    SuiteRule::Fixed(name) => Some(name.clone()),
                    SuiteRule::DirName(_) => None,
                },
            ),
            RunnerAction::ExportId => (None, None),
        };
        Row {
            head: spec.head_text(),
            kind,
            unit: spec.unit.clone(),
            suite,
            label: spec.label_text(),
            source: spec.source,
            burse: (spec.width != Width::Unasked).then(|| spec.width.name()),
        }
    }
}

/// One command the hook looks through, in `tugtool report runners --json`.
#[derive(Serialize)]
struct WrapperRow {
    head: String,
    source: Source,
}

/// `tugtool report runners`: the table the hook would use from here.
pub(crate) fn run_runners(json: bool) -> Result<(), AppError> {
    let table = match find_project_root() {
        Ok(root) => merged(&Config::load_from_project(&root).map_err(|e| e.to_string())?),
        Err(_) => built_in(),
    };
    let rows: Vec<Row> = table.iter().map(Row::of).collect();
    let wrappers = table.wrapper_rows();
    if json {
        #[derive(Serialize)]
        struct Report {
            runners: Vec<Row>,
            wrappers: Vec<WrapperRow>,
        }
        print_ok(
            "report runners",
            Report {
                runners: rows,
                wrappers,
            },
        );
        return Ok(());
    }
    let mut cells: Vec<[String; 4]> = rows
        .iter()
        .map(|row| {
            let action = match &row.kind {
                Some(kind) => format!("kind={kind}"),
                None => format!("unit={}", row.unit),
            };
            let suite = match (&row.kind, &row.suite) {
                (None, _) => "-".to_string(),
                (Some(_), Some(suite)) => format!("suite={suite}"),
                (Some(_), None) => "suite=<dir>".to_string(),
            };
            let burse = match &row.burse {
                Some(how) => format!("burse={how}"),
                None => "-".to_string(),
            };
            [row.head.clone(), action, suite, burse]
        })
        .collect();
    cells.extend(wrappers.iter().map(|w| {
        [
            w.head.clone(),
            "looked through".into(),
            "-".into(),
            "-".into(),
        ]
    }));
    let sources = rows
        .iter()
        .map(|r| r.source)
        .chain(wrappers.iter().map(|w| w.source));
    let width = |i: usize| cells.iter().map(|c| c[i].len()).max().unwrap_or(0);
    let (w0, w1, w2, w3) = (width(0), width(1), width(2), width(3));
    for (cell, source) in cells.iter().zip(sources) {
        println!(
            "{:<w0$}  {:<w1$}  {:<w2$}  {:<w3$}  source={}",
            cell[0],
            cell[1],
            cell[2],
            cell[3],
            source.name()
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(text: &str) -> Config {
        let config: Config = toml::from_str(text).expect("parse");
        config.tugtool.validate().expect("valid");
        config
    }

    #[test]
    fn the_kind_names_the_config_accepts_are_the_kinds_test_run_has() {
        let names: Vec<String> = RunKind::value_variants()
            .iter()
            .map(|k| kind_name(*k))
            .collect();
        assert_eq!(names, tugtool_core::config::RUN_KIND_NAMES);
    }

    #[test]
    fn declared_rows_join_the_built_ins_longest_head_first() {
        let rows = merged(&config(
            "[[tugtool.report.runner]]\nmatch = \"make check\"\nkind = \"cargo-test\"\n\n\
             [[tugtool.report.runner]]\nmatch = \"just app-test\"\nunit = \"file\"\n",
        ));
        let heads: Vec<String> = rows.iter().map(RunnerSpec::head_text).collect();
        let at = |head: &str| heads.iter().position(|h| h == head).unwrap();
        // Longest head first, and a declared row ahead of a built-in of its
        // length.
        assert!(at("cargo nextest run") < at("make check"));
        assert!(at("make check") < at("just app-test"));
        assert!(at("just app-test") < at("cargo test"));
        assert!(at("cargo test") < at("pytest"));
        assert!(rows.windows(2).all(|w| w[0].head.len() >= w[1].head.len()));
        let check = &rows[at("make check")];
        assert_eq!(check.source, Source::Config);
        assert_eq!(check.suite, SuiteRule::Fixed("check".into()));
        assert_eq!(check.label_text(), "make check");
        assert_eq!(rows[at("just app-test")].action, RunnerAction::ExportId);
        assert_eq!(rows[at("just app-test")].unit, "file");
    }

    #[test]
    fn a_declared_head_replaces_the_built_in_it_equals() {
        let rows = merged(&config(
            "[[tugtool.report.runner]]\nmatch = \"bun test\"\nkind = \"bun\"\nsuite = \"web\"\n",
        ));
        let bun: Vec<&RunnerSpec> = rows
            .iter()
            .filter(|r| r.head_text() == "bun test")
            .collect();
        assert_eq!(bun.len(), 1);
        assert_eq!(bun[0].source, Source::Config);
        assert_eq!(bun[0].suite, SuiteRule::Fixed("web".into()));
    }

    #[test]
    fn the_per_file_runners_count_files() {
        let rows = built_in();
        let unit = |head: &str| {
            rows.iter()
                .find(|r| r.head_text() == head)
                .map(|r| r.unit.clone())
                .unwrap()
        };
        assert_eq!(unit("npx jest"), "file");
        assert_eq!(unit("vitest run"), "file");
        assert_eq!(unit("pytest"), "test");
        assert_eq!(unit("cargo clippy"), "crate");
        assert_eq!(unit("bunx tsc"), "error");
        assert_eq!(unit("bunx vite build"), "build");
        assert_eq!(unit("ninja"), "step");
        assert_eq!(unit("cmake --build"), "step");
        assert_eq!(unit("xcodebuild"), "file");
        assert_eq!(unit("make"), "file");
    }

    #[test]
    fn a_head_matches_whole_leading_words_only() {
        let rows = built_in();
        let cargo_test = rows.iter().find(|r| r.head_text() == "cargo test").unwrap();
        assert!(cargo_test.matches(&["cargo", "test", "-p", "x"]));
        assert!(!cargo_test.matches(&["cargo"]));
        assert!(!cargo_test.matches(&["cargo", "tests"]));
    }

    #[test]
    fn each_runner_says_how_it_asks_burse() {
        let rows = built_in();
        let width = |head: &str| {
            rows.iter()
                .find(|r| r.head_text() == head)
                .map(|r| r.width)
                .unwrap()
        };
        for head in ["cargo build", "cargo check", "cargo clippy", "ninja"] {
            assert_eq!(width(head), Width::Jobs, "{head}");
        }
        for head in ["cargo nextest run", "cargo test"] {
            assert_eq!(width(head), Width::CargoTest, "{head}");
        }
        assert_eq!(width("swift test"), Width::Flag("-j"));
        assert_eq!(width("swift build"), Width::Flag("-j"));
        assert_eq!(width("xcodebuild"), Width::Flag("-jobs"));
        for head in [
            "bun test",
            "tsc",
            "bunx vite build",
            "pytest",
            "make",
            "cmake --build",
        ] {
            assert_eq!(width(head), Width::One, "{head}");
        }
    }

    #[test]
    fn a_declared_row_asks_for_its_cores_or_for_nothing() {
        let rows = merged(&config(
            "[[tugtool.report.runner]]\nmatch = \"make check\"\nkind = \"tap\"\ncores = 8\n\n\
             [[tugtool.report.runner]]\nmatch = \"make lint\"\nkind = \"tap\"\n\n\
             [[tugtool.report.runner]]\nmatch = \"just app-test\"\nunit = \"file\"\n",
        ));
        let found = |line: &str| {
            let words: Vec<&str> = line.split_whitespace().collect();
            rows.find(&words).map(|f| f.spec.width)
        };
        assert_eq!(found("make check -j 2"), Some(Width::Cores(8)));
        // A declared head is the row for its command, ahead of the shorter
        // built-in it begins with.
        assert_eq!(found("make lint"), Some(Width::Unasked));
        assert_eq!(found("just app-test a.test.ts"), Some(Width::Unasked));
        assert_eq!(found("make all"), Some(Width::One));
    }
}
