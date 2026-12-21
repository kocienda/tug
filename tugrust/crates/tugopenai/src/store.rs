//! The store: one record, machine-wide, holding the registration OpenAI
//! issued (which outlives a sign-out, so the next sign-in reuses it) and the
//! tokens. It lives in the login Keychain. Every read-renew-write happens
//! under one file lock, because a refresh token is replaced each time it is
//! used and a reused one ends the sign-in. `TUG_OPENAI_CREDENTIAL_FILE` names
//! a file to use in the Keychain's place, written `0600`, for a test or a
//! scratch run.

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::os::fd::AsRawFd;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tugcore::instance::Paths;
use tugopenai_core::token::Credential;

use crate::{OpenaiError, fail};

pub const KEYCHAIN_SERVICE: &str = "dev.tugapp.openai";
pub const KEYCHAIN_ACCOUNT: &str = "chatgpt-plan";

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
}

/// Where the record is kept: the login Keychain, or the file
/// `TUG_OPENAI_CREDENTIAL_FILE` names.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum Backing {
    Keychain,
    File(PathBuf),
}

impl Backing {
    pub(crate) fn from_env() -> Self {
        match credential_file_override() {
            Some(path) => Backing::File(path),
            None => Backing::Keychain,
        }
    }
}

/// The exclusive lock every read-renew-write of the store holds. Released
/// when dropped.
pub struct StoreLock {
    file: File,
    backing: Backing,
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

/// Take the store's lock, for the store the environment names.
pub fn lock_store(paths: &Paths) -> Result<StoreLock, OpenaiError> {
    lock_backing(paths, Backing::from_env())
}

pub(crate) fn lock_backing(paths: &Paths, backing: Backing) -> Result<StoreLock, OpenaiError> {
    let path = openai_dir(paths)?.join("credential.lock");
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(&path)
        .map_err(|e| fail("store", format!("cannot open {}: {e}", path.display())))?;
    // SAFETY: `flock` on an fd that outlives the call; it keeps no pointer.
    if unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX) } != 0 {
        return Err(fail("store", "cannot lock the OpenAI credential"));
    }
    Ok(StoreLock { file, backing })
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
    file.write_all(bytes).map_err(io)?;
    file.sync_all().map_err(io)?;
    fs::rename(&tmp, path).map_err(io)
}

#[cfg(target_os = "macos")]
mod keychain {
    use super::{KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE, acl};
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    /// `errSecItemNotFound`.
    const NOT_FOUND: i32 = -25300;

    /// How long a Keychain call may be quiet before it says why.
    const NOTICE_AFTER: std::time::Duration = std::time::Duration::from_secs(3);

    /// The name of the running program, as the Keychain's dialog shows it.
    fn program() -> String {
        std::env::current_exe()
            .ok()
            .and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()))
            .unwrap_or_else(|| "tug".to_string())
    }

    /// Run a Keychain call, and say on stderr when it is slow. The only slow
    /// Keychain call is one macOS has put a dialog in front of, and a caller
    /// that sits silent behind that dialog reads as a hang.
    fn with_notice<T>(call: impl FnOnce() -> T) -> T {
        let (done, waiting) = std::sync::mpsc::channel::<()>();
        let notice = std::thread::spawn(move || {
            if waiting.recv_timeout(NOTICE_AFTER) == Err(std::sync::mpsc::RecvTimeoutError::Timeout)
            {
                let program = program();
                eprintln!(
                    "{program}: waiting on the Keychain. macOS is asking whether {program} may use \"{KEYCHAIN_SERVICE}\"; answer Always Allow."
                );
            }
        });
        let out = call();
        drop(done);
        let _ = notice.join();
        out
    }

    pub fn read() -> Result<Option<Vec<u8>>, String> {
        match with_notice(|| get_generic_password(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT)) {
            Ok(bytes) => {
                // An item made before both programs were trusted is made
                // again now, by a program the user has already allowed, so
                // the other one is never a second question.
                let wanted = acl::wanted();
                if !acl::covers(acl::mark().as_deref(), &wanted) {
                    let _ = recreate(&bytes, &wanted);
                }
                Ok(Some(bytes))
            }
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(e) => Err(format!("the Keychain refused the read: {e}")),
        }
    }

    pub fn write(bytes: &[u8]) -> Result<(), String> {
        let wanted = acl::wanted();
        if acl::covers(acl::mark().as_deref(), &wanted) {
            // The item exists and trusts both programs: change its data in
            // place, which keeps its access list.
            return with_notice(|| set_generic_password(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT, bytes))
                .map_err(|e| format!("the Keychain refused the write: {e}"));
        }
        recreate(bytes, &wanted)
    }

    /// Make the item anew with an access list that trusts every program in
    /// `wanted`. Should the access list be refused, the item is written the
    /// plain way, trusting the writer alone: the credential is never lost to
    /// the list.
    fn recreate(bytes: &[u8], wanted: &[std::path::PathBuf]) -> Result<(), String> {
        if delete().is_ok() && acl::add(bytes, wanted).is_ok() {
            return Ok(());
        }
        with_notice(|| set_generic_password(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT, bytes))
            .map_err(|e| format!("the Keychain refused the write: {e}"))
    }

    pub fn delete() -> Result<(), String> {
        match delete_generic_password(KEYCHAIN_SERVICE, KEYCHAIN_ACCOUNT) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == NOT_FOUND => Ok(()),
            Err(e) => Err(format!("the Keychain refused the delete: {e}")),
        }
    }
}

/// The item's access list. macOS records a Keychain "Always Allow" against
/// one program's code identity, and two programs read this item: `tugtool`
/// and tugcast. So the item is made trusting both by their designated
/// requirements, and neither is ever asked about. Which programs an item
/// trusts is written in its comment, which any program may read without
/// being trusted.
#[cfg(target_os = "macos")]
mod acl {
    use std::ffi::{CString, c_char, c_void};
    use std::os::unix::ffi::OsStrExt;
    use std::path::{Path, PathBuf};

    use core_foundation::array::CFArray;
    use core_foundation::base::{CFType, OSStatus, TCFType};
    use core_foundation::data::CFData;
    use core_foundation::dictionary::CFDictionary;
    use core_foundation::string::{CFString, CFStringRef};
    use security_framework::item::{ItemClass, ItemSearchOptions, SearchResult};
    use security_framework_sys::item::{
        kSecAttrAccount, kSecAttrComment, kSecAttrService, kSecClass, kSecClassGenericPassword,
        kSecValueData,
    };
    use security_framework_sys::keychain_item::SecItemAdd;

    use super::{KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE};

    /// The programs that read the credential, by the name each is built and
    /// shipped under.
    const READERS: [&str; 2] = ["tugcast", "tugtool"];
    const MARK_PREFIX: &str = "trusts:";

    #[link(name = "Security", kind = "framework")]
    unsafe extern "C" {
        static kSecAttrAccess: CFStringRef;
        fn SecTrustedApplicationCreateFromPath(
            path: *const c_char,
            app: *mut *const c_void,
        ) -> OSStatus;
        fn SecAccessCreate(
            descriptor: CFStringRef,
            trusted: *const c_void,
            access: *mut *const c_void,
        ) -> OSStatus;
    }

    /// The programs the item should trust: this one, and whichever of the
    /// readers stand beside it, as they do in `Tug.app` and in a build
    /// directory.
    pub fn wanted() -> Vec<PathBuf> {
        let Ok(me) = std::env::current_exe() else {
            return Vec::new();
        };
        let mut paths = vec![me.clone()];
        if let Some(dir) = me.parent() {
            for reader in READERS {
                let path = dir.join(reader);
                if path != me && path.is_file() {
                    paths.push(path);
                }
            }
        }
        paths
    }

    fn name_of(path: &Path) -> String {
        path.file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    }

    fn mark_for(wanted: &[PathBuf]) -> String {
        let mut names: Vec<String> = wanted.iter().map(|p| name_of(p)).collect();
        names.sort();
        names.dedup();
        format!("{MARK_PREFIX}{}", names.join(","))
    }

    /// The item's comment, when the item exists and has one.
    pub fn mark() -> Option<String> {
        let found = ItemSearchOptions::new()
            .class(ItemClass::generic_password())
            .service(KEYCHAIN_SERVICE)
            .account(KEYCHAIN_ACCOUNT)
            .load_attributes(true)
            .limit(1)
            .search()
            .ok()?;
        let attributes = found.iter().find_map(SearchResult::simplify_dict)?;
        attributes.get("icmt").cloned()
    }

    /// Whether an item with this comment already trusts every program in
    /// `wanted`. An absent item, or one with no comment, trusts none.
    pub fn covers(mark: Option<&str>, wanted: &[PathBuf]) -> bool {
        let Some(names) = mark.and_then(|m| m.strip_prefix(MARK_PREFIX)) else {
            return false;
        };
        let trusted: Vec<&str> = names.split(',').collect();
        wanted
            .iter()
            .all(|p| trusted.contains(&name_of(p).as_str()))
    }

    /// Add the item with an access list trusting `wanted`, and say so in its
    /// comment.
    pub fn add(bytes: &[u8], wanted: &[PathBuf]) -> Result<(), OSStatus> {
        let mut apps: Vec<CFType> = Vec::new();
        for path in wanted {
            let Ok(c_path) = CString::new(path.as_os_str().as_bytes()) else {
                continue;
            };
            let mut app: *const c_void = std::ptr::null();
            // SAFETY: a NUL-terminated path and an out-pointer that outlive
            // the call; a returned reference is owned by the caller.
            let status = unsafe { SecTrustedApplicationCreateFromPath(c_path.as_ptr(), &mut app) };
            if status == 0 && !app.is_null() {
                // SAFETY: `app` is a +1 CF object, per the create rule.
                apps.push(unsafe { CFType::wrap_under_create_rule(app) });
            }
        }
        if apps.is_empty() {
            return Err(-1);
        }
        let trusted = CFArray::from_CFTypes(&apps);
        let descriptor = CFString::from_static_string("Tug ChatGPT sign-in");
        let mut access: *const c_void = std::ptr::null();
        // SAFETY: both arguments are live CF objects and the out-pointer
        // outlives the call; a returned reference is owned by the caller.
        let status = unsafe {
            SecAccessCreate(
                descriptor.as_concrete_TypeRef(),
                trusted.as_CFTypeRef(),
                &mut access,
            )
        };
        if status != 0 || access.is_null() {
            return Err(status);
        }
        // SAFETY: `access` is a +1 CF object, per the create rule.
        let access = unsafe { CFType::wrap_under_create_rule(access) };
        // SAFETY: the Security framework's attribute keys are immortal
        // constant strings.
        let key = |k: CFStringRef| unsafe { CFString::wrap_under_get_rule(k) };
        let pairs = unsafe {
            [
                (key(kSecClass), key(kSecClassGenericPassword).as_CFType()),
                (
                    key(kSecAttrService),
                    CFString::new(KEYCHAIN_SERVICE).as_CFType(),
                ),
                (
                    key(kSecAttrAccount),
                    CFString::new(KEYCHAIN_ACCOUNT).as_CFType(),
                ),
                (
                    key(kSecAttrComment),
                    CFString::new(&mark_for(wanted)).as_CFType(),
                ),
                (key(kSecValueData), CFData::from_buffer(bytes).as_CFType()),
                (key(kSecAttrAccess), access),
            ]
        };
        let query = CFDictionary::from_CFType_pairs(&pairs);
        // SAFETY: a live dictionary, and no result is asked for.
        match unsafe { SecItemAdd(query.as_concrete_TypeRef(), std::ptr::null_mut()) } {
            0 => Ok(()),
            status => Err(status),
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn a_mark_covers_the_programs_it_names_and_no_others() {
            let both = [PathBuf::from("/a/tugtool"), PathBuf::from("/a/tugcast")];
            let mark = mark_for(&both);
            assert_eq!(mark, "trusts:tugcast,tugtool");
            assert!(covers(Some(&mark), &both));
            assert!(covers(Some(&mark), &both[..1]));
            assert!(!covers(Some("trusts:tugtool"), &both));
            assert!(!covers(Some("a comment someone typed"), &both[..1]));
            assert!(!covers(None, &both[..1]));
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod keychain {
    const WHY: &str = "there is no Keychain on this system; set TUG_OPENAI_CREDENTIAL_FILE";
    pub fn read() -> Result<Option<Vec<u8>>, String> {
        Err(WHY.to_string())
    }
    pub fn write(_bytes: &[u8]) -> Result<(), String> {
        Err(WHY.to_string())
    }
    pub fn delete() -> Result<(), String> {
        Err(WHY.to_string())
    }
}

/// Read the record. An absent one is an empty record.
pub fn load(lock: &StoreLock) -> Result<Stored, OpenaiError> {
    let bytes = match &lock.backing {
        Backing::File(path) => read_file_store(path)?,
        Backing::Keychain => keychain::read().map_err(|e| fail("store", e))?,
    };
    match bytes {
        None => Ok(Stored::default()),
        Some(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| fail("store", "the stored OpenAI credential is not readable")),
    }
}

/// Write the record. An empty one removes it.
pub fn save(lock: &StoreLock, stored: &Stored) -> Result<(), OpenaiError> {
    if stored.registration.is_none() && stored.credential.is_none() {
        return match &lock.backing {
            Backing::File(path) => match fs::remove_file(path) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(fail(
                    "store",
                    format!("cannot remove {}: {e}", path.display()),
                )),
            },
            Backing::Keychain => keychain::delete().map_err(|e| fail("store", e)),
        };
    }
    let bytes = serde_json::to_vec(stored)
        .map_err(|e| fail("store", format!("cannot encode the credential: {e}")))?;
    match &lock.backing {
        Backing::File(path) => write_file_store(path, &bytes),
        Backing::Keychain => keychain::write(&bytes).map_err(|e| fail("store", e)),
    }
}
