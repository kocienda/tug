//! Following the conversation of a running arc: the `CONVERSATION_WATCH` /
//! `CONVERSATION_WATCH_QUERY` pair.
//!
//! A page that has a running arc open asks for it to be followed, and is told
//! when there is something new to read: a turn has ended or begun, or the arc
//! has moved. It then reads the conversation again from
//! `GET /api/conversation`, which decides what may be read. A frame carries no
//! words and names no session.
//!
//! **The files say when.** The histories of the sessions working the arc are
//! watched, with the arc log ([`followed`]), by [`FileWrites`]. A turn writes
//! its history many times before it ends, so what was added is read and only
//! a turn's edge is told. There is no timer, and a watch that cannot be armed
//! logs an error.
//!
//! **A follow moves with its arc.** When the arc log or a history's directory
//! changes, which files there are to watch is asked again, so a stage seated
//! in a new session is followed onto it. It ends with the arc.
//!
//! **A follow lives as long as its readers.** Each subject has one, shared by
//! the pages that asked. `unwatch`, `reset` and a page's departure each take
//! a page away, and the last one ends it.

use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, mpsc};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use tracing::{error, warn};
use tugcast_core::protocol::{FeedId, Frame};
use tugcore::instance::Paths;
use tugcore::session_transcript::conversation::opens_or_ends_a_turn;

use super::file_writes::FileWrites;
use crate::pages::{AddressedFrame, ClientFrame, Delivery, PageRegistry, deliver_to};
use crate::session_ledger::SessionLedger;
use crate::work_conversation::{Followed, Subject, followed};

/// How long a burst of writes is collected into one look.
const DEBOUNCE: Duration = Duration::from_millis(250);

const REQUEST_BUFFER: usize = 32;

/// What a page asks for.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Request {
    Watch { cycle: String, entry: u32 },
    Unwatch { cycle: String, entry: u32 },
    Reset,
}

/// There may be something new to read of this entry's conversation.
#[derive(Serialize)]
struct News<'a> {
    r#type: &'static str,
    cycle: &'a str,
    entry: u32,
}

/// Answers what to watch for a subject: `None` when it is no running arc.
type Sources = Arc<dyn Fn(&Subject) -> Option<Followed> + Send + Sync>;

/// One followed subject. Dropping it ends the follow.
struct Held {
    pages: HashSet<u64>,
    task: JoinHandle<()>,
}

impl Drop for Held {
    fn drop(&mut self) {
        self.task.abort();
    }
}

pub(crate) struct ConversationWatchService {
    out: broadcast::Sender<AddressedFrame>,
    requests: mpsc::Receiver<ClientFrame>,
    pages: Arc<PageRegistry>,
    sources: Sources,
    held: HashMap<Subject, Held>,
}

impl ConversationWatchService {
    /// The service, and the sink the router registers as its input.
    pub(crate) fn new(
        out: broadcast::Sender<AddressedFrame>,
        pages: Arc<PageRegistry>,
        ledger: Arc<SessionLedger>,
    ) -> (Self, mpsc::Sender<ClientFrame>) {
        let sources: Sources =
            Arc::new(move |subject| followed(&Paths::from_env(), &ledger, subject));
        Self::over(out, pages, sources)
    }

    fn over(
        out: broadcast::Sender<AddressedFrame>,
        pages: Arc<PageRegistry>,
        sources: Sources,
    ) -> (Self, mpsc::Sender<ClientFrame>) {
        let (tx, requests) = mpsc::channel(REQUEST_BUFFER);
        let service = Self {
            out,
            requests,
            pages,
            sources,
            held: HashMap::new(),
        };
        (service, tx)
    }

    /// Run until `cancel` fires.
    pub(crate) async fn run(mut self, cancel: CancellationToken) {
        let (tell, mut told) = mpsc::unbounded_channel::<Subject>();
        let mut departures = self.pages.departures();
        loop {
            tokio::select! {
                _ = cancel.cancelled() => break,
                request = self.requests.recv() => match request {
                    Some(request) => self.handle(&request, &tell),
                    None => break,
                },
                departure = departures.recv() => match departure {
                    Ok(page) => self.release(page),
                    // A departure missed would hold that page's follows for
                    // ever, so ask which pages are still here.
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        let live: HashSet<u64> =
                            self.pages.snapshot().iter().map(|p| p.client_id).collect();
                        self.keep(|page| live.contains(page));
                    }
                    Err(broadcast::error::RecvError::Closed) => break,
                },
                Some(subject) = told.recv() => {
                    if let Some(held) = self.held.get(&subject) {
                        self.publish(&subject, deliver_to(held.pages.iter().copied()));
                    }
                }
            }
        }
    }

    fn handle(&mut self, request: &ClientFrame, tell: &mpsc::UnboundedSender<Subject>) {
        let page = request.client_id;
        match serde_json::from_slice(&request.frame.payload) {
            Ok(Request::Watch { cycle, entry }) => {
                self.watch(page, Subject::Entry { cycle, n: entry }, tell);
            }
            Ok(Request::Unwatch { cycle, entry }) => {
                let subject = Subject::Entry { cycle, n: entry };
                if let Some(held) = self.held.get_mut(&subject) {
                    held.pages.remove(&page);
                    if held.pages.is_empty() {
                        self.held.remove(&subject);
                    }
                }
            }
            Ok(Request::Reset) => self.release(page),
            Err(error) => warn!(%error, "CONVERSATION_WATCH_QUERY: not a request"),
        }
    }

    /// Follow `subject` for `page`. Every watch is answered once the files are
    /// watched, so what was written before that is read again and not missed.
    fn watch(&mut self, page: u64, subject: Subject, tell: &mpsc::UnboundedSender<Subject>) {
        if let Some(held) = self.held.get_mut(&subject)
            && !held.task.is_finished()
        {
            held.pages.insert(page);
            self.publish(&subject, Delivery::Client(page));
            return;
        }
        let mut pages = self
            .held
            .remove(&subject)
            .map(|mut held| std::mem::take(&mut held.pages))
            .unwrap_or_default();
        pages.insert(page);
        let task = tokio::spawn(follow(
            subject.clone(),
            Arc::clone(&self.sources),
            tell.clone(),
        ));
        self.held.insert(subject, Held { pages, task });
    }

    fn release(&mut self, page: u64) {
        self.keep(|held| *held != page);
    }

    fn keep(&mut self, stays: impl Fn(&u64) -> bool) {
        self.held.retain(|_, held| {
            held.pages.retain(&stays);
            !held.pages.is_empty()
        });
    }

    fn publish(&self, subject: &Subject, to: Delivery) {
        let Subject::Entry { cycle, n } = subject else {
            return;
        };
        let news = News {
            r#type: "changed",
            cycle,
            entry: *n,
        };
        match serde_json::to_vec(&news) {
            // No receiver is no page to tell.
            Ok(payload) => {
                let frame = Frame::new(FeedId::CONVERSATION_WATCH, payload);
                let _ = self.out.send(AddressedFrame { to, frame });
            }
            Err(error) => error!(%error, "CONVERSATION_WATCH: could not write a frame"),
        }
    }
}

/// Ask `sources` off the runtime: it reads the cycle, the arc log and the ledger.
async fn ask(sources: &Sources, subject: &Subject) -> Option<Followed> {
    let (sources, subject) = (Arc::clone(sources), subject.clone());
    tokio::task::spawn_blocking(move || sources(&subject))
        .await
        .ok()
        .flatten()
}

/// Follow one subject until its arc ends or its watch fails, saying on `tell`
/// each time there may be something new to read.
async fn follow(subject: Subject, sources: Sources, tell: mpsc::UnboundedSender<Subject>) {
    let mut files = ask(&sources, &subject).await;
    // What of each history has been looked at, kept from one watch to the next.
    let mut looked: HashMap<PathBuf, u64> = HashMap::new();
    loop {
        let Some(now) = files else {
            // The arc has ended, and its last turn may be new.
            let _ = tell.send(subject);
            return;
        };
        let watched: Vec<PathBuf> = now.histories.iter().chain([&now.log]).cloned().collect();
        let mut writes = match FileWrites::watch(&watched, "conversation") {
            Ok(writes) => writes,
            Err(error) => {
                error!(%error, ?subject, "CONVERSATION_WATCH: no watch could be armed; the arc is not followed");
                let _ = tell.send(subject);
                return;
            }
        };
        for path in writes.unwatched() {
            error!(path = %path.display(), "CONVERSATION_WATCH: could not watch; what is written there goes unseen");
        }
        for path in &now.histories {
            looked.entry(path.clone()).or_insert_with(|| length(path));
        }
        // It may have moved while the watch was being armed.
        files = ask(&sources, &subject).await;
        if files.as_ref() != Some(&now) {
            continue;
        }
        if tell.send(subject.clone()).is_err() {
            return;
        }
        let mut log = length(&now.log);
        loop {
            let Some(mut changed) = writes.changed().await else {
                error!(
                    ?subject,
                    "CONVERSATION_WATCH: the watch failed; the arc is no longer followed"
                );
                return;
            };
            tokio::time::sleep(DEBOUNCE).await;
            if let Some(more) = writes.pending() {
                changed.names |= more.names;
            }
            let histories = now.histories.clone();
            let look = tokio::task::spawn_blocking(move || {
                let mut news = false;
                for path in &histories {
                    let from = looked.get(path).copied().unwrap_or(0);
                    let (to, edge) = look_from(path, from);
                    looked.insert(path.clone(), to);
                    news |= edge;
                }
                (looked, news)
            });
            let mut news;
            (looked, news) = match look.await {
                Ok(look) => look,
                Err(error) => {
                    error!(%error, ?subject, "CONVERSATION_WATCH: a look failed; the arc is no longer followed");
                    return;
                }
            };
            let logged = length(&now.log);
            if changed.names || logged != log {
                // A turn cut off by a stop has no end in its history, so the
                // log's line is the only word of it.
                news |= logged != log;
                log = logged;
                files = ask(&sources, &subject).await;
                if files.as_ref() != Some(&now) {
                    // Watched again from the top, which tells of it.
                    break;
                }
            }
            if news && tell.send(subject.clone()).is_err() {
                return;
            }
        }
    }
}

fn length(path: &Path) -> u64 {
    std::fs::metadata(path).map_or(0, |meta| meta.len())
}

/// Look at the whole lines added to a history since `from`: how far it has
/// now been looked at, and whether a turn opened or ended there. One that has
/// grown shorter was written anew, which is news in itself.
fn look_from(path: &Path, from: u64) -> (u64, bool) {
    let len = length(path);
    if len <= from {
        return (len, len < from);
    }
    let read = || -> std::io::Result<Vec<u8>> {
        let mut file = std::fs::File::open(path)?;
        file.seek(SeekFrom::Start(from))?;
        let mut added = Vec::new();
        file.read_to_end(&mut added)?;
        Ok(added)
    };
    let Ok(added) = read() else {
        return (from, false);
    };
    let whole = added
        .iter()
        .rposition(|b| *b == b'\n')
        .map_or(0, |at| at + 1);
    let text = String::from_utf8_lossy(&added[..whole]);
    (from + whole as u64, opens_or_ends_a_turn(&text))
}

#[cfg(test)]
#[path = "conversation_watch_tests.rs"]
mod tests;
