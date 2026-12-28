//! Following a background job's output for the progress it prints.
//!
//! A background Bash job writes its output to a file the harness names, and
//! often to a log of its own the command redirects into. A download inside it
//! prints a progress line there — tqdm's, curl's — rewriting it in place with
//! carriage returns. This module follows those files while the job runs and
//! reads the newest progress line from their tails, so the job's block can
//! draw a bar where it would otherwise draw nothing.
//!
//! **No timer.** A look happens only after the kernel says a followed file was
//! written. The look reads the last [`TAIL_BYTES`] of each file, never the
//! whole of it: a progress line is at its end, and a job's log can be
//! gigabytes.
//!
//! **The watch is kqueue's, on each file, not FSEvents'.** FSEvents — what
//! `file_watch` and every other watch here rides — reports a file the job
//! holds open at its creation and then not again until it is closed, and a
//! download's log stays open for the whole job: a bar drawn from it would sit
//! at its first reading until the download had finished. kqueue's vnode
//! events fire on every write. Each file's parent directory is watched too,
//! so a file that does not exist yet when the job starts, or a log rotated
//! or re-created under the same name, is picked up when it appears.
//!
//! **A follow lives as long as its job.** [`follow`] answers a [`Follow`] that
//! cancels the watch when it is dropped, and the job's ledger entry holds it,
//! so every path that ends a job — its closing edge, a step's close, a relay
//! that died — ends the follow with it, and none of them has to remember to.

use std::collections::HashSet;
use std::ffi::CString;
use std::io::{Read, Seek, SeekFrom};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use tokio::sync::mpsc;
use tokio_util::sync::{CancellationToken, DropGuard};
use tugcore::progress_line::{ProgressReading, read_progress};

/// How much of a file's end is read at each look.
pub const TAIL_BYTES: u64 = 8 * 1024;

/// How long a burst of events is collected into one look. A progress bar
/// redraws several times a second; four readings a second is all a bar
/// can show.
const DEBOUNCE: Duration = Duration::from_millis(250);

/// The files a job's progress may be in: the output file the harness named,
/// then every literal file its command sends output to, resolved against the
/// directory the command ran in. Deduplicated, in that order.
pub fn job_files(output_file: Option<&Path>, command: &str, cwd: &Path) -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = output_file.map(Path::to_path_buf).into_iter().collect();
    for target in tugchanges_core::shell_ops::output_targets(command, cwd) {
        if !files.contains(&target) {
            files.push(target);
        }
    }
    files
}

/// The last [`TAIL_BYTES`] of a file, and whether that is the whole of it.
/// `None` when the file cannot be read.
pub fn read_tail(path: &Path) -> Option<(Vec<u8>, bool)> {
    let mut file = std::fs::File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let whole = len <= TAIL_BYTES;
    if !whole {
        file.seek(SeekFrom::Start(len - TAIL_BYTES)).ok()?;
    }
    let mut tail = Vec::with_capacity(len.min(TAIL_BYTES) as usize);
    file.take(TAIL_BYTES).read_to_end(&mut tail).ok()?;
    Some((tail, whole))
}

/// The newest reading among the files: the one from the file written to last
/// that has a progress line in its tail.
pub fn latest_reading(files: &[PathBuf]) -> Option<ProgressReading> {
    let mut by_age: Vec<(std::time::SystemTime, &PathBuf)> = files
        .iter()
        .filter_map(|path| {
            let modified = std::fs::metadata(path).ok()?.modified().ok()?;
            Some((modified, path))
        })
        .collect();
    by_age.sort_by(|a, b| b.0.cmp(&a.0));
    by_age.into_iter().find_map(|(_, path)| {
        let (tail, whole) = read_tail(path)?;
        read_progress(&tail, whole)
    })
}

/// A download's newest reading, and when it was first and last read.
#[derive(Debug, Clone, PartialEq)]
pub struct HeldReading {
    pub reading: ProgressReading,
    pub first_at_ms: i64,
    pub at_ms: i64,
}

impl HeldReading {
    /// The reading as a call's recorded runs carry it, beside the bodies of
    /// the runs its command reported. The deck makes a run of it, as it does
    /// of a live `job_progress` frame, so there is one place that words it.
    pub fn body(&self) -> serde_json::Value {
        serde_json::json!({
            "job_reading": self.reading,
            "first_at_ms": self.first_at_ms,
            "at_ms": self.at_ms,
        })
    }
}

/// What a job's output said of its progress, held on its call's run so that
/// it outlasts the follow: a job's end records the last of it.
///
/// Clones share one reading. Like a [`Follow`] it sits on a value that is
/// compared, and compares equal to every other.
#[derive(Debug, Clone, Default)]
pub struct Download(Arc<Mutex<(Vec<PathBuf>, Option<HeldReading>)>>);

impl PartialEq for Download {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

impl Eq for Download {}

impl Download {
    /// The files the job's progress may be in, for [`Self::last_look`].
    pub fn read_from(&self, files: Vec<PathBuf>) {
        self.0.lock().0 = files;
    }

    /// Hold `reading` as the newest.
    pub fn note(&self, reading: &ProgressReading, at_ms: i64) {
        let held = &mut self.0.lock().1;
        let first_at_ms = held.as_ref().map_or(at_ms, |h| h.first_at_ms);
        *held = Some(HeldReading {
            reading: reading.clone(),
            first_at_ms,
            at_ms,
        });
    }

    pub fn held(&self) -> Option<HeldReading> {
        self.0.lock().1.clone()
    }

    /// Read the files once more, at the job's end: the follow waits out a
    /// burst of writes, so the line a download finished on may not have been
    /// read. Answers it when it is news.
    pub fn last_look(&self, at_ms: i64) -> Option<ProgressReading> {
        let files = self.0.lock().0.clone();
        let reading = latest_reading(&files)?;
        if self.held().is_some_and(|held| held.reading == reading) {
            return None;
        }
        self.note(&reading, at_ms);
        Some(reading)
    }
}

/// A running follow. Dropping the last clone ends it.
///
/// It sits on a job's ledger entry, which is compared and cloned as a value,
/// so every follow compares equal to every other: whether a job is being
/// followed is not part of what the job is.
#[derive(Clone, Default)]
pub struct Follow(Option<Arc<DropGuard>>);

impl Follow {
    /// Whether a watch is running behind this handle.
    pub fn is_active(&self) -> bool {
        self.0.is_some()
    }
}

impl std::fmt::Debug for Follow {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(if self.is_active() {
            "Follow(active)"
        } else {
            "Follow(none)"
        })
    }
}

impl PartialEq for Follow {
    fn eq(&self, _: &Self) -> bool {
        true
    }
}

impl Eq for Follow {}

/// Follow `files` and hand each new reading to `publish`, until the answer is
/// dropped. A reading equal to the last one published is not published again.
///
/// The first look is taken at once, so a job whose file already holds a
/// progress line draws it without waiting for the next write. Must be called
/// inside a tokio runtime. The watch is armed before this returns, so a
/// write that follows the call is never missed. With no file to follow, or
/// no watcher to be had, nothing is started.
pub fn follow<F>(files: Vec<PathBuf>, publish: F) -> Follow
where
    F: Fn(&ProgressReading) + Send + 'static,
{
    if files.is_empty() {
        return Follow::default();
    }
    let (tx, mut rx) = mpsc::unbounded_channel::<()>();
    let Some(writes) = Writes::arm(files.clone()) else {
        tracing::warn!("job progress: no kqueue could be made");
        return Follow::default();
    };
    let kq = Arc::clone(&writes.kq);
    let spawned = std::thread::Builder::new()
        .name("job-progress".into())
        .spawn(move || writes.run(&tx));
    if spawned.is_err() {
        tracing::warn!("job progress: no thread could be started");
        return Follow::default();
    }
    let token = CancellationToken::new();
    let task_token = token.clone();
    tokio::spawn(async move {
        let mut last: Option<ProgressReading> = None;
        loop {
            if let Some(reading) = latest_reading(&files)
                && last.as_ref() != Some(&reading)
            {
                publish(&reading);
                last = Some(reading);
            }
            tokio::select! {
                _ = task_token.cancelled() => break,
                got = rx.recv() => if got.is_none() { break },
            }
            tokio::select! {
                _ = task_token.cancelled() => break,
                _ = tokio::time::sleep(DEBOUNCE) => {}
            }
            while rx.try_recv().is_ok() {}
        }
        wake(kq.as_raw_fd());
    });
    Follow(Some(Arc::new(token.drop_guard())))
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

/// A kqueue watching the followed files for writes, and their directories for
/// a file arriving under a followed name. Its thread blocks in `kevent` with
/// no timeout, and ends on the [`WAKE`] user event.
struct Writes {
    kq: Arc<OwnedFd>,
    files: Vec<PathBuf>,
    /// Each file's descriptor, when it is open and watched.
    open: Vec<Option<OwnedFd>>,
    /// The parent directories' descriptors, held so their watches stand.
    _dirs: Vec<OwnedFd>,
}

impl Writes {
    fn arm(files: Vec<PathBuf>) -> Option<Self> {
        // SAFETY: `kqueue` takes no arguments; a negative answer is an error.
        let raw = unsafe { libc::kqueue() };
        if raw < 0 {
            return None;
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
            return None;
        }
        let parents: HashSet<&Path> = files.iter().filter_map(|path| path.parent()).collect();
        let dirs = parents
            .into_iter()
            .filter_map(|dir| {
                let fd = open_for_events(dir)?;
                watch_vnode(raw, &fd, libc::NOTE_WRITE).then_some(fd)
            })
            .collect();
        let open = files.iter().map(|_| None).collect();
        let mut writes = Self {
            kq,
            files,
            open,
            _dirs: dirs,
        };
        writes.open_missing();
        Some(writes)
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
    fn run(mut self, tx: &mpsc::UnboundedSender<()>) {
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
                if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
                    continue;
                }
                tracing::warn!("job progress: kevent failed, follow ends");
                return;
            }
            for event in &events[..n as usize] {
                if event.filter == libc::EVFILT_USER {
                    return;
                }
                if event.fflags & GONE_NOTES != 0 {
                    for slot in &mut self.open {
                        if slot
                            .as_ref()
                            .is_some_and(|fd| fd.as_raw_fd() as usize == event.ident)
                        {
                            *slot = None;
                        }
                    }
                }
            }
            self.open_missing();
            if tx.send(()).is_err() {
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
    let fd = unsafe { libc::open(path.as_ptr(), libc::O_EVTONLY) };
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

/// Tell a [`Writes`] thread to end.
fn wake(kq: RawFd) {
    register(kq, WAKE, libc::EVFILT_USER, 0, libc::NOTE_TRIGGER);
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tugcore::progress_line::ProgressFormat;

    fn tqdm(done: u64) -> String {
        format!(
            "\rmodel.safetensors:  {pct}%|##        | {done}M/100M [00:0{s}<00:08, 10.0MB/s]",
            pct = done,
            s = done / 10,
        )
    }

    #[test]
    fn the_files_are_the_output_file_then_the_redirect_targets() {
        let cwd = Path::new("/work/proj");
        let files = job_files(
            Some(Path::new("/tmp/claude/tasks/b1.output")),
            "python serve.py > logs/serve.log 2>&1",
            cwd,
        );
        assert_eq!(
            files,
            vec![
                PathBuf::from("/tmp/claude/tasks/b1.output"),
                PathBuf::from("/work/proj/logs/serve.log"),
            ]
        );
    }

    #[test]
    fn only_the_tail_of_a_long_file_is_read() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("big.log");
        let mut body = "x".repeat(50_000);
        body.push_str(&tqdm(40));
        std::fs::write(&path, &body).unwrap();
        let (tail, whole) = read_tail(&path).unwrap();
        assert!(!whole);
        assert_eq!(tail.len() as u64, TAIL_BYTES);
        let reading = latest_reading(&[path]).unwrap();
        assert_eq!(reading.format, ProgressFormat::Tqdm);
        assert_eq!(reading.percent, Some(40.0));
    }

    #[test]
    fn the_newest_file_with_a_reading_wins() {
        let dir = tempfile::tempdir().unwrap();
        let quiet = dir.path().join("b1.output");
        let log = dir.path().join("serve.log");
        std::fs::write(&log, tqdm(20)).unwrap();
        // Written after the log, but with no progress line in it.
        std::fs::write(&quiet, "starting server\n").unwrap();
        let reading = latest_reading(&[quiet, log]).unwrap();
        assert_eq!(reading.percent, Some(20.0));
    }

    #[tokio::test]
    async fn appended_progress_lines_arrive_as_readings() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("download.log");
        std::fs::write(&path, "fetching\n").unwrap();
        let (tx, mut rx) = mpsc::unbounded_channel::<ProgressReading>();
        let follow = follow(vec![path.clone()], move |reading| {
            let _ = tx.send(reading.clone());
        });
        assert!(follow.is_active());

        let mut file = std::fs::OpenOptions::new()
            .append(true)
            .open(&path)
            .unwrap();
        for done in [10, 50, 90] {
            write!(file, "{}", tqdm(done)).unwrap();
            file.flush().unwrap();
            // Each reading arrives before the next line is written, so every
            // one of them is the newest when it is looked at.
            let reading = rx.recv().await.expect("a reading for each line");
            assert_eq!(reading.percent, Some(done as f64));
        }

        drop(follow);
        // The follow's task ends and drops its sender, closing the channel.
        assert!(rx.recv().await.is_none(), "the follow ended when dropped");
    }

    #[tokio::test]
    async fn a_file_that_appears_later_is_followed_from_its_directory() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("later.log");
        let (tx, mut rx) = mpsc::unbounded_channel::<ProgressReading>();
        let _follow = follow(vec![path.clone()], move |reading| {
            let _ = tx.send(reading.clone());
        });
        let mut file = std::fs::File::create(&path).unwrap();
        write!(file, "{}", tqdm(30)).unwrap();
        file.flush().unwrap();
        assert_eq!(rx.recv().await.unwrap().percent, Some(30.0));
        // Held open, as a job holds its log: the next write is seen too.
        write!(file, "{}", tqdm(60)).unwrap();
        file.flush().unwrap();
        assert_eq!(rx.recv().await.unwrap().percent, Some(60.0));
    }

    #[tokio::test]
    async fn no_files_starts_nothing() {
        let follow = follow(Vec::new(), |_| {});
        assert!(!follow.is_active());
    }
}
