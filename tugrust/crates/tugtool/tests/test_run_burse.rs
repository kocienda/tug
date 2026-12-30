//! `tugtool test run` asks burse before it starts its command.
//!
//! What it starts is shown by a `burse` made for the test, first on the
//! `PATH`, that writes down its words and then does what comes after `--`, as
//! the real one does: it becomes the command, or for `--jobs` stays as its
//! parent, passes signals on and ends with its status. The runners are made
//! for the test too, and write down the words and the widths they were given.
//!
//! No test here speaks to a real burse: the only `burse` on the `PATH` is the
//! test's own.

mod common;
use common::tugtool;

use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

/// The test's `burse`. It says 3 cores to whatever asks for cores.
const BURSE: &str = r#"#!/bin/sh
: > "$SAID"
for word do printf '%s\n' "$word" >> "$SAID"; done
jobs=
while [ $# -gt 0 ]; do
    case $1 in
    --) shift; break ;;
    --cores) BURSE_CORES=3; export BURSE_CORES; shift 2 ;;
    --jobs) jobs=$2; shift 2 ;;
    --what) shift 2 ;;
    *) shift ;;
    esac
done
[ -n "$jobs" ] || exec "$@"
"$@" &
child=$!
trap 'kill -TERM "$child"' TERM
trap 'kill -INT "$child"' INT
while :; do
    wait "$child"
    status=$?
    kill -0 "$child" 2>/dev/null || exit "$status"
done
"#;

/// A runner made for the test: its words, the widths it was given, its own
/// process id, and then what `$DOES` says.
const RUNNER: &str = r#"#!/bin/sh
{
    printf 'words:'
    for word do printf ' %s' "$word"; done
    printf '\n'
    echo "CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS-}"
    echo "NEXTEST_TEST_THREADS=${NEXTEST_TEST_THREADS-}"
    echo "RUST_TEST_THREADS=${RUST_TEST_THREADS-}"
    echo "BURSE_CORES=${BURSE_CORES-}"
} > "$RAN"
echo $$ > "$RAN.pid"
echo "out of the runner"
echo "err of the runner" >&2
eval "${DOES:-:}"
"#;

struct Scratch {
    dir: tempfile::TempDir,
}

impl Scratch {
    /// A folder with the test's runners on its `PATH`, and its `burse` too
    /// unless `burse` is `None`.
    fn new(burse: Option<&str>) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let script = |name: &str, text: &str| {
            let path = bin.join(name);
            std::fs::write(&path, text).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        };
        for runner in ["cargo", "bun", "swift", "make", "xcodebuild"] {
            script(runner, RUNNER);
        }
        if let Some(text) = burse {
            script("burse", text);
        }
        Scratch { dir }
    }

    fn path(&self) -> &Path {
        self.dir.path()
    }

    fn command(&self, args: &[&str]) -> Command {
        let mut cmd = tugtool();
        cmd.arg("test")
            .arg("run")
            .args(args)
            .current_dir(self.path())
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin", self.path().join("bin").display()),
            )
            .env("TUG_TEST_RESULTS_DB", self.path().join("test_results.db"))
            .env("SAID", self.path().join("said"))
            .env("RAN", self.path().join("ran"))
            .env_remove("CARGO_BUILD_JOBS")
            .env_remove("NEXTEST_TEST_THREADS")
            .env_remove("RUST_TEST_THREADS")
            .env_remove("BURSE_CORES");
        cmd
    }

    fn run(&self, args: &[&str]) -> Output {
        self.command(args).output().unwrap()
    }

    /// The words the test's `burse` was given, or `None` when it was not run.
    fn said(&self) -> Option<Vec<String>> {
        let text = std::fs::read_to_string(self.path().join("said")).ok()?;
        Some(text.lines().map(String::from).collect())
    }

    /// One line of what the runner wrote down, after its `name` and the `:`
    /// or `=` that follows.
    fn ran(&self, name: &str) -> String {
        let text = std::fs::read_to_string(self.path().join("ran")).expect("the runner ran");
        text.lines()
            .find_map(|line| line.strip_prefix(name))
            .map(|rest| rest[1..].trim().to_string())
            .unwrap_or_else(|| panic!("no {name} in {text}"))
    }
}

fn machine() -> String {
    std::thread::available_parallelism()
        .unwrap()
        .get()
        .to_string()
}

fn words(text: &str) -> Vec<String> {
    text.split_whitespace().map(String::from).collect()
}

#[test]
fn a_cargo_build_is_asked_for_by_job_slots() {
    let scratch = Scratch::new(Some(BURSE));
    let out = scratch.run(&[
        "--suite",
        "cargo",
        "--kind",
        "cargo",
        "--label",
        "cargo build",
        "--",
        "cargo",
        "build",
        "-p",
        "x",
    ]);
    assert_eq!(out.status.code(), Some(0));
    let mut expected = words(&format!("run --jobs {} --what", machine()));
    expected.push("cargo build".into());
    expected.extend(words("-- cargo build -p x"));
    assert_eq!(scratch.said(), Some(expected));
    assert_eq!(scratch.ran("words"), "build -p x");
}

#[test]
fn a_nextest_run_is_given_the_width_it_was_told_by_environment() {
    let scratch = Scratch::new(Some(BURSE));
    let out = scratch.run(&[
        "--suite", "rust", "--kind", "nextest", "--", "cargo", "nextest", "run", "-p", "x",
    ]);
    assert_eq!(out.status.code(), Some(0));
    let said = scratch.said().unwrap();
    let opening = words(&format!(
        "run --cores {} --what rust -- /bin/sh -c",
        machine()
    ));
    assert_eq!(said[..opening.len()], opening[..]);
    // After the script and the name it runs under: the command, with the
    // mark test run asks nextest for.
    assert_eq!(
        said[opening.len() + 1..],
        words("sh cargo nextest run -p x --status-level pass")[..]
    );
    assert_eq!(scratch.ran("words"), "nextest run -p x --status-level pass");
    for name in [
        "CARGO_BUILD_JOBS",
        "NEXTEST_TEST_THREADS",
        "RUST_TEST_THREADS",
    ] {
        assert_eq!(scratch.ran(name), "3", "{name}");
    }
}

#[test]
fn a_width_already_in_the_environment_is_left_alone() {
    let scratch = Scratch::new(Some(BURSE));
    let out = scratch
        .command(&[
            "--suite",
            "rust",
            "--kind",
            "cargo-test",
            "--",
            "cargo",
            "test",
        ])
        .env("CARGO_BUILD_JOBS", "2")
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(0));
    assert_eq!(scratch.ran("CARGO_BUILD_JOBS"), "2");
    assert_eq!(scratch.ran("RUST_TEST_THREADS"), "3");
}

#[test]
fn swift_and_xcodebuild_are_given_their_flag_after_their_head() {
    let scratch = Scratch::new(Some(BURSE));
    let out = scratch.run(&[
        "--suite", "swift", "--kind", "swift", "--", "swift", "test", "--filter", "A B",
    ]);
    assert_eq!(out.status.code(), Some(0));
    assert_eq!(scratch.ran("words"), "test -j 3 --filter A B");
    assert_eq!(
        scratch.said().unwrap()[..3],
        words(&format!("run --cores {}", machine()))[..]
    );

    let out = scratch.run(&[
        "--suite",
        "xcodebuild",
        "--kind",
        "xcodebuild",
        "--",
        "xcodebuild",
        "-scheme",
        "Tug",
        "build",
    ]);
    assert_eq!(out.status.code(), Some(0));
    assert_eq!(scratch.ran("words"), "-jobs 3 -scheme Tug build");
}

#[test]
fn a_bun_run_is_one_core_and_runs_as_it_is() {
    let scratch = Scratch::new(Some(BURSE));
    scratch.run(&["--suite", "s", "--kind", "bun", "--", "bun", "test", "src"]);
    let said = scratch.said().unwrap();
    assert_eq!(said[..6], words("run --what s -- bun test")[..]);
    assert!(
        scratch
            .ran("words")
            .starts_with("test src --dots --reporter=junit")
    );
    assert_eq!(scratch.ran("BURSE_CORES"), "");
}

#[test]
fn a_command_with_a_width_of_its_own_is_asked_for_that_and_runs_as_written() {
    let scratch = Scratch::new(Some(BURSE));
    scratch.run(&[
        "--suite", "cargo", "--kind", "cargo", "--", "cargo", "build", "-j", "4",
    ]);
    assert_eq!(
        scratch.said(),
        Some(words("run --cores 4 --what cargo -- cargo build -j 4"))
    );
    assert_eq!(scratch.ran("words"), "build -j 4");

    scratch.run(&[
        "--suite",
        "rust",
        "--kind",
        "nextest",
        "--",
        "cargo",
        "nextest",
        "run",
        "--test-threads",
        "2",
    ]);
    assert_eq!(
        scratch.said(),
        Some(words(
            "run --cores 2 --what rust -- cargo nextest run --test-threads 2 --status-level pass"
        ))
    );
    assert_eq!(scratch.ran("NEXTEST_TEST_THREADS"), "");
}

#[test]
fn a_command_no_row_knows_is_started_with_nothing_asked() {
    let scratch = Scratch::new(Some(BURSE));
    let out = scratch.run(&[
        "--suite",
        "s",
        "--kind",
        "lines",
        "--item",
        "^(?P<status>ok) (?P<name>\\S+)",
        "--",
        "sh",
        "-c",
        "echo ok one",
    ]);
    assert_eq!(out.status.code(), Some(0));
    assert_eq!(scratch.said(), None);
}

#[test]
fn a_declared_row_asks_for_its_cores_and_one_with_none_asks_for_nothing() {
    let scratch = Scratch::new(Some(BURSE));
    std::fs::create_dir_all(scratch.path().join(".tugtool")).unwrap();
    std::fs::write(
        scratch.path().join(".tugtool/config.toml"),
        "[[tugtool.report.runner]]\nmatch = \"make check\"\nkind = \"tap\"\ncores = 8\n\n\
         [[tugtool.report.runner]]\nmatch = \"make lint\"\nkind = \"tap\"\n",
    )
    .unwrap();
    scratch.run(&["--suite", "check", "--kind", "tap", "--", "make", "check"]);
    assert_eq!(
        scratch.said(),
        Some(words("run --cores 8 --what check -- make check"))
    );
    assert_eq!(scratch.ran("BURSE_CORES"), "3");

    std::fs::remove_file(scratch.path().join("said")).unwrap();
    scratch.run(&["--suite", "lint", "--kind", "tap", "--", "make", "lint"]);
    assert_eq!(scratch.said(), None);
    assert_eq!(scratch.ran("words"), "lint");

    // The built-in row still stands for what no declared row matches, and
    // the flag says the width of a command no row knows.
    scratch.run(&["--suite", "make", "--kind", "make", "--", "make", "all"]);
    assert_eq!(scratch.said(), Some(words("run --what make -- make all")));
    scratch.run(&[
        "--suite", "s", "--kind", "tap", "--cores", "5", "--", "sh", "-c", ":",
    ]);
    assert_eq!(
        scratch.said(),
        Some(words("run --cores 5 --what s -- sh -c :"))
    );
}

/// What the reader is shown and the status are the same with a burse that
/// becomes the command, one that stays as its parent, none on the `PATH`, and
/// one that cannot be run.
#[test]
fn output_and_status_are_the_same_with_burse_and_without() {
    // A file that may be run and cannot be: its interpreter is not there.
    const BROKEN: &str = "#!/nonexistent/interpreter\n";
    let lines: &[&[&str]] = &[
        // `--jobs`: burse stays as the parent.
        &[
            "--suite", "cargo", "--kind", "cargo", "--", "cargo", "build",
        ],
        // `--cores`: burse becomes the shell that becomes the command.
        &[
            "--suite",
            "rust",
            "--kind",
            "cargo-test",
            "--",
            "cargo",
            "test",
        ],
    ];
    for line in lines {
        let mut seen: Vec<(Option<i32>, String, String)> = Vec::new();
        for burse in [Some(BURSE), None, Some(BROKEN)] {
            let scratch = Scratch::new(burse);
            let out = scratch
                .command(line)
                .env("DOES", "exit 7")
                .output()
                .unwrap();
            assert_eq!(scratch.ran("words"), line[line.len() - 1], "{burse:?}");
            if burse != Some(BURSE) {
                assert_eq!(scratch.said(), None);
                assert_eq!(scratch.ran("BURSE_CORES"), "");
                assert_eq!(scratch.ran("CARGO_BUILD_JOBS"), "");
            }
            seen.push((
                out.status.code(),
                String::from_utf8_lossy(&out.stdout).into_owned(),
                String::from_utf8_lossy(&out.stderr).into_owned(),
            ));
        }
        assert_eq!(seen[0].0, Some(7), "{line:?}");
        assert!(seen[0].1.contains("out of the runner"), "{:?}", seen[0]);
        assert!(seen[0].2.contains("err of the runner"), "{:?}", seen[0]);
        assert_eq!(seen[0], seen[1], "with burse, and with none");
        assert_eq!(
            seen[1], seen[2],
            "with none, and with one that cannot be run"
        );
    }
}

/// A command that is not there is told of as it always was, whatever burse
/// would have said of it.
#[test]
fn a_command_that_is_not_there_is_reported_by_test_run_itself() {
    let scratch = Scratch::new(Some(BURSE));
    let out = scratch.run(&[
        "--suite",
        "s",
        "--kind",
        "bun",
        "--",
        "bun-is-not-here",
        "test",
    ]);
    assert_eq!(out.status.code(), Some(127));
    assert!(
        String::from_utf8_lossy(&out.stderr).contains("[test] cannot run bun-is-not-here"),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(scratch.said(), None);
}

fn wait_for(what: &str, mut ready: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(20);
    while !ready() {
        assert!(Instant::now() < deadline, "{what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn is_alive(pid: i32) -> bool {
    // SAFETY: signal 0 sends nothing and only asks whether the process is there.
    unsafe { libc::kill(pid, 0) == 0 }
}

/// A verify stops a check by signalling its whole process group. The runner
/// is in that group and ends with it, whether burse became it or stayed as
/// its parent.
#[test]
fn stopping_the_runs_group_stops_the_runner() {
    let lines: &[&[&str]] = &[
        &[
            "--suite", "cargo", "--kind", "cargo", "--", "cargo", "build",
        ],
        &[
            "--suite",
            "rust",
            "--kind",
            "cargo-test",
            "--",
            "cargo",
            "test",
        ],
    ];
    for line in lines {
        let scratch = Scratch::new(Some(BURSE));
        let mut child = scratch
            .command(line)
            .env("DOES", "exec sleep 600")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .unwrap();
        let pid_file: PathBuf = scratch.path().join("ran.pid");
        let mut runner = 0;
        wait_for("the runner never started", || {
            runner = std::fs::read_to_string(&pid_file)
                .ok()
                .and_then(|text| text.trim().parse().ok())
                .unwrap_or(0);
            runner != 0
        });
        assert!(is_alive(runner));
        // SAFETY: the group is the one this test made for its own child.
        unsafe { libc::killpg(child.id() as libc::pid_t, libc::SIGTERM) };
        child.wait().unwrap();
        wait_for("the runner outlived its group", || !is_alive(runner));
    }
}

/// A signal sent to the one process test run started reaches the runner
/// through a burse that stayed as its parent, and the run ends with the
/// status that says so.
#[test]
fn a_burse_that_stays_passes_a_signal_on_and_the_status_back() {
    let scratch = Scratch::new(Some(BURSE));
    // The runner says which signal it was sent, then ends as a shell says a
    // signalled command ended.
    let child = scratch
        .command(&[
            "--suite", "cargo", "--kind", "cargo", "--", "cargo", "build",
        ])
        .env(
            "DOES",
            "sleep 600 & trap 'kill $!; echo told to end; exit 143' TERM; wait",
        )
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let pid_file = scratch.path().join("ran.pid");
    let mut runner = 0;
    wait_for("the runner never started", || {
        runner = std::fs::read_to_string(&pid_file)
            .ok()
            .and_then(|text| text.trim().parse().ok())
            .unwrap_or(0);
        runner != 0
    });
    // The process test run started is the test's burse, the runner's parent.
    let parent = Command::new("/bin/ps")
        .args(["-o", "ppid=", "-p", &runner.to_string()])
        .output()
        .unwrap();
    let burse: i32 = String::from_utf8_lossy(&parent.stdout)
        .trim()
        .parse()
        .unwrap();
    // SAFETY: the process is the test's own burse, started under this test.
    unsafe { libc::kill(burse, libc::SIGTERM) };
    let out = child.wait_with_output().unwrap();
    assert_eq!(out.status.code(), Some(143));
    assert!(String::from_utf8_lossy(&out.stdout).contains("told to end"));
}
