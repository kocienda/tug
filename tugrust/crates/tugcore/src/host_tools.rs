//! Detection of the host tools Tug shells out to but does not ship — `git`,
//! and GitHub's `gh` — plus the offer that gets git onto the machine.
//!
//! `gh` is the simpler of the two and is probed apart, by [`gh_probe`], so
//! nothing about it can reach the git probe's order: it is resolved by
//! [`tool_executable`], then asked whether it is signed in. Tug holds no GitHub
//! token; the user's `gh` holds the sign-in, and the answer here is only
//! whether that `gh` is there and can speak for them.
//!
//! Tug ships no git. Bundling it the way `tmux` is bundled would work and is
//! refused on licensing: git is GPLv2-only and Tug takes on no GPL obligations,
//! so the GPL program arrives from Apple, installed by the user, from Apple's
//! servers. Tug only points, via `xcode-select --install`.
//!
//! **The probe order is load-bearing and must not be simplified.** On a Mac
//! with no active developer directory, `/usr/bin/git` is not git at all — it is
//! Apple's shim, byte-identical to `/usr/bin/clang` and hardlinked under every
//! developer-tool name — and its job is to pop the "install the command line
//! developer tools?" system modal. So a naive `git --version` at launch throws
//! a dialog in the user's face before Tug has said a word, and would be wrong
//! as often as it was rude: a machine with Homebrew git and no Command Line
//! Tools has a perfectly good git. Hence [`route`]: resolve `git` on `PATH`
//! first and, when it lands anywhere other than the shim, run `--version` and
//! stop — the developer-directory question never comes up. Only the shim (or
//! nothing at all) reaches `xcode-select -p`, which is silent and never
//! prompts, and only its exit 0 makes `git --version` safe to run.
//!
//! All of that is a *macOS* hazard, and the shim test is gated on the platform
//! accordingly: off macOS there is no shim and no `xcode-select`, so
//! `/usr/bin/git` is simply the distribution's git and is probed like any
//! other — see `is_shim`.
//!
//! The decision, with the evidence behind it, is [D171] in
//! `tuglaws/design-decisions.md`.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

use crate::version::{parse_leading_version, parse_version_after_words};

/// Apple's shim. Present on every booted Mac whether or not a developer
/// directory is active, so its presence proves nothing and running it may
/// prompt.
const SHIM_GIT: &str = "/usr/bin/git";

/// Where the Command Line Tools land. Watched rather than polled, and the
/// existence test the watch settles on.
pub const COMMAND_LINE_TOOLS_DIR: &str = "/Library/Developer/CommandLineTools";

/// Test seam: where `xcode-select` lives. Absolute in production, because
/// `/usr/bin/xcode-select` is a sealed-System-volume Apple platform binary and
/// cannot be missing on a booted Mac — resolving it through `PATH` would let
/// somebody's shim answer for the OS. A test that needs a machine with no
/// developer directory has no other way to say so, since emptying `PATH` does
/// not reach an absolute path.
const XCODE_SELECT_ENV: &str = "TUG_XCODE_SELECT_BIN";
const XCODE_SELECT: &str = "/usr/bin/xcode-select";

/// The oldest git Tug can work with. `git switch` and `git restore` are both
/// used across the tree and both arrived in 2.23; every other subcommand and
/// flag Tug reaches for is older (`--porcelain=v2` is 2.11, `--no-optional-locks`
/// is 2.15). Below this, an arc fails at `git switch` inside a worktree
/// operation rather than at the door, which is the failure this floor exists to
/// move forward.
pub const GIT_VERSION_FLOOR: &str = "2.23";

/// What the host carries, as the probe found it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct HostTools {
    /// The version `git --version` reported, or `None` when no usable git was
    /// reached — which covers both "nothing on `PATH`" and "only the shim, and
    /// no developer directory behind it".
    pub git_version: Option<String>,
    /// Where that git resolved. `None` when nothing resolved.
    pub git_path: Option<String>,
    /// `xcode-select -p`'s answer, when the probe had cause to ask. `None` both
    /// when there is no developer directory *and* when a real git off `PATH`
    /// made the question moot — those are distinguished by `git_version`.
    pub developer_dir: Option<String>,
}

impl HostTools {
    /// Whether the machine carries a git Tug can actually use: one that
    /// answered a version, and a version at or above the floor.
    pub fn is_usable(&self) -> bool {
        self.git_version.as_deref().is_some_and(meets_floor)
    }
}

/// Which of the two probe paths a `PATH` resolution puts us on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Route {
    /// A git that is not Apple's shim: run `--version` on it and stop. Nothing
    /// on this path may consult `xcode-select` — that is what keeps a
    /// Homebrew-git machine from being asked about developer tools it does not
    /// need, and what keeps the common case away from the shim entirely.
    RealGit(PathBuf),
    /// `PATH` landed on the shim, or on nothing. `xcode-select -p` is the only
    /// safe next question: it is silent, and exits non-zero when no developer
    /// directory is active.
    AskDeveloperDir,
}

/// Classify a `PATH` resolution. Pure, so the rule that protects the user from
/// Apple's modal is a testable fact rather than a comment. The caller hands in
/// the resolution with its symlinks followed — see [`probe`] — because the shim
/// is a *file* rather than a spelling: a `git` symlinked onto `/usr/bin/git`
/// must read as the shim, since running it pops the same modal.
pub fn route(resolved: Option<&Path>) -> Route {
    match resolved {
        Some(path) if !is_shim(path) => Route::RealGit(path.to_path_buf()),
        _ => Route::AskDeveloperDir,
    }
}

/// Whether a resolution is Apple's shim. The shim is a *macOS* fact: it exists
/// because `xcode-select` does, and off macOS `/usr/bin/git` is nothing but
/// git — the distribution's own, which no modal guards and no developer
/// directory gates. So on every other platform nothing is the shim and every
/// resolution is a real git, which is what keeps a Linux host (whose git is
/// exactly `/usr/bin/git`) from being told it has none.
fn is_shim(path: &Path) -> bool {
    cfg!(target_os = "macos") && path == Path::new(SHIM_GIT)
}

/// Whether `version` is at or above [`GIT_VERSION_FLOOR`]. Compares the leading
/// numeric components pairwise, so a pre-release suffix (`2.23.0.rc1`) does not
/// decide the answer and a shorter floor (`2.23`) compares against a longer
/// version (`2.39.5`) without either being padded.
pub fn meets_floor(version: &str) -> bool {
    at_least(version, &components(GIT_VERSION_FLOOR))
}

/// The leading numeric components of a dotted version, stopping at the first
/// one that is not a number.
fn components(version: &str) -> Vec<u32> {
    version
        .split('.')
        .map(|part| part.parse::<u32>().ok())
        .take_while(Option::is_some)
        .flatten()
        .collect()
}

/// Whether `version` is at or above `floor`, comparing components pairwise —
/// the one comparison both [`meets_floor`] and [`git_version_at_least`] read.
fn at_least(version: &str, floor: &[u32]) -> bool {
    let found = components(version);
    if found.is_empty() {
        return false;
    }
    for (i, required) in floor.iter().enumerate() {
        match found.get(i) {
            Some(have) if have > required => return true,
            Some(have) if have < required => return false,
            // Equal so far; a version that simply runs out at a component the
            // floor still names (`2` against `2.23`) has not met it.
            Some(_) => continue,
            None => return false,
        }
    }
    true
}

/// Resolve `git` on `PATH`, returning the first executable-looking hit. Nothing
/// is run here — resolution is a filesystem question, and running the wrong
/// answer is the whole hazard.
fn git_on_path() -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .map(|dir| dir.join("git"))
        .find(|candidate| candidate.is_file())
}

/// The path with its symlinks followed and `.`/`..` resolved, or the path
/// unchanged when it cannot be resolved — a name that does not resolve is not
/// the shim either way, and losing it would lose the report.
pub fn follow_links(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

/// Probe the host's git, in the order [`route`] describes.
///
/// Never prompts: the only command that can pop Apple's modal is `git
/// --version` against the shim, and it is reached only after `xcode-select -p`
/// has said a developer directory is active.
pub fn probe() -> HostTools {
    let found = git_on_path();
    // The shim test runs on the resolution with its symlinks followed, so a
    // `git` symlinked onto `/usr/bin/git` is recognised rather than run — and
    // running it is the modal. What gets reported is the un-followed hit,
    // because that is the name the user put on their `PATH`.
    let followed = found.as_deref().map(follow_links);
    match (route(followed.as_deref()), found) {
        (Route::RealGit(_), Some(path)) => {
            let version = git_version(&path);
            HostTools {
                git_version: version,
                git_path: Some(path.to_string_lossy().into_owned()),
                developer_dir: None,
            }
        }
        _ => {
            let Some(dir) = developer_dir() else {
                // No developer directory: the shim would prompt, so it is not
                // run, and there is no git here.
                return HostTools {
                    git_version: None,
                    git_path: None,
                    developer_dir: None,
                };
            };
            let shim = PathBuf::from(SHIM_GIT);
            let version = git_version(&shim);
            HostTools {
                // The shim is only ever reported as a path when it answered a
                // version — a `git_path` in the result names a git that works.
                git_path: version.is_some().then(|| SHIM_GIT.to_string()),
                git_version: version,
                developer_dir: Some(dir),
            }
        }
    }
}

/// A found git, once per process. Absence is never cached: a machine that had
/// no git when first asked can gain one through the Command Line Tools offer
/// without Tug restarting, and asking again is one silent `xcode-select -p`.
static FOUND: OnceLock<HostTools> = OnceLock::new();

/// [`probe`], remembered once it has found a git.
///
/// A join can ask what git can do more than once, and each fresh probe is up
/// to two subprocesses; a git found once is the git for the rest of the
/// process.
pub fn cached_probe() -> HostTools {
    if let Some(found) = FOUND.get() {
        return found.clone();
    }
    let tools = probe();
    if tools.git_version.is_some() {
        let _ = FOUND.set(tools.clone());
    }
    tools
}

/// Whether this machine's git is at least `major.minor`, asked through the
/// probe's order and never by running `git --version` directly — the one
/// sanctioned answer to "can git here do X?". `false` when there is no usable
/// git at all.
pub fn git_version_at_least(major: u32, minor: u32) -> bool {
    cached_probe()
        .git_version
        .as_deref()
        .is_some_and(|version| at_least(version, &[major, minor]))
}

/// Run `<git> --version` and read the version out of `git version X.Y.Z (…)`.
fn git_version(git: &Path) -> Option<String> {
    let output = Command::new(git).arg("--version").output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    parse_version_after_words(&text, 2).or_else(|| parse_leading_version(&text))
}

/// Ask `xcode-select -p` for the active developer directory. Silent by
/// contract — it never prompts — and exits non-zero when none is active.
fn developer_dir() -> Option<String> {
    let output = Command::new(xcode_select()).arg("-p").output().ok()?;
    if !output.status.success() {
        return None;
    }
    let dir = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!dir.is_empty()).then_some(dir)
}

/// Where to find `xcode-select`, honoring [`XCODE_SELECT_ENV`].
fn xcode_select() -> PathBuf {
    std::env::var_os(XCODE_SELECT_ENV)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(XCODE_SELECT))
}

/// Ask macOS to install the Command Line Tools, returning `(ok, error)`.
///
/// This hands off to Apple's own installer UI; the command returns as soon as
/// the panel is up, so its success means "the offer was made", not "git is
/// here". What settles the row afterwards is a watch on
/// [`COMMAND_LINE_TOOLS_DIR`], which lives with whoever has an event loop.
pub fn offer_developer_tools() -> (bool, Option<String>) {
    match Command::new(xcode_select()).arg("--install").output() {
        Ok(out) => read_offer_outcome(
            out.status.code(),
            &String::from_utf8_lossy(&out.stderr),
            &String::from_utf8_lossy(&out.stdout),
        ),
        Err(e) => (false, Some(e.to_string())),
    }
}

/// Read `xcode-select --install`'s exit into an outcome.
///
/// Exit 1 with "already installed" is the normal answer on a configured
/// machine, and surfacing it as an error would tell a user with working
/// developer tools that something went wrong. It is success.
fn read_offer_outcome(code: Option<i32>, stderr: &str, stdout: &str) -> (bool, Option<String>) {
    if code == Some(0) {
        return (true, None);
    }
    let said = format!("{stderr}\n{stdout}").to_lowercase();
    if said.contains("already installed") {
        return (true, None);
    }
    let detail = stderr
        .trim()
        .lines()
        .last()
        .filter(|line| !line.is_empty())
        .unwrap_or("could not start the Command Line Tools install");
    (false, Some(detail.to_string()))
}
/// The size of Apple's Command Line Tools, said out loud wherever they are
/// offered. A prompt that does not say what it costs is an ambush.
pub const COMMAND_LINE_TOOLS_SIZE: &str = "about 3 GB";

/// Why a command that needs git cannot run here, in words a terminal can
/// print, or `None` when this machine's git is fine.
///
/// The CLI has no button, so the refusal has to carry the whole answer: what
/// is wrong, and the one command that fixes it. It names the floor only when
/// the floor is the problem — telling somebody with no git at all that Tug
/// needs 2.23 or newer buries the fact that they have none.
pub fn refusal(tools: &HostTools) -> Option<String> {
    if tools.is_usable() {
        return None;
    }
    let install = format!(
        "Install Apple's Command Line Tools ({COMMAND_LINE_TOOLS_SIZE}):\n    xcode-select --install"
    );
    match &tools.git_version {
        Some(version) => {
            // A git that answered, and is too old. `developer_dir` is set only
            // when the probe had cause to ask, which is the Apple-git case;
            // for anyone else's git, installing Apple's would leave the old one
            // first on PATH and change nothing.
            let fix = if tools.developer_dir.is_some() {
                install
            } else {
                format!(
                    "Update the git at {}.",
                    tools.git_path.as_deref().unwrap_or("an unknown path")
                )
            };
            Some(format!(
                "git {version} is too old — git {GIT_VERSION_FLOOR} or newer is required.\n{fix}"
            ))
        }
        None => Some(format!(
            "git is not installed, and an arc is a git branch plus a worktree.\n{install}"
        )),
    }
}

/// Homebrew's two prefixes: Apple silicon's, then Intel's.
const HOMEBREW_BIN_DIRS: [&str; 2] = ["/opt/homebrew/bin", "/usr/local/bin"];

/// Where a tool with no package manager behind it goes, under the home
/// directory: OpenAI's Codex installer puts `codex` here, and Tug's own line
/// for `gh` does the same.
const LOCAL_BIN_DIR: &str = ".local/bin";

/// Where a tool the user installs lands when `PATH` may not carry its
/// directory yet. Tug.app caches the login shell's `PATH` across launches, so
/// a tool installed into a directory new to it is not seen until the cache is
/// refreshed. `~/.local/bin` is first because an installer that uses it puts
/// it at the front of the shell's `PATH`, so this finds the copy the user's
/// terminal does.
fn fallback_dirs(home: Option<&Path>) -> Vec<PathBuf> {
    home.map(|home| home.join(LOCAL_BIN_DIR))
        .into_iter()
        .chain(HOMEBREW_BIN_DIRS.map(PathBuf::from))
        .collect()
}

/// Find `name`: the first on `path`, else the first in `fallbacks`. Pure over
/// its inputs, so the order is a testable fact. Nothing is run.
pub fn find_tool(
    name: &str,
    path: Option<&std::ffi::OsStr>,
    fallbacks: &[PathBuf],
    exists: impl Fn(&Path) -> bool,
) -> Option<PathBuf> {
    path.map(|path| std::env::split_paths(path).collect::<Vec<_>>())
        .unwrap_or_default()
        .iter()
        .chain(fallbacks)
        .map(|dir| dir.join(name))
        .find(|candidate| exists(candidate))
}

/// Where this machine's `name` is, for a tool the user installs: `PATH`, then
/// `~/.local/bin`, then Homebrew's prefixes. Never for `git`, whose order is
/// [`route`]'s.
pub fn tool_executable(name: &str) -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    find_tool(
        name,
        std::env::var_os("PATH").as_deref(),
        &fallback_dirs(home.as_deref()),
        Path::is_file,
    )
}

/// Whether this Mac has Homebrew, which decides whether an install offer may
/// name it: Tug never suggests taking Homebrew on. `brew` is looked for and
/// not run.
pub fn has_homebrew() -> bool {
    find_tool(
        "brew",
        std::env::var_os("PATH").as_deref(),
        &HOMEBREW_BIN_DIRS.map(PathBuf::from),
        Path::is_file,
    )
    .is_some()
}

/// How long `gh auth status` may run. It checks the stored token against
/// github.com, so it is a network round trip: a healthy one answers in about a
/// second, and this bounds a network that never answers, which would otherwise
/// be a wait with no end on the path to drawing a card.
const GH_PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(8);

/// The command a missing `gh` is installed by on a Mac that has Homebrew.
const GH_BREW_INSTALL: &str = "brew install gh";

/// Where a missing `gh` is had from when there is no command to show for it.
pub const GH_INSTALL_PAGE: &str = "https://github.com/cli/cli/blob/trunk/docs/install_macos.md";

/// The page that redirects to `gh`'s newest release, whose address carries the
/// version ([`gh_version_from_release_url`]). A download's name has the version
/// in it, so there is no fixed address for the newest one.
pub const GH_LATEST_RELEASE: &str = "https://github.com/cli/cli/releases/latest";

/// The version a release's address ends in: `…/releases/tag/v2.108.0` is
/// `2.108.0`. Three numbers and nothing else, because the answer goes into a
/// command somebody runs.
pub fn gh_version_from_release_url(url: &str) -> Option<String> {
    let (_, version) = url.split_once("/releases/tag/v")?;
    let parts: Vec<&str> = version.split('.').collect();
    let numeric = |part: &&str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
    (parts.len() == 3 && parts.iter().all(numeric)).then(|| version.to_string())
}

/// The line that puts GitHub's own signed `gh` in `~/.local/bin`, with no
/// package manager and no administrator password. The `chmod` is needed: a file
/// unpacked from a pipe is not executable. `None` for a processor GitHub does
/// not build for.
fn gh_download_command(version: &str, arch: &str) -> Option<String> {
    let build = match arch {
        "aarch64" => "arm64",
        "x86_64" => "amd64",
        _ => return None,
    };
    Some(format!(
        "mkdir -p ~/{LOCAL_BIN_DIR} && curl -fsSL https://github.com/cli/cli/releases/download/v{version}/gh_{version}_macOS_{build}.zip | tar -xf - -C ~/{LOCAL_BIN_DIR} --strip-components 2 '*/bin/gh' && chmod +x ~/{LOCAL_BIN_DIR}/gh"
    ))
}

/// What about a Mac decides the command that fixes its `gh`.
#[derive(Debug, Clone, Copy)]
pub struct GhMac<'a> {
    pub homebrew: bool,
    /// The processor, as `std::env::consts::ARCH` names it.
    pub arch: &'a str,
    /// The newest `gh` release, when GitHub has been asked and answered.
    pub newest: Option<&'a str>,
    /// The login shell's `PATH`, which is what a terminal looks a name up on.
    pub path: Option<&'a std::ffi::OsStr>,
}

/// `path` as one word of a shell command, quoted only when it has to be.
fn shell_word(path: &str) -> String {
    let plain = |c: char| c.is_ascii_alphanumeric() || "/._-+@".contains(c);
    if path.chars().all(plain) {
        path.to_string()
    } else {
        format!("'{}'", path.replace('\'', r"'\''"))
    }
}

/// The one command that fixes `state` on this Mac, run by the user in a
/// terminal and never by Tug, or `None` when there is nothing to fix or no
/// command to show. Pure, so each Mac's command is a testable fact.
///
/// Homebrew's is shown only where Homebrew is. The sign-in names `gh` by its
/// full path when the terminal would not find it by name.
pub fn gh_offer_command(state: &GhState, mac: &GhMac<'_>) -> Option<String> {
    match state {
        GhState::Missing if mac.homebrew => Some(GH_BREW_INSTALL.to_string()),
        GhState::Missing => gh_download_command(mac.newest?, mac.arch),
        GhState::SignedOut { path, .. } => {
            let gh = terminal_name(path, "gh", mac.path);
            Some(format!("{gh} auth login"))
        }
        GhState::SignedIn { .. } | GhState::Unknown { .. } => None,
    }
}

/// How a terminal names the tool at `path`: `name` when its directory is on
/// `terminal_path`, and the whole path otherwise.
pub fn terminal_name(path: &str, name: &str, terminal_path: Option<&std::ffi::OsStr>) -> String {
    let dir = Path::new(path).parent();
    let by_name =
        terminal_path.is_some_and(|p| std::env::split_paths(p).any(|d| Some(d.as_path()) == dir));
    if by_name {
        name.to_string()
    } else {
        shell_word(path)
    }
}

/// What the host's `gh` can do for Tug, as [`gh_probe`] found it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum GhState {
    /// No `gh` on `PATH` or in the fallbacks.
    Missing,
    /// `gh` is here and holds no working sign-in for github.com: none at all,
    /// or a token github.com refused.
    SignedOut {
        path: String,
        /// `gh`'s own last line, said as it said it.
        detail: String,
    },
    /// `gh` is here and signed in to github.com.
    SignedIn {
        path: String,
        /// The account it is signed in as, when its answer named one.
        account: Option<String>,
    },
    /// `gh` is here but did not say either way: it timed out, could not reach
    /// github.com, or failed in a way that is not about the sign-in. Telling
    /// this user to sign in would send them to fix the wrong thing.
    Unknown { path: String, detail: String },
}

impl GhState {
    /// Whether `gh` can be asked for the user's pull requests.
    pub fn is_ready(&self) -> bool {
        matches!(self, GhState::SignedIn { .. })
    }

    /// Where `gh` is, or `None` when it is missing.
    pub fn path(&self) -> Option<&str> {
        match self {
            GhState::Missing => None,
            GhState::SignedOut { path, .. }
            | GhState::SignedIn { path, .. }
            | GhState::Unknown { path, .. } => Some(path),
        }
    }
}

/// Where this machine's `gh` is, or `None` when it has none.
pub fn gh_executable() -> Option<PathBuf> {
    tool_executable("gh")
}

/// A `gh` command that never prompts and never prints the update notice, so
/// every answer it gives is one a child process can read.
pub fn gh_command(gh: &Path) -> Command {
    let mut cmd = Command::new(gh);
    cmd.env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1")
        .stdin(std::process::Stdio::null());
    cmd
}

/// The version `gh` answers, read out of `gh version 2.108.0 (2026-12-16)`.
pub fn gh_version(gh: &Path) -> Option<String> {
    let output = gh_command(gh).arg("--version").output().ok()?;
    if !output.status.success() {
        return None;
    }
    parse_version_after_words(&String::from_utf8_lossy(&output.stdout), 2)
}

/// How a `gh auth status` run ended, as [`classify_gh_auth`] reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GhAuthRun {
    /// It exited, with this code and this combined output.
    Exited { code: Option<i32>, output: String },
    /// It ran past [`GH_PROBE_TIMEOUT`] and was stopped.
    TimedOut,
    /// It could not be started, with the reason and whether the reason was
    /// that the file is gone.
    SpawnFailed { error: String, not_found: bool },
}

/// Read a `gh auth status --hostname github.com` run into a state. Pure, so
/// what counts as signed out is decided by tests over `gh`'s real wording
/// rather than by a comment.
///
/// `gh` exits 0 when the active account's token works, and 1 both when it holds
/// no sign-in and when it could not check one; only its words tell those apart.
pub fn classify_gh_auth(path: &Path, run: GhAuthRun) -> GhState {
    let path_text = path.to_string_lossy().into_owned();
    match run {
        // Resolved a moment ago and gone now: it was uninstalled in between.
        GhAuthRun::SpawnFailed {
            not_found: true, ..
        } => GhState::Missing,
        GhAuthRun::SpawnFailed { error, .. } => GhState::Unknown {
            path: path_text,
            detail: error,
        },
        GhAuthRun::TimedOut => GhState::Unknown {
            path: path_text,
            detail: format!(
                "gh auth status did not answer within {} s",
                GH_PROBE_TIMEOUT.as_secs()
            ),
        },
        GhAuthRun::Exited {
            code: Some(0),
            output,
        } => GhState::SignedIn {
            path: path_text,
            account: gh_account(&output),
        },
        GhAuthRun::Exited { output, .. } => {
            let lower = output.to_lowercase();
            let detail = last_line(&output)
                .unwrap_or("gh auth status failed")
                .to_string();
            if lower.contains("not logged in")
                || lower.contains("failed to log in")
                || lower.contains("token in keyring is invalid")
                || lower.contains("token is invalid")
            {
                GhState::SignedOut {
                    path: path_text,
                    detail,
                }
            } else {
                GhState::Unknown {
                    path: path_text,
                    detail,
                }
            }
        }
    }
}

/// The account named on `gh`'s "Logged in to github.com account <name>" line.
fn gh_account(output: &str) -> Option<String> {
    output.lines().find_map(|line| {
        let (_, rest) = line.split_once("Logged in to github.com account ")?;
        rest.split_whitespace().next().map(str::to_string)
    })
}

/// The last non-empty line of `text`, trimmed.
fn last_line(text: &str) -> Option<&str> {
    text.lines().map(str::trim).rfind(|line| !line.is_empty())
}

/// Probe the host's `gh`: resolve it, then ask `gh auth status` about
/// github.com, bounded by [`GH_PROBE_TIMEOUT`]. Never prompts.
pub fn gh_probe() -> GhState {
    let Some(gh) = gh_executable() else {
        return GhState::Missing;
    };
    classify_gh_auth(&gh, run_gh_auth_status(&gh))
}

/// Run `gh auth status --hostname github.com`, stopping it at the timeout. The
/// wait happens on a thread of its own so this one can give up on it; a run
/// that is given up on is killed, which ends that thread's wait too.
fn run_gh_auth_status(gh: &Path) -> GhAuthRun {
    let spawned = gh_command(gh)
        .args(["auth", "status", "--hostname", "github.com"])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn();
    let child = match spawned {
        Ok(child) => child,
        Err(e) => {
            return GhAuthRun::SpawnFailed {
                not_found: e.kind() == std::io::ErrorKind::NotFound,
                error: e.to_string(),
            };
        }
    };
    let pid = child.id();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(child.wait_with_output());
    });
    match rx.recv_timeout(GH_PROBE_TIMEOUT) {
        Ok(Ok(out)) => GhAuthRun::Exited {
            code: out.status.code(),
            output: format!(
                "{}\n{}",
                String::from_utf8_lossy(&out.stdout),
                String::from_utf8_lossy(&out.stderr)
            ),
        },
        Ok(Err(e)) => GhAuthRun::SpawnFailed {
            not_found: false,
            error: e.to_string(),
        },
        Err(_) => {
            // SAFETY: `pid` is the child this function spawned, whose wait is
            // still pending on the other thread, so it has not been reaped and
            // the pid cannot have been reused.
            unsafe { libc::kill(pid as libc::pid_t, libc::SIGKILL) };
            GhAuthRun::TimedOut
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_path_git_that_is_not_the_shim_never_asks_about_developer_tools() {
        // The assertion that protects the user from Apple's modal: a machine
        // with Homebrew, MacPorts, or Nix git is answered without
        // `xcode-select` ever being consulted.
        for real in [
            "/opt/homebrew/bin/git",
            "/usr/local/bin/git",
            "/opt/local/bin/git",
            "/run/current-system/sw/bin/git",
        ] {
            assert_eq!(
                route(Some(Path::new(real))),
                Route::RealGit(PathBuf::from(real)),
                "{real} should be probed directly"
            );
        }
    }

    #[test]
    fn the_shim_and_nothing_at_all_both_ask_about_developer_tools() {
        // The shim is only the shim on a Mac; elsewhere `/usr/bin/git` is the
        // distribution's git and is probed like any other.
        #[cfg(target_os = "macos")]
        assert_eq!(route(Some(Path::new(SHIM_GIT))), Route::AskDeveloperDir);
        #[cfg(not(target_os = "macos"))]
        assert_eq!(
            route(Some(Path::new(SHIM_GIT))),
            Route::RealGit(PathBuf::from(SHIM_GIT))
        );
        assert_eq!(route(None), Route::AskDeveloperDir);
    }

    #[test]
    fn a_symlinked_git_is_classified_by_what_it_points_at() {
        // The shim is a file, not a spelling. A `git` on `PATH` that is a
        // symlink onto `/usr/bin/git` is Apple's shim under another name, and
        // running it pops the same modal — so `probe` follows links before
        // handing the resolution to `route`.
        let dir = tempfile::tempdir().expect("tempdir");
        let real = dir.path().join("real-git");
        std::fs::write(&real, b"#!/bin/sh\n").expect("write");
        let link = dir.path().join("git");
        std::os::unix::fs::symlink(&real, &link).expect("symlink");
        assert_eq!(
            follow_links(&link),
            std::fs::canonicalize(&real).expect("canonicalize")
        );
        // A name that does not resolve is handed back rather than lost.
        let missing = dir.path().join("nowhere");
        assert_eq!(follow_links(&missing), missing);
    }

    #[test]
    fn already_installed_is_success_however_it_exits() {
        // The normal answer on a configured machine, and never an error.
        assert_eq!(
            read_offer_outcome(
                Some(1),
                "xcode-select: error: command line tools are already installed, use \"Software Update\" to install updates",
                ""
            ),
            (true, None)
        );
        // Some releases say it on stdout instead.
        assert_eq!(
            read_offer_outcome(Some(1), "", "Command line tools are already installed."),
            (true, None)
        );
    }

    #[test]
    fn a_clean_exit_is_success() {
        assert_eq!(read_offer_outcome(Some(0), "", ""), (true, None));
    }

    #[test]
    fn a_real_failure_reports_its_last_line() {
        let (ok, error) = read_offer_outcome(Some(1), "xcode-select: error: no network\n", "");
        assert!(!ok);
        assert_eq!(error.as_deref(), Some("xcode-select: error: no network"));
    }

    #[test]
    fn a_silent_failure_still_says_something() {
        let (ok, error) = read_offer_outcome(None, "", "");
        assert!(!ok);
        assert!(error.is_some_and(|e| !e.is_empty()));
    }

    #[test]
    fn the_floor_admits_every_git_at_or_above_2_23() {
        for version in ["2.23.0", "2.23.0.rc1", "2.39.5", "2.51.0", "3.0.0"] {
            assert!(meets_floor(version), "{version} should meet the floor");
        }
    }

    #[test]
    fn the_floor_refuses_an_older_git() {
        for version in ["2.22.0", "2.19.1", "1.9.5", "2", "", "not a version"] {
            assert!(!meets_floor(version), "{version} should miss the floor");
        }
    }

    #[test]
    fn at_least_compares_against_any_floor() {
        assert!(at_least("2.40.0", &[2, 40]));
        assert!(at_least("2.45.1", &[2, 40]));
        assert!(at_least("3.0", &[2, 40]));
        assert!(!at_least("2.39.5", &[2, 40]));
        assert!(!at_least("1.99", &[2, 38]));
        assert!(!at_least("", &[2, 38]));
        assert!(!at_least("2", &[2, 38]));
    }

    #[test]
    fn the_cached_answer_is_the_probes_answer() {
        // Whatever this machine carries, the check agrees with a fresh probe —
        // and a second ask agrees with the first.
        let fresh = probe();
        let expected = fresh
            .git_version
            .as_deref()
            .is_some_and(|v| at_least(v, &[2, 0]));
        assert_eq!(git_version_at_least(2, 0), expected);
        assert_eq!(git_version_at_least(2, 0), expected);
        assert!(!git_version_at_least(u32::MAX, 0));
    }

    #[test]
    fn usability_is_a_version_at_the_floor() {
        assert!(
            HostTools {
                git_version: Some("2.39.5".into()),
                git_path: Some("/usr/bin/git".into()),
                developer_dir: Some("/Library/Developer/CommandLineTools".into()),
            }
            .is_usable()
        );
        assert!(
            !HostTools {
                git_version: Some("2.19.1".into()),
                git_path: Some("/usr/local/bin/git".into()),
                developer_dir: None,
            }
            .is_usable()
        );
        assert!(!HostTools::default().is_usable());
    }

    #[test]
    fn a_tool_is_found_on_path_before_the_fallbacks() {
        let path = std::env::join_paths(["/nix/bin", "/usr/bin"]).expect("join");
        let present = |p: &Path| p == Path::new("/usr/bin/gh") || p.starts_with("/Users/a");
        assert_eq!(
            find_tool(
                "gh",
                Some(&path),
                &fallback_dirs(Some(Path::new("/Users/a"))),
                present
            ),
            Some(PathBuf::from("/usr/bin/gh"))
        );
    }

    #[test]
    fn a_tool_missing_from_path_is_found_where_an_installer_puts_it() {
        let path = std::env::join_paths(["/usr/bin", "/bin"]).expect("join");
        let fallbacks = fallback_dirs(Some(Path::new("/Users/a")));
        let only = |held: &'static [&'static str]| {
            let held = move |p: &Path| held.iter().any(|h| p == Path::new(h));
            find_tool("codex", Some(&path), &fallbacks, held)
        };
        assert_eq!(
            only(&["/usr/local/bin/codex"]),
            Some(PathBuf::from("/usr/local/bin/codex"))
        );
        // The installer that writes here leads the shell's PATH with it.
        assert_eq!(
            only(&["/opt/homebrew/bin/codex", "/Users/a/.local/bin/codex"]),
            Some(PathBuf::from("/Users/a/.local/bin/codex"))
        );
        assert_eq!(only(&[]), None);
        // With no home directory the prefixes are still looked in.
        assert_eq!(fallback_dirs(None), HOMEBREW_BIN_DIRS.map(PathBuf::from));
        assert_eq!(find_tool("codex", None, &[], |_| true), None);
    }

    fn exited(code: i32, output: &str) -> GhAuthRun {
        GhAuthRun::Exited {
            code: Some(code),
            output: output.to_string(),
        }
    }

    #[test]
    fn a_working_sign_in_names_its_account() {
        // gh 2.105.0's answer, verbatim but for the token lines.
        let output = "github.com\n  ✓ Logged in to github.com account octo (keyring)\n  - Active account: true\n  - Git operations protocol: https\n";
        assert_eq!(
            classify_gh_auth(Path::new("/opt/homebrew/bin/gh"), exited(0, output)),
            GhState::SignedIn {
                path: "/opt/homebrew/bin/gh".into(),
                account: Some("octo".into()),
            }
        );
    }

    #[test]
    fn no_sign_in_and_a_refused_token_are_both_signed_out() {
        let gh = Path::new("/opt/homebrew/bin/gh");
        let none = classify_gh_auth(
            gh,
            exited(
                1,
                "You are not logged into any GitHub hosts. To log in, run: gh auth login\n",
            ),
        );
        assert!(matches!(none, GhState::SignedOut { .. }));

        let refused = classify_gh_auth(
            gh,
            exited(
                1,
                "github.com\n  X Failed to log in to github.com account octo (keyring)\n  - The token in keyring is invalid.\n",
            ),
        );
        assert_eq!(
            refused,
            GhState::SignedOut {
                path: "/opt/homebrew/bin/gh".into(),
                detail: "- The token in keyring is invalid.".into(),
            }
        );
    }

    #[test]
    fn a_failure_that_is_not_about_the_sign_in_is_not_told_to_sign_in() {
        let gh = Path::new("/opt/homebrew/bin/gh");
        let offline = classify_gh_auth(
            gh,
            exited(
                1,
                "error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com\n",
            ),
        );
        assert!(matches!(offline, GhState::Unknown { .. }));
        let mac = mac(true, "aarch64", Some("2.108.0"));
        assert_eq!(gh_offer_command(&offline, &mac), None);
        assert!(!offline.is_ready());

        let slow = classify_gh_auth(gh, GhAuthRun::TimedOut);
        assert!(matches!(slow, GhState::Unknown { .. }));
    }

    #[test]
    fn a_gh_gone_since_it_resolved_is_missing() {
        let state = classify_gh_auth(
            Path::new("/opt/homebrew/bin/gh"),
            GhAuthRun::SpawnFailed {
                error: "No such file or directory (os error 2)".into(),
                not_found: true,
            },
        );
        assert_eq!(state, GhState::Missing);
    }

    fn mac<'a>(homebrew: bool, arch: &'a str, newest: Option<&'a str>) -> GhMac<'a> {
        GhMac {
            homebrew,
            arch,
            newest,
            path: None,
        }
    }

    #[test]
    fn a_missing_gh_is_offered_homebrew_only_where_homebrew_is() {
        let offer = |homebrew, arch, newest| {
            gh_offer_command(&GhState::Missing, &mac(homebrew, arch, newest))
        };
        assert_eq!(
            offer(true, "aarch64", None).as_deref(),
            Some("brew install gh")
        );
        // Homebrew's is the one command even when the version is known.
        assert_eq!(
            offer(true, "x86_64", Some("2.108.0")).as_deref(),
            Some("brew install gh")
        );
        assert_eq!(
            offer(false, "aarch64", Some("2.108.0")).as_deref(),
            Some(
                "mkdir -p ~/.local/bin && curl -fsSL https://github.com/cli/cli/releases/download/v2.108.0/gh_2.108.0_macOS_arm64.zip | tar -xf - -C ~/.local/bin --strip-components 2 '*/bin/gh' && chmod +x ~/.local/bin/gh"
            )
        );
        assert!(
            offer(false, "x86_64", Some("2.108.0"))
                .is_some_and(|c| c.contains("/gh_2.108.0_macOS_amd64.zip "))
        );
        // With no version, or no build, there is no command to show.
        assert_eq!(offer(false, "aarch64", None), None);
        assert_eq!(offer(false, "riscv64", Some("2.108.0")), None);
    }

    #[test]
    fn the_sign_in_names_gh_by_its_path_when_the_terminal_would_not_find_it() {
        let path = std::env::join_paths(["/usr/bin", "/opt/homebrew/bin"]).expect("join");
        let offer = |gh: &str| {
            gh_offer_command(
                &GhState::SignedOut {
                    path: gh.into(),
                    detail: String::new(),
                },
                &GhMac {
                    path: Some(&path),
                    ..mac(false, "aarch64", None)
                },
            )
        };
        assert_eq!(
            offer("/opt/homebrew/bin/gh").as_deref(),
            Some("gh auth login")
        );
        assert_eq!(
            offer("/Users/a/.local/bin/gh").as_deref(),
            Some("/Users/a/.local/bin/gh auth login")
        );
        assert_eq!(
            offer("/Users/a b/it's/gh").as_deref(),
            Some(r"'/Users/a b/it'\''s/gh' auth login")
        );
    }

    #[test]
    fn a_release_address_gives_up_a_version_and_nothing_else() {
        let read =
            |tag: &str| gh_version_from_release_url(&format!("https://github.com/cli/cli/{tag}"));
        assert_eq!(read("releases/tag/v2.108.0").as_deref(), Some("2.108.0"));
        for other in [
            "releases",
            "releases/tag/v2.108",
            "releases/tag/v2.108.0-rc.1",
            "releases/tag/v2.108.0;rm",
            "releases/tag/v2..0",
        ] {
            assert_eq!(read(other), None, "{other}");
        }
    }

    #[test]
    fn the_state_serializes_with_its_name_beside_its_facts() {
        let json = serde_json::to_value(GhState::SignedIn {
            path: "/opt/homebrew/bin/gh".into(),
            account: Some("octo".into()),
        })
        .expect("serialize");
        assert_eq!(json["state"], "signedIn");
        assert_eq!(json["account"], "octo");
        assert_eq!(
            serde_json::to_value(GhState::Missing).expect("serialize")["state"],
            "missing"
        );
    }
}
