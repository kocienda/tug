//! How `tugtool test run` asks burse before it starts a command.
//!
//! Burse is the one place every project on a Mac asks how much of the machine
//! it may use. It is advice, and it may not be there. So the rule here is
//! burse's own: name what the command would use with no burse, and use the
//! number that comes back. `test run` starts the command as `burse run … --
//! <command>`, which asks and then becomes the command, or stays as its
//! parent and passes signals on and its status back. With no `burse` on the
//! `PATH`, or one that cannot be started, the command is started exactly as
//! it was before any of this, and nothing is said.
//!
//! Nothing here waits for room: the work starts at once with the number burse
//! gives. A Bash call's time limit is worked out from the recorded times of
//! the run, and a wait in front of it would be read as a run that hung.
//!
//! How each runner asks is its row's [`Width`], in `runners.rs`. A row a
//! project declares asks for the `cores` it names, and for nothing when it
//! names none, since a command that asks for itself is asked for once.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};

use crate::runners;

/// How a runner asks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Width {
    /// Nothing is asked. The command asks for itself where it does its work,
    /// or nobody has said how wide it is.
    Unasked,
    /// One core: `burse run -- <command>`.
    One,
    /// A build that takes job slots, as wide as the Mac with no burse:
    /// `burse run --jobs <n> -- <command>`.
    Jobs,
    /// A cargo test run, which is told its width by three variables:
    /// `burse run --cores <n> -- sh -c '…' sh <command>`.
    CargoTest,
    /// A command told its width by this flag and a number after its head:
    /// `burse run --cores <n> -- sh -c '…' sh <head> <flag> <number> …`.
    Flag(&'static str),
    /// A declared row's `cores`: `burse run --cores <n> -- <command>`, which
    /// reads what it may use from `BURSE_CORES`.
    Cores(u32),
}

impl Width {
    /// The word `tugtool report runners` shows for it.
    pub(crate) fn name(self) -> String {
        match self {
            Width::Unasked => "-".into(),
            Width::One => "one".into(),
            Width::Jobs => "jobs".into(),
            Width::CargoTest => "cores, by environment".into(),
            Width::Flag(flag) => format!("cores, by {flag}"),
            Width::Cores(n) => format!("cores={n}"),
        }
    }
}

/// The shell that runs the two scripts below. It is the system's, so that a
/// `PATH` with no `sh` on it changes nothing.
const SH: &str = "/bin/sh";

/// Gives a cargo test run the number burse told it, for the build, for
/// nextest's tests and for libtest's, and becomes the command. A variable
/// that is already set is a width the caller chose, and is left alone.
const CARGO_TEST_SCRIPT: &str = ": \"${CARGO_BUILD_JOBS:=$BURSE_CORES}\" \
    \"${NEXTEST_TEST_THREADS:=$BURSE_CORES}\" \"${RUST_TEST_THREADS:=$BURSE_CORES}\"; \
    export CARGO_BUILD_JOBS NEXTEST_TEST_THREADS RUST_TEST_THREADS; exec \"$@\"";

/// The word [`FLAG_SCRIPT`] puts the number in place of.
const CORES_MARK: &str = "{burse-cores}";

/// Puts the number burse told in place of [`CORES_MARK`], and becomes the
/// command.
const FLAG_SCRIPT: &str = "for word do shift; [ \"$word\" = '{burse-cores}' ] && word=$BURSE_CORES; \
    set -- \"$@\" \"$word\"; done; exec \"$@\"";

/// How many cores a runner uses on this Mac with no burse.
pub(crate) fn machine_width() -> u32 {
    std::thread::available_parallelism()
        .map(|n| u32::try_from(n.get()).unwrap_or(u32::MAX))
        .unwrap_or(1)
}

/// The first `name` on `path` that is a file this process may run.
fn find_on(path: Option<&OsStr>, name: &str) -> Option<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    std::env::split_paths(path?)
        .filter(|dir| !dir.as_os_str().is_empty())
        .map(|dir| dir.join(name))
        .find(|file| {
            std::fs::metadata(file)
                .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
        })
}

/// Whether the program a command names can be found, as the system would
/// find it. One that cannot is started as it always was, so that what the
/// reader is told of it is what they were told before.
fn is_found(program: &str) -> bool {
    if program.contains('/') {
        return Path::new(program).is_file();
    }
    find_on(std::env::var_os("PATH").as_deref(), program).is_some()
}

/// The width a command line names for itself, by `-j`, `--jobs`,
/// `--test-threads` and their like: the most of them when it names several,
/// and the Mac's when it names one with no number. Such a command runs as it
/// was written.
pub(crate) fn width_named(argv: &[String], machine: u32) -> Option<u32> {
    const VALUED: &[&str] = &[
        "-j",
        "--jobs",
        "--test-threads",
        "--build-jobs",
        "-jobs",
        "--parallel",
    ];
    let number = |text: &str| text.parse::<u32>().ok().filter(|n| *n > 0);
    let mut most: Option<u32> = None;
    let mut note = |n: u32| most = Some(most.map_or(n, |m: u32| m.max(n)));
    let mut words = argv.iter().map(String::as_str).peekable();
    while let Some(word) = words.next() {
        if VALUED.contains(&word) {
            // The number is the next word, or there is none and the flag
            // means as many as the Mac has.
            match words.peek().and_then(|next| number(next)) {
                Some(n) => {
                    words.next();
                    note(n);
                }
                None => note(machine),
            }
        } else if let Some((flag, value)) = word.split_once('=')
            && VALUED.contains(&flag)
            && flag.starts_with("--")
        {
            note(number(value).unwrap_or(machine));
        } else if let Some(n) = word.strip_prefix("-j").and_then(number) {
            note(n);
        }
    }
    most
}

/// The row a command's words find in the table for the directory it runs in:
/// how it asks, and where its head ends. A command no row knows is not asked
/// for.
pub(crate) fn width_of(argv: &[String]) -> (Width, usize) {
    let cwd = std::env::current_dir().ok();
    let table = runners::for_cwd(cwd.as_deref().and_then(Path::to_str));
    let words: Vec<&str> = argv.iter().map(String::as_str).collect();
    match table.find(&words) {
        Some(found) => (found.spec.width, found.first + found.spec.head.len()),
        None => (Width::Unasked, 0),
    }
}

/// The words after `burse` that ask for `argv` and then run it, or `None`
/// when nothing is asked. `head` is where a [`Width::Flag`] goes, and `what`
/// says what the work is, for a person to read.
pub(crate) fn asking_words(
    width: Width,
    machine: u32,
    what: &str,
    argv: &[String],
    head: usize,
) -> Option<Vec<String>> {
    let cores = |n: u32| vec!["--cores".to_string(), n.to_string()];
    let script = |text: &str, command: Vec<String>| {
        let mut words = vec![SH.to_string(), "-c".into(), text.into(), "sh".into()];
        words.extend(command);
        words
    };
    let (kind, command) = match width {
        Width::Unasked => return None,
        Width::Cores(n) => (cores(n), argv.to_vec()),
        _ => match (width_named(argv, machine), width) {
            (Some(n), _) => (cores(n), argv.to_vec()),
            (None, Width::Jobs) => (vec!["--jobs".into(), machine.to_string()], argv.to_vec()),
            (None, Width::CargoTest) => (cores(machine), script(CARGO_TEST_SCRIPT, argv.to_vec())),
            (None, Width::Flag(flag)) => {
                let head = head.min(argv.len());
                let mut command = argv[..head].to_vec();
                command.push(flag.to_string());
                command.push(CORES_MARK.to_string());
                command.extend_from_slice(&argv[head..]);
                (cores(machine), script(FLAG_SCRIPT, command))
            }
            (None, _) => (Vec::new(), argv.to_vec()),
        },
    };
    let mut words = vec!["run".to_string()];
    words.extend(kind);
    if !what.is_empty() {
        words.push("--what".into());
        words.push(what.to_string());
    }
    words.push("--".into());
    words.extend(command);
    Some(words)
}

/// `argv` as a command that asks first, when there is a `burse` on the `PATH`
/// to ask and a program for it to become. `burse` is looked for once, here.
fn asking_command(width: Width, what: &str, argv: &[String], head: usize) -> Option<Command> {
    let asked = asking_words(width, machine_width(), what, argv, head)
        .filter(|_| argv.first().is_some_and(|program| is_found(program)))?;
    let mut command = Command::new(find_on(std::env::var_os("PATH").as_deref(), "burse")?);
    command.args(asked);
    Some(command)
}

/// Start `argv`, asked for as its `width` says, with `prepare` setting its
/// streams. When `burse` is not on the `PATH`, when it cannot be started, or
/// when the command itself cannot be found, the command is started as it
/// would be with no burse, and the error of that start is the one returned.
pub(crate) fn start(
    width: Width,
    what: &str,
    argv: &[String],
    head: usize,
    prepare: impl Fn(&mut Command),
) -> std::io::Result<Child> {
    if let Some(mut command) = asking_command(width, what, argv, head) {
        prepare(&mut command);
        if let Ok(child) = command.spawn() {
            return Ok(child);
        }
    }
    let mut command = Command::new(&argv[0]);
    command.args(&argv[1..]);
    prepare(&mut command);
    command.spawn()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(text: &str) -> Vec<String> {
        text.split_whitespace().map(String::from).collect()
    }

    fn asking(width: Width, command: &str, head: usize) -> Option<String> {
        asking_words(width, 16, "rust", &words(command), head).map(|w| w.join(" "))
    }

    #[test]
    fn a_build_is_asked_for_by_job_slots_as_wide_as_the_mac() {
        assert_eq!(
            asking(Width::Jobs, "cargo build -p tugtool", 2).as_deref(),
            Some("run --jobs 16 --what rust -- cargo build -p tugtool")
        );
    }

    #[test]
    fn a_cargo_test_run_is_told_its_width_by_a_shell_that_becomes_it() {
        let asked = asking_words(
            Width::CargoTest,
            16,
            "rust",
            &words("cargo nextest run --workspace"),
            3,
        )
        .unwrap();
        assert_eq!(asked[..6], words("run --cores 16 --what rust --")[..]);
        assert_eq!(asked[6..8], [SH.to_string(), "-c".to_string()]);
        for name in [
            "CARGO_BUILD_JOBS",
            "NEXTEST_TEST_THREADS",
            "RUST_TEST_THREADS",
        ] {
            assert!(
                asked[8].contains(&format!("${{{name}:=$BURSE_CORES}}")),
                "{name}"
            );
        }
        assert!(asked[8].ends_with("exec \"$@\""));
        assert_eq!(asked[9..], words("sh cargo nextest run --workspace")[..]);
    }

    #[test]
    fn a_flag_and_its_number_go_after_the_runners_head() {
        let asked = asking_words(
            Width::Flag("-j"),
            16,
            "",
            &words("swift test --filter A"),
            2,
        )
        .unwrap();
        assert_eq!(asked[..4], words("run --cores 16 --")[..]);
        assert_eq!(asked[6], FLAG_SCRIPT);
        assert_eq!(
            asked[7..],
            words("sh swift test -j {burse-cores} --filter A")[..]
        );
    }

    #[test]
    fn the_rest_are_one_core_and_run_as_they_are() {
        assert_eq!(
            asking(Width::One, "bun test src/lib", 2).as_deref(),
            Some("run --what rust -- bun test src/lib")
        );
    }

    #[test]
    fn a_command_that_names_its_own_width_is_asked_for_that_and_runs_as_written() {
        let cases = [
            (Width::Jobs, "cargo build -j 4", 4),
            (Width::Jobs, "cargo build -j4", 4),
            (Width::Jobs, "cargo build --jobs=6", 6),
            (Width::CargoTest, "cargo nextest run --test-threads 3", 3),
            (Width::CargoTest, "cargo test -j 2 -- --test-threads=8", 8),
            (
                Width::CargoTest,
                "cargo nextest run --test-threads num-cpus",
                16,
            ),
            (Width::Flag("-jobs"), "xcodebuild -jobs 5 build", 5),
            (Width::One, "make -j", 16),
            (Width::One, "make -j8 all", 8),
            (Width::One, "ctest --parallel 4", 4),
        ];
        for (width, command, n) in cases {
            assert_eq!(
                asking(width, command, 1),
                Some(format!("run --cores {n} --what rust -- {command}")),
                "{command}"
            );
        }
        // A word that only begins like one is no width.
        assert_eq!(
            width_named(&words("cargo test -p justice --jobserver"), 16),
            None
        );
    }

    #[test]
    fn a_declared_row_asks_for_its_cores_and_no_row_asks_for_nothing() {
        assert_eq!(
            asking(Width::Cores(8), "make check -j 2", 2).as_deref(),
            Some("run --cores 8 --what rust -- make check -j 2")
        );
        assert_eq!(
            asking(Width::Unasked, "bash scripts/lint-checks.sh", 0),
            None
        );
    }

    #[test]
    fn burse_is_the_first_runnable_file_of_its_name_on_the_path() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().unwrap();
        let (a, b) = (tmp.path().join("a"), tmp.path().join("b"));
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        // Not runnable, so passed over.
        std::fs::write(a.join("burse"), "").unwrap();
        std::fs::write(b.join("burse"), "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(b.join("burse"), std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = std::env::join_paths([&a, &b]).unwrap();
        assert_eq!(find_on(Some(&path), "burse"), Some(b.join("burse")));
        assert_eq!(find_on(Some(a.as_os_str()), "burse"), None);
        assert_eq!(find_on(None, "burse"), None);
    }
}
