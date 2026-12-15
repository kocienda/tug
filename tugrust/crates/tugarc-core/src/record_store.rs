//! What the three record stores share: the cycle, brief and sketch stores
//! each keep one directory per record under `<project_state_dir>/<store>/`,
//! named by an eight-hex-character id, and find, list, mint and spell their
//! records the same way.

use std::fs;
use std::path::{Path, PathBuf};
use tugcore::instance::Paths;

use crate::error::ArcError;
use crate::ops::main_repo_root;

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
