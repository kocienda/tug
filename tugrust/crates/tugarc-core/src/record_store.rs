//! What the record stores share: the cycle, brief, sketch, spike and
//! checklist stores each keep one directory per record under
//! `<project_state_dir>/<store>/`, named by an eight-hex-character id, and
//! find, list, mint and spell their records the same way. The spike and
//! checklist stores also read, change and write theirs through [`Stored`].

use serde::Serialize;
use serde::de::DeserializeOwned;
use std::fs;
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;
use tugtool_core::session::now_iso8601;

use crate::error::ArcError;
use crate::ops::main_repo_root;
use crate::record_lock::{LockMode, hold};
use crate::record_version::refuse_newer;

/// An id is eight lowercase hex characters, which also keeps it from naming
/// anything but a directory under its store.
pub(crate) fn valid_id(id: &str) -> bool {
    id.len() == 8 && id.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f'))
}

/// A fresh id for which `taken` is false: one no checkout's store under the
/// data root already holds.
pub(crate) fn mint_id(taken: impl Fn(&str) -> bool) -> String {
    loop {
        let id = format!("{:08x}", rand::random::<u32>());
        if !taken(&id) {
            return id;
        }
    }
}

/// The checkout `repo` belongs to, in the one spelling a record persists.
pub(crate) fn project_dir_of(repo: &Path) -> String {
    // [L29]: a persisted and compared path goes through the gateway, never a
    // bare `canonicalize`, whose firmlink-expanded `/System/Volumes/Data/…`
    // form matches no workspace key the deck holds.
    canonical_dir(&main_repo_root(repo))
}

/// `dir` in the gateway's spelling.
pub(crate) fn canonical_dir(dir: &Path) -> String {
    tugcore::pathform::resolve_to_claude_form(dir)
        .to_string_lossy()
        .into_owned()
}

/// Every record of `id` in store `store` under the data root, each with the
/// project state dir it was found in, read by `read` from its directory.
/// More than one is an ambiguity the caller reports.
pub(crate) fn find_in_projects<R>(
    paths: &Paths,
    store: &str,
    id: &str,
    read: impl Fn(&Path) -> Option<R>,
) -> Vec<(PathBuf, R)> {
    if !valid_id(id) {
        return Vec::new();
    }
    let projects = paths.base_data_dir.join("projects");
    let Ok(dirs) = fs::read_dir(&projects) else {
        return Vec::new();
    };
    let mut found: Vec<(PathBuf, R)> = dirs
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter_map(|state| {
            let record = read(&state.join(store).join(id))?;
            Some((state, record))
        })
        .collect();
    found.sort_by(|a, b| a.0.cmp(&b.0));
    found
}

/// Which project state dirs hold a directory for each id in one store, listed
/// once across the data root.
///
/// [`find_in_projects`] probes every project for the one id it is asked
/// about, two failed opens a project for a brief, and a reader asking about
/// hundreds of ids — one compose of a checkout's cycles — made that the
/// bulk of its time. A listing answers each id from the dirs that hold it,
/// and [`StoreIds::find`] answers exactly as [`find_in_projects`] does: a
/// record is only ever read from `<state>/<store>/<id>`, so a project
/// without that directory can hold none. Take one per read of many ids; it
/// is a snapshot, and a record made after it is found by the next.
#[derive(Debug, Clone, Default)]
pub struct StoreIds {
    store: &'static str,
    by_id: std::collections::HashMap<String, Vec<PathBuf>>,
}

impl StoreIds {
    pub(crate) fn list(paths: &Paths, store: &'static str) -> Self {
        let mut by_id: std::collections::HashMap<String, Vec<PathBuf>> =
            std::collections::HashMap::new();
        let projects = paths.base_data_dir.join("projects");
        if let Ok(dirs) = fs::read_dir(&projects) {
            for state in dirs.filter_map(|e| e.ok()).map(|e| e.path()) {
                let Ok(ids) = fs::read_dir(state.join(store)) else {
                    continue;
                };
                for id in ids.filter_map(|e| e.ok()) {
                    let id = id.file_name().to_string_lossy().into_owned();
                    if valid_id(&id) {
                        by_id.entry(id).or_default().push(state.clone());
                    }
                }
            }
        }
        StoreIds { store, by_id }
    }

    /// [`find_in_projects`] over the listing.
    pub(crate) fn find<R>(&self, id: &str, read: impl Fn(&Path) -> Option<R>) -> Vec<(PathBuf, R)> {
        if !valid_id(id) {
            return Vec::new();
        }
        let mut found: Vec<(PathBuf, R)> = self
            .by_id
            .get(id)
            .into_iter()
            .flatten()
            .filter_map(|state| {
                let record = read(&state.join(self.store).join(id))?;
                Some((state.clone(), record))
            })
            .collect();
        found.sort_by(|a, b| a.0.cmp(&b.0));
        found
    }
}

/// Every record under store root `root`, read by `read` from each directory
/// named by a valid id, in no order.
pub(crate) fn records_in<R>(root: &Path, read: impl Fn(&Path) -> Option<R>) -> Vec<R> {
    let Ok(dirs) = fs::read_dir(root) else {
        return Vec::new();
    };
    dirs.filter_map(|e| e.ok())
        .filter(|e| valid_id(&e.file_name().to_string_lossy()))
        .filter_map(|e| read(&e.path()))
        .collect()
}

/// Write through a dot-named sibling and rename it into place, so a reader
/// never sees half a file. `what` names the thing written, for the error.
pub(crate) fn write_atomically(path: &Path, bytes: &[u8], what: &str) -> Result<(), ArcError> {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let tmp = path.with_file_name(format!(".{name}.tmp-{}", std::process::id()));
    let lead = format!("could not write the {what}");
    fs::write(&tmp, bytes).map_err(|e| ArcError::io(&lead, &tmp, e))?;
    fs::rename(&tmp, path).map_err(|e| ArcError::io(&lead, path, e))
}

/// `text` as a record keeps a line of words: every run of white space one
/// space, and none at the ends. Refused when nothing is left; `what` names
/// what was wanted.
pub(crate) fn one_line(text: &str, what: &str) -> Result<String, ArcError> {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.is_empty() {
        return Err(ArcError::Refused(format!("{what} needs some words")));
    }
    Ok(line)
}

/// A record kept whole as one JSON file in its own directory, changed under
/// that file's lock.
pub(crate) trait Stored: Serialize + DeserializeOwned {
    /// The store's directory under the project state dir.
    const STORE: &'static str;
    /// The record's file in its directory.
    const FILE: &'static str;
    /// The file a writer of one record locks.
    const LOCK: &'static str;
    /// What the record is called in a sentence.
    const NOUN: &'static str;

    fn id(&self) -> &str;
    fn version(&self) -> u32;
    fn dir(&self) -> &Path;
    /// Take the directory the record was found in, and respell its checkout
    /// in the gateway's form.
    fn found_in(&mut self, dir: &Path);
    /// Say the record was written at `at`.
    fn touch(&mut self, at: &str);
}

/// The record in `dir`, when one is there and can be read.
pub(crate) fn read_stored<R: Stored>(dir: &Path) -> Option<R> {
    let text = fs::read_to_string(dir.join(R::FILE)).ok()?;
    let mut record: R = serde_json::from_str(&text).ok()?;
    record.found_in(dir);
    Some(record)
}

/// Write `record` whole. Refused for a record newer than this binary knows.
pub(crate) fn write_stored<R: Stored>(record: &R) -> Result<(), ArcError> {
    refuse_newer(R::NOUN, record.id(), record.version())?;
    let dir = record.dir();
    fs::create_dir_all(dir)
        .map_err(|e| ArcError::io(format!("could not create the {}", R::NOUN), dir, e))?;
    let json = serde_json::to_string_pretty(record)
        .map_err(|e| ArcError::Refused(format!("could not serialize {}: {e}", R::FILE)))?;
    write_atomically(&dir.join(R::FILE), (json + "\n").as_bytes(), R::NOUN)
}

/// The one record of `id` under the data root, whichever checkout holds it.
pub(crate) fn load_stored<R: Stored>(paths: &Paths, id: &str) -> Result<R, ArcError> {
    let mut found = find_in_projects(paths, R::STORE, id, read_stored::<R>);
    match found.len() {
        0 => Err(ArcError::Refused(format!(
            "{} {id} is not on this machine",
            R::NOUN
        ))),
        1 => Ok(found.remove(0).1),
        n => Err(ArcError::Refused(format!(
            "{} {id} is in {n} checkouts' stores",
            R::NOUN
        ))),
    }
}

/// Change record `id` under its lock: read it again there, let `change` make
/// the change, and write it when it says something changed. The record is
/// returned as it now stands, with whether it was written.
pub(crate) fn change_stored<R: Stored>(
    paths: &Paths,
    id: &str,
    change: impl FnOnce(&mut R, &str) -> Result<bool, ArcError>,
) -> Result<(R, bool), ArcError> {
    let dir = load_stored::<R>(paths, id)?.dir().to_path_buf();
    let _held = hold(&dir, R::LOCK, LockMode::Wait)?;
    let mut record: R = read_stored(&dir)
        .ok_or_else(|| ArcError::Refused(format!("{} {id} could not be read", R::NOUN)))?;
    let now = now_iso8601();
    if !change(&mut record, &now)? {
        return Ok((record, false));
    }
    record.touch(&now);
    write_stored(&record)?;
    Ok((record, true))
}
