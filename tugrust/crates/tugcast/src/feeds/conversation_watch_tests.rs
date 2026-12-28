use super::*;
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::io::Write as _;
use tokio::sync::mpsc::UnboundedReceiver;

const PROMPT: &str = r#"{"type":"user","message":{"content":[{"type":"text","text":"Go."}]}}"#;
const CALL: &str = r#"{"type":"assistant","message":{"stop_reason":"tool_use","content":[]}}"#;
const END: &str = r#"{"type":"assistant","message":{"stop_reason":"end_turn","content":[]}}"#;

fn subject() -> Subject {
    Subject::Entry {
        cycle: "ab".into(),
        n: 1,
    }
}

/// An arc log and two histories on disk, and which of them the arc is on.
struct Files {
    dir: tempfile::TempDir,
    on: Arc<Mutex<Option<Followed>>>,
}

impl Files {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        for name in ["log/arc.log", "a/one.jsonl"] {
            let path = dir.path().join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        }
        let files = Self {
            dir,
            on: Arc::new(Mutex::new(None)),
        };
        files.work_on(&["a/one.jsonl"]);
        files
    }

    fn path(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }

    fn work_on(&self, histories: &[&str]) {
        *self.on.lock() = Some(Followed {
            log: self.path("log/arc.log"),
            histories: histories.iter().map(|name| self.path(name)).collect(),
        });
    }

    fn sources(&self) -> Sources {
        let on = Arc::clone(&self.on);
        Arc::new(move |_| on.lock().clone())
    }

    /// The file, held open for appending as a session holds its history.
    fn open(&self, name: &str) -> std::fs::File {
        let mut file = std::fs::OpenOptions::new();
        file.append(true)
            .create(true)
            .open(self.path(name))
            .unwrap()
    }
}

fn write(file: &mut std::fs::File, lines: &str) {
    writeln!(file, "{lines}").unwrap();
    file.flush().unwrap();
}

fn start(files: &Files) -> (JoinHandle<()>, UnboundedReceiver<Subject>) {
    let (tell, told) = mpsc::unbounded_channel();
    (tokio::spawn(follow(subject(), files.sources(), tell)), told)
}

#[tokio::test]
async fn a_turn_is_told_when_it_ends_and_not_while_it_works() {
    let files = Files::new();
    let mut history = files.open("a/one.jsonl");
    let (task, mut told) = start(&files);
    told.recv()
        .await
        .expect("the watch is answered once it is armed");

    write(&mut history, PROMPT);
    told.recv().await.expect("a turn began");
    // The call and the end are one look or two, and one telling either way.
    write(&mut history, CALL);
    write(&mut history, END);
    told.recv().await.expect("the turn ended");
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    assert!(told.recv().await.is_none(), "the call alone was not news");
}

#[test]
fn a_look_takes_whole_lines_and_says_what_they_hold() {
    let files = Files::new();
    let path = files.path("a/one.jsonl");
    let (half, rest) = END.split_at(20);
    std::fs::write(&path, format!("{CALL}\n{half}")).unwrap();
    let called = CALL.len() as u64 + 1;
    assert_eq!(look_from(&path, 0), (called, false));
    std::fs::write(&path, format!("{CALL}\n{half}{rest}\n")).unwrap();
    let whole = called + END.len() as u64 + 1;
    assert_eq!(look_from(&path, called), (whole, true));
    assert_eq!(look_from(&path, whole), (whole, false), "nothing was added");
    std::fs::write(&path, "").unwrap();
    assert_eq!(look_from(&path, whole), (0, true), "written anew");
    assert_eq!(look_from(&files.path("a/none.jsonl"), 0), (0, false));
}

#[tokio::test]
async fn it_moves_onto_a_new_segment_and_ends_with_the_arc() {
    let files = Files::new();
    let (task, mut told) = start(&files);
    told.recv().await.unwrap();

    // The arc log says so before the new history is on disk.
    files.work_on(&["a/one.jsonl", "a/two.jsonl"]);
    let mut log = files.open("log/arc.log");
    write(&mut log, "a stage was seated");
    told.recv().await.expect("the arc moved on");
    let mut history = files.open("a/two.jsonl");
    write(&mut history, PROMPT);
    told.recv().await.expect("a turn in the new segment");

    *files.on.lock() = None;
    write(&mut log, "the arc joined");
    told.recv().await.expect("the arc ended");
    task.await.expect("and the follow with it");
}

/// A session that dies in a turn writes no end to it: the stop is in the arc
/// log alone, and the files to watch are the ones there were.
#[tokio::test]
async fn a_stop_that_moves_no_file_is_told() {
    let files = Files::new();
    let (_task, mut told) = start(&files);
    told.recv().await.unwrap();
    write(&mut files.open("log/arc.log"), "the arc stopped");
    told.recv().await.expect("the arc stopped");
}

#[tokio::test]
async fn a_history_no_log_line_announced_is_found_in_its_directory() {
    let files = Files::new();
    let (_task, mut told) = start(&files);
    told.recv().await.unwrap();
    files.work_on(&["a/one.jsonl", "a/two.jsonl"]);
    write(&mut files.open("a/two.jsonl"), PROMPT);
    told.recv().await.expect("the new file was followed");
}

/// The service with nothing running it, so what it holds can be looked at.
fn service(
    files: &Files,
) -> (
    ConversationWatchService,
    broadcast::Receiver<AddressedFrame>,
) {
    let (out, frames) = broadcast::channel(16);
    let pages = Arc::new(PageRegistry::new());
    let (service, _) = ConversationWatchService::over(out, pages, files.sources());
    (service, frames)
}

fn from(client_id: u64, payload: Value) -> ClientFrame {
    let payload = serde_json::to_vec(&payload).unwrap();
    ClientFrame {
        client_id,
        frame: Frame::new(FeedId::CONVERSATION_WATCH_QUERY, payload),
    }
}

#[tokio::test]
async fn one_follow_serves_its_pages_and_goes_with_the_last() {
    let files = Files::new();
    let (mut service, mut frames) = service(&files);
    let (tell, mut told) = mpsc::unbounded_channel();
    let ask = |kind: &str| json!({ "type": kind, "cycle": "ab", "entry": 1 });

    service.handle(&from(1, ask("watch")), &tell);
    assert_eq!(told.recv().await, Some(subject()));
    service.handle(&from(2, ask("watch")), &tell);
    assert_eq!(service.held.len(), 1);
    // The second page is answered at once, and it alone.
    let answer = frames.try_recv().unwrap();
    assert_eq!(answer.to, Delivery::Client(2));
    assert_eq!(
        serde_json::from_slice::<Value>(&answer.frame.payload).unwrap(),
        json!({ "type": "changed", "cycle": "ab", "entry": 1 })
    );

    service.handle(&from(1, ask("unwatch")), &tell);
    assert_eq!(service.held.len(), 1);
    service.handle(&from(3, json!({ "type": "reset" })), &tell);
    service.handle(
        &from(3, json!({ "type": "watch", "path": "/etc/passwd" })),
        &tell,
    );
    assert_eq!(service.held.len(), 1, "a page can name no file");
    service.handle(&from(2, json!({ "type": "reset" })), &tell);
    assert!(service.held.is_empty());
    drop(tell);
    assert!(
        told.recv().await.is_none(),
        "the follow ended with its last page"
    );
}
