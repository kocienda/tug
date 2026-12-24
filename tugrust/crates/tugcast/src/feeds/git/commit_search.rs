//! Finding a commit that is not in the session's own repository.
//!
//! A transcript often names a commit of another project on the same machine.
//! [`CommitSearch::find`] looks for it, after the session's own repository has
//! answered that it holds no such commit, in two levels: first the projects
//! the session's line of work has edited (`file_events` in `changes.db`), then
//! every other project in the machine's session index. It stops at the first
//! level that knows the hash.
//!
//! **A level answers only when it finds exactly one commit**, because a wrong
//! label is worse than none. Worktrees of one repository are folded by its git
//! common directory and clones by the full sha, so neither counts twice. Two
//! different commits, in one repository or in two, end the search with no
//! answer rather than sending it on to the next level.
//!
//! **A miss is the ordinary answer**, since most hashes asked about are not
//! commits at all, so a miss is kept cheap: directories that are gone are never
//! asked, folding spawns nothing, the number of git processes running at once
//! is capped across every search, and answers are remembered. They are
//! remembered per session, because the first level depends on it.

use std::collections::{HashMap, HashSet};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use tokio::process::Command;
use tokio::sync::Semaphore;

use crate::path_resolver::CanonicalPath;

/// The most git processes every search together runs at once.
const MAX_GIT_PROCESSES: usize = 4;

/// How long an answer is believed. A hit expires as a miss does: that a commit
/// is the only match, and that its repository is still there, are facts about
/// the machine and not about the commit.
const ANSWER_TTL: Duration = Duration::from_secs(60);

/// The most answers remembered; past it, the memory starts over.
const ANSWER_CAP: usize = 4096;

/// The shortest prefix git itself accepts, and the length of a SHA-256 name.
const SHA_LENGTHS: std::ops::RangeInclusive<usize> = 4..=64;

/// A commit found outside the session's own repository.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FoundCommit {
    /// The top of the checkout it was found in, in the canonical spelling:
    /// the repository's main checkout, never one of its linked worktrees.
    pub root: PathBuf,
    /// The commit's full sha.
    pub sha: String,
}

/// Who asked and what for: the session's project, the session, and the hash.
type Question = (PathBuf, Option<String>, String);

/// The search, with the ledgers it reads and the answers it remembers.
pub struct CommitSearch {
    changes_db: PathBuf,
    session_index_db: PathBuf,
    git_processes: Semaphore,
    answers: Mutex<HashMap<Question, (Instant, Option<FoundCommit>)>>,
}

impl CommitSearch {
    pub fn new(changes_db: PathBuf, session_index_db: PathBuf) -> Self {
        Self {
            changes_db,
            session_index_db,
            git_processes: Semaphore::new(MAX_GIT_PROCESSES),
            answers: Mutex::new(HashMap::new()),
        }
    }

    /// The one commit `sha` names outside the repository at `home`, or `None`
    /// when there is none, when there is more than one, or when `home` itself
    /// knows the hash. A question with no `session` skips the first level.
    pub async fn find(&self, home: &Path, session: Option<&str>, sha: &str) -> Option<FoundCommit> {
        if !SHA_LENGTHS.contains(&sha.len()) || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        let sha = sha.to_ascii_lowercase();
        let question = (home.to_path_buf(), session.map(str::to_owned), sha);
        if let Some((at, answer)) = self.answers.lock().get(&question) {
            if at.elapsed() < ANSWER_TTL {
                return answer.clone();
            }
        }
        let answer = self.search(home, session, &question.2).await;
        let mut answers = self.answers.lock();
        if answers.len() >= ANSWER_CAP {
            answers.clear();
        }
        answers.insert(question, (Instant::now(), answer.clone()));
        answer
    }

    async fn search(&self, home: &Path, session: Option<&str>, sha: &str) -> Option<FoundCommit> {
        let places = {
            let home = home.to_path_buf();
            let session = session.map(str::to_owned);
            let changes_db = self.changes_db.clone();
            let session_index_db = self.session_index_db.clone();
            tokio::task::spawn_blocking(move || {
                Places::read(&home, session.as_deref(), &changes_db, &session_index_db)
            })
            .await
            .ok()??
        };
        // The home repository is asked again, though its caller has just read a
        // miss there: a prefix it holds two commits for also reads as a miss,
        // and those two are the likelier meaning of the hash.
        if let Some(home) = &places.home {
            if self.ask(home, sha).await != Held::Nothing {
                return None;
            }
        }
        for level in [&places.edited, &places.known] {
            match self.ask_level(level, sha).await {
                Level::Nothing => continue,
                Level::One(found) => return Some(found),
                Level::Several => return None,
            }
        }
        None
    }

    /// Ask every repository of one level, and weigh what they hold together.
    async fn ask_level(&self, repos: &[Repo], sha: &str) -> Level {
        let held = futures::future::join_all(repos.iter().map(|repo| self.ask(repo, sha))).await;
        let mut found: Option<FoundCommit> = None;
        for (repo, held) in repos.iter().zip(held) {
            match held {
                Held::Nothing => {}
                Held::Several => return Level::Several,
                Held::One(full) => match &found {
                    Some(earlier) if earlier.sha != full => return Level::Several,
                    // A clone of the repository already answering.
                    Some(_) => {}
                    None => {
                        found = Some(FoundCommit {
                            root: repo.root.clone(),
                            sha: full,
                        });
                    }
                },
            }
        }
        found.map_or(Level::Nothing, Level::One)
    }

    /// What one repository holds under `sha`, in one `git rev-parse`.
    ///
    /// `^{commit}` tells git which kind of object is wanted, so a prefix shared
    /// with a blob or a tree is not ambiguous. The answer must begin with what
    /// was asked, because `rev-parse` reads a ref of that name first. The
    /// locale is pinned because an ambiguous prefix is told from an unknown one
    /// only by git's words, and lazy fetching is off because a hash nobody has
    /// must not send a partial clone to the network.
    async fn ask(&self, repo: &Repo, sha: &str) -> Held {
        let Ok(_permit) = self.git_processes.acquire().await else {
            return Held::Nothing;
        };
        let output = Command::from(tugcore::git_command())
            .env("LC_ALL", "C")
            .env("GIT_NO_LAZY_FETCH", "1")
            .arg("-C")
            .arg(&repo.root)
            .args(["rev-parse", "--verify", &format!("{sha}^{{commit}}")])
            .stdin(Stdio::null())
            .kill_on_drop(true)
            .output()
            .await;
        let Ok(output) = output else {
            return Held::Nothing;
        };
        if output.status.success() {
            let full = String::from_utf8_lossy(&output.stdout).trim().to_owned();
            return if full.starts_with(sha) {
                Held::One(full)
            } else {
                Held::Nothing
            };
        }
        if String::from_utf8_lossy(&output.stderr).contains("is ambiguous") {
            Held::Several
        } else {
            Held::Nothing
        }
    }
}

/// What one repository holds under a hash.
#[derive(Debug, PartialEq, Eq)]
enum Held {
    Nothing,
    One(String),
    Several,
}

/// What one level's repositories hold between them.
enum Level {
    Nothing,
    One(FoundCommit),
    Several,
}

/// One repository on this machine, however many project directories lead to it.
#[derive(Debug)]
struct Repo {
    /// `(device, inode)` of the git common directory: one value for every
    /// worktree of the repository and every spelling of its path.
    identity: (u64, u64),
    root: PathBuf,
}

/// Where to look, in order. No repository is in it twice.
struct Places {
    home: Option<Repo>,
    /// The repositories the session's line of work has edited.
    edited: Vec<Repo>,
    /// Every other repository the machine's sessions have been opened on.
    known: Vec<Repo>,
}

impl Places {
    /// Read both ledgers and fold what they name. `None` on a machine with no
    /// usable git, where running Apple's shim would raise a system dialog.
    /// Blocking.
    fn read(
        home: &Path,
        session: Option<&str>,
        changes_db: &Path,
        session_index_db: &Path,
    ) -> Option<Self> {
        if !tugcore::host_tools::cached_probe().is_usable() {
            return None;
        }
        let edited = session.map_or_else(Vec::new, |session| {
            let segments = tugcore::session_index::line_segments(session_index_db, session);
            tugchanges_core::edited_project_dirs(changes_db, &segments)
        });
        let known = tugcore::session_index::project_dirs(session_index_db);

        let home = Repo::holding(home);
        let mut seen: HashSet<(u64, u64)> = home.iter().map(|repo| repo.identity).collect();
        let mut fold = |dirs: Vec<String>| -> Vec<Repo> {
            dirs.iter()
                .filter_map(|dir| Repo::holding(Path::new(dir)))
                .filter(|repo| seen.insert(repo.identity))
                .collect()
        };
        let edited = fold(edited);
        let known = fold(known);
        Some(Self {
            home,
            edited,
            known,
        })
    }
}

impl Repo {
    /// The repository `dir` is in, read from the `.git` above it without
    /// running git. `None` when `dir` is gone or is in no repository.
    fn holding(dir: &Path) -> Option<Self> {
        if !dir.is_dir() {
            return None;
        }
        let (top, dot_git) = dir.ancestors().find_map(|top| {
            let dot_git = top.join(".git");
            dot_git.exists().then_some((top, dot_git))
        })?;
        let common = common_dir(top, &dot_git)?;
        let meta = std::fs::metadata(&common).ok()?;
        // A linked worktree answers with the main checkout, which outlives it
        // and carries the project's name.
        let root = match common.parent() {
            Some(main) if common.file_name().is_some_and(|name| name == ".git") => main,
            _ => top,
        };
        Some(Self {
            identity: (meta.dev(), meta.ino()),
            root: CanonicalPath::from_raw(root).as_path().to_path_buf(),
        })
    }
}

/// The git common directory behind `top/.git`: the directory itself, or, for a
/// linked worktree or a submodule, where the `gitdir:` file leads.
fn common_dir(top: &Path, dot_git: &Path) -> Option<PathBuf> {
    if dot_git.is_dir() {
        return Some(dot_git.to_path_buf());
    }
    let pointer = std::fs::read_to_string(dot_git).ok()?;
    let git_dir = top.join(pointer.strip_prefix("gitdir:")?.trim());
    match std::fs::read_to_string(git_dir.join("commondir")) {
        Ok(common) => git_dir.join(common.trim()).canonicalize().ok(),
        Err(_) => Some(git_dir),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::TempDir;
    use tugcore::session_index::{IndexEntry, SessionIndex};
    use tugcore::test_fixtures::git::{GitFixture, command, git};

    /// A machine: scratch repositories, and the two ledgers that know of them.
    struct Machine {
        temp: TempDir,
        index: SessionIndex,
        search: CommitSearch,
    }

    const SESSION: &str = "aaaa1111-0000-4000-8000-000000000001";

    impl Machine {
        fn new() -> Self {
            let temp = TempDir::new().unwrap();
            let ledgers = tugcore::test_fixtures::ledgers(temp.path());
            let index_db = temp.path().join("session_index.db");
            let machine = Self {
                index: SessionIndex::open(&index_db).unwrap(),
                search: CommitSearch::new(ledgers.changes_db(), index_db),
                temp,
            };
            let home = machine.repo("home");
            machine.opened(SESSION, "line-1", &home);
            machine
        }

        fn at(&self, name: &str) -> PathBuf {
            self.temp.path().join(name)
        }

        /// A repository with one commit whose message is its own name.
        fn repo(&self, name: &str) -> PathBuf {
            let dir = self.at(name);
            std::fs::create_dir(&dir).unwrap();
            GitFixture::init(&dir);
            git(&dir, &["commit", "--allow-empty", "-m", name]);
            dir
        }

        /// Record a session opened on `dir`.
        fn opened(&self, session: &str, line: &str, dir: &Path) {
            self.index
                .upsert(&IndexEntry {
                    session_id: session.into(),
                    line_id: line.into(),
                    callsign: None,
                    project_dir: dir.to_string_lossy().into_owned(),
                    project_leaf: String::new(),
                    instance: String::new(),
                    title: None,
                    created_at_ms: 1,
                    updated_at_ms: 1,
                    engine: "claude".into(),
                })
                .unwrap();
        }

        /// Record that `session` edited a file of the project at `dir`.
        fn edited(&self, session: &str, dir: &Path) {
            let dir = dir.to_string_lossy();
            tugcore::test_fixtures::Ledgers::at(self.temp.path())
                .changes()
                .execute(
                    "INSERT INTO file_events
                        (tug_session_id, tool_use_id, file_path, tool_name, op, origin, project_dir, at)
                     VALUES (?1, ?2, 'a.rs', 'Write', 'edit', 'exact', ?2, 1)",
                    rusqlite::params![session, dir],
                )
                .unwrap();
        }

        async fn find(&self, session: Option<&str>, sha: &str) -> Option<FoundCommit> {
            self.search.find(&self.at("home"), session, sha).await
        }
    }

    fn head(dir: &Path) -> String {
        git(dir, &["rev-parse", "HEAD"]).trim().to_owned()
    }

    fn found(dir: &Path, sha: &str) -> Option<FoundCommit> {
        Some(FoundCommit {
            root: CanonicalPath::from_raw(dir).as_path().to_path_buf(),
            sha: sha.to_owned(),
        })
    }

    /// Add `count` empty commits to `dir`, in one process, and return them all.
    /// The dates are fixed and the messages are `label`'s, so the shas are the
    /// same on every run and a collision among them is not a matter of luck.
    fn many_commits(dir: &Path, label: &str, count: usize) -> Vec<String> {
        let mut stream = String::new();
        for n in 0..count {
            let message = format!("{label} {n}");
            stream += &format!(
                "commit refs/heads/many\ncommitter T <t@example.com> {} +0000\ndata {}\n{message}\n",
                1_700_000_000 + n,
                message.len(),
            );
        }
        let mut import = command()
            .arg("-C")
            .arg(dir)
            .args(["fast-import", "--quiet"])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        import
            .stdin
            .take()
            .unwrap()
            .write_all(stream.as_bytes())
            .unwrap();
        assert!(import.wait().unwrap().success());
        git(dir, &["rev-list", "many"])
            .lines()
            .map(str::to_owned)
            .collect()
    }

    /// The first four characters two of `shas` share, and nothing else of them.
    fn shared_prefix(ours: &[String], theirs: &[String]) -> String {
        ours.iter()
            .find(|a| theirs.iter().any(|b| *a != b && a[..4] == b[..4]))
            .expect("two commits sharing a four-character prefix")[..4]
            .to_owned()
    }

    #[tokio::test]
    async fn a_commit_of_a_project_the_session_edited_is_found_by_its_prefix() {
        let machine = Machine::new();
        let other = machine.repo("other");
        machine.edited(SESSION, &other);
        let sha = head(&other);
        assert_eq!(
            machine.find(Some(SESSION), &sha[..8]).await,
            found(&other, &sha)
        );
    }

    /// The first level is the line's, not the one segment's: a session that has
    /// rotated its id keeps the projects it edited before.
    #[tokio::test]
    async fn an_earlier_segment_of_the_line_counts_as_the_session() {
        let machine = Machine::new();
        let other = machine.repo("other");
        let earlier = "bbbb2222-0000-4000-8000-000000000002";
        machine.opened(earlier, "line-1", &machine.at("home"));
        machine.edited(earlier, &other);
        let sha = head(&other);
        assert_eq!(machine.find(Some(SESSION), &sha).await, found(&other, &sha));
    }

    #[tokio::test]
    async fn a_commit_of_any_project_the_machine_knows_is_found() {
        let machine = Machine::new();
        let other = machine.repo("other");
        machine.opened("cccc3333", "line-2", &other);
        let sha = head(&other);
        assert_eq!(
            machine.find(Some(SESSION), &sha[..8]).await,
            found(&other, &sha)
        );
        assert_eq!(
            machine.find(None, &sha[..8]).await,
            found(&other, &sha),
            "a question with no session still reads the machine's projects"
        );
        assert_eq!(machine.find(Some(SESSION), "580990c5").await, None);
    }

    /// The edited projects answer first, so a match there is not weighed
    /// against another project's commit; without a session both are one level.
    #[tokio::test]
    async fn an_edited_project_is_asked_before_the_rest_of_the_machine() {
        let machine = Machine::new();
        let edited = machine.repo("edited");
        let known = machine.repo("known");
        let ours = many_commits(&edited, "edited", 700);
        let theirs = many_commits(&known, "known", 700);
        machine.edited(SESSION, &edited);
        machine.opened("cccc3333", "line-2", &edited);
        machine.opened("dddd4444", "line-3", &known);
        let once = |shas: &[String], p: &str| shas.iter().filter(|s| s.starts_with(p)).count() == 1;
        let sha = ours
            .iter()
            .find(|sha| once(&ours, &sha[..4]) && once(&theirs, &sha[..4]))
            .expect("a prefix each project holds one commit for");

        assert_eq!(
            machine.find(Some(SESSION), &sha[..4]).await,
            found(&edited, sha)
        );
        assert_eq!(
            machine.find(None, &sha[..4]).await,
            None,
            "two different commits at one level name neither"
        );
    }

    /// Two commits in one edited project end the search there, though the
    /// machine holds exactly one more under the same prefix.
    #[tokio::test]
    async fn two_commits_at_one_level_are_not_settled_by_the_next() {
        let machine = Machine::new();
        let edited = machine.repo("edited");
        let ours = many_commits(&edited, "edited", 700);
        machine.edited(SESSION, &edited);
        let prefix = shared_prefix(&ours, &ours);
        assert_eq!(machine.find(Some(SESSION), &prefix).await, None);

        let clone = machine.at("known");
        let one = ours.iter().find(|sha| sha.starts_with(&prefix)).unwrap();
        std::fs::create_dir(&clone).unwrap();
        GitFixture::init(&clone);
        git(&clone, &["commit", "--allow-empty", "-m", "known"]);
        git(
            &clone,
            &[
                "fetch",
                "--depth=1",
                &format!("file://{}", edited.display()),
                one,
            ],
        );
        machine.opened("cccc3333", "line-2", &clone);
        let other = "eeee5555-0000-4000-8000-000000000005";
        machine.opened(other, "line-4", &machine.at("home"));
        assert_eq!(
            machine.find(Some(other), &prefix).await,
            found(&clone, one),
            "a session that did not edit the first project has one match"
        );
        machine.edited(other, &edited);
        let again = CommitSearch::new(
            machine.search.changes_db.clone(),
            machine.search.session_index_db.clone(),
        );
        assert_eq!(
            again.find(&machine.at("home"), Some(other), &prefix).await,
            None
        );
    }

    #[tokio::test]
    async fn a_worktree_and_a_clone_are_one_match() {
        let machine = Machine::new();
        let other = machine.repo("other");
        let worktree = machine.at("other-worktree");
        let clone = machine.at("other-clone");
        git(
            &other,
            &["worktree", "add", "-b", "side", worktree.to_str().unwrap()],
        );
        git(
            machine.temp.path(),
            &["clone", other.to_str().unwrap(), clone.to_str().unwrap()],
        );
        let sha = head(&other);

        // The worktree alone answers with the checkout it belongs to.
        machine.opened("cccc3333", "line-2", &worktree);
        assert_eq!(machine.find(None, &sha[..8]).await, found(&other, &sha));

        machine.opened("dddd4444", "line-3", &other);
        machine.opened("eeee5555", "line-4", &clone);
        let places = Places::read(
            &machine.at("home"),
            None,
            &machine.search.changes_db,
            &machine.search.session_index_db,
        )
        .unwrap();
        assert_eq!(
            places.known.len(),
            2,
            "the worktree folds, the clone does not"
        );
        let hit = machine.find(Some(SESSION), &sha[..8]).await.unwrap();
        assert_eq!(hit.sha, sha, "one commit in two clones is one match");
    }

    #[tokio::test]
    async fn a_project_that_is_gone_is_skipped() {
        let machine = Machine::new();
        let gone = machine.repo("gone");
        let other = machine.repo("other");
        let plain = machine.at("plain");
        std::fs::create_dir(&plain).unwrap();
        for (n, dir) in [&gone, &plain, &other].into_iter().enumerate() {
            machine.opened(&format!("cccc333{n}"), "line-2", dir);
            machine.edited(SESSION, dir);
        }
        let lost = head(&gone);
        std::fs::remove_dir_all(&gone).unwrap();
        let sha = head(&other);
        assert_eq!(machine.find(Some(SESSION), &sha).await, found(&other, &sha));
        assert_eq!(machine.find(Some(SESSION), &lost).await, None);
    }

    /// A hash the session's own repository knows is never given to another,
    /// even when it knows two commits by it and so cannot say which.
    #[tokio::test]
    async fn a_hash_the_home_repository_knows_is_not_looked_for_elsewhere() {
        let machine = Machine::new();
        let home = machine.at("home");
        let ours = many_commits(&home, "home", 700);
        let clone = machine.at("clone");
        git(
            machine.temp.path(),
            &["clone", home.to_str().unwrap(), clone.to_str().unwrap()],
        );
        machine.edited(SESSION, &clone);
        assert_eq!(machine.find(Some(SESSION), &head(&home)).await, None);
        let prefix = shared_prefix(&ours, &ours);
        assert_eq!(machine.find(Some(SESSION), &prefix).await, None);
    }

    /// An answer is remembered for the session that asked, and for no other.
    #[tokio::test]
    async fn an_answer_is_remembered_for_its_session() {
        let machine = Machine::new();
        let other = machine.repo("other");
        let sha = head(&other);
        assert_eq!(machine.find(Some(SESSION), &sha).await, None);
        machine.edited(SESSION, &other);
        assert_eq!(
            machine.find(Some(SESSION), &sha.to_ascii_uppercase()).await,
            None,
            "the miss is believed for a while"
        );
        let later = "ffff6666-0000-4000-8000-000000000006";
        machine.edited(later, &other);
        assert_eq!(machine.find(Some(later), &sha).await, found(&other, &sha));
    }

    #[tokio::test]
    async fn what_is_not_a_hash_is_never_handed_to_git() {
        let machine = Machine::new();
        let other = machine.repo("other");
        machine.edited(SESSION, &other);
        for word in ["", "abc", "main", "--all", "HEAD", "dead beef"] {
            assert_eq!(machine.find(Some(SESSION), word).await, None, "{word:?}");
        }
        // A branch spelled like a hash is a name, not the commit it points at.
        git(&other, &["branch", "cafe"]);
        if !head(&other).starts_with("cafe") {
            assert_eq!(machine.find(Some(SESSION), "cafe").await, None);
        }
    }
}
