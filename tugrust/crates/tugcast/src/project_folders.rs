//! Folders the user's projects may live in, to suggest during setup.
//!
//! The suggestions come from where work has already happened, the parents of
//! the projects a session has been opened on, and from a few well-known names
//! in the home directory that hold repositories. They are ranked by plain
//! counts, so the words under each path can say why it is there.
//!
//! The work is in two halves. [`gather`] reads the disk and returns facts;
//! [`rank`] orders the facts and touches nothing.
//!
//! **Nobody has asked for this look, so it must not make macOS ask them for
//! anything.** A project in a folder macOS guards is known only by its path:
//! nothing there is opened or tested, and it is still suggested, with the count
//! of projects worked in. The test is [`Places::guarded`], made on a path's text
//! before it is resolved and again on what it resolved to.

use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap};
use std::ffi::OsStr;
use std::io::Read;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use axum::extract::ConnectInfo;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use serde_json::{Value, json};
use tracing::warn;
use tugcore::claude_home::ClaudeHome;
use tugcore::pathform::resolve_to_claude_form;
use tugcore::session_index::{self, SessionIndex};
use tugcore::transcript_source::{
    HistoryRoots, SCANNED_ENGINES, histories_root, history_session_id,
};

use crate::folder::{BOUNDS, HOME_GUARDED, look};
use crate::fs_read::fs_error;
use crate::fs_stat::checkout_of;

/// The folder suggested when nothing else is found, whether or not it exists.
const FALLBACK: &str = "Developer";

/// Folders of the home directory suggested when they hold a repository, with
/// no work done in them needed.
const WELL_KNOWN: [&str; 8] = [
    FALLBACK, "Code", "Projects", "src", "dev", "repos", "work", "GitHub",
];

/// Where temporary folders are made. Work done there is not where anybody
/// keeps their projects.
const TEMPORARY: [&str; 3] = ["/tmp", "/private/tmp", "/private/var/folders"];

/// The parts of the home directory's `Library` a person keeps files in: iCloud
/// Drive and other cloud storage. The rest is programs' own files, and work
/// done there is not where anybody keeps their projects either.
const LIBRARY_KEPT: [&str; 2] = ["Mobile Documents", "CloudStorage"];

/// How many folders are suggested.
const MOST_FOLDERS: usize = 4;

/// How many project directories of history are read, newest first.
const MOST_HISTORIES: usize = 500;

/// How much of a history is read to find the directory it was made in.
const HISTORY_HEAD: u64 = 64 * 1024;

/// How long gathering goes on before it answers with what it has. Read between
/// steps, the longest of which is one look ([`BOUNDS`]).
const GATHER_TIME: Duration = Duration::from_secs(3);

/// How long the request waits. One read on a stalled volume can outlast
/// [`GATHER_TIME`].
const GATHER_DEADLINE: Duration = Duration::from_secs(5);

/// What a suggested folder is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum SuggestionKind {
    /// It holds projects.
    Holds,
    /// It is one project, the only one worked in.
    One,
    /// Nothing was found; the folder may not exist.
    New,
}

/// One suggested folder, as the deck reads it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
struct Suggestion {
    path: PathBuf,
    kind: SuggestionKind,
    /// The projects it holds, as far as can be told.
    projects: usize,
    /// It may hold more than `projects`.
    partial: bool,
    /// How many of them a session has been opened on.
    worked: usize,
    /// The one of them worked in last.
    last_worked: Option<PathBuf>,
}

/// A project a session has been opened on.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Project {
    path: PathBuf,
    /// When it was last worked in.
    at_ms: i64,
}

/// A folder that may hold projects.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Holder {
    path: PathBuf,
    /// The repositories directly inside; `None` when the folder was not read.
    repositories: Option<usize>,
    partial: bool,
}

/// What [`gather`] found.
#[derive(Debug, Default)]
struct Facts {
    projects: Vec<Project>,
    holders: Vec<Holder>,
    /// The only project ever worked in, when there is exactly one.
    only: Option<Project>,
}

/// Where to read, passed in so a test never reads the user's own.
struct Places {
    /// The home directory, as given and as resolved.
    home: PathBuf,
    resolved_home: PathBuf,
    temporary: Vec<PathBuf>,
    roots: HistoryRoots,
    index: PathBuf,
}

impl Places {
    fn new(home: PathBuf, temporary: Vec<PathBuf>, roots: HistoryRoots, index: PathBuf) -> Self {
        Self {
            resolved_home: resolve_to_claude_form(&home),
            home,
            temporary,
            roots,
            index,
        }
    }

    /// The places of the user running this process.
    fn of_user() -> Option<Self> {
        Some(Self::new(
            dirs::home_dir()?,
            TEMPORARY.map(PathBuf::from).to_vec(),
            HistoryRoots::from_env(ClaudeHome::from_env()),
            SessionIndex::default_path(),
        ))
    }

    /// Whether macOS may ask the user's leave before `path` is read. Decided
    /// from the text alone. Names compare without case, as the disk does.
    fn guarded(&self, path: &Path) -> bool {
        // The data volume's own spelling of the same places.
        let spelled = path
            .strip_prefix("/System/Volumes/Data")
            .map_or_else(|_| path.to_path_buf(), |rest| Path::new("/").join(rest));
        if within(&spelled, Path::new("/Volumes")) {
            return true;
        }
        [&self.home, &self.resolved_home].into_iter().any(|home| {
            HOME_GUARDED
                .iter()
                .any(|name| within(&spelled, &home.join(name)))
        })
    }

    /// Whether `path` could be a project, from its text: absolute, with no
    /// dot folder on the way (which drops an arc's worktree and a tool's own
    /// checkouts), not temporary, not a program's own files, and not the home
    /// directory or above it.
    fn plausible(&self, path: &Path) -> bool {
        path.is_absolute()
            && !path
                .components()
                .any(|part| part.as_os_str().as_encoded_bytes().starts_with(b"."))
            && !self.temporary.iter().any(|root| path.starts_with(root))
            && !self.in_library(path)
            && !self.is_home_or_above(path)
    }

    /// Whether `path` is among programs' own files in the home directory.
    fn in_library(&self, path: &Path) -> bool {
        [&self.home, &self.resolved_home].into_iter().any(|home| {
            let library = home.join("Library");
            within(path, &library)
                && !LIBRARY_KEPT
                    .iter()
                    .any(|name| within(path, &library.join(name)))
        })
    }

    fn is_home_or_above(&self, path: &Path) -> bool {
        self.home.starts_with(path) || self.resolved_home.starts_with(path)
    }

    /// The project a session opened on `raw` was working in, or `None` when it
    /// is not one to learn from.
    fn project_at(&self, raw: &str) -> Option<PathBuf> {
        let given = Path::new(raw);
        if !self.plausible(given) {
            return None;
        }
        if self.guarded(given) {
            // Collected so a trailing slash is not another spelling.
            return Some(given.components().collect());
        }
        if !given.is_dir() {
            return None;
        }
        let resolved = resolve_to_claude_form(given);
        if !self.plausible(&resolved) {
            return None;
        }
        if self.guarded(&resolved) {
            return Some(resolved);
        }
        let root = checkout_of(&resolved, true).unwrap_or(resolved);
        // A home directory under git is a person's settings, not a project.
        (!self.is_home_or_above(&root)).then_some(root)
    }

    /// The folder `project` is kept in, when it is one to suggest.
    fn holder_of(&self, project: &Path) -> Option<PathBuf> {
        let parent = project.parent()?;
        let kept = self.plausible(parent) && !same(parent, Path::new("/Volumes"));
        kept.then(|| parent.to_path_buf())
    }
}

fn same_name(a: &OsStr, b: &OsStr) -> bool {
    a.eq_ignore_ascii_case(b)
}

/// Whether `path` is `folder` or inside it, whatever the case of either.
fn within(path: &Path, folder: &Path) -> bool {
    let mut parts = path.components();
    folder.components().all(|wanted| {
        parts
            .next()
            .is_some_and(|part| same_name(part.as_os_str(), wanted.as_os_str()))
    })
}

fn same(a: &Path, b: &Path) -> bool {
    within(a, b) && within(b, a)
}

fn epoch_ms(time: SystemTime) -> i64 {
    time.duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_millis() as i64)
}

/// The directory a history was made in: the `cwd` of its first record that
/// carries one, in its first [`HISTORY_HEAD`] bytes. The name of the directory
/// a history is kept in cannot be turned back into this.
fn history_cwd(history: &Path) -> Option<String> {
    let mut head = Vec::new();
    std::fs::File::open(history)
        .ok()?
        .take(HISTORY_HEAD)
        .read_to_end(&mut head)
        .ok()?;
    head.split(|byte| *byte == b'\n').find_map(|line| {
        let record: Value = serde_json::from_slice(line).ok()?;
        record.get("cwd")?.as_str().map(str::to_owned)
    })
}

/// Every directory a session was opened on and when, as recorded: Tug's own
/// index, then each engine's histories. The second value is false when `ends`
/// came first.
fn worked_in(places: &Places, ends: Instant) -> (HashMap<String, i64>, bool) {
    let mut worked: HashMap<String, i64> = HashMap::new();
    let mut note = |dir: String, at_ms: i64| {
        let newest = worked.entry(dir).or_insert(at_ms);
        *newest = (*newest).max(at_ms);
    };
    for entry in session_index::all_entries(&places.index) {
        note(entry.project_dir, entry.updated_at_ms);
    }

    let mut kept_in = Vec::new();
    for &engine in SCANNED_ENGINES {
        let Ok(dirs) = std::fs::read_dir(histories_root(engine, &places.roots)) else {
            continue;
        };
        for dir in dirs.flatten() {
            if let Ok(meta) = dir.metadata()
                && meta.is_dir()
            {
                let at_ms = meta.modified().map_or(0, epoch_ms);
                kept_in.push((at_ms, engine, dir.path()));
            }
        }
    }
    kept_in.sort_by_key(|(at_ms, ..)| Reverse(*at_ms));

    let mut finished = true;
    for (_, engine, dir) in kept_in.into_iter().take(MOST_HISTORIES) {
        if Instant::now() >= ends {
            finished = false;
            break;
        }
        let Ok(files) = std::fs::read_dir(dir) else {
            continue;
        };
        let newest = files
            .flatten()
            .filter(|file| history_session_id(engine, &file.path()).is_some())
            .filter_map(|file| Some((file.metadata().ok()?.modified().ok()?, file.path())))
            .max();
        if let Some((at, history)) = newest
            && let Some(cwd) = history_cwd(&history)
        {
            note(cwd, epoch_ms(at));
        }
    }
    (worked, finished)
}

/// Read the disk for at most `time`, and return what was found by then.
fn gather(places: &Places, time: Duration) -> Facts {
    let ends = Instant::now() + time;
    let (worked, mut finished) = worked_in(places, ends);
    let mut worked: Vec<_> = worked.into_iter().collect();
    worked.sort_by_key(|(_, at_ms)| Reverse(*at_ms));

    let mut newest: BTreeMap<PathBuf, i64> = BTreeMap::new();
    for (raw, at_ms) in worked {
        if Instant::now() >= ends {
            finished = false;
            break;
        }
        if let Some(path) = places.project_at(&raw) {
            // Newest first, so the first time seen is the project's.
            newest.entry(path).or_insert(at_ms);
        }
    }
    let projects: Vec<Project> = newest
        .into_iter()
        .map(|(path, at_ms)| Project { path, at_ms })
        .collect();

    // Each folder once, and whether work was done in it.
    let mut candidates: BTreeMap<PathBuf, bool> = projects
        .iter()
        .filter_map(|project| Some((places.holder_of(&project.path)?, true)))
        .collect();
    for name in WELL_KNOWN {
        let folder = places.resolved_home.join(name);
        if folder.is_dir() {
            let folder = resolve_to_claude_form(&folder);
            if places.plausible(&folder) {
                candidates.entry(folder).or_insert(false);
            }
        }
    }

    let mut holders = Vec::new();
    for (path, worked_in) in candidates {
        let unread = if places.guarded(&path) {
            Some(false)
        } else if Instant::now() >= ends {
            Some(true)
        } else {
            None
        };
        let holder = match unread {
            Some(partial) => Holder {
                path,
                repositories: None,
                partial,
            },
            None => {
                let found = look(&path, Some(&places.resolved_home), BOUNDS);
                if found.in_repository {
                    continue;
                }
                Holder {
                    path,
                    repositories: Some(found.repositories.len()),
                    partial: found.partial,
                }
            }
        };
        if worked_in || holder.repositories.is_some_and(|count| count > 0) {
            holders.push(holder);
        }
    }

    // A reading cut short cannot say there is only one, and a folder that
    // holds repositories is not one project, whoever opened a session on it.
    let only = match projects.as_slice() {
        [project] if finished => {
            let holds = !places.guarded(&project.path)
                && !look(&project.path, Some(&places.resolved_home), BOUNDS)
                    .repositories
                    .is_empty();
            (!holds).then(|| project.clone())
        }
        _ => None,
    };
    Facts {
        projects,
        holders,
        only,
    }
}

/// The suggestions in order: by projects worked in, then projects held, then
/// the most recent work, then path. With none, `fallback` alone.
fn rank(facts: Facts, fallback: PathBuf) -> Vec<Suggestion> {
    let holds = facts.holders.into_iter().map(|holder| {
        let inside = || {
            let projects = facts.projects.iter();
            projects.filter(|project| project.path.parent() == Some(&holder.path))
        };
        let worked = inside().count();
        let last = inside().max_by_key(|project| (project.at_ms, Reverse(&project.path)));
        let suggestion = Suggestion {
            kind: SuggestionKind::Holds,
            projects: holder.repositories.unwrap_or(0).max(worked),
            partial: holder.partial,
            worked,
            last_worked: last.map(|project| project.path.clone()),
            path: holder.path,
        };
        (last.map(|project| project.at_ms), suggestion)
    });
    let one = facts.only.iter().map(|project| {
        let suggestion = Suggestion {
            path: project.path.clone(),
            kind: SuggestionKind::One,
            projects: 1,
            partial: false,
            worked: 1,
            last_worked: Some(project.path.clone()),
        };
        (Some(project.at_ms), suggestion)
    });
    let mut ranked: Vec<_> = holds.chain(one).collect();
    ranked.sort_by(|(a_at, a), (b_at, b)| {
        (b.worked, b.projects, b_at)
            .cmp(&(a.worked, a.projects, a_at))
            .then_with(|| a.path.cmp(&b.path))
    });
    if ranked.is_empty() {
        return vec![Suggestion {
            path: fallback,
            kind: SuggestionKind::New,
            projects: 0,
            partial: false,
            worked: 0,
            last_worked: None,
        }];
    }
    let ranked = ranked.into_iter().map(|(_, suggestion)| suggestion);
    ranked.take(MOST_FOLDERS).collect()
}

fn suggest(places: &Places, time: Duration) -> Vec<Suggestion> {
    rank(gather(places, time), places.resolved_home.join(FALLBACK))
}

/// Handle `GET /api/fs/project-folders`: folders the user's projects may live
/// in, best guess first. Restricted to loopback.
pub(crate) async fn get_fs_project_folders(ConnectInfo(addr): ConnectInfo<SocketAddr>) -> Response {
    if !addr.ip().is_loopback() {
        warn!("get_fs_project_folders: rejected non-loopback connection from {addr}");
        let (status, body) = fs_error(StatusCode::FORBIDDEN, "denied");
        return (status, axum::Json(body)).into_response();
    }
    let gathering = tokio::task::spawn_blocking(|| {
        Places::of_user().map_or_else(Vec::new, |places| suggest(&places, GATHER_TIME))
    });
    let folders = match tokio::time::timeout(GATHER_DEADLINE, gathering).await {
        Ok(Ok(folders)) => folders,
        Ok(Err(_)) | Err(_) => {
            warn!("looking for project folders did not finish");
            Vec::new()
        }
    };
    (StatusCode::OK, axum::Json(json!({ "folders": folders }))).into_response()
}

// ── Unit tests ───────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;
    use tugcore::session_index::IndexEntry;

    const SESSION: &str = "11111111-2222-4333-8444-555555555555";
    const OLDER: &str = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

    // ── Ranking ──

    fn project(path: &str, at_ms: i64) -> Project {
        Project {
            path: path.into(),
            at_ms,
        }
    }

    fn holder(path: &str, repositories: usize) -> Holder {
        Holder {
            path: path.into(),
            repositories: Some(repositories),
            partial: false,
        }
    }

    fn ranked(projects: &[Project], holders: &[Holder]) -> Vec<Suggestion> {
        let facts = Facts {
            projects: projects.to_vec(),
            holders: holders.to_vec(),
            only: None,
        };
        rank(facts, "/home/Developer".into())
    }

    fn paths(suggestions: &[Suggestion]) -> Vec<&str> {
        let paths = suggestions.iter().map(|found| found.path.to_str().unwrap());
        paths.collect()
    }

    #[test]
    fn projects_worked_in_outrank_repositories_held() {
        let worked = [
            project("/b/one", 1),
            project("/b/two", 1),
            project("/a/x", 9),
        ];
        let ranked = ranked(&worked, &[holder("/a", 30), holder("/b", 2)]);
        assert_eq!(paths(&ranked), ["/b", "/a"]);
    }

    #[test]
    fn repositories_held_break_a_tie_in_work() {
        let worked = [project("/a/x", 9), project("/b/x", 1)];
        let ranked = ranked(&worked, &[holder("/a", 2), holder("/b", 3)]);
        assert_eq!(paths(&ranked), ["/b", "/a"]);
    }

    #[test]
    fn the_newest_work_breaks_a_tie_in_repositories() {
        let worked = [project("/a/x", 1), project("/b/x", 9)];
        let ranked = ranked(&worked, &[holder("/a", 2), holder("/b", 2)]);
        assert_eq!(paths(&ranked), ["/b", "/a"]);
    }

    #[test]
    fn the_path_breaks_the_last_tie() {
        let ranked = ranked(&[], &[holder("/b", 2), holder("/a", 2)]);
        assert_eq!(paths(&ranked), ["/a", "/b"]);
        assert_eq!(ranked[0].last_worked, None);
    }

    #[test]
    fn at_most_four_folders_are_suggested() {
        let holders: Vec<_> = ["/a", "/b", "/c", "/d", "/e"]
            .iter()
            .zip([1, 2, 3, 4, 5])
            .map(|(path, count)| holder(path, count))
            .collect();
        assert_eq!(paths(&ranked(&[], &holders)), ["/e", "/d", "/c", "/b"]);
    }

    #[test]
    fn a_folder_holds_at_least_the_projects_worked_in() {
        let worked = [project("/a/x", 1), project("/a/y", 7), project("/a/z", 3)];
        let found = &ranked(&worked, &[holder("/a", 1)])[0];
        assert_eq!((found.projects, found.worked), (3, 3));
        assert_eq!(found.last_worked.as_deref(), Some(Path::new("/a/y")));
    }

    // ── Gathering ──

    /// A home directory with its own index and histories.
    struct Scratch {
        dir: tempfile::TempDir,
        places: Places,
    }

    impl Scratch {
        fn new() -> Self {
            // Not the default name, which starts with a dot.
            let dir = tempfile::Builder::new()
                .prefix("tugcast-folders-")
                .tempdir()
                .unwrap();
            let root = resolve_to_claude_form(dir.path());
            for made in ["home", "temporary"] {
                std::fs::create_dir(root.join(made)).unwrap();
            }
            let places = Places::new(
                root.join("home"),
                vec![root.join("temporary")],
                ClaudeHome::at(root.join("claude")).into(),
                root.join("index.db"),
            );
            Self { dir, places }
        }

        fn home(&self, name: &str) -> PathBuf {
            self.places.home.join(name)
        }

        fn dir(&self, name: &str) -> PathBuf {
            let path = self.home(name);
            std::fs::create_dir_all(&path).unwrap();
            path
        }

        fn repo(&self, name: &str) -> PathBuf {
            self.dir(&format!("{name}/.git"));
            self.home(name)
        }

        /// Record a session on `project` in Tug's index.
        fn worked(&self, project: &Path, at_ms: i64) {
            let project = project.to_str().unwrap().to_owned();
            let entry = IndexEntry {
                session_id: format!("{project}@{at_ms}"),
                line_id: project.clone(),
                callsign: None,
                project_leaf: String::new(),
                project_dir: project,
                instance: "test".into(),
                title: None,
                created_at_ms: at_ms,
                updated_at_ms: at_ms,
                engine: "claude".into(),
            };
            let index = SessionIndex::open(&self.places.index).unwrap();
            index.upsert(&entry).unwrap();
        }

        /// Write a history of `lines` in each engine's directory `name`.
        fn history(&self, engine: usize, name: &str, session: &str, lines: &str) -> PathBuf {
            let root = histories_root(SCANNED_ENGINES[engine], &self.places.roots);
            let dir = root.join(name);
            std::fs::create_dir_all(&dir).unwrap();
            let file = dir.join(tugcore::transcript_source::history_file_name(
                SCANNED_ENGINES[engine],
                session,
            ));
            std::fs::write(&file, lines).unwrap();
            file
        }

        fn suggest(&self) -> Vec<Suggestion> {
            suggest(&self.places, Duration::from_secs(60))
        }
    }

    fn cwd(path: &Path) -> String {
        format!("{}\n", json!({ "type": "user", "cwd": path }))
    }

    #[test]
    fn nothing_found_suggests_a_new_developer_folder() {
        let scratch = Scratch::new();
        // A well-known folder with no repository in it is nothing found.
        scratch.dir("Projects/notes");
        let found = scratch.suggest();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, scratch.home("Developer"));
        assert_eq!(found[0].kind, SuggestionKind::New);
    }

    #[test]
    fn a_well_known_folder_is_suggested_for_what_it_holds() {
        let scratch = Scratch::new();
        scratch.repo("Code/meerkat");
        scratch.repo("Code/otter");
        scratch.repo("elsewhere/heron");
        let found = scratch.suggest();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, scratch.home("Code"));
        assert_eq!((found[0].projects, found[0].worked), (2, 0));
    }

    #[test]
    fn work_in_the_index_and_in_each_engines_history_counts_once() {
        let scratch = Scratch::new();
        let [a, b, c] = ["a", "b", "c"].map(|name| scratch.repo(&format!("mine/{name}")));
        scratch.repo("mine/d");
        scratch.worked(&a, 5);
        let inside = scratch.dir("mine/a/src");
        scratch.worked(&inside, 6);
        scratch.history(0, "one", SESSION, &cwd(&a));
        scratch.history(0, "two", SESSION, &cwd(&b));
        let newest = scratch.history(1, "three", SESSION, &cwd(&c));
        let later = SystemTime::now() + Duration::from_secs(3600);
        let file = std::fs::File::options().write(true).open(newest).unwrap();
        file.set_modified(later).unwrap();

        let found = scratch.suggest();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, scratch.home("mine"));
        assert_eq!((found[0].projects, found[0].worked), (4, 3));
        assert_eq!(found[0].last_worked, Some(c));
    }

    #[test]
    fn a_history_is_read_from_its_newest_file_and_first_cwd() {
        let scratch = Scratch::new();
        let [old, new] = ["old/x", "new/x"].map(|name| scratch.repo(name));
        let stale = scratch.history(0, "p", OLDER, &cwd(&old));
        let file = std::fs::File::options().write(true).open(stale).unwrap();
        file.set_modified(UNIX_EPOCH + Duration::from_secs(1))
            .unwrap();
        let lines = format!("{{\"type\":\"summary\"}}\nnot json\n{}", cwd(&new));
        scratch.history(0, "p", SESSION, &lines);
        // No cwd in what is read, and a file that is no history: both skipped.
        let far = format!("{}\n{}", "x".repeat(HISTORY_HEAD as usize), cwd(&old));
        scratch.history(0, "q", SESSION, &far);
        scratch.history(0, "r", "notes", &cwd(&old));

        let worked = worked_in(&scratch.places, Instant::now() + GATHER_TIME).0;
        let dirs: Vec<_> = worked.keys().map(PathBuf::from).collect();
        assert_eq!(dirs, [new]);
    }

    #[test]
    fn the_only_project_worked_in_is_suggested_too() {
        let scratch = Scratch::new();
        let only = scratch.repo("mine/only");
        scratch.worked(&only, 5);
        let found = scratch.suggest();
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].path, scratch.home("mine"));
        assert_eq!(found[1].path, only);
        assert_eq!(found[1].kind, SuggestionKind::One);

        scratch.worked(&scratch.repo("mine/another"), 6);
        let found = scratch.suggest();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].worked, 2);
    }

    #[test]
    fn a_folder_of_repositories_is_never_suggested_as_one_project() {
        let scratch = Scratch::new();
        scratch.repo("Code/a");
        scratch.worked(&scratch.home("Code"), 5);
        let found = scratch.suggest();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, scratch.home("Code"));
        assert_eq!(found[0].kind, SuggestionKind::Holds);
    }

    #[test]
    fn a_guarded_folder_is_suggested_from_its_path_alone() {
        let scratch = Scratch::new();
        // Neither exists, so a suggestion of it cannot have come from the disk.
        scratch.worked(&scratch.home("Documents/code/a"), 5);
        scratch.worked(&scratch.home("documents/code/gone/"), 6);
        scratch.worked(Path::new("/Volumes/Work/code/b"), 7);
        // A volume itself is not a project folder's child to suggest from.
        scratch.worked(Path::new("/Volumes/Work"), 8);
        let found = scratch.suggest();
        assert_eq!(
            paths(&found),
            [
                "/Volumes/Work/code",
                scratch.home("documents/code").to_str().unwrap(),
                scratch.home("Documents/code").to_str().unwrap(),
            ]
        );
        assert!(found.iter().all(|one| one.projects == 1 && !one.partial));
    }

    #[test]
    fn cloud_storage_in_the_library_is_a_place_for_projects() {
        let scratch = Scratch::new();
        scratch.worked(&scratch.home("Library/CloudStorage/Box/code/a"), 5);
        let found = scratch.suggest();
        assert_eq!(found[0].path, scratch.home("Library/CloudStorage/Box/code"));
    }

    #[test]
    fn a_link_into_a_guarded_folder_is_not_followed_further() {
        let scratch = Scratch::new();
        scratch.repo("Documents/code/a");
        scratch.repo("Documents/code/b");
        let link = scratch.home("link");
        std::os::unix::fs::symlink(scratch.home("Documents/code/a"), &link).unwrap();
        scratch.worked(&link, 5);
        let found = scratch.suggest();
        assert_eq!(found[0].path, scratch.home("Documents/code"));
        // A look would have counted two.
        assert_eq!(found[0].projects, 1);
    }

    #[test]
    fn what_is_not_a_project_teaches_nothing() {
        let scratch = Scratch::new();
        let worktree = scratch.repo("mine/tug/.tug/worktrees/arc");
        let temporary = scratch.places.temporary[0].join("scratch");
        std::fs::create_dir(&temporary).unwrap();
        let above = scratch.dir.path().to_path_buf();
        for dir in [
            worktree,
            temporary,
            scratch.places.home.clone(),
            above,
            scratch.home("mine/gone"),
            scratch.home("Library/Caches/tool/checkout"),
            "relative/dir".into(),
            "/".into(),
        ] {
            scratch.worked(&dir, 5);
        }
        let found = scratch.suggest();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].kind, SuggestionKind::New);
    }

    #[test]
    fn two_spellings_of_a_folder_are_one() {
        let scratch = Scratch::new();
        scratch.repo("Code/a");
        scratch.repo("Code/b");
        let link = scratch.home("linked");
        std::os::unix::fs::symlink(scratch.home("Code"), &link).unwrap();
        scratch.worked(&scratch.home("Code/a"), 5);
        scratch.worked(&link.join("a"), 6);
        scratch.worked(&link.join("b/"), 7);
        let found = scratch.suggest();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].path, scratch.home("Code"));
        assert_eq!((found[0].projects, found[0].worked), (2, 2));
    }

    #[test]
    fn a_folder_inside_a_repository_is_dropped() {
        let scratch = Scratch::new();
        scratch.repo("mine/tug");
        scratch.worked(&scratch.repo("mine/tug/vendor/lib"), 5);
        let found = scratch.suggest();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].kind, SuggestionKind::One);
    }

    #[test]
    fn a_home_directory_under_git_is_not_a_project() {
        let scratch = Scratch::new();
        scratch.dir(".git");
        scratch.worked(&scratch.dir("notes"), 5);
        assert_eq!(scratch.suggest()[0].kind, SuggestionKind::New);
    }

    #[test]
    fn no_time_answers_with_what_it_has_and_never_says_only_one() {
        let scratch = Scratch::new();
        scratch.repo("Code/a");
        scratch.worked(&scratch.home("Code/a"), 5);
        let facts = gather(&scratch.places, Duration::ZERO);
        assert!(facts.projects.is_empty() && facts.holders.is_empty());
        assert_eq!(facts.only, None);
    }

    #[test]
    fn a_suggestion_is_written_as_the_deck_reads_it() {
        let worked = [project("/a/x", 1)];
        let written = json!(ranked(&worked, &[holder("/a", 2)]));
        assert_eq!(
            written,
            json!([{
                "path": "/a",
                "kind": "holds",
                "projects": 2,
                "partial": false,
                "worked": 1,
                "last_worked": "/a/x",
            }])
        );
    }
}
