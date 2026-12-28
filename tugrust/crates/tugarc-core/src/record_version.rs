//! The version every work record carries, and the fields a binary does not
//! know.
//!
//! `cycle.json`, `brief.json`, `sketch.json`, `spike.json` and
//! `checklist.json` are shared by every binary on the machine that reads the
//! store: the app's `tugtool`, a debug build of another age, a tugcast. So
//! each record says which version of its shape it was written in, and keeps
//! whatever it does not recognise.
//!
//! - A record with no version field is version 1, the shape before the field.
//! - Version 2 is a cycle one of whose sketches holds a lineage field: the
//!   letter it follows, a proposal, or a confirmation. A record takes a
//!   newer version only when it first holds what that version added, so a
//!   cycle with one sketch, and a record of any other kind, is still written
//!   as version 1, and a binary of either age may save it.
//! - Version 3 is a cycle one of whose entries is a spike or a checklist. An
//!   older binary reads such an entry as one with no brief, which is broken,
//!   so it must not save the record.
//! - A binary may read a record newer than it knows, and refuses to save one,
//!   naming itself as the binary that is too old.
//! - A field the binary does not know is read into the record's `extra` map
//!   and written back unchanged, so an addition that did not bump the version
//!   survives a save by a binary that predates it.

use crate::error::ArcError;

/// The newest record version this binary writes.
pub const RECORD_VERSION: u32 = 3;

/// The version a new record is written at: it holds nothing a later version
/// added.
pub const BASE_VERSION: u32 = 1;

/// The fields of a record this binary does not know, kept as they were read.
pub type Extra = serde_json::Map<String, serde_json::Value>;

/// The version of a record written before records carried one.
pub fn unversioned() -> u32 {
    1
}

/// Refuse to save a record of `kind` and `id` whose version is newer than
/// this binary knows, so no field it does not understand is written over.
pub(crate) fn refuse_newer(kind: &str, id: &str, version: u32) -> Result<(), ArcError> {
    if version <= RECORD_VERSION {
        return Ok(());
    }
    let binary = std::env::current_exe()
        .ok()
        .map(|p| p.display().to_string())
        .unwrap_or_else(|| "this binary".to_string());
    Err(ArcError::Refused(format!(
        "{kind} {id} is record version {version}, and {binary} knows only version {RECORD_VERSION}: \
         it is too old to save the record; make the change with the newer binary"
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_known_version_saves_and_a_newer_one_is_refused() {
        assert!(refuse_newer("cycle", "0000000a", BASE_VERSION).is_ok());
        assert!(refuse_newer("cycle", "0000000a", RECORD_VERSION).is_ok());
        let err = refuse_newer("cycle", "0000000a", RECORD_VERSION + 1).unwrap_err();
        let text = err.to_string();
        let newer = format!("record version {}", RECORD_VERSION + 1);
        assert!(text.contains(&newer), "{text}");
        assert!(text.contains("too old"), "{text}");
    }
}
