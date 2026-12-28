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
//! **The watch is [`FileWrites`], which sees every write to a file its writer
//! holds open.** A download's log stays open for the whole job, and a watch
//! that spoke only when it closed would leave the bar at its first reading
//! until the download had finished. A file that does not exist yet when the
//! job starts, or a log rotated under the same name, is picked up when it
//! appears.
//!
//! **A follow lives as long as its job.** [`follow`] answers a [`Follow`] that
//! cancels the watch when it is dropped, and the job's ledger entry holds it,
//! so every path that ends a job — its closing edge, a step's close, a relay
//! that died — ends the follow with it, and none of them has to remember to.

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use tokio_util::sync::{CancellationToken, DropGuard};
use tugcore::progress_line::{ProgressReading, read_progress};

use super::file_writes::FileWrites;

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
    let mut writes = match FileWrites::watch(&files, "job-progress") {
        Ok(writes) => writes,
        Err(error) => {
            tracing::warn!(%error, "job progress: the files could not be watched");
            return Follow::default();
        }
    };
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
                changed = writes.changed() => if changed.is_none() { break },
            }
            tokio::select! {
                _ = task_token.cancelled() => break,
                _ = tokio::time::sleep(DEBOUNCE) => {}
            }
            writes.pending();
        }
    });
    Follow(Some(Arc::new(token.drop_guard())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tokio::sync::mpsc;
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
