//! The session-rows family of CONTROL actions: `trash_session`,
//! `rename_session`, `set_session_private` — the picker's edits to
//! persisted session records — and `attend_session`, the deck's report that
//! the user looked at a session — and `set_emblem`, a cycle's or a line's
//! emblem and tint picked by hand.

use super::super::*;
use tugcast_core::ControlAction;

/// Parse a `trash_session` CONTROL payload: `{ session_id, project_dir? }`.
/// `project_dir` is optional — the picker supplies it for external rows
/// (sessions with no ledger row) so the JSONL can be located without a
/// `project_dir` column to consult.
fn parse_trash_session_payload(payload: &[u8]) -> Result<(String, Option<String>), ControlError> {
    let session_id = parse_session_id_payload(payload)?;
    let value: serde_json::Value =
        serde_json::from_slice(payload).map_err(|_| ControlError::Malformed)?;
    let project_dir = value
        .get("project_dir")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    Ok((session_id, project_dir))
}

/// Parse a `rename_session` CONTROL payload: `{ line_id, name }`. A missing /
/// empty / whitespace-only `name` clears the name (`None`); otherwise the
/// trimmed name is kept.
///
/// **A rename names a line, not a segment** ([P11]). The name is the line's
/// title, so the address is the line's id — an id the deck holds for every
/// card it has a binding for, and one that does not move when the card's
/// claude id rotates mid-rename.
fn parse_rename_session_payload(payload: &[u8]) -> Result<(String, Option<String>), ControlError> {
    let value: serde_json::Value =
        serde_json::from_slice(payload).map_err(|_| ControlError::Malformed)?;
    let id = value
        .get("line_id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or(ControlError::MissingLineId)?
        .to_string();
    let name = value
        .get("name")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    Ok((id, name))
}

/// Parse a `set_session_private` CONTROL payload: `{ session_id, private }`.
/// A missing or non-boolean `private` reads as `true` — the payload's only
/// reason to exist is to mark a session, and defaulting the other way would
/// silently do nothing to a session the user just asked to hide.
fn parse_set_session_private_payload(payload: &[u8]) -> Result<(String, bool), ControlError> {
    let value: serde_json::Value =
        serde_json::from_slice(payload).map_err(|_| ControlError::Malformed)?;
    let id = value
        .get("session_id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or(ControlError::MissingSessionId)?
        .to_string();
    let private = value
        .get("private")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    Ok((id, private))
}

/// Parse an `attend_session` CONTROL payload: `{ session_id }`, where a
/// `null` session id says the user is attending no session — the app went
/// to the background, or the active card holds none.
fn parse_attend_session_payload(payload: &[u8]) -> Result<Option<String>, ControlError> {
    let value: serde_json::Value =
        serde_json::from_slice(payload).map_err(|_| ControlError::Malformed)?;
    match value.get("session_id") {
        Some(serde_json::Value::Null) => Ok(None),
        _ => parse_session_id_payload(payload).map(Some),
    }
}

/// What a `set_emblem` names: a line by its id, or a cycle by its id and the
/// checkout whose store holds it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(in crate::feeds::agent_supervisor) enum LookOwner {
    Line(String),
    Cycle { project_dir: String, cycle: String },
}

/// A `set_emblem` request: `{ line_id }` or `{ cycle, project_dir }`, beside
/// `emblem` and `tint`. The emblem and tint are kept as sent and judged by
/// [`look_refusal`], so a refusal can echo what was asked.
#[derive(Debug, Clone, PartialEq)]
pub(in crate::feeds::agent_supervisor) struct SetEmblemRequest {
    pub owner: LookOwner,
    pub emblem: String,
    pub tint: serde_json::Value,
}

fn parse_set_emblem_payload(payload: &[u8]) -> Result<SetEmblemRequest, ControlError> {
    let value: serde_json::Value =
        serde_json::from_slice(payload).map_err(|_| ControlError::Malformed)?;
    let text = |key: &str| {
        value
            .get(key)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    let owner = match (text("line_id"), text("cycle"), text("project_dir")) {
        (Some(line), None, _) => LookOwner::Line(line),
        (None, Some(cycle), Some(project_dir)) => LookOwner::Cycle { project_dir, cycle },
        _ => return Err(ControlError::Malformed),
    };
    Ok(SetEmblemRequest {
        owner,
        emblem: text("emblem").unwrap_or_default(),
        tint: value
            .get("tint")
            .cloned()
            .unwrap_or(serde_json::Value::Null),
    })
}

/// The tint a request asks for: `null` or absent is the ink, a whole number
/// 1 to 8 is a hue, and anything else is refused.
fn requested_tint(tint: &serde_json::Value) -> Result<Option<u8>, &'static str> {
    match tint {
        serde_json::Value::Null => Ok(None),
        other => other
            .as_u64()
            .and_then(|t| u8::try_from(t).ok())
            .filter(|t| (1..=tugcore::emblems::EMBLEM_TINTS).contains(t))
            .map(Some)
            .ok_or("bad_tint"),
    }
}

/// Why a look cannot be written, or the tint to write.
fn look_refusal(request: &SetEmblemRequest) -> Result<Option<u8>, &'static str> {
    if !tugcore::emblems::is_emblem(&request.emblem) {
        return Err("not_an_emblem");
    }
    requested_tint(&request.tint)
}

/// The reply's address: what the request named, echoed.
fn look_body(request: &SetEmblemRequest, action: &str) -> serde_json::Value {
    let mut body = serde_json::json!({
        "action": action,
        "emblem": request.emblem,
        "tint": request.tint,
    });
    match &request.owner {
        LookOwner::Line(line) => body["line_id"] = serde_json::json!(line),
        LookOwner::Cycle { project_dir, cycle } => {
            body["cycle"] = serde_json::json!(cycle);
            body["project_dir"] = serde_json::json!(project_dir);
        }
    }
    body
}

/// Write a cycle's look through its record, which holds the cycle's lock, and
/// mark the rotation through `ledger` when there is one. The changed cycle
/// reaches every surface by the record's own watcher, so the reply carries
/// no cycle.
pub(in crate::feeds::agent_supervisor) fn set_cycle_look_body(
    paths: &tugcore::instance::Paths,
    ledger: Option<&crate::session_ledger::SessionLedger>,
    request: &SetEmblemRequest,
) -> serde_json::Value {
    let tint = match look_refusal(request) {
        Ok(tint) => tint,
        Err(reason) => {
            let mut body = look_body(request, "set_emblem_err");
            body["reason"] = serde_json::json!(reason);
            return body;
        }
    };
    let LookOwner::Cycle { project_dir, cycle } = &request.owner else {
        unreachable!("a cycle body is asked only for a cycle");
    };
    match tugarc_core::cycle::set_look(
        paths,
        std::path::Path::new(project_dir),
        cycle,
        &request.emblem,
        tint,
    ) {
        Ok(_) => {
            if let Some(ledger) = ledger {
                ledger.mark_emblem(&request.emblem);
            }
            look_body(request, "set_emblem_ok")
        }
        Err(err) => {
            let mut body = look_body(request, "set_emblem_err");
            body["reason"] = serde_json::json!("cycle_write_failed");
            body["message"] = serde_json::json!(err.to_string());
            body
        }
    }
}

impl AgentSupervisor {
    /// The session-rows family's share of [`AgentSupervisor::handle_control`]:
    /// the same arms, the same replies, reached through one delegating arm there.
    pub(in crate::feeds::agent_supervisor) async fn handle_rows_control(
        &self,
        action: ControlAction,
        payload: &[u8],
    ) -> ControlOutcome {
        let result: Result<(), ControlError> = match action {
            ControlAction::TrashSession => match parse_trash_session_payload(payload) {
                Ok((session_id, project_dir)) => {
                    self.do_trash_session(&session_id, project_dir.as_deref())
                        .await;
                    Ok(())
                }
                Err(e) => return ControlOutcome::Error(e),
            },
            ControlAction::RenameSession => match parse_rename_session_payload(payload) {
                Ok((line_id, name)) => {
                    self.do_rename_session(&line_id, name.as_deref()).await;
                    Ok(())
                }
                Err(e) => return ControlOutcome::Error(e),
            },
            ControlAction::SetSessionPrivate => match parse_set_session_private_payload(payload) {
                Ok((session_id, private)) => {
                    self.do_set_session_private(&session_id, private).await;
                    Ok(())
                }
                Err(e) => return ControlOutcome::Error(e),
            },
            ControlAction::AttendSession => match parse_attend_session_payload(payload) {
                Ok(session_id) => {
                    self.do_attend_session(session_id.as_deref());
                    Ok(())
                }
                Err(e) => return ControlOutcome::Error(e),
            },
            ControlAction::SetEmblem => match parse_set_emblem_payload(payload) {
                Ok(request) => {
                    self.do_set_emblem(request).await;
                    Ok(())
                }
                Err(e) => return ControlOutcome::Error(e),
            },
            ControlAction::EmblemMarks => {
                send_control(&self.control_tx, self.emblem_marks_body());
                Ok(())
            }
            _ => return ControlOutcome::PassThrough,
        };

        match result {
            Ok(()) => ControlOutcome::Handled,
            Err(e) => ControlOutcome::Error(e),
        }
    }

    /// Handle a `trash_session` CONTROL request. For ledger rows this
    /// deletes the row and moves the JSONL to in-place trash (the
    /// ledger refuses live rows). For external sessions — no ledger
    /// row, `project_dir` supplied by the picker — the JSONL move is
    /// the whole operation. Both paths are gated on terminal liveness.
    async fn do_trash_session(&self, session_id: &str, project_dir: Option<&str>) {
        let Some(ledger) = self.session_ledger.as_ref() else {
            let body = serde_json::json!({
                "action": "trash_session_err",
                "session_id": session_id,
                "reason": "no_ledger",
            });
            send_control(&self.control_tx, body);
            return;
        };
        // Terminal-liveness gate: trashing moves the JSONL out from
        // under any process holding the session — refuse while a live
        // terminal process is registered against it, mirroring the
        // ledger's own live-row refusal.
        let registry_root = self.terminal_registry_root();
        let sid = session_id.to_owned();
        let held = tokio::task::spawn_blocking(move || {
            Self::read_terminal_live_sessions(registry_root.as_deref()).contains_key(&sid)
        })
        .await
        .unwrap_or(false);
        if held {
            let body = serde_json::json!({
                "action": "trash_session_err",
                "session_id": session_id,
                "reason": "session_live_in_terminal",
            });
            send_control(&self.control_tx, body);
            return;
        }
        match ledger.trash(session_id) {
            Ok(_) => {
                self.remove_from_semantic_index(session_id);
                let _ = self
                    .control_tx
                    .send(build_session_removed_frame(session_id));
                let body = serde_json::json!({
                    "action": "trash_session_ok",
                    "session_id": session_id,
                });
                send_control(&self.control_tx, body);
            }
            Err(crate::session_ledger::LedgerError::InvalidState(_)) => {
                let body = serde_json::json!({
                    "action": "trash_session_err",
                    "session_id": session_id,
                    "reason": "session_is_live",
                });
                send_control(&self.control_tx, body);
            }
            Err(crate::session_ledger::LedgerError::NotFound(_)) => {
                // No ledger row. With a project_dir in the payload this
                // is an external session: the JSONL move is the whole
                // trash operation.
                if let Some(pd) = project_dir {
                    let ledger_arc = Arc::clone(ledger);
                    let pd_owned = pd.to_owned();
                    let sid = session_id.to_owned();
                    let moved = tokio::task::spawn_blocking(move || {
                        ledger_arc.trash_external_jsonl(&pd_owned, &sid)
                    })
                    .await
                    .unwrap_or(None);
                    if moved.is_some() {
                        self.remove_from_semantic_index(session_id);
                        let _ = self
                            .control_tx
                            .send(build_session_removed_frame(session_id));
                        let body = serde_json::json!({
                            "action": "trash_session_ok",
                            "session_id": session_id,
                        });
                        send_control(&self.control_tx, body);
                        return;
                    }
                }
                let body = serde_json::json!({
                    "action": "trash_session_err",
                    "session_id": session_id,
                    "reason": "not_found",
                });
                send_control(&self.control_tx, body);
            }
            Err(err) => {
                warn!(error = %err, session_id, "trash_session ledger error");
                let body = serde_json::json!({
                    "action": "trash_session_err",
                    "session_id": session_id,
                    "reason": "ledger_write_failed",
                });
                send_control(&self.control_tx, body);
            }
        }
    }

    /// Take a session's text out of the semantic index, whose coverage follows the
    /// source. A failure warns and never fails the gesture it rides.
    fn remove_from_semantic_index(&self, session_id: &str) {
        if let Some(index) = self.semantic_index.as_ref()
            && let Err(err) = crate::semantic::remove_session_sources(index, session_id)
        {
            warn!(error = %err, session_id, "could not remove a session from the semantic index");
        }
    }

    /// Handle a `rename_session` CONTROL request. Writes the name to the
    /// **line** ([P11]) and broadcasts a `session_updated` for the segment a
    /// restore would seat, so the chooser + the Z4B session chip pick it up
    /// live, then acks `rename_session_ok` / `_err`.
    ///
    /// Both acks carry the name they were asked for. CONTROL is a broadcast and
    /// the client renames optimistically, so the name is what lets it tell this
    /// ack from the one for a rename it has already superseded — and a refusal
    /// no client can place is a refusal it cannot undo.
    ///
    /// **The newest naming gesture wins**: a spelling another line already
    /// wears is taken from it rather than refused ([P11]). Each displaced line
    /// gets the same treatment the renamed one does — a `session_renamed` fact
    /// recording the loss, and a `session_updated` push so its chip falls back
    /// to its callsign without a re-fetch — and the ack's `displaced` list
    /// names them so the gesture can say whose name it took.
    async fn do_rename_session(&self, line_id: &str, name: Option<&str>) {
        let refuse = |reason: &str| {
            let body = serde_json::json!({
                "action": "rename_session_err",
                "line_id": line_id,
                "name": name,
                "reason": reason,
            });
            send_control(&self.control_tx, body);
        };
        let Some(ledger) = self.session_ledger.as_ref() else {
            refuse("no_ledger");
            return;
        };
        // Read the name being replaced before it is gone — a rename fact that
        // said only the new name would be half the event.
        let Some(line) = ledger.get_line(line_id).ok().flatten() else {
            refuse("not_found");
            return;
        };
        let old_name = line.name;
        match ledger.rename(line_id, name) {
            Ok(displaced) => {
                // The fact files under the segment a resume would seat. The
                // fact base is keyed by session id, and that segment is the id
                // every other fact about this conversation is landing under.
                let segment = ledger.resume_segment_for_line(line_id).ok().flatten();
                if let Some(segment) = segment.as_ref() {
                    if let Err(err) =
                        ledger.record_fact(&crate::feeds::facts_library::session_renamed_fact(
                            crate::session_ledger::now_millis(),
                            &segment.session_id,
                            old_name.as_deref(),
                            name,
                        ))
                    {
                        warn!(error = %err, line_id, "rename fact write failed");
                    }
                    // Push the updated row so the chooser + chip reflect the
                    // rename without a re-fetch. The row is re-read rather than
                    // reused: the name reaches it through the line join ([P02]),
                    // so the copy taken before the write still carries the old
                    // one.
                    if let Ok(Some(row)) = ledger.get(&segment.session_id) {
                        // The scan-cache lookup rides the rename push too — see
                        // `build_session_updated_frame` for why omitting it
                        // would blank a known size and zero a scan-derived turn
                        // count. The usage lookup rides it for the same reason.
                        let metrics = ledger.scan_metrics_for(&segment.session_id).unwrap_or(None);
                        let usage = ledger.usage_for(&segment.session_id).unwrap_or(None);
                        let _ = self.control_tx.send(build_session_updated_frame(
                            &row,
                            metrics,
                            usage,
                            ledger.turn_latch(&segment.session_id),
                        ));
                    }
                }
                // Every line the name was taken from is un-taught the same way
                // the renamed one is taught: the loss is a fact on its own
                // conversation, and the push is what makes its chip fall back
                // to the callsign live. The name it lost is the spelling that
                // was asked for — there is nothing else it could have been.
                for holder in &displaced {
                    let Some(segment) = ledger
                        .resume_segment_for_line(&holder.line_id)
                        .ok()
                        .flatten()
                    else {
                        continue;
                    };
                    if let Err(err) =
                        ledger.record_fact(&crate::feeds::facts_library::session_renamed_fact(
                            crate::session_ledger::now_millis(),
                            &segment.session_id,
                            name,
                            None,
                        ))
                    {
                        warn!(
                            error = %err,
                            line_id = holder.line_id.as_str(),
                            "displaced-rename fact write failed"
                        );
                    }
                    if let Ok(Some(row)) = ledger.get(&segment.session_id) {
                        let metrics = ledger.scan_metrics_for(&segment.session_id).unwrap_or(None);
                        let usage = ledger.usage_for(&segment.session_id).unwrap_or(None);
                        let _ = self.control_tx.send(build_session_updated_frame(
                            &row,
                            metrics,
                            usage,
                            ledger.turn_latch(&segment.session_id),
                        ));
                    }
                }
                let body = serde_json::json!({
                    "action": "rename_session_ok",
                    "line_id": line_id,
                    "name": name,
                    // The lines that lost this name to the gesture, so the
                    // bulletin can say who it was taken from ([P11]).
                    "displaced": displaced
                        .iter()
                        .map(|holder| serde_json::json!({
                            "line_id": holder.line_id,
                            "tag": holder.tag,
                        }))
                        .collect::<Vec<_>>(),
                });
                send_control(&self.control_tx, body);
            }
            Err(crate::session_ledger::LedgerError::NotFound(_)) => refuse("not_found"),
            Err(err) => {
                warn!(error = %err, line_id, "rename_session ledger error");
                refuse("ledger_write_failed");
            }
        }
    }

    /// The answer to an `emblem_marks` CONTROL read: the emblems the rotation
    /// has used this round ([`tugcore::emblem_rotation::used_this_round`]), for
    /// the picker to mark. `known` is false when the record cannot be read, and
    /// the picker then marks nothing rather than guessing.
    fn emblem_marks_body(&self) -> serde_json::Value {
        let used = self
            .session_ledger
            .as_ref()
            .and_then(|l| l.emblems_used_this_round());
        serde_json::json!({
            "action": "emblem_marks_ok",
            "known": used.is_some(),
            "used": used.unwrap_or_default(),
        })
    }

    /// Handle a `set_emblem` CONTROL request: one write of a cycle's or a
    /// line's emblem and tint, picked by hand ([B09]). The emblem is one of
    /// the hundred and the tint a hue 1 to 8 or `null` for the ink, else the
    /// request is refused with nothing written. A written pick marks the
    /// emblem rotation. A line's look reaches the deck on a `session_updated`
    /// push for the segment a resume would seat; a cycle's by its record's
    /// watcher. Acks `set_emblem_ok` / `_err`, echoing what was asked.
    async fn do_set_emblem(&self, request: SetEmblemRequest) {
        let refuse = |request: &SetEmblemRequest, reason: &str| {
            let mut body = look_body(request, "set_emblem_err");
            body["reason"] = serde_json::json!(reason);
            send_control(&self.control_tx, body);
        };
        let line_id = match &request.owner {
            LookOwner::Line(line_id) => line_id.clone(),
            LookOwner::Cycle { .. } => {
                let ledger = self.session_ledger.clone();
                let body = tokio::task::spawn_blocking(move || {
                    set_cycle_look_body(
                        &tugcore::instance::Paths::from_env(),
                        ledger.as_deref(),
                        &request,
                    )
                })
                .await;
                match body {
                    Ok(body) => send_control(&self.control_tx, body),
                    Err(err) => warn!(error = %err, "set_emblem task failed"),
                }
                return;
            }
        };
        let tint = match look_refusal(&request) {
            Ok(tint) => tint,
            Err(reason) => return refuse(&request, reason),
        };
        let Some(ledger) = self.session_ledger.as_ref() else {
            return refuse(&request, "no_ledger");
        };
        match ledger.set_line_look(&line_id, &request.emblem, tint) {
            Ok(()) => {
                ledger.mark_emblem(&request.emblem);
                let segment = ledger.resume_segment_for_line(&line_id).ok().flatten();
                if let Some(segment) = segment
                    && let Ok(Some(row)) = ledger.get(&segment.session_id)
                {
                    let metrics = ledger.scan_metrics_for(&segment.session_id).unwrap_or(None);
                    let usage = ledger.usage_for(&segment.session_id).unwrap_or(None);
                    let _ = self.control_tx.send(build_session_updated_frame(
                        &row,
                        metrics,
                        usage,
                        ledger.turn_latch(&segment.session_id),
                    ));
                }
                send_control(&self.control_tx, look_body(&request, "set_emblem_ok"));
            }
            Err(crate::session_ledger::LedgerError::NotFound(_)) => refuse(&request, "not_found"),
            Err(err) => {
                warn!(error = %err, line_id, "set_emblem ledger error");
                refuse(&request, "ledger_write_failed");
            }
        }
    }

    /// Handle a `set_session_private` CONTROL request ([P05], [Q01]).
    ///
    /// Writes the flag, pushes the row so the chip shows the resting state, and
    /// acks `set_session_private_ok` / `_err`. **No fact is recorded for the
    /// toggle itself** — recording the act of hiding would leak the hiding.
    ///
    /// The refusal carries the value it refused, the way the ack carries the
    /// value it wrote. The client toggles from what it holds, so a refused
    /// write's prior state is the negation of the request — and without that
    /// value on the wire the client cannot tell a refused "make it private"
    /// from a refused "make it public", which are opposite states to put back.
    async fn do_set_session_private(&self, session_id: &str, private: bool) {
        let err = |reason: &str| {
            serde_json::json!({
                "action": "set_session_private_err",
                "session_id": session_id,
                "private": private,
                "reason": reason,
            })
        };
        let Some(ledger) = self.session_ledger.as_ref() else {
            send_control(&self.control_tx, err("no_ledger"));
            return;
        };
        match ledger.set_session_private(session_id, private) {
            Ok(()) => {
                // Text that is not in the index cannot leak through a search. A
                // failure here is caught by the index's next run, which purges
                // whatever a private session still holds. Going public again does not
                // index the session again: that is deferred, not intended
                // (`briefs/semantic-search-fixups-brief.md`, [B09]).
                if private {
                    self.remove_from_semantic_index(session_id);
                }
                if let Ok(Some(row)) = ledger.get(session_id) {
                    let metrics = ledger.scan_metrics_for(session_id).unwrap_or(None);
                    let usage = ledger.usage_for(session_id).unwrap_or(None);
                    let _ = self.control_tx.send(build_session_updated_frame(
                        &row,
                        metrics,
                        usage,
                        ledger.turn_latch(session_id),
                    ));
                }
                let body = serde_json::json!({
                    "action": "set_session_private_ok",
                    "session_id": session_id,
                    "private": private,
                });
                send_control(&self.control_tx, body);
            }
            Err(crate::session_ledger::LedgerError::NotFound(_)) => {
                send_control(&self.control_tx, err("not_found"));
            }
            Err(e) => {
                warn!(error = %e, session_id, "set_session_private ledger error");
                send_control(&self.control_tx, err("ledger_write_failed"));
            }
        }
    }

    /// Handle an `attend_session` CONTROL report ([B04]): the user attended
    /// the session — its card became the active card while the app was
    /// active — so stamp `last_attended_at`, which spends the unread mark,
    /// and remember it as the session attended now, so a turn that completes
    /// on it is seen as it ends ([`SessionLedger::set_attending`]). A `None`
    /// report clears that and stamps nothing.
    ///
    /// A report, not a request: there is no ack, and a missing row or a
    /// failed write is logged and dropped, because the deck has nothing to
    /// undo. The stamp is written only while a mark stands, so the deck's
    /// report on every move of the attended card costs no write and no frame
    /// otherwise.
    ///
    /// [`SessionLedger::set_attending`]: crate::session_ledger::SessionLedger::set_attending
    fn do_attend_session(&self, session_id: Option<&str>) {
        let Some(ledger) = self.session_ledger.as_ref() else {
            return;
        };
        ledger.set_attending(session_id);
        let Some(session_id) = session_id else {
            return;
        };
        match ledger.get(session_id) {
            Ok(Some(row)) if row.last_turn_end_at > row.last_attended_at => {}
            Ok(_) => return,
            Err(err) => {
                warn!(error = %err, session_id, "attend_session ledger read failed");
                return;
            }
        }
        if let Err(err) = ledger.record_attended(session_id, crate::session_ledger::now_millis()) {
            warn!(error = %err, session_id, "attend_session ledger write failed");
            return;
        }
        if let Ok(Some(row)) = ledger.get(session_id) {
            let metrics = ledger.scan_metrics_for(session_id).unwrap_or(None);
            let usage = ledger.usage_for(session_id).unwrap_or(None);
            let _ = self.control_tx.send(build_session_updated_frame(
                &row,
                metrics,
                usage,
                ledger.turn_latch(session_id),
            ));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cycle_request(
        project_dir: &str,
        cycle: &str,
        emblem: &str,
        tint: serde_json::Value,
    ) -> SetEmblemRequest {
        SetEmblemRequest {
            owner: LookOwner::Cycle {
                project_dir: project_dir.to_owned(),
                cycle: cycle.to_owned(),
            },
            emblem: emblem.to_owned(),
            tint,
        }
    }

    #[test]
    fn a_cycles_look_is_written_and_a_pick_marks_the_rotation() {
        let repo_dir = tempfile::tempdir().unwrap();
        let state_dir = tempfile::tempdir().unwrap();
        let repo = repo_dir.path().canonicalize().unwrap();
        let paths = tugcore::instance::Paths::under(&state_dir.path().canonicalize().unwrap());
        let id = tugarc_core::cycle::create_cycle(&paths, &repo, "Picked", None)
            .unwrap()
            .id;
        let rotation = state_dir.path().join("emblem_rotation.db");
        let mut ledger = crate::session_ledger::SessionLedger::open_in_memory().unwrap();
        ledger.set_emblem_rotation_path(&rotation);
        let project = repo.to_str().unwrap();

        let body = set_cycle_look_body(
            &paths,
            Some(&ledger),
            &cycle_request(project, &id, "crane", serde_json::json!(6)),
        );
        assert_eq!(body["action"], "set_emblem_ok");
        assert_eq!(body["cycle"], id.as_str());
        assert_eq!(body["tint"], 6);
        let stored = tugarc_core::cycle::find_cycle(&paths, &id).remove(0).1;
        assert_eq!(
            (stored.emblem.as_deref(), stored.tint),
            (Some("crane"), Some(6))
        );
        let crane = tugcore::emblems::emblem_ids()
            .position(|e| e == "crane")
            .unwrap();
        let marks = tugcore::emblem_rotation::EmblemRotation::open(&rotation)
            .unwrap()
            .marks()
            .unwrap();
        assert_eq!(marks[crane], 1);

        // Refused, with nothing written: an id not among the hundred, a hue
        // past eight, and a cycle this checkout does not hold.
        for (emblem, tint, reason) in [
            ("nonesuch", serde_json::Value::Null, "not_an_emblem"),
            ("sun", serde_json::json!(9), "bad_tint"),
            ("sun", serde_json::json!("blue"), "bad_tint"),
        ] {
            let body = set_cycle_look_body(
                &paths,
                Some(&ledger),
                &cycle_request(project, &id, emblem, tint),
            );
            assert_eq!(body["action"], "set_emblem_err");
            assert_eq!(body["reason"], reason);
        }
        let body = set_cycle_look_body(
            &paths,
            None,
            &cycle_request(project, "0badc0de", "sun", serde_json::Value::Null),
        );
        assert_eq!(body["reason"], "cycle_write_failed");
        let stored = tugarc_core::cycle::find_cycle(&paths, &id).remove(0).1;
        assert_eq!(stored.emblem.as_deref(), Some("crane"));
    }

    #[test]
    fn a_set_emblem_names_a_line_or_a_cycle_in_its_checkout() {
        let line = parse_set_emblem_payload(br#"{"line_id":"l","emblem":"sun","tint":2}"#).unwrap();
        assert_eq!(line.owner, LookOwner::Line("l".into()));
        assert_eq!(line.tint, serde_json::json!(2));
        let cycle = parse_set_emblem_payload(br#"{"cycle":"c","project_dir":"/p","emblem":"sun"}"#)
            .unwrap();
        assert_eq!(
            cycle.owner,
            LookOwner::Cycle {
                project_dir: "/p".into(),
                cycle: "c".into()
            }
        );
        assert_eq!(cycle.tint, serde_json::Value::Null, "no tint is the ink");
        for bad in [
            &br#"{"emblem":"sun"}"#[..],
            br#"{"cycle":"c","emblem":"sun"}"#,
            br#"{"line_id":"l","cycle":"c","project_dir":"/p","emblem":"sun"}"#,
            b"not json",
        ] {
            assert!(parse_set_emblem_payload(bad).is_err());
        }
    }
}
