//! What a folder is: one project, where projects live, or unknown.
//!
//! The default project directory can be a repository or the folder a person
//! keeps their repositories in, and Tug acts differently on each. This is the
//! one place that is decided; every surface asks here and none works it out
//! for itself.
//!
//! The disk is looked at first. A folder that is a repository, or inside one,
//! is one project; one that is not and holds repositories is where projects
//! live. When the look finds neither, the user's own answer is used, if they
//! gave one for this folder. An answer is stored with the canonical path it
//! was given for, so another folder never inherits it ([L29]). With neither a
//! finding nor an answer the folder is unknown, which every caller treats as
//! one project.
//!
//! The look is one level deep and runs no git: a repository is a directory
//! holding a `.git` entry. It is bounded in entries and in time, so a huge or
//! slow folder cannot hold a caller up.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::Extension;
use axum::extract::ConnectInfo;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tracing::warn;
use tugbank_core::TugbankClient;

use crate::fs_read::{fs_error, guard_absolute_path};
use crate::fs_stat::checkout_of;

/// The tugbank key holding the user's answer, a [`StoredAnswer`] as JSON. It
/// sits beside `default-project-path`, the one folder a question is asked of.
const ANSWER_DOMAIN: &str = "dev.tugapp.app";
const ANSWER_KEY: &str = "folder-answer";

/// How much of a folder is looked at before the look stops with what it has.
#[derive(Clone, Copy)]
pub(crate) struct Bounds {
    entries: usize,
    time: Duration,
}

pub(crate) const BOUNDS: Bounds = Bounds {
    entries: 4000,
    time: Duration::from_secs(1),
};

/// How long a caller waits for a look. [`Bounds::time`] is read between
/// entries, and one read on a stalled network volume can outlast it.
const LOOK_DEADLINE: Duration = Duration::from_secs(2);

/// Folders of the home directory that macOS asks the user's leave to read. A
/// silent look must not raise that dialog, so they are passed over when the
/// folder looked at is the home directory itself.
pub(crate) const HOME_GUARDED: [&str; 7] = [
    "Desktop",
    "Documents",
    "Downloads",
    "Library",
    "Movies",
    "Music",
    "Pictures",
];

/// What a folder is, when that is known.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum FolderKind {
    /// One project.
    Project,
    /// The folder projects live in.
    Projects,
}

/// Where a [`FolderKind`] came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum FolderSource {
    Disk,
    User,
}

/// A repository found directly inside a folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct Repository {
    /// Its name in the folder.
    pub(crate) name: String,
    /// Its canonical path.
    pub(crate) path: PathBuf,
}

/// The answer for one folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct Folder {
    /// The folder's canonical path.
    pub(crate) path: PathBuf,
    /// `None` is unknown.
    pub(crate) kind: Option<FolderKind>,
    pub(crate) source: Option<FolderSource>,
    /// The repositories inside, by name; empty unless the disk said `Projects`.
    pub(crate) repositories: Vec<Repository>,
    /// The look stopped at a bound, so there may be more than it found.
    pub(crate) partial: bool,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
struct StoredAnswer {
    path: String,
    kind: FolderKind,
}

/// What the disk alone says.
#[derive(Debug, Default)]
pub(crate) struct Look {
    pub(crate) in_repository: bool,
    pub(crate) repositories: Vec<Repository>,
    pub(crate) partial: bool,
}

/// Look at `folder`, a canonical path. A folder that is absent, unreadable or
/// not a directory finds nothing.
pub(crate) fn look(folder: &Path, home: Option<&Path>, bounds: Bounds) -> Look {
    if checkout_of(folder, true).is_some() {
        return Look {
            in_repository: true,
            ..Look::default()
        };
    }
    let mut found = Look::default();
    let Ok(entries) = std::fs::read_dir(folder) else {
        return found;
    };
    let is_home = home.is_some_and(|home| home == folder);
    let started = Instant::now();
    for (seen, entry) in entries.enumerate() {
        if seen >= bounds.entries || started.elapsed() >= bounds.time {
            found.partial = true;
            break;
        }
        let Ok(entry) = entry else { continue };
        let name = entry.file_name().to_string_lossy().into_owned();
        // A dot folder is a tool's own checkout (`~/.oh-my-zsh`), not a project.
        if name.starts_with('.') || (is_home && HOME_GUARDED.contains(&name.as_str())) {
            continue;
        }
        // A plain file holds nothing; a symlink may point at a repository.
        if entry.file_type().is_ok_and(|kind| kind.is_file()) {
            continue;
        }
        if std::fs::symlink_metadata(entry.path().join(".git")).is_err() {
            continue;
        }
        let path = tugcore::pathform::resolve_to_claude_form(&entry.path());
        // Two names for one repository are one repository ([L29]).
        if !found.repositories.iter().any(|known| known.path == path) {
            found.repositories.push(Repository { name, path });
        }
    }
    found
        .repositories
        .sort_by_cached_key(|repository| (repository.name.to_lowercase(), repository.name.clone()));
    found
}

/// Settle a look and the user's answer into one: the disk outranks the user.
fn settle(path: PathBuf, look: Look, answer: Option<FolderKind>) -> Folder {
    let (kind, source) = if look.in_repository {
        (Some(FolderKind::Project), Some(FolderSource::Disk))
    } else if !look.repositories.is_empty() {
        (Some(FolderKind::Projects), Some(FolderSource::Disk))
    } else {
        (answer, answer.map(|_| FolderSource::User))
    };
    Folder {
        path,
        kind,
        source,
        repositories: look.repositories,
        partial: look.partial,
    }
}

/// The answer the user gave for `path`, a canonical path.
fn stored_answer(bank: &TugbankClient, path: &Path) -> Option<FolderKind> {
    let value = match bank.get(ANSWER_DOMAIN, ANSWER_KEY) {
        Ok(Some(tugbank_core::Value::Json(value))) => value,
        Ok(_) => return None,
        Err(err) => {
            warn!(error = %err, "could not read the answer for a folder");
            return None;
        }
    };
    let stored: StoredAnswer = serde_json::from_value(value).ok()?;
    // Resolved again, because a folder that did not exist when the answer was
    // given may resolve to another spelling now that it does.
    let stored_path = guard_absolute_path(&stored.path).ok()?;
    (stored_path == path).then_some(stored.kind)
}

/// Store the user's answer for `path`, a canonical path.
pub(crate) fn store_answer(
    bank: &TugbankClient,
    path: &Path,
    kind: FolderKind,
) -> Result<(), String> {
    let stored = StoredAnswer {
        path: path.to_string_lossy().into_owned(),
        kind,
    };
    let value = serde_json::to_value(stored).map_err(|err| err.to_string())?;
    bank.set(ANSWER_DOMAIN, ANSWER_KEY, tugbank_core::Value::Json(value))
        .map_err(|err| err.to_string())
}

/// What the folder at `path`, a canonical path, is.
pub(crate) async fn folder_at(path: PathBuf, bank: Option<Arc<TugbankClient>>) -> Folder {
    let folder = path.clone();
    let looking = tokio::task::spawn_blocking(move || {
        let home = dirs::home_dir().map(|home| tugcore::pathform::resolve_to_claude_form(&home));
        look(&folder, home.as_deref(), BOUNDS)
    });
    let look = match tokio::time::timeout(LOOK_DEADLINE, looking).await {
        Ok(Ok(look)) => look,
        Ok(Err(_)) | Err(_) => {
            warn!(path = %path.display(), "a look at a folder did not finish");
            Look {
                partial: true,
                ..Look::default()
            }
        }
    };
    let answer = bank.and_then(|bank| stored_answer(&bank, &path));
    settle(path, look, answer)
}

/// Request body for `POST /api/fs/folder`.
#[derive(Debug, Deserialize)]
pub(crate) struct FolderRequest {
    path: String,
    /// The user's answer to "What is this folder?", to store before replying.
    #[serde(default)]
    answer: Option<FolderKind>,
}

/// Handle `POST /api/fs/folder`: what a folder is, after storing the user's
/// answer when the request carries one. Restricted to loopback.
pub(crate) async fn post_fs_folder(
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    bank: Option<Extension<Arc<TugbankClient>>>,
    axum::Json(request): axum::Json<FolderRequest>,
) -> Response {
    if !addr.ip().is_loopback() {
        warn!("post_fs_folder: rejected non-loopback connection from {addr}");
        return refusal(fs_error(StatusCode::FORBIDDEN, "denied"));
    }
    let bank = bank.map(|Extension(bank)| bank);
    let path = match guard_absolute_path(&request.path) {
        Ok(path) => path,
        Err(refused) => return refusal(refused),
    };
    if let Some(kind) = request.answer {
        let stored = match bank.as_deref() {
            Some(bank) => store_answer(bank, &path, kind),
            None => Err("no settings store".to_owned()),
        };
        if let Err(err) = stored {
            warn!(error = %err, "could not store the answer for a folder");
            return refusal(fs_error(StatusCode::INTERNAL_SERVER_ERROR, "not_stored"));
        }
    }
    let folder = folder_at(path, bank).await;
    (StatusCode::OK, axum::Json(json!(folder))).into_response()
}

fn refusal((status, body): (StatusCode, Value)) -> Response {
    (status, axum::Json(body)).into_response()
}

// ── Unit tests ───────────────────────────────────────────────────────────────

#[cfg(test)]
mod tests {
    use super::*;

    struct Scratch {
        _dir: tempfile::TempDir,
        root: PathBuf,
    }

    impl Scratch {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let root = tugcore::pathform::resolve_to_claude_form(dir.path());
            Self { _dir: dir, root }
        }

        fn dir(&self, name: &str) -> PathBuf {
            let path = self.root.join(name);
            std::fs::create_dir_all(&path).unwrap();
            path
        }

        fn repo(&self, name: &str) -> PathBuf {
            self.dir(&format!("{name}/.git"));
            self.root.join(name)
        }

        fn bank(&self) -> TugbankClient {
            TugbankClient::open(self.dir(".bank").join("bank.db")).unwrap()
        }
    }

    /// The folder as the disk and `answer` settle it.
    fn read(folder: &Path, answer: Option<FolderKind>) -> Folder {
        settle(folder.to_path_buf(), look(folder, None, BOUNDS), answer)
    }

    fn names(folder: &Folder) -> Vec<&str> {
        let repositories = folder.repositories.iter();
        repositories.map(|found| found.name.as_str()).collect()
    }

    #[test]
    fn a_repository_and_a_folder_inside_one_are_one_project() {
        let scratch = Scratch::new();
        let repo = scratch.repo("tug");
        let inside = scratch.dir("tug/src/lib");
        for folder in [&repo, &inside] {
            let read = read(folder, None);
            assert_eq!(read.kind, Some(FolderKind::Project));
            assert_eq!(read.source, Some(FolderSource::Disk));
            assert!(read.repositories.is_empty());
        }
    }

    #[test]
    fn a_repository_holding_repositories_is_still_one_project() {
        let scratch = Scratch::new();
        let repo = scratch.repo("tug");
        scratch.repo("tug/vendored");
        assert_eq!(read(&repo, None).kind, Some(FolderKind::Project));
    }

    #[test]
    fn a_worktrees_git_file_counts_as_a_repository() {
        let scratch = Scratch::new();
        let worktree = scratch.dir("code/feature");
        std::fs::write(worktree.join(".git"), "gitdir: /elsewhere").unwrap();
        assert_eq!(read(&worktree, None).kind, Some(FolderKind::Project));

        let holder = read(&scratch.root.join("code"), None);
        assert_eq!(holder.kind, Some(FolderKind::Projects));
        assert_eq!(names(&holder), ["feature"]);
    }

    #[test]
    fn a_folder_holding_repositories_lists_them_by_name() {
        let scratch = Scratch::new();
        for name in ["code/zed", "code/Atlas", "code/mast"] {
            scratch.repo(name);
        }
        scratch.dir("code/notes");
        std::fs::write(scratch.root.join("code/todo.txt"), "x").unwrap();

        let folder = read(&scratch.root.join("code"), None);
        assert_eq!(folder.kind, Some(FolderKind::Projects));
        assert_eq!(folder.source, Some(FolderSource::Disk));
        assert_eq!(names(&folder), ["Atlas", "mast", "zed"]);
        assert_eq!(folder.repositories[1].path, scratch.root.join("code/mast"));
        assert!(!folder.partial);
    }

    #[test]
    fn the_look_goes_one_level_deep_and_passes_over_dot_folders() {
        let scratch = Scratch::new();
        scratch.repo("code/group/deep");
        scratch.repo("code/.oh-my-zsh");
        assert_eq!(read(&scratch.root.join("code"), None).kind, None);
    }

    #[test]
    fn two_names_for_one_repository_are_listed_once() {
        let scratch = Scratch::new();
        let repo = scratch.repo("elsewhere/tug");
        let code = scratch.dir("code");
        std::os::unix::fs::symlink(&repo, code.join("one")).unwrap();
        std::os::unix::fs::symlink(&repo, code.join("two")).unwrap();

        let folder = read(&code, None);
        assert_eq!(folder.repositories.len(), 1);
        assert_eq!(folder.repositories[0].path, repo);
    }

    #[test]
    fn empty_plain_absent_and_file_are_unknown() {
        let scratch = Scratch::new();
        let empty = scratch.dir("empty");
        let plain = scratch.dir("plain");
        let file = plain.join("notes.txt");
        std::fs::write(&file, "x").unwrap();
        for folder in [empty, plain, scratch.root.join("absent"), file] {
            let read = read(&folder, None);
            assert_eq!((read.kind, read.source), (None, None), "{folder:?}");
            assert!(!read.partial);
        }
    }

    #[test]
    fn the_home_directorys_guarded_folders_are_not_looked_into() {
        let scratch = Scratch::new();
        scratch.repo("Documents");
        let root = &scratch.root;
        assert!(look(root, Some(root), BOUNDS).repositories.is_empty());
        // Only the home directory has them; elsewhere the name means nothing.
        assert_eq!(look(root, None, BOUNDS).repositories.len(), 1);
    }

    #[test]
    fn a_look_over_its_bound_stops_and_says_so() {
        let scratch = Scratch::new();
        for name in ["code/a", "code/b", "code/c"] {
            scratch.repo(name);
        }
        let code = scratch.root.join("code");

        let two = Bounds {
            entries: 2,
            ..BOUNDS
        };
        let some = look(&code, None, two);
        assert_eq!(some.repositories.len(), 2);
        assert!(some.partial);

        let no_time = Bounds {
            time: Duration::ZERO,
            ..BOUNDS
        };
        let none = look(&code, None, no_time);
        assert!(none.repositories.is_empty());
        assert!(none.partial);
    }

    #[test]
    fn the_users_answer_is_used_only_while_the_look_finds_nothing() {
        let scratch = Scratch::new();
        let code = scratch.dir("code");
        let answered = read(&code, Some(FolderKind::Projects));
        assert_eq!(answered.kind, Some(FolderKind::Projects));
        assert_eq!(answered.source, Some(FolderSource::User));

        // The disk outranks an answer that says otherwise, both ways.
        scratch.repo("code/tug");
        let holder = read(&code, Some(FolderKind::Project));
        assert_eq!(holder.kind, Some(FolderKind::Projects));
        assert_eq!(holder.source, Some(FolderSource::Disk));
        let repo = read(&code.join("tug"), Some(FolderKind::Projects));
        assert_eq!(repo.kind, Some(FolderKind::Project));
    }

    #[test]
    fn an_answer_belongs_to_the_folder_it_was_given_for() {
        let scratch = Scratch::new();
        let bank = scratch.bank();
        let code = scratch.dir("code");
        let other = scratch.dir("other");
        assert_eq!(stored_answer(&bank, &code), None);

        store_answer(&bank, &code, FolderKind::Projects).unwrap();
        assert_eq!(stored_answer(&bank, &code), Some(FolderKind::Projects));
        assert_eq!(stored_answer(&bank, &other), None);
        assert_eq!(stored_answer(&bank, &scratch.root), None);

        store_answer(&bank, &code, FolderKind::Project).unwrap();
        assert_eq!(stored_answer(&bank, &code), Some(FolderKind::Project));
    }

    #[tokio::test]
    async fn the_endpoint_stores_an_answer_and_replies_with_it() {
        let scratch = Scratch::new();
        let bank = Arc::new(scratch.bank());
        let code = scratch.dir("code");
        // Asked through another spelling, answered for the canonical one.
        let link = scratch.root.join("link");
        std::os::unix::fs::symlink(&code, &link).unwrap();

        let ask = |path: &Path, answer| {
            let path = path.to_string_lossy().into_owned();
            let loopback = ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 1)));
            let request = axum::Json(FolderRequest { path, answer });
            post_fs_folder(loopback, Some(Extension(bank.clone())), request)
        };
        let body = |response: Response| async {
            let bytes = axum::body::to_bytes(response.into_body(), usize::MAX).await;
            serde_json::from_slice::<Value>(&bytes.unwrap()).unwrap()
        };

        let unknown = body(ask(&code, None).await).await;
        assert_eq!(unknown["kind"], Value::Null);
        ask(&link, Some(FolderKind::Projects)).await;
        let answered = body(ask(&code, None).await).await;
        assert_eq!(
            answered,
            json!({
                "path": code,
                "kind": "projects",
                "source": "user",
                "repositories": [],
                "partial": false,
            })
        );

        let refused = ask(Path::new("relative"), None).await;
        assert_eq!(refused.status(), StatusCode::BAD_REQUEST);
    }
}
