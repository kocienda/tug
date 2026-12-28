//! Every write to a file, as it is made, for a reader that follows one.
//!
//! **The watch is kqueue's, on each file, not FSEvents'.** FSEvents, which
//! `file_watch` and most other watches here ride, reports a file its writer
//! holds open at its creation and then not again until it is closed. A
//! download's log and a session's history both stay open for as long as they
//! are written. kqueue's vnode events fire on every write.
//!
//! Each file's parent directory is watched too, so a file that does not exist
//! yet, or one replaced under the same name, is picked up when it appears.
//!
//! **No timer.** The thread blocks in `kevent` with no timeout, and ends when
//! the [`FileWrites`] is dropped.

use std::collections::HashSet;
use std::ffi::CString;
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use tokio::sync::mpsc;

/// What a wake was for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Changed {
    /// A name came or went in a followed file's directory, so there may be a
    /// file there that was not before.
    pub names: bool,
}

/// A running watch. Dropping it ends it.
pub struct FileWrites {
    rx: mpsc::UnboundedReceiver<Changed>,
    kq: Arc<OwnedFd>,
    unwatched: Vec<PathBuf>,
}

impl FileWrites {
    /// Watch `files` for writes. The watch is armed before this returns, so a
    /// write that follows the call is never missed.
    pub fn watch(files: &[PathBuf], thread: &str) -> io::Result<Self> {
        let (writes, unwatched) = Writes::arm(files)?;
        let kq = Arc::clone(&writes.kq);
        let (tx, rx) = mpsc::unbounded_channel();
        std::thread::Builder::new()
            .name(thread.into())
            .spawn(move || writes.run(&tx))?;
        Ok(Self { rx, kq, unwatched })
    }

    /// The files that are on disk, and the directories, that would not be
    /// watched. What is written there goes unseen.
    pub fn unwatched(&self) -> &[PathBuf] {
        &self.unwatched
    }

    /// Wait for a change. `None` when the watch has failed.
    pub async fn changed(&mut self) -> Option<Changed> {
        self.rx.recv().await
    }

    /// What else has changed since, as one, without waiting.
    pub fn pending(&mut self) -> Option<Changed> {
        let mut all: Option<Changed> = None;
        while let Ok(one) = self.rx.try_recv() {
            all = Some(Changed {
                names: one.names || all.is_some_and(|all| all.names),
            });
        }
        all
    }
}

impl Drop for FileWrites {
    fn drop(&mut self) {
        register(
            self.kq.as_raw_fd(),
            WAKE,
            libc::EVFILT_USER,
            0,
            libc::NOTE_TRIGGER,
        );
    }
}

/// The `ident` of the user event that tells a [`Writes`] thread to end.
const WAKE: usize = 0;

/// What a followed file's vnode is watched for: it grew or was written, or it
/// went away and a new one may take its name.
const FILE_NOTES: u32 = libc::NOTE_WRITE
    | libc::NOTE_EXTEND
    | libc::NOTE_DELETE
    | libc::NOTE_RENAME
    | libc::NOTE_REVOKE;

/// The notes after which a file's descriptor names a vnode that is no longer
/// at its path.
const GONE_NOTES: u32 = libc::NOTE_DELETE | libc::NOTE_RENAME | libc::NOTE_REVOKE;

/// The kqueue and what it watches, on its own thread.
struct Writes {
    kq: Arc<OwnedFd>,
    files: Vec<PathBuf>,
    /// Each file's descriptor, when it is open and watched.
    open: Vec<Option<OwnedFd>>,
    /// The parent directories' descriptors, held so their watches stand.
    dirs: Vec<OwnedFd>,
}

impl Writes {
    /// The watch, and what would not be watched.
    fn arm(files: &[PathBuf]) -> io::Result<(Self, Vec<PathBuf>)> {
        // SAFETY: `kqueue` takes no arguments; a negative answer is an error.
        let raw = unsafe { libc::kqueue() };
        if raw < 0 {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: `raw` is a descriptor this call just made and nothing else owns.
        let kq = Arc::new(unsafe { OwnedFd::from_raw_fd(raw) });
        if !register(
            raw,
            WAKE,
            libc::EVFILT_USER,
            libc::EV_ADD | libc::EV_CLEAR,
            0,
        ) {
            return Err(io::Error::last_os_error());
        }
        let mut unwatched = Vec::new();
        let mut dirs = Vec::new();
        let parents: HashSet<&Path> = files.iter().filter_map(|path| path.parent()).collect();
        for dir in parents {
            match open_for_events(dir).filter(|fd| watch_vnode(raw, fd, libc::NOTE_WRITE)) {
                Some(fd) => dirs.push(fd),
                None => unwatched.push(dir.to_path_buf()),
            }
        }
        let mut writes = Self {
            kq,
            files: files.to_vec(),
            open: files.iter().map(|_| None).collect(),
            dirs,
        };
        writes.open_missing();
        let on_disk = writes.files.iter().zip(&writes.open);
        unwatched.extend(
            on_disk
                .filter(|(path, fd)| fd.is_none() && path.exists())
                .map(|(path, _)| path.clone()),
        );
        Ok((writes, unwatched))
    }

    /// Open and watch every followed file that exists and is not yet watched.
    fn open_missing(&mut self) {
        let kq = self.kq.as_raw_fd();
        for (path, slot) in self.files.iter().zip(self.open.iter_mut()) {
            if slot.is_none() {
                *slot = open_for_events(path).filter(|fd| watch_vnode(kq, fd, FILE_NOTES));
            }
        }
    }

    /// Block on the kqueue and say on `tx` whenever a followed file may have
    /// changed, until the wake arrives or nobody is listening.
    fn run(mut self, tx: &mpsc::UnboundedSender<Changed>) {
        let kq = self.kq.as_raw_fd();
        // SAFETY: `kevent` is plain data; zeroed is a valid value for it.
        let mut events: [libc::kevent; 16] = unsafe { std::mem::zeroed() };
        loop {
            // SAFETY: `events` is a live buffer of the length passed, and a
            // null timeout blocks until an event arrives.
            let n = unsafe {
                libc::kevent(
                    kq,
                    std::ptr::null(),
                    0,
                    events.as_mut_ptr(),
                    events.len() as i32,
                    std::ptr::null(),
                )
            };
            if n < 0 {
                if io::Error::last_os_error().kind() == io::ErrorKind::Interrupted {
                    continue;
                }
                tracing::error!("file writes: kevent failed, the watch ends");
                return;
            }
            let mut names = false;
            for event in &events[..n as usize] {
                if event.filter == libc::EVFILT_USER {
                    return;
                }
                let is = |fd: &OwnedFd| fd.as_raw_fd() as usize == event.ident;
                names |= self.dirs.iter().any(is);
                if event.fflags & GONE_NOTES != 0 {
                    for slot in &mut self.open {
                        if slot.as_ref().is_some_and(is) {
                            *slot = None;
                        }
                    }
                }
            }
            self.open_missing();
            if tx.send(Changed { names }).is_err() {
                return;
            }
        }
    }
}

/// Open `path` for its events alone: the descriptor reads nothing and does
/// not keep its volume from unmounting.
fn open_for_events(path: &Path) -> Option<OwnedFd> {
    let path = CString::new(path.as_os_str().as_bytes()).ok()?;
    // SAFETY: `path` is a NUL-terminated string that outlives the call.
    let fd = unsafe { libc::open(path.as_ptr(), libc::O_EVTONLY | libc::O_CLOEXEC) };
    // SAFETY: a non-negative answer is a descriptor nothing else owns.
    (fd >= 0).then(|| unsafe { OwnedFd::from_raw_fd(fd) })
}

/// Watch `fd`'s vnode for `notes`, reported once per change.
fn watch_vnode(kq: RawFd, fd: &OwnedFd, notes: u32) -> bool {
    register(
        kq,
        fd.as_raw_fd() as usize,
        libc::EVFILT_VNODE,
        libc::EV_ADD | libc::EV_CLEAR,
        notes,
    )
}

fn register(kq: RawFd, ident: usize, filter: i16, flags: u16, fflags: u32) -> bool {
    let change = libc::kevent {
        ident,
        filter,
        flags,
        fflags,
        data: 0,
        udata: std::ptr::null_mut(),
    };
    // SAFETY: one change from a live struct, no event buffer, no timeout.
    unsafe { libc::kevent(kq, &change, 1, std::ptr::null_mut(), 0, std::ptr::null()) == 0 }
}
