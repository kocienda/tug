//! The store: one record, machine-wide, holding the registration OpenAI
//! issued (which outlives a sign-out, so the next sign-in reuses it), the
//! tokens, an OpenAI API key and which of the two accounts is chosen. It is a file in Tug's data directory, `openai/credential.json`,
//! readable by its owner alone (`0600`), the shape Codex CLI keeps its own
//! sign-in in. Every read-renew-write happens under one file lock, because a
//! refresh token is replaced each time it is used and a reused one ends the
//! sign-in. `TUG_OPENAI_CREDENTIAL_FILE` names another file to use, for a
//! test or a scratch run.
//!
//! An earlier build kept the record in the login Keychain, under the service
//! `dev.tugapp.openai`. That item is neither read nor deleted: touching it is
//! what makes macOS ask whether a program may, so the user signs in once more.

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::os::fd::AsRawFd;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tugcore::instance::Paths;
use tugopenai_core::token::Credential;

use crate::account::{ApiKey, Choice};
use crate::{OpenaiError, fail};

/// The record's file name in the `openai` directory of Tug's data root.
pub const CREDENTIAL_FILE_NAME: &str = "credential.json";

/// What a sign-out leaves behind, so the next sign-in goes back to the same
/// registered client and the same account.
#[derive(Clone, Serialize, Deserialize)]
pub struct Registration {
    pub client_id: String,
    pub subject: String,
    pub email: Option<String>,
    /// The last ID token, kept only to be sent as `id_token_hint`.
    pub id_token: String,
}

#[derive(Default, Serialize, Deserialize)]
pub struct Stored {
    pub registration: Option<Registration>,
    pub credential: Option<Credential>,
    /// Kept through a sign-out, as the sign-in is kept when this is removed.
    #[serde(default)]
    pub api_key: Option<ApiKey>,
    #[serde(default)]
    pub choice: Choice,
}

/// The exclusive lock every read-renew-write of the store holds. Released
/// when dropped.
pub struct StoreLock {
    file: File,
    /// The record's file, which only a holder of this lock reads or writes.
    path: PathBuf,
}

impl Drop for StoreLock {
    fn drop(&mut self) {
        // SAFETY: `flock` on an fd this struct owns; it keeps no pointer.
        unsafe { libc::flock(self.file.as_raw_fd(), libc::LOCK_UN) };
    }
}

pub(crate) fn openai_dir(paths: &Paths) -> Result<PathBuf, OpenaiError> {
    let dir = paths.base_data_dir.join("openai");
    fs::create_dir_all(&dir)
        .map_err(|e| fail("store", format!("cannot create {}: {e}", dir.display())))?;
    Ok(dir)
}

/// Take the store's lock, for the record `TUG_OPENAI_CREDENTIAL_FILE` names,
/// else the one in Tug's data directory.
pub fn lock_store(paths: &Paths) -> Result<StoreLock, OpenaiError> {
    let path = match credential_file_override() {
        Some(path) => path,
        None => credential_path(paths)?,
    };
    lock_at(paths, path)
}

/// Where the record is kept when nothing overrides it.
pub fn credential_path(paths: &Paths) -> Result<PathBuf, OpenaiError> {
    Ok(openai_dir(paths)?.join(CREDENTIAL_FILE_NAME))
}

pub(crate) fn lock_at(paths: &Paths, path: PathBuf) -> Result<StoreLock, OpenaiError> {
    let lock_path = openai_dir(paths)?.join("credential.lock");
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&lock_path)
        .map_err(|e| fail("store", format!("cannot open {}: {e}", lock_path.display())))?;
    // SAFETY: `flock` on an fd that outlives the call; it keeps no pointer.
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX) } != 0 {
        return Err(fail("store", "cannot lock the OpenAI credential"));
    }
    Ok(StoreLock { file, path })
}

/// This installation's host id: an opaque `urn:uuid:`, chosen before the
/// first sign-in and never changed. It identifies the host to OpenAI and is
/// not a credential.
pub fn host_id(paths: &Paths) -> Result<String, OpenaiError> {
    let path = openai_dir(paths)?.join("host-id");
    if let Ok(existing) = fs::read_to_string(&path) {
        let existing = existing.trim();
        if existing.starts_with("urn:uuid:") {
            return Ok(existing.to_string());
        }
    }
    let id = format!("urn:uuid:{}", uuid::Uuid::new_v4());
    fs::write(&path, format!("{id}\n"))
        .map_err(|e| fail("store", format!("cannot write {}: {e}", path.display())))?;
    Ok(id)
}

pub fn credential_file_override() -> Option<PathBuf> {
    std::env::var_os("TUG_OPENAI_CREDENTIAL_FILE")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

fn read_file_store(path: &Path) -> Result<Option<Vec<u8>>, OpenaiError> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(fail(
            "store",
            format!("cannot read {}: {e}", path.display()),
        )),
    }
}

/// Write the record beside its destination and rename it into place, so a
/// reader never sees half of one. The file is `0600` from its first byte.
fn write_file_store(path: &Path, bytes: &[u8]) -> Result<(), OpenaiError> {
    use std::os::unix::fs::OpenOptionsExt;
    let tmp = path.with_extension("tmp");
    let io = |e: std::io::Error| fail("store", format!("cannot write {}: {e}", path.display()));
    let mut file = OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .mode(0o600)
        .open(&tmp)
        .map_err(io)?;
    // A leftover temporary file keeps the mode it was made with, so the mode
    // is set again rather than trusted.
    use std::os::unix::fs::PermissionsExt;
    file.set_permissions(fs::Permissions::from_mode(0o600))
        .map_err(io)?;
    file.write_all(bytes).map_err(io)?;
    file.sync_all().map_err(io)?;
    fs::rename(&tmp, path).map_err(io)
}

/// Read the record. An absent one is an empty record.
pub fn load(lock: &StoreLock) -> Result<Stored, OpenaiError> {
    match read_file_store(&lock.path)? {
        None => Ok(Stored::default()),
        Some(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| fail("store", "the stored OpenAI credential is not readable")),
    }
}

/// Write the record. An empty one removes it.
pub fn save(lock: &StoreLock, stored: &Stored) -> Result<(), OpenaiError> {
    if stored.registration.is_none() && stored.credential.is_none() && stored.api_key.is_none() {
        return match fs::remove_file(&lock.path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(fail(
                "store",
                format!("cannot remove {}: {e}", lock.path.display()),
            )),
        };
    }
    let bytes = serde_json::to_vec(stored)
        .map_err(|e| fail("store", format!("cannot encode the credential: {e}")))?;
    write_file_store(&lock.path, &bytes)
}
