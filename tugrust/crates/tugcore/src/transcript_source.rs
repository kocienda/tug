//! Where a session's history is, and which histories a project holds — the
//! one door every reader goes through, told the engine that wrote it.
//!
//! A session segment's history is a file in the transcript contract
//! (`tuglaws/transcript-contract.md`). Claude Code writes it as
//! `<session id>.jsonl` in the project's directory under its home
//! (`projects/<encoded cwd>/`), and until there was a door that sentence was
//! spelled out wherever a reader needed the file. Every such spelling is now a
//! call here, and `no_history_paths_outside_the_door` below fails the build on
//! one written anywhere else, so a second engine changes this module and
//! nothing that reads through it.
//!
//! Two questions, both answered per engine:
//!
//! - [`history_path`]: where one segment's history is. The file may not
//!   exist; the caller asks.
//! - [`project_histories`]: which histories a project holds — every file in
//!   the project's history directory that names a session.
//!
//! [`history_dir`] and [`history_in`] are the two halves of the first, for a
//! caller that holds the directory already (a listing, the trash, a walker
//! over Claude's whole tree), and [`history_file_name`] is the file's name for
//! a walker that has no directory yet.

use std::path::{Path, PathBuf};

use crate::claude_home::ClaudeHome;
use crate::engine::Engine;
use crate::pathform::resolve_to_claude_form;

/// The directory an engine keeps a project's histories in, and the spelling
/// of the project directory that directory is named after.
///
/// Claude's arm resolves the path to the Claude form first
/// ([`resolve_to_claude_form`]): Claude names its directory after the
/// canonical cwd `getcwd` reports, so a path typed through a symlink alias
/// encodes to a directory that does not exist. The canonical string is
/// returned beside the directory so a caller never re-derives it.
pub fn history_dir(engine: Engine, home: &ClaudeHome, project_dir: &str) -> (PathBuf, String) {
    match engine {
        Engine::Claude => {
            let canonical = resolve_to_claude_form(Path::new(project_dir))
                .to_str()
                .map(|s| s.to_owned())
                .unwrap_or_else(|| project_dir.to_owned());
            (home.project_dir(&canonical), canonical)
        }
    }
}

/// The name of a segment's history file. What a walker that searches every
/// project's directory for one session looks for.
pub fn history_file_name(engine: Engine, session_id: &str) -> String {
    match engine {
        Engine::Claude => format!("{session_id}.jsonl"),
    }
}

/// A segment's history inside `dir`, a directory [`history_dir`] named (or a
/// trash directory beside it, which keeps the same file names).
pub fn history_in(engine: Engine, dir: &Path, session_id: &str) -> PathBuf {
    dir.join(history_file_name(engine, session_id))
}

/// Where the engine writes the history of segment `session_id` for a session
/// recorded under `project_dir`. The file may not exist; the caller asks.
pub fn history_path(
    engine: Engine,
    home: &ClaudeHome,
    project_dir: &str,
    session_id: &str,
) -> PathBuf {
    let (dir, _) = history_dir(engine, home, project_dir);
    history_in(engine, &dir, session_id)
}

/// The session a file in a history directory belongs to, or `None` when the
/// file is not a history.
///
/// Claude's arm takes a regular `*.jsonl` file whose stem is a lowercase
/// uuid: Claude writes nothing else under that name, and the directory holds
/// other files (`memory/`, the trash, notes a user left there).
pub fn history_session_id(engine: Engine, path: &Path) -> Option<&str> {
    match engine {
        Engine::Claude => {
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                return None;
            }
            let stem = path.file_stem().and_then(|s| s.to_str())?;
            is_lowercase_uuid(stem).then_some(stem)
        }
    }
}

/// One history a project holds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct History {
    pub session_id: String,
    pub path: PathBuf,
}

/// Which histories a project holds, as [`project_histories`] answers.
#[derive(Debug)]
pub struct ProjectHistories {
    /// The directory that was listed.
    pub dir: PathBuf,
    /// The canonical spelling of the project directory ([`history_dir`]).
    pub project_dir: String,
    /// Every history in the directory, in the order the directory lists
    /// them; the error when the directory could not be read. A directory
    /// that does not exist is an error of kind `NotFound`, which a caller
    /// reads as a project with no histories.
    pub histories: std::io::Result<Vec<History>>,
}

/// Which histories a project holds: every regular file in its history
/// directory that [`history_session_id`] takes.
pub fn project_histories(engine: Engine, home: &ClaudeHome, project_dir: &str) -> ProjectHistories {
    let (dir, canonical) = history_dir(engine, home, project_dir);
    let histories = std::fs::read_dir(&dir).map(|entries| {
        entries
            .flatten()
            .filter(|entry| entry.file_type().map(|ft| ft.is_file()).unwrap_or(false))
            .filter_map(|entry| {
                let path = entry.path();
                let session_id = history_session_id(engine, &path)?.to_owned();
                Some(History { session_id, path })
            })
            .collect()
    });
    ProjectHistories {
        dir,
        project_dir: canonical,
        histories,
    }
}

/// A canonical lowercase uuid, `8-4-4-4-12` hex digits.
fn is_lowercase_uuid(stem: &str) -> bool {
    let bytes = stem.as_bytes();
    if bytes.len() != 36 {
        return false;
    }
    bytes.iter().enumerate().all(|(i, b)| match i {
        8 | 13 | 18 | 23 => *b == b'-',
        _ => b.is_ascii_hexdigit() && !b.is_ascii_uppercase(),
    })
}

/// Whether a line of source builds a history file's name by hand: a format
/// string that ends a placeholder in `.jsonl`, or an extension set to it.
/// What [`no_history_paths_outside_the_door`] looks for.
#[cfg(test)]
fn builds_history_path(code: &str) -> bool {
    code.contains("}.jsonl\"") || code.contains("with_extension(\"jsonl\")")
}

#[cfg(test)]
mod tests {
    use super::*;

    const FRESH: &str = "11111111-2222-4333-8444-555555555555";
    const FORK: &str = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

    /// The answer the three path functions gave before the door, written out:
    /// the resolved project's encoded directory under `projects/`, and the id
    /// with `.jsonl` after it.
    fn old_answer(home: &ClaudeHome, project_dir: &str, session_id: &str) -> PathBuf {
        let canonical = resolve_to_claude_form(Path::new(project_dir));
        home.projects_dir()
            .join(crate::claude_home::encode_project_dir(
                &canonical.to_string_lossy(),
            ))
            .join(session_id.to_owned() + ".jsonl")
    }

    #[test]
    fn a_fresh_session_is_where_it_was() {
        let tmp = tempfile::tempdir().unwrap();
        let home = ClaudeHome::at(tmp.path().join("claude"));
        let project = tmp.path().join("work/app");
        std::fs::create_dir_all(&project).unwrap();
        let project = project.to_str().unwrap();
        assert_eq!(
            history_path(Engine::Claude, &home, project, FRESH),
            old_answer(&home, project, FRESH)
        );
    }

    #[test]
    fn a_forked_session_is_its_own_file_beside_its_parent() {
        let tmp = tempfile::tempdir().unwrap();
        let home = ClaudeHome::at(tmp.path().join("claude"));
        let project = tmp.path().join("work/app");
        std::fs::create_dir_all(&project).unwrap();
        let project = project.to_str().unwrap();
        let parent = history_path(Engine::Claude, &home, project, FRESH);
        let fork = history_path(Engine::Claude, &home, project, FORK);
        assert_eq!(fork, old_answer(&home, project, FORK));
        assert_eq!(fork.parent(), parent.parent());
        assert_ne!(fork, parent);
    }

    /// A relocated session's history is under the directory it moved to, and
    /// a symlinked spelling of that directory names the same file.
    #[test]
    fn a_relocated_session_is_under_its_new_project() {
        let tmp = tempfile::tempdir().unwrap();
        let home = ClaudeHome::at(tmp.path().join("claude"));
        let from = tmp.path().join("work/app");
        let to = tmp.path().join("work/other");
        std::fs::create_dir_all(&from).unwrap();
        std::fs::create_dir_all(&to).unwrap();
        let alias = tmp.path().join("alias");
        std::os::unix::fs::symlink(&to, &alias).unwrap();
        let moved = history_path(Engine::Claude, &home, to.to_str().unwrap(), FORK);
        assert_eq!(moved, old_answer(&home, to.to_str().unwrap(), FORK));
        assert_ne!(
            moved.parent(),
            history_path(Engine::Claude, &home, from.to_str().unwrap(), FRESH).parent()
        );
        assert_eq!(
            history_path(Engine::Claude, &home, alias.to_str().unwrap(), FORK),
            moved
        );
    }

    #[test]
    fn the_listing_keeps_what_it_kept() {
        let tmp = tempfile::tempdir().unwrap();
        let home = ClaudeHome::at(tmp.path().join("claude"));
        let project = tmp.path().join("work/app");
        std::fs::create_dir_all(&project).unwrap();
        let project = project.to_str().unwrap();
        let (dir, canonical) = history_dir(Engine::Claude, &home, project);
        std::fs::create_dir_all(dir.join("memory")).unwrap();
        std::fs::create_dir_all(dir.join(".tug-trash")).unwrap();
        std::fs::create_dir_all(dir.join(format!("{FORK}.jsonl"))).unwrap();
        for name in [
            format!("{FRESH}.jsonl"),
            "notes.jsonl".to_owned(),
            "UPPERCASE-2222-3333-4444-555555555555.jsonl".to_owned(),
            format!("{FRESH}.json"),
        ] {
            std::fs::write(dir.join(name), "{}\n").unwrap();
        }
        let listed = project_histories(Engine::Claude, &home, project);
        assert_eq!(listed.dir, dir);
        assert_eq!(listed.project_dir, canonical);
        assert_eq!(
            listed.histories.unwrap(),
            vec![History {
                session_id: FRESH.to_owned(),
                path: dir.join(format!("{FRESH}.jsonl")),
            }]
        );
    }

    #[test]
    fn a_project_with_no_directory_lists_not_found() {
        let tmp = tempfile::tempdir().unwrap();
        let home = ClaudeHome::at(tmp.path().join("claude"));
        let listed = project_histories(Engine::Claude, &home, "/nowhere/at/all");
        assert_eq!(
            listed.histories.unwrap_err().kind(),
            std::io::ErrorKind::NotFound
        );
    }

    #[test]
    fn the_guard_sees_a_planted_join() {
        assert!(builds_history_path(
            r#"let p = dir.join(format!("{session_id}.jsonl"));"#
        ));
        assert!(builds_history_path(
            r#"let p = dir.join(format!("{}.jsonl", id.0));"#
        ));
        assert!(builds_history_path(
            r#"dir.join(id).with_extension("jsonl")"#
        ));
        assert!(!builds_history_path(
            r#"pub const KILL_LOG_FILENAME: &str = "janitor-kills.jsonl";"#
        ));
        assert!(!builds_history_path(r#"name.push(".journal.jsonl");"#));
    }

    /// The enforcement half of the door: no production source outside this
    /// module builds a history file's name, so a join the door's routing
    /// missed fails here, and so does one added later.
    #[test]
    fn no_history_paths_outside_the_door() {
        let crates_root = crate::source_scan::crates_root();
        let me = crates_root.join("tugcore/src/transcript_source.rs");
        let mut offenders = Vec::new();
        for (path, production) in crate::source_scan::production_sources() {
            if path == me {
                continue;
            }
            for (n, line) in production.lines().enumerate() {
                let code = line.trim_start();
                if code.starts_with("//") {
                    continue;
                }
                if builds_history_path(code) {
                    offenders.push(format!("{}:{}: {}", path.display(), n + 1, line.trim()));
                }
            }
        }
        assert!(
            offenders.is_empty(),
            "a session history path built outside tugcore::transcript_source — \
             ask the door (history_path, history_in, history_file_name): {offenders:#?}"
        );
    }
}
