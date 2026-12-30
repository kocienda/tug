//! The arc family of CONTROL actions: `bind_arc`, `arc_resume`,
//! `arc_answer`, `arc_keep_stopped`, `arc_run`, `arc_stop`, and `unbind_arc`
//! — a card's mating to an arc, the transport presses that start, resume, and
//! stop it, and the answers to an arc's question — and `resolve_arcs`,
//! the read that says which arc names a project's log holds, and which of
//! them can still be read back.

use super::super::*;
use tugcast_core::ControlAction;
use tugcore::instance::Paths;

/// The phases of an arc stop, in the order [`AgentSupervisor::stop_arc_now`]
/// performs them, named in the user's words. A phase whose act does not run
/// is never entered: a stop that interrupts no turn announces no interrupt.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum StopPhase {
    /// The running turn is being interrupted.
    InterruptingTurn,
    /// tugcode is ending the session's background work.
    EndingBackgroundWork,
    /// The stop waits for the session to go quiet.
    WaitingQuiet,
    /// The card is handed back and the receipt sent.
    HandingBack,
}

impl StopPhase {
    /// The wire string the `arc_stopping` frame and the log lines carry.
    fn as_str(self) -> &'static str {
        match self {
            StopPhase::InterruptingTurn => "interrupting_turn",
            StopPhase::EndingBackgroundWork => "ending_background_work",
            StopPhase::WaitingQuiet => "waiting_quiet",
            StopPhase::HandingBack => "handing_back",
        }
    }
}

/// How long a stop asked for from inside a turn lets that turn run on before
/// interrupting it. The caller is told to end its turn, so this is only met by
/// one that did not.
const SELF_STOP_CEILING: std::time::Duration = std::time::Duration::from_secs(120);

/// Times one arc stop and announces it as it goes. Entering a phase closes
/// the one before it with an `arc.stop_phase` log line and then tells the
/// card, with an `arc_stopping` CONTROL frame, which phase the stop is now
/// in; ending the stop closes the last phase and logs `arc.stop_ended` with
/// the outcome and the total. The frame and the line describe the same
/// transition, so they come from one place and cannot drift apart.
///
/// Telemetry only: it holds an `Instant` and an enum, never a lock, and
/// nothing it does can change a stop's outcome or its record.
struct StopClock {
    arc: String,
    card: Option<String>,
    started: Instant,
    phase: Option<(StopPhase, Instant)>,
}

impl StopClock {
    fn new(arc: &str) -> Self {
        Self {
            arc: arc.to_owned(),
            card: None,
            started: Instant::now(),
            phase: None,
        }
    }

    /// The card the stop resolved to, which every frame is addressed to.
    fn set_card(&mut self, card: &str) {
        self.card = Some(card.to_owned());
    }

    fn card_label(&self) -> &str {
        self.card.as_deref().unwrap_or("-")
    }

    fn close_phase(&mut self) {
        if let Some((phase, since)) = self.phase.take() {
            tracing::info!(
                target: "dev::session-lifecycle",
                event = "arc.stop_phase",
                arc = %self.arc,
                card = %self.card_label(),
                phase = %phase.as_str(),
                ms = since.elapsed().as_millis() as u64,
            );
        }
    }

    /// Close the current phase and announce `phase` to the card, before its
    /// act runs.
    fn enter(&mut self, control_tx: &broadcast::Sender<Frame>, phase: StopPhase) {
        self.close_phase();
        self.phase = Some((phase, Instant::now()));
        if let Some(card) = self.card.as_deref() {
            send_control(
                control_tx,
                serde_json::json!({
                    "action": "arc_stopping",
                    "tug_session_id": card,
                    "arc": self.arc,
                    "phase": phase.as_str(),
                }),
            );
        }
    }

    /// Close the last phase and log how the stop ended and how long it took.
    /// Every exit of a stop passes through here exactly once.
    fn end(&mut self, outcome: &str) {
        self.close_phase();
        tracing::info!(
            target: "dev::session-lifecycle",
            event = "arc.stop_ended",
            arc = %self.arc,
            card = %self.card_label(),
            outcome = %outcome,
            total_ms = self.started.elapsed().as_millis() as u64,
        );
    }
}

/// A `bind_arc` request: which session is taking up which arc, in which
/// project (Spec S03).
pub(in crate::feeds::agent_supervisor) struct BindArcPayload {
    pub(in crate::feeds::agent_supervisor) tug_session_id: String,
    pub(in crate::feeds::agent_supervisor) project_dir: String,
    pub(in crate::feeds::agent_supervisor) arc: String,
}

pub(in crate::feeds::agent_supervisor) fn parse_bind_arc_payload(
    payload: &[u8],
) -> Result<BindArcPayload, ControlError> {
    let value: serde_json::Value =
        serde_json::from_slice(payload).map_err(|_| ControlError::Malformed)?;
    let tug_session_id = value
        .get("tug_session_id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or(ControlError::MissingSessionId)?
        .to_string();
    let project_dir = value
        .get("project_dir")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or(ControlError::InvalidProjectDir {
            reason: "missing_project_dir",
        })?
        .to_string();
    let arc = value
        .get("arc")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or(ControlError::Malformed)?
        .to_string();
    Ok(BindArcPayload {
        tug_session_id,
        project_dir,
        arc,
    })
}

/// An `arc_answer` request: `bind_arc`'s three fields and the user's answer —
/// a choice's label, or the reply they typed.
pub(in crate::feeds::agent_supervisor) fn parse_arc_answer_payload(
    payload: &[u8],
) -> Result<(BindArcPayload, String), ControlError> {
    let arc = parse_bind_arc_payload(payload)?;
    let value: serde_json::Value =
        serde_json::from_slice(payload).map_err(|_| ControlError::Malformed)?;
    let answer = value
        .get("answer")
        .and_then(|v| v.as_str())
        .ok_or(ControlError::Malformed)?
        .to_string();
    Ok((arc, answer))
}

/// A `resolve_arcs` request: the project whose arc log to read, and the arc
/// names to answer for. The error is the message `resolve_arcs_err` carries.
fn parse_resolve_arcs_payload(payload: &[u8]) -> Result<(String, Vec<String>), String> {
    /// The most names one request may ask after.
    const MAX_NAMES: usize = 512;
    let value: serde_json::Value = serde_json::from_slice(payload)
        .map_err(|_| "resolve_arcs payload is not valid JSON".to_owned())?;
    let project_dir = value
        .get("project_dir")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "resolve_arcs payload is missing project_dir".to_owned())?
        .to_owned();
    let names = value
        .get("names")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "resolve_arcs payload is missing names".to_owned())?
        .iter()
        .filter_map(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .take(MAX_NAMES)
        .map(str::to_owned)
        .collect();
    Ok((project_dir, names))
}

/// This checkout's arc log, split by arc name, read again only when the file
/// moved.
///
/// A transcript cites the same few arcs over and over as it scrolls, and the
/// log runs to megabytes in a long-lived checkout, so the split is kept per
/// log path and reused while the file's modification time and length are the
/// ones it was read at. A missing log is an empty index, as it is to every
/// reader.
fn arc_log_index(paths: &Paths, repo_root: &std::path::Path) -> Arc<tugarc_core::log::ArcLogIndex> {
    type Stamp = (Option<std::time::SystemTime>, u64);
    type Kept = (Stamp, Arc<tugarc_core::log::ArcLogIndex>);
    static INDEXES: std::sync::LazyLock<parking_lot::Mutex<HashMap<std::path::PathBuf, Kept>>> =
        std::sync::LazyLock::new(Default::default);
    let path = tugtool_core::paths::arc_log_path_at(paths, repo_root);
    let stamp: Stamp = std::fs::metadata(&path)
        .map(|m| (m.modified().ok(), m.len()))
        .unwrap_or((None, 0));
    if let Some((seen, index)) = INDEXES.lock().get(&path) {
        if *seen == stamp {
            return Arc::clone(index);
        }
    }
    let index = Arc::new(tugarc_core::log::ArcLogIndex::new(
        &std::fs::read_to_string(&path).unwrap_or_default(),
    ));
    INDEXES.lock().insert(path, (stamp, Arc::clone(&index)));
    index
}

/// The `resolve_arcs_ok` body for `names` over an arc log: each asked name in
/// exactly one of `found` and `missing`, with its newest generation's start
/// and a joined arc's squash sha beside its fate.
///
/// Each name is read from its own lines alone ([`tugarc_core::log::ArcLogLines`]),
/// which is all its fate and its start depend on: over an
/// [`tugarc_core::log::ArcLogIndex`] a name costs a lookup, where over the
/// whole text it costs a walk of the log, once for the fates and again per
/// name.
///
/// A name the log's fates omit — a discarded arc — is found as `discarded`
/// when an archive entry or its `.tug/arcs/<name>/` still holds its documents,
/// which is exactly when `arc show` reads it back; otherwise it is missing.
fn resolve_arcs_body(
    paths: &Paths,
    repo_root: &std::path::Path,
    project_dir: &str,
    names: &[String],
    log: &(impl tugarc_core::log::ArcLogLines + ?Sized),
) -> serde_json::Value {
    let mut found = Vec::new();
    let mut missing = Vec::new();
    for name in names {
        let lines = log.lines_of(name);
        let created = tugarc_core::log::generation_started_at(lines, name);
        match tugarc_core::log::arc_fates(lines).get(name) {
            Some(tugarc_core::log::ArcFate::Live) => {
                found.push(serde_json::json!({
                    "name": name,
                    "fate": "live",
                    "created": created,
                }));
            }
            Some(tugarc_core::log::ArcFate::Joined { sha }) => {
                found.push(serde_json::json!({
                    "name": name,
                    "fate": "joined",
                    "join_sha": sha,
                    "created": created,
                }));
            }
            None => {
                let entry = tugarc_core::archive::entry(paths, repo_root, name, None);
                let kept = tugarc_core::ops::documents_dir(repo_root, name).is_dir();
                if entry.is_none() && !kept {
                    missing.push(name.clone());
                    continue;
                }
                let created = created.or_else(|| entry.map(|e| e.created));
                found.push(serde_json::json!({
                    "name": name,
                    "fate": "discarded",
                    "created": created,
                }));
            }
        }
    }
    serde_json::json!({
        "action": "resolve_arcs_ok",
        "project_dir": project_dir,
        // [L29]: the asked checkout through the gateway, which is the form a
        // card's workspace key takes, so the deck tells `here` from
        // `elsewhere` canonical to canonical rather than by raw spelling.
        "project_key": crate::path_resolver::CanonicalPath::from_raw(repo_root).as_str(),
        "found": found,
        "missing": missing,
    })
}

impl AgentSupervisor {
    /// The arc family's share of [`AgentSupervisor::handle_control`]: the
    /// same arms, the same replies, reached through one delegating arm there.
    pub(in crate::feeds::agent_supervisor) async fn handle_arc_control(
        &self,
        action: ControlAction,
        payload: &[u8],
    ) -> ControlOutcome {
        let result: Result<(), ControlError> = match action {
            ControlAction::BindArc => match parse_bind_arc_payload(payload) {
                Ok(parsed) => {
                    self.do_bind_arc(&parsed).await;
                    Ok(())
                }
                Err(e) => return ControlOutcome::Error(e),
            },
            // Same payload as `bind_arc`, deliberately: a resume *is* a bind
            // with the stop cleared first, so a second shape would be a
            // second spelling of one fact.
            ControlAction::ArcResume => match parse_bind_arc_payload(payload) {
                Ok(parsed) => {
                    let _ = self.do_arc_resume(&parsed).await;
                    Ok(())
                }
                Err(e) => return ControlOutcome::Error(e),
            },
            // A resume with the answer written first ([B06]), so it answers
            // on the resume's own pair and the deck settles the press as one.
            ControlAction::ArcAnswer => match parse_arc_answer_payload(payload) {
                Ok((parsed, answer)) => {
                    let _ = self.do_arc_resume_with(&parsed, Some(answer)).await;
                    Ok(())
                }
                Err(e) => return ControlOutcome::Error(e),
            },
            ControlAction::ArcKeepStopped => match parse_bind_arc_payload(payload) {
                Ok(parsed) => {
                    self.do_arc_keep_stopped(&parsed).await;
                    Ok(())
                }
                Err(e) => return ControlOutcome::Error(e),
            },
            // The same payload, and nothing beside it. The open reads the
            // arc's kind off its documents ([P03]), so a press that computed
            // one and sent it would be a control owning a fact about the
            // responder's data.
            ControlAction::ArcRun => match parse_bind_arc_payload(payload) {
                Ok(parsed) => {
                    self.do_arc_run(&parsed).await;
                    Ok(())
                }
                Err(e) => return ControlOutcome::Error(e),
            },
            // And once more for the stop, which names no kind: the arc it
            // stops is the one the card is already running.
            ControlAction::ArcStop => match parse_bind_arc_payload(payload) {
                Ok(parsed) => {
                    self.do_arc_stop(&parsed).await;
                    Ok(())
                }
                Err(e) => return ControlOutcome::Error(e),
            },
            ControlAction::UnbindArc => match parse_tug_session_id_payload(payload) {
                Ok(session_id) => {
                    self.do_unbind_arc(session_id.as_str()).await;
                    Ok(())
                }
                Err(e) => return ControlOutcome::Error(e),
            },
            // A malformed ask is answered in its own vocabulary rather than
            // as a router error, so the deck's store can settle every name it
            // was holding pending instead of waiting on a reply that never
            // comes.
            ControlAction::ResolveArcs => match parse_resolve_arcs_payload(payload) {
                Ok((project_dir, names)) => {
                    self.do_resolve_arcs(project_dir, names).await;
                    Ok(())
                }
                Err(message) => {
                    send_control(
                        &self.control_tx,
                        serde_json::json!({
                            "action": "resolve_arcs_err",
                            "message": message,
                        }),
                    );
                    Ok(())
                }
            },
            _ => return ControlOutcome::PassThrough,
        };

        match result {
            Ok(()) => ControlOutcome::Handled,
            Err(e) => ControlOutcome::Error(e),
        }
    }

    /// Answer "which of these arc names does this project's log hold, and
    /// what became of each?" — the read behind an `arc:` reference.
    ///
    /// An arc's existence is recorded only in the project's arc log, which
    /// the deck cannot read, so the deck asks here, the way it asks
    /// `resolve_sessions` about a cited session. A missing log is not an
    /// error: it answers every name missing, because a project that never
    /// ran an arc holds none. The read walks a file, so it runs off the
    /// reactor, and so do the archive and documents reads beside it.
    async fn do_resolve_arcs(&self, project_dir: String, names: Vec<String>) {
        let reply_dir = project_dir.clone();
        let body = tokio::task::spawn_blocking(move || {
            let paths = Paths::from_env();
            let repo = std::path::Path::new(&project_dir);
            let index = arc_log_index(&paths, repo);
            resolve_arcs_body(&paths, repo, &project_dir, &names, index.as_ref())
        })
        .await
        .unwrap_or_else(|err| {
            serde_json::json!({
                "action": "resolve_arcs_err",
                "project_dir": reply_dir,
                "message": format!("resolve_arcs task failed: {err}"),
            })
        });
        send_control(&self.control_tx, body);
    }

    /// Handle a `bind_arc` CONTROL request (Spec S03): mate a session to an
    /// arc. Shares its ledger half with `POST /api/arc` so a bind issued
    /// from a card and one issued from the CLI cannot diverge.
    ///
    /// Broadcasts `bind_arc_ok {tug_session_id, arc_id, arc_name}` or
    /// `bind_arc_err {reason}`, and fires the aggregate changeset bump on
    /// success — the same bump a landing fires, so the Changes card recomposes
    /// with the new mating.
    async fn do_bind_arc(&self, request: &BindArcPayload) {
        let Some(ledger) = self.session_ledger.clone() else {
            Self::send_bind_arc_err(&self.control_tx, &request.tug_session_id, "no_ledger");
            return;
        };
        // The gateway ([L29]) — the same resolution `/api/arc` applies, so
        // both surfaces open the same repo for the same spelling.
        let project = crate::path_resolver::resolve_to_claude_form(std::path::Path::new(
            &request.project_dir,
        ));
        let session = request.tug_session_id.clone();
        let arc = request.arc.clone();
        let outcome = tokio::task::spawn_blocking(move || {
            crate::arc_api::bind(&ledger, &project, &session, &arc)
        })
        .await;

        match outcome {
            Ok(crate::arc_api::ArcApiOutcome::Bound {
                session_id,
                arc_id,
                arc_name,
            }) => {
                self.registry.changeset_all_bump().notify_one();
                // The segment the write landed on, not the one the request
                // named — see the door's own note on the expansion.
                //
                // No routing halves: this door binds a segment the card is
                // already seated on, so the deck's own walk resolves it. The
                // seat is the one caller whose segment the deck has never met.
                broadcast_bind_arc_ok(
                    &self.control_tx,
                    &session_id,
                    &arc_id,
                    &arc_name,
                    None,
                    None,
                );
            }
            Ok(crate::arc_api::ArcApiOutcome::UnknownSession) => {
                Self::send_bind_arc_err(
                    &self.control_tx,
                    &request.tug_session_id,
                    "unknown_session",
                );
            }
            Ok(crate::arc_api::ArcApiOutcome::Error(detail)) => {
                Self::send_bind_arc_err(&self.control_tx, &request.tug_session_id, &detail);
            }
            Ok(_) => {}
            Err(join_err) => {
                Self::send_bind_arc_err(
                    &self.control_tx,
                    &request.tug_session_id,
                    &format!("bind task failed: {join_err}"),
                );
            }
        }
    }

    /// Bind the calling session to the arc a door prompt named, at submit
    /// time — the same ledger half `do_bind_arc` and `/api/arc` share, so a
    /// bind from the keystroke, from the card, and from the CLI cannot
    /// diverge. A bind mints the arc's *id*, not its directory, and the
    /// aggregate lists an arc by its branch or its directory — neither of
    /// which a just-typed name has — so on success this also makes the
    /// documents directory, the same empty directory `arc documents
    /// --ensure` is about to make, which is what puts the arc on the wire
    /// for the card to read `ARC` against ([F03]).
    ///
    /// A refusal is logged and nothing else. This bind is a head start on the
    /// one the door's own first command makes with `arc documents --ensure
    /// --bind`, and that one reports its refusal on the transcript where the
    /// model reads it; raising a card bulletin here as well would say the
    /// same thing twice, once to nobody.
    pub(in crate::feeds::agent_supervisor) async fn bind_arc_at_the_door(
        &self,
        tug_session_id: &TugSessionId,
        entry_arc: &Arc<Mutex<LedgerEntry>>,
        arc: &str,
    ) {
        let Some(ledger) = self.session_ledger.clone() else {
            return;
        };
        let project_dir = entry_arc.lock().await.project_dir.clone();
        // The gateway ([L29]) — the same resolution every other bind applies.
        let project = crate::path_resolver::resolve_to_claude_form(&project_dir);
        let session = tug_session_id.as_str().to_string();
        let name = arc.to_string();
        let outcome = tokio::task::spawn_blocking(move || {
            let outcome = crate::arc_api::bind(&ledger, &project, &session, &name);
            if matches!(outcome, crate::arc_api::ArcApiOutcome::Bound { .. }) {
                let dir = tugarc_core::documents_dir(&project, &name);
                match std::fs::create_dir_all(&dir) {
                    Ok(()) => tugarc_core::ensure_tug_excluded(&project),
                    Err(err) => warn!(
                        error = %err,
                        dir = %dir.display(),
                        "door prompt: bound, but could not make the documents directory",
                    ),
                }
            }
            outcome
        })
        .await;
        match outcome {
            Ok(crate::arc_api::ArcApiOutcome::Bound {
                session_id,
                arc_id,
                arc_name,
            }) => {
                self.registry.changeset_all_bump().notify_one();
                broadcast_bind_arc_ok(
                    &self.control_tx,
                    &session_id,
                    &arc_id,
                    &arc_name,
                    None,
                    None,
                );
            }
            Ok(crate::arc_api::ArcApiOutcome::Error(detail)) => {
                warn!(
                    tug_session_id = %tug_session_id,
                    arc,
                    detail,
                    "door prompt: bind refused; the door's own bind will say so",
                );
            }
            Ok(_) => {}
            Err(join_err) => {
                warn!(
                    tug_session_id = %tug_session_id,
                    arc,
                    error = %join_err,
                    "door prompt: bind task failed",
                );
            }
        }
    }

    /// Handle an `arc_resume` CONTROL request: pick a stopped arc back up on
    /// the card that sent it — the Resume button in a stop receipt's own row.
    ///
    /// Broadcasts **two** frames on success, because two things happened.
    /// `bind_arc_ok` is the mating, and it is the same fact through either
    /// door — a deck that learned about a bind from one door and not the
    /// other wears a chip that disagrees with the ledger. `arc_resume_ok` is
    /// the answer to the press, which is what lets the button stop being
    /// pending. A refusal sends `arc_resume_err` only: nothing was mated, so
    /// there is no mating to announce.
    ///
    /// Returns the refusal's reason, the one `arc_resume_err` carried, so a
    /// caller resuming on the user's behalf knows the arc was not picked up.
    pub(in crate::feeds::agent_supervisor) async fn do_arc_resume(
        &self,
        request: &BindArcPayload,
    ) -> Result<(), String> {
        self.do_arc_resume_with(request, None).await
    }

    /// [`Self::do_arc_resume`] with an answer written before the resume when
    /// the press was a choice or a sent reply — the `arc_answer` action.
    /// One handler for both, so an answered resume can never be answered on
    /// a different pair than a bare one.
    async fn do_arc_resume_with(
        &self,
        request: &BindArcPayload,
        answer: Option<String>,
    ) -> Result<(), String> {
        let Some(ledger) = self.session_ledger.clone() else {
            Self::send_arc_resume_err(
                &self.control_tx,
                &request.tug_session_id,
                &request.arc,
                "no_ledger",
            );
            return Err("no_ledger".to_owned());
        };
        // The gateway ([L29]) — the same resolution `bind_arc` and
        // `/api/arc` apply, so all three open the same repo for one spelling.
        let project = crate::path_resolver::resolve_to_claude_form(std::path::Path::new(
            &request.project_dir,
        ));
        let session = request.tug_session_id.clone();
        let arc = request.arc.clone();
        let outcome = tokio::task::spawn_blocking(move || match answer {
            Some(answer) => crate::arc_api::arc_answer(&ledger, &project, &session, &arc, &answer),
            None => crate::arc_api::arc_resume(&ledger, &project, &session, &arc),
        })
        .await;

        match outcome {
            Ok(crate::arc_api::ArcApiOutcome::Bound {
                session_id,
                arc_id,
                arc_name,
            }) => {
                self.registry.changeset_all_bump().notify_one();
                broadcast_bind_arc_ok(
                    &self.control_tx,
                    &session_id,
                    &arc_id,
                    &arc_name,
                    None,
                    None,
                );
                Self::send_arc_resume_ok(&self.control_tx, &session_id, &arc_name);
                Ok(())
            }
            Ok(crate::arc_api::ArcApiOutcome::UnknownSession) => {
                Self::send_arc_resume_err(
                    &self.control_tx,
                    &request.tug_session_id,
                    &request.arc,
                    "unknown_session",
                );
                Err("unknown_session".to_owned())
            }
            Ok(crate::arc_api::ArcApiOutcome::Error(detail)) => {
                Self::send_arc_resume_err(
                    &self.control_tx,
                    &request.tug_session_id,
                    &request.arc,
                    &detail,
                );
                Err(detail)
            }
            // A resume answers Bound or refuses; any other outcome bound
            // nothing.
            Ok(_) => Err("unexpected outcome".to_owned()),
            Err(join_err) => {
                let reason = format!("resume task failed: {join_err}");
                Self::send_arc_resume_err(
                    &self.control_tx,
                    &request.tug_session_id,
                    &request.arc,
                    &reason,
                );
                Err(reason)
            }
        }
    }

    /// Handle an `arc_keep_stopped` CONTROL request: the Keep Stopped press on
    /// a stop receipt's question ([B05]).
    ///
    /// Nothing about the arc moves, so nothing is mated and nothing is
    /// broadcast beyond the answer to the press. The row that folds the
    /// question away is the `arc-left-stopped` line itself, which the arc
    /// notes observer paints on every card bound to the arc — the record, not
    /// this handler, is what the card reads.
    async fn do_arc_keep_stopped(&self, request: &BindArcPayload) {
        let reply = |action: &str, reason: Option<&str>| {
            let mut body = serde_json::json!({
                "action": action,
                "tug_session_id": request.tug_session_id,
                "arc": request.arc,
            });
            if let Some(reason) = reason {
                body["reason"] = serde_json::json!(reason);
            }
            send_control(&self.control_tx, body);
        };
        let Some(ledger) = self.session_ledger.clone() else {
            reply("arc_keep_stopped_err", Some("no_ledger"));
            return;
        };
        let project = crate::path_resolver::resolve_to_claude_form(std::path::Path::new(
            &request.project_dir,
        ));
        let session = request.tug_session_id.clone();
        let arc = request.arc.clone();
        let outcome = tokio::task::spawn_blocking(move || {
            crate::arc_api::arc_keep_stopped(&ledger, &project, &session, &arc)
        })
        .await;
        match outcome {
            Ok(crate::arc_api::ArcApiOutcome::LeftStopped { .. }) => {
                self.registry.changeset_all_bump().notify_one();
                reply("arc_keep_stopped_ok", None);
            }
            Ok(crate::arc_api::ArcApiOutcome::UnknownSession) => {
                reply("arc_keep_stopped_err", Some("unknown_session"));
            }
            Ok(crate::arc_api::ArcApiOutcome::Error(detail)) => {
                reply("arc_keep_stopped_err", Some(&detail));
            }
            Ok(_) => {}
            Err(join_err) => {
                reply(
                    "arc_keep_stopped_err",
                    Some(&format!("keep-stopped task failed: {join_err}")),
                );
            }
        }
    }

    /// Perform a stop the blocking half already decided on — a protocol with
    /// an end, whose answer follows the stop rather than the decision.
    ///
    /// In order, each awaited ([P06]): mark the arc `stopping`; resolve the
    /// card; interrupt the turn if one is running; tell tugcode to end the
    /// session's background work and sweep its claude's process group; wait
    /// for the session to read [`LedgerEntry::is_quiet`]; evict the runner's
    /// memory; and only then hand the card back, send the receipt, and append
    /// the `arc-stop` line. The record is the **last** thing a stop writes,
    /// so `Ok(())` — and the `arc_stop_ok` the caller sends on it — means the
    /// arc has stopped rather than that a line was appended, which is the
    /// [L31] fault this control exists to remove.
    ///
    /// **The wait is bounded** by `[tugtool.arc] arc_stop_ceiling_secs`,
    /// thirty seconds by default — above tugcode's own teardown ladder with
    /// margin. A wait that runs out returns `Err("stop stalled at: quiet")`
    /// having appended the abandon line, so the mark never outlives the press
    /// ([P03]) and no `arc-stop` is written over an arc that may still be
    /// running. Every other refusal here leaves the record in the same state:
    /// marked, then abandoned, and stopped by nothing.
    ///
    /// **Every stop announces and times its phases.** As it enters each of
    /// `interrupting_turn` (only when a running turn is interrupted),
    /// `ending_background_work`, `waiting_quiet` and `handing_back`, the
    /// stop sends an `arc_stopping` CONTROL frame addressed to the **card**,
    /// and as each closes it logs an `arc.stop_phase` line with the phase's
    /// milliseconds; every exit, refusals included, logs one
    /// `arc.stop_ended` line with the outcome and the stop's total. Both come
    /// from here, so every door that stops an arc emits them.
    ///
    /// Lifted here from `server.rs`'s `ArcStopped` arm so both doors — the
    /// HTTP route the CLI posts to and the CONTROL frame the transport
    /// control sends — take one path ([P03]).
    ///
    /// **`halt` is what makes Stop a button rather than a request.** With a
    /// turn running on the bound session, `arc_stop` dispatches the deck's own
    /// `interrupt` frame first, so the work ends now rather than at the end of
    /// a turn that may have minutes left in it ([B06]). `arc_ask` passes
    /// `false`: a stage ending its own turn over a question is mid-sentence,
    /// and interrupting it would truncate the very thing the receipt exists to
    /// carry.
    ///
    /// That claim — that `halt` dispatches the deck's own `interrupt` — is
    /// true only of the frame this function now addresses to the **card**.
    ///
    /// **A stop asked for from inside the turn waits for the turn**
    /// ([`Halt::AtTurnEnd`]). The mark is up while it waits, so the wheel
    /// prompts nothing at the boundary, and the teardown meets an idle
    /// session. The turn ends as it would have, with no killed call and no
    /// error. One that has not ended by [`SELF_STOP_CEILING`] is interrupted,
    /// so the stop still lands.
    ///
    /// **The identity model: the decide half keeps the segment, the perform
    /// half addresses the card** ([P01]). `session` arrives as whatever
    /// `arc_api::arc_stop` resolved, which is the arc line's live *segment* —
    /// the vocabulary `bound_session_by_arc` is keyed by. The supervisor
    /// ledger is keyed by the **card's** own tug session id, which never
    /// moves; a rotation mints a segment and records it as the entry's
    /// `engine_session_id`, so after any stage dispatch the live segment is an
    /// id no supervisor entry wears. Every effect below — reading
    /// `turn_active`, the `interrupt` frame, the hand-back and the receipt
    /// `stop_arc_for_session` sends — therefore converts back through
    /// [`Self::card_entry_for_segment`] first, and a segment no live card
    /// wears is `Err("no_card")` ahead of every other act rather than a green
    /// answer over an arc still running.
    ///
    /// `question` is written as an `arc-note` **before** the stop, because the
    /// receipt is composed from the record the stop path re-reads — a note
    /// written after would arrive too late to be spoken. Best-effort like
    /// every other append: a note that does not land costs the receipt its
    /// question, never the stop.
    ///
    /// Returns `Err("no_wheel")` when the wheel was never set, having stopped
    /// nothing. That is not a formality: the caller has an answer frame to
    /// send, and a `_ok` over a stop that did not happen would settle the
    /// button green over an arc still running — the [L31] fault this control
    /// exists to remove.
    pub(crate) async fn stop_arc_now(
        &self,
        session: &str,
        project: &std::path::Path,
        arc: &str,
        terms: StopTerms<'_>,
    ) -> Result<(), &'static str> {
        // The clock starts before the mark, so its total is the same window
        // the arc log's stopping-to-stop gap measures.
        let mut clock = StopClock::new(arc);
        // The mark, before anything else ([P02]). From here to the last line
        // the record says a stop is under way, so no reader has to infer it
        // from a silence that now lasts seconds rather than milliseconds, and
        // every exit below goes through `abandon` or through the `arc-stop`
        // line, both of which clear it ([P03]).
        if let Err(e) =
            tugarc_core::arc::append_arc_stopping(&Paths::from_env(), project, arc, terms.stage)
        {
            warn!(
                arc = %arc,
                error = %e,
                "could not mark the arc as stopping; the stop runs unguarded",
            );
        }
        let abandon = |reason: &'static str| -> Result<(), &'static str> {
            if let Err(e) = tugarc_core::arc::append_arc_stopping_abandoned(
                &Paths::from_env(),
                project,
                arc,
                terms.stage,
            ) {
                warn!(
                    arc = %arc,
                    error = %e,
                    "could not clear the stopping mark on an abandoned stop",
                );
            }
            Err(reason)
        };
        let Some((card_session, entry)) = self.card_entry_for_segment(session).await else {
            warn!(
                arc = %arc,
                segment = %session,
                "no live card wears this session, so the stop was not performed",
            );
            clock.end("no_card");
            return abandon("no_card");
        };
        clock.set_card(card_session.as_str());
        let Some(wheel) = self.wheel.as_ref() else {
            warn!(
                arc = %arc,
                "no wheel is attached, so the stop was not performed",
            );
            clock.end("no_wheel");
            return abandon("no_wheel");
        };
        if let Some(question) = terms.question {
            if let Err(e) = tugarc_core::arc::append_arc_ask(
                &Paths::from_env(),
                project,
                arc,
                question,
                terms.choices,
                terms.detail.unwrap_or(&tugarc_core::AskDetail::default()),
            ) {
                warn!(
                    arc = %arc,
                    error = %e,
                    "could not record the question a stage stopped over",
                );
            }
        }

        let halt_now = match terms.halt {
            Halt::Now => true,
            Halt::AtTurnEnd => !Self::await_turn_end(&entry, SELF_STOP_CEILING).await,
            Halt::No => false,
        };
        if halt_now {
            let turn_active = entry.lock().await.turn_active();
            if turn_active {
                tracing::info!(arc = %arc, "stop halts a running turn");
                clock.enter(&self.control_tx, StopPhase::InterruptingTurn);
                self.dispatch_one(code_input_frame(&serde_json::json!({
                    "type": "interrupt",
                    "tug_session_id": card_session.as_str(),
                })))
                .await;
            }
        }

        // Rung two: tugcode ends the rest of it ([P04]). The open jobs ride
        // the verb because the supervisor is the only holder of that set —
        // tugcode keeps none — and each gets a best-effort `stop_task` before
        // the group is reaped ([P12]). Read under a short lock, with the
        // guard dropped before anything is awaited (Risk R01).
        let task_ids: Vec<String> = entry.lock().await.open_jobs.keys().cloned().collect();
        clock.enter(&self.control_tx, StopPhase::EndingBackgroundWork);
        self.dispatch_one(code_input_frame(&serde_json::json!({
            "type": "stop_all_work",
            "tug_session_id": card_session.as_str(),
            "task_ids": task_ids,
        })))
        .await;

        // Rung three: wait for it to be true. The ceiling is the project's,
        // and a wait that runs out is an abandoned stop naming the rung it
        // stalled on — never a green answer over an arc still running.
        clock.enter(&self.control_tx, StopPhase::WaitingQuiet);
        let ceiling = {
            let project = project.to_path_buf();
            tokio::task::spawn_blocking(move || {
                tugtool_core::config::Config::load_from_project(&project)
                    .unwrap_or_default()
                    .tugtool
                    .arc
                    .stop_ceiling()
            })
            .await
            .unwrap_or_else(|_| tugtool_core::config::ArcConfig::default().stop_ceiling())
        };
        if !Self::await_quiet(&entry, ceiling).await {
            warn!(
                arc = %arc,
                card = %card_session,
                ceiling_secs = ceiling.as_secs(),
                "the session never went quiet, so the stop is abandoned rather \
                 than reported as one that landed",
            );
            clock.end("stop stalled at: quiet");
            return abandon("stop stalled at: quiet");
        }

        // Only now is the card genuinely the user's again, which is what
        // earns the `HandBack::Send` below.
        //
        // Evict the runner's memory of the arc before the record moves, as
        // the wheel's own stops do ([P11]). There is no `ArcReading` here to
        // seed the marks from, so they are read from the entry and the arc's
        // ledger at stop time; an arc whose ledger cannot be read seeds
        // `None`, which the runner reads as a stop it did not watch and
        // invents no baseline for.
        clock.enter(&self.control_tx, StopPhase::HandingBack);
        let wake_turns_ended = entry.lock().await.wake_turns_ended;
        let done_count = {
            let (project, arc) = (project.to_path_buf(), arc.to_owned());
            tokio::task::spawn_blocking(move || {
                crate::feeds::arc_runner::done_count_for(&project, &arc)
            })
            .await
            .ok()
            .flatten()
        };
        crate::feeds::arc_runner::evict_for_stop(
            &wheel.arc_memory,
            &crate::feeds::arc_runner::arc_key_for(project, arc),
            done_count.map(|done_count| crate::feeds::arc_runner::StopMarks {
                wake_turns_ended,
                done_count,
            }),
        )
        .await;
        // And the wait board beside it. `evict_for_stop` is keyed by the arc
        // key and clears nothing there — the board is keyed by the seat ([P02])
        // — so this is its own line rather than something that verb could do.
        // Without it a stop taken through this path leaves the card and
        // `arc status` both saying the wheel is still waiting on a run that has
        // ended.
        crate::feeds::arc_runner::clear_wait(session);

        crate::feeds::arc_runner::stop_arc_for_session(
            self,
            wheel,
            &card_session,
            project,
            arc,
            terms.stage,
            terms.reason,
            crate::feeds::arc_runner::StopDelivery {
                hand_back: crate::feeds::arc_runner::HandBack::Send,
                record: true,
            },
        )
        .await;
        self.registry.changeset_all_bump().notify_one();
        clock.end("landed");
        Ok(())
    }

    /// Wait until `entry` reads [`LedgerEntry::is_quiet`], or until `ceiling`
    /// runs out. Answers whether it went quiet ([P05]).
    ///
    /// **Watched, not polled.** The two facts `is_quiet` reads move at exactly
    /// three edges, and every one of them notifies the entry's `quiesced`
    /// handle from inside the guard that moved them. A loop that re-read the
    /// entry on a timer would be the shape this project refuses, and it would
    /// answer later than this does.
    ///
    /// **Arm, then re-check, then await** — in that order, and the order is
    /// the whole of it. `Notify::notify_waiters` wakes only waiters already
    /// registered, so a check made before registering leaves a window in
    /// which the edge fires, wakes nobody, and the wait then sleeps to its
    /// ceiling over a session that went quiet milliseconds ago.
    /// [`tokio::sync::Notified::enable`] registers without waiting, which is
    /// what lets the check happen after registration and before the await.
    ///
    /// **No guard is held across an await** (Risk R01). The `Notify` handle
    /// and every read of `is_quiet` take the entry lock and drop it again;
    /// the map lock is never involved at all. The frames that make a session
    /// quiet are folded by the merger task, which needs both locks, so a wait
    /// holding either would be waiting on itself.
    ///
    /// A missed notify degrades to a late `false` rather than a hang, because
    /// the whole loop runs inside one `tokio::time::timeout`. That is the one
    /// direction this wait is allowed to fail in.
    pub(in crate::feeds::agent_supervisor) async fn await_quiet(
        entry: &Arc<Mutex<LedgerEntry>>,
        ceiling: std::time::Duration,
    ) -> bool {
        Self::await_edge(entry, ceiling, LedgerEntry::is_quiet).await
    }

    /// [`Self::await_quiet`] for the turn alone: background jobs and queued
    /// commands do not hold it.
    pub(in crate::feeds::agent_supervisor) async fn await_turn_end(
        entry: &Arc<Mutex<LedgerEntry>>,
        ceiling: std::time::Duration,
    ) -> bool {
        Self::await_edge(entry, ceiling, |e| !e.turn_active()).await
    }

    /// The wait under both, on a fact that moves only at the edges `quiesced`
    /// is notified on.
    async fn await_edge(
        entry: &Arc<Mutex<LedgerEntry>>,
        ceiling: std::time::Duration,
        met: impl Fn(&LedgerEntry) -> bool,
    ) -> bool {
        let quiesced = Arc::clone(&entry.lock().await.quiesced);
        tokio::time::timeout(ceiling, async {
            loop {
                let notified = quiesced.notified();
                tokio::pin!(notified);
                notified.as_mut().enable();
                if met(&*entry.lock().await) {
                    return;
                }
                notified.await;
            }
        })
        .await
        .is_ok()
    }

    /// Handle an `arc_run` CONTROL request (Spec S02): start an arc on the
    /// calling card, opening it first when it has never run.
    ///
    /// The mating is announced with the same `bind_arc_ok` a bind broadcasts,
    /// because it *is* one — the `arc_run_ok` beside it is the press's own
    /// answer, which the transport control settles on.
    async fn do_arc_run(&self, request: &BindArcPayload) {
        let Some(ledger) = self.session_ledger.clone() else {
            Self::send_arc_run_err(
                &self.control_tx,
                &request.tug_session_id,
                &request.arc,
                "no_ledger",
            );
            return;
        };
        // The gateway ([L29]) — the same resolution `bind_arc` and `/api/arc`
        // apply, so all three open the same repo for one spelling.
        let project = crate::path_resolver::resolve_to_claude_form(std::path::Path::new(
            &request.project_dir,
        ));
        let session = request.tug_session_id.clone();
        let arc = request.arc.clone();
        let outcome = tokio::task::spawn_blocking(move || {
            crate::arc_api::arc_run(&ledger, &project, &session, &arc)
        })
        .await;

        match outcome {
            Ok(crate::arc_api::ArcApiOutcome::Bound {
                session_id,
                arc_id,
                arc_name,
            }) => {
                self.registry.changeset_all_bump().notify_one();
                broadcast_bind_arc_ok(
                    &self.control_tx,
                    &session_id,
                    &arc_id,
                    &arc_name,
                    None,
                    None,
                );
                Self::send_arc_run_ok(&self.control_tx, &session_id, &arc_name);
            }
            Ok(crate::arc_api::ArcApiOutcome::UnknownSession) => {
                Self::send_arc_run_err(
                    &self.control_tx,
                    &request.tug_session_id,
                    &request.arc,
                    "unknown_session",
                );
            }
            Ok(crate::arc_api::ArcApiOutcome::Error(detail)) => {
                Self::send_arc_run_err(
                    &self.control_tx,
                    &request.tug_session_id,
                    &request.arc,
                    &detail,
                );
            }
            Ok(_) => {}
            Err(join_err) => {
                Self::send_arc_run_err(
                    &self.control_tx,
                    &request.tug_session_id,
                    &request.arc,
                    &format!("run task failed: {join_err}"),
                );
            }
        }
    }

    /// Handle an `arc_stop` CONTROL request (Spec S02): stop the arc this
    /// card is running, and keep the arc.
    ///
    /// **The answer follows the stop, not the decision to stop.** The blocking
    /// half names the stage; the async half performs it; and `arc_stop_ok` is
    /// sent only when [`Self::stop_arc_now`] reports the stop landed. The HTTP
    /// route cannot reach the other case — it refuses with 503 when the wheel
    /// is absent — but the CONTROL route can, and a green button over a
    /// running arc is exactly the [L31] fault this control exists to remove.
    ///
    /// **The answer frame is an effect, so it is addressed to the card**
    /// ([P01]). The blocking half answers in segments; `arc_stop_ok` survives
    /// that either way, because `action-dispatch.ts` settles the press on
    /// `payload.arc` rather than on the session. `arc_stop_err` does not:
    /// `arcPressStore.refuse` parks by session and `ArcPressNoticeController`
    /// reads the card's bound id, so a segment-addressed refusal lands in a
    /// slot no reader subscribes to — invisible on exactly the rotated arcs
    /// this path is about. Both frames go through the same
    /// [`Self::card_entry_for_segment`] walk, falling back to the segment when
    /// no card wears it: a refusal that cannot be routed is still better sent
    /// than swallowed.
    pub(in crate::feeds::agent_supervisor) async fn do_arc_stop(&self, request: &BindArcPayload) {
        let Some(ledger) = self.session_ledger.clone() else {
            Self::send_arc_stop_err(
                &self.control_tx,
                &request.tug_session_id,
                &request.arc,
                "no_ledger",
            );
            return;
        };
        let project = crate::path_resolver::resolve_to_claude_form(std::path::Path::new(
            &request.project_dir,
        ));
        let session = request.tug_session_id.clone();
        let arc = request.arc.clone();
        let outcome = tokio::task::spawn_blocking(move || {
            crate::arc_api::arc_stop(&ledger, &project, &session, &arc)
        })
        .await;

        match outcome {
            Ok(crate::arc_api::ArcApiOutcome::ArcStopped {
                arc,
                stage,
                session_id,
                project_dir,
                reason,
                question,
                choices,
                detail,
            }) => {
                // Resolved before the stop, from the same walk `stop_arc_now`
                // makes: the card this press is to be answered on.
                let answer_to = match self.card_entry_for_segment(&session_id).await {
                    Some((card, _)) => card.as_str().to_string(),
                    None => session_id.clone(),
                };
                match self
                    .stop_arc_now(
                        &session_id,
                        std::path::Path::new(&project_dir),
                        &arc,
                        StopTerms {
                            stage,
                            reason,
                            question: question.as_deref(),
                            choices: &choices,
                            detail: Some(&*detail),
                            halt: Halt::Now,
                        },
                    )
                    .await
                {
                    Ok(()) => Self::send_arc_stop_ok(&self.control_tx, &answer_to, &arc),
                    Err(reason) => {
                        Self::send_arc_stop_err(&self.control_tx, &answer_to, &arc, reason)
                    }
                }
            }
            Ok(crate::arc_api::ArcApiOutcome::UnknownSession) => {
                Self::send_arc_stop_err(
                    &self.control_tx,
                    &request.tug_session_id,
                    &request.arc,
                    "unknown_session",
                );
            }
            Ok(crate::arc_api::ArcApiOutcome::Error(detail)) => {
                Self::send_arc_stop_err(
                    &self.control_tx,
                    &request.tug_session_id,
                    &request.arc,
                    &detail,
                );
            }
            Ok(_) => {}
            Err(join_err) => {
                Self::send_arc_stop_err(
                    &self.control_tx,
                    &request.tug_session_id,
                    &request.arc,
                    &format!("stop task failed: {join_err}"),
                );
            }
        }
    }

    /// The Start press was answered. Named from the outcome's session for the
    /// reason [`Self::send_arc_resume_ok`] is.
    fn send_arc_run_ok(control_tx: &broadcast::Sender<Frame>, tug_session_id: &str, arc: &str) {
        let body = serde_json::json!({
            "action": "arc_run_ok",
            "tug_session_id": tug_session_id,
            "arc": arc,
        });
        send_control(control_tx, body);
    }

    /// The Start press was refused, and `reason` is what the deck speaks
    /// through the pane bulletin ([L31]).
    fn send_arc_run_err(
        control_tx: &broadcast::Sender<Frame>,
        tug_session_id: &str,
        arc: &str,
        reason: &str,
    ) {
        let body = serde_json::json!({
            "action": "arc_run_err",
            "tug_session_id": tug_session_id,
            "arc": arc,
            "reason": reason,
        });
        send_control(control_tx, body);
    }

    /// The Stop press was answered, and the stop really landed.
    fn send_arc_stop_ok(control_tx: &broadcast::Sender<Frame>, tug_session_id: &str, arc: &str) {
        let body = serde_json::json!({
            "action": "arc_stop_ok",
            "tug_session_id": tug_session_id,
            "arc": arc,
        });
        send_control(control_tx, body);
    }

    /// The Stop press was refused — or was decided on and could not be
    /// performed, which is the same fact to the user and must read as one.
    fn send_arc_stop_err(
        control_tx: &broadcast::Sender<Frame>,
        tug_session_id: &str,
        arc: &str,
        reason: &str,
    ) {
        let body = serde_json::json!({
            "action": "arc_stop_err",
            "tug_session_id": tug_session_id,
            "arc": arc,
            "reason": reason,
        });
        send_control(control_tx, body);
    }

    /// Handle an `unbind_arc` CONTROL request (Spec S03): drop the calling
    /// session's binding. Broadcasts `unbind_arc_ok {tug_session_id}`.
    async fn do_unbind_arc(&self, tug_session_id: &str) {
        let Some(ledger) = self.session_ledger.clone() else {
            Self::send_bind_arc_err(&self.control_tx, tug_session_id, "no_ledger");
            return;
        };
        let session = tug_session_id.to_string();
        let outcome =
            tokio::task::spawn_blocking(move || crate::arc_api::unbind(&ledger, &session)).await;

        match outcome {
            Ok(crate::arc_api::ArcApiOutcome::Unbound { session_id }) => {
                self.registry.changeset_all_bump().notify_one();
                broadcast_unbind_arc_ok(&self.control_tx, &session_id);
            }
            Ok(crate::arc_api::ArcApiOutcome::UnknownSession) => {
                Self::send_bind_arc_err(&self.control_tx, tug_session_id, "unknown_session");
            }
            Ok(crate::arc_api::ArcApiOutcome::Error(detail)) => {
                Self::send_bind_arc_err(&self.control_tx, tug_session_id, &detail);
            }
            Ok(_) => {}
            Err(join_err) => {
                Self::send_bind_arc_err(
                    &self.control_tx,
                    tug_session_id,
                    &format!("unbind task failed: {join_err}"),
                );
            }
        }
    }

    /// The press was answered. Named from the outcome's session, never the
    /// request's: the door expands a frozen id to its line's live segment,
    /// and a frame naming the posted id reaches no card.
    fn send_arc_resume_ok(control_tx: &broadcast::Sender<Frame>, tug_session_id: &str, arc: &str) {
        let body = serde_json::json!({
            "action": "arc_resume_ok",
            "tug_session_id": tug_session_id,
            "arc": arc,
        });
        send_control(control_tx, body);
    }

    /// The press was refused, and `reason` is what the deck speaks through
    /// the pane bulletin ([B08]). It names the arc as well as the session,
    /// because a card can hold several stop receipts and only one of them
    /// was pressed.
    fn send_arc_resume_err(
        control_tx: &broadcast::Sender<Frame>,
        tug_session_id: &str,
        arc: &str,
        reason: &str,
    ) {
        let body = serde_json::json!({
            "action": "arc_resume_err",
            "tug_session_id": tug_session_id,
            "arc": arc,
            "reason": reason,
        });
        send_control(control_tx, body);
    }

    fn send_bind_arc_err(
        control_tx: &broadcast::Sender<Frame>,
        tug_session_id: &str,
        reason: &str,
    ) {
        let body = serde_json::json!({
            "action": "bind_arc_err",
            "tug_session_id": tug_session_id,
            "reason": reason,
        });
        send_control(control_tx, body);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    /// A discarded arc is found while something still reads it back — an
    /// archive entry or its kept documents — and missing once nothing does.
    #[test]
    fn resolve_arcs_reports_a_kept_discard_as_discarded_and_a_bare_one_missing() {
        let repo_dir = tempfile::tempdir().unwrap();
        let state_dir = tempfile::tempdir().unwrap();
        let repo = repo_dir.path().canonicalize().unwrap();
        let paths = Paths::under(&state_dir.path().canonicalize().unwrap());
        for arc in ["archived", "kept", "bare"] {
            tugarc_core::log::append_arc_log(&paths, &repo, arc, "arc-start", "").unwrap();
            tugarc_core::log::append_arc_log(&paths, &repo, arc, "discarded", "").unwrap();
        }
        let docs = |arc: &str| {
            let dir = tugarc_core::ops::documents_dir(&repo, arc);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("brief.md"), "# Brief\n").unwrap();
        };
        docs("archived");
        tugarc_core::archive::archive_documents(
            &paths,
            &repo,
            "archived",
            tugarc_core::archive::ArchiveFate::Discarded,
            None,
            None,
        )
        .unwrap();
        std::fs::remove_dir_all(tugarc_core::ops::documents_dir(&repo, "archived")).unwrap();
        docs("kept");

        let log =
            std::fs::read_to_string(tugtool_core::paths::arc_log_path_at(&paths, &repo)).unwrap();
        let body = resolve_arcs_body(
            &paths,
            &repo,
            repo.to_str().unwrap(),
            &names(&["archived", "kept", "bare"]),
            &log,
        );
        let found = body["found"].as_array().unwrap();
        let found_names: Vec<&str> = found.iter().map(|r| r["name"].as_str().unwrap()).collect();
        assert_eq!(found_names, ["archived", "kept"], "{body}");
        for row in found {
            assert_eq!(row["fate"], "discarded", "{row}");
            assert!(
                row["created"].as_str().is_some_and(|c| !c.is_empty()),
                "{row}"
            );
        }
        assert_eq!(body["missing"], serde_json::json!(["bare"]));
        assert_eq!(
            body["project_key"],
            crate::path_resolver::CanonicalPath::from_raw(&repo).as_str(),
            "the asked checkout through the gateway"
        );
    }

    /// The index answers every name as the whole text does — a live arc, a
    /// joined one, one restarted after a join, one never logged — and is read
    /// again once the log moves, not before.
    #[test]
    fn arc_names_resolve_through_the_index_as_through_the_text() {
        let repo_dir = tempfile::tempdir().unwrap();
        let state_dir = tempfile::tempdir().unwrap();
        let repo = repo_dir.path().canonicalize().unwrap();
        let paths = Paths::under(&state_dir.path().canonicalize().unwrap());
        // A join's line is its squash sha with the note `joined`.
        let append = |arc: &str, marker: &str, note: &str| {
            tugarc_core::log::append_arc_log(&paths, &repo, arc, marker, note).unwrap();
        };
        append("live", "arc-start", "");
        append("landed", "arc-start", "");
        append("live", "step", "");
        append("landed", "abc1234", "joined");
        append("again", "arc-start", "");
        append("again", "def5678", "joined");
        append("again", "arc-start", "");
        let asked = names(&["live", "landed", "again", "never"]);
        let dir = repo.to_str().unwrap();
        let log_path = tugtool_core::paths::arc_log_path_at(&paths, &repo);
        let text = std::fs::read_to_string(&log_path).unwrap();

        let index = arc_log_index(&paths, &repo);
        let by_index = resolve_arcs_body(&paths, &repo, dir, &asked, index.as_ref());
        assert_eq!(
            by_index,
            resolve_arcs_body(&paths, &repo, dir, &asked, &text)
        );
        let fates: Vec<(&str, &str)> = by_index["found"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| (r["name"].as_str().unwrap(), r["fate"].as_str().unwrap()))
            .collect();
        assert_eq!(
            fates,
            [("live", "live"), ("landed", "joined"), ("again", "live")]
        );
        assert_eq!(by_index["missing"], serde_json::json!(["never"]));

        assert!(
            Arc::ptr_eq(&index, &arc_log_index(&paths, &repo)),
            "kept while the log is still"
        );
        append("live", "fedcba9", "joined");
        let moved = arc_log_index(&paths, &repo);
        assert!(!Arc::ptr_eq(&index, &moved), "read again once it moves");
        let after = resolve_arcs_body(&paths, &repo, dir, &names(&["live"]), moved.as_ref());
        assert_eq!(after["found"][0]["fate"], "joined");
    }
}
