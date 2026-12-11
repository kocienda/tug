//! The supervisor's share of `/compact-then`: hold the prompt, compact on
//! the model the policy chooses, and send the prompt as the user's own turn
//! once the compaction is done — or hand it back unsent.
//!
//! The card issues one `compact_then` request and draws what this publishes;
//! the sequence lives here so that a deck reload or a closed card cannot lose
//! the prompt. The held prompt's state rides SESSION_SIDEBAND as a
//! `compact_then` frame, published at every change and again when a card
//! binds, the way auto-resume's offer does.
//!
//! Both turns this sends — the `/compact` and the prompt — are the user's:
//! each is a `tug_notice` with origin `user` followed by a `user_message`
//! through the dispatcher under one submission id, and neither is recorded
//! as the wheel's.
//!
//! The pure half (the policy, the instructions, the payloads) is
//! `crate::compact_then`.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;

use parking_lot::Mutex as SyncMutex;
use serde_json::Value;
use tracing::warn;
use tugcast_core::ControlAction;
use tugcast_core::protocol::{FeedId, Frame, TugSessionId};

use super::spawn_state::SpawnState;
use super::{AgentSupervisor, ControlError, ControlOutcome, parse_tug_session_id_payload};
use crate::compact_then::{
    Compactor, HeldPrompt, HeldState, choose_compactor, compact_instructions,
    compact_then_payload, content_message_payload, family_of, prompt_text_of,
    user_notice_payload,
};
use crate::feeds::base_motion::{notice_payload, user_message_payload};
use crate::feeds::session_scoped::SessionScopedFeed;

/// Every session's held or returned prompt, by tug session id.
pub(crate) type HeldPrompts = Arc<SyncMutex<HashMap<String, HeldPrompt>>>;

/// What the bridge holds to hand a prompt back when a session's claude goes
/// away without a turn end the merger can see: a crash mid-turn sends none,
/// and an errored or closed session sends nothing at all. The held map and
/// the sideband it publishes on, and nothing of the supervisor besides.
#[derive(Clone)]
pub(crate) struct HeldReturn {
    held: HeldPrompts,
    sideband: SessionScopedFeed,
}

impl HeldReturn {
    /// A `Held` prompt becomes `Returned("ended")` and is published. There is
    /// no override to clear: it lived in the process that is gone. A prompt
    /// already returned, or none, is left alone.
    pub(crate) fn session_ended(&self, session: &str) {
        let payload = {
            let mut held = self.held.lock();
            match held.get_mut(session) {
                Some(entry) if entry.state == HeldState::Held => {
                    entry.state = HeldState::Returned("ended");
                    compact_then_payload(Some(entry))
                }
                _ => return,
            }
        };
        self.sideband.publish(session, &payload);
    }
}

/// The `compact_then` request (Spec S01 of the plan that introduced it).
#[derive(serde::Deserialize)]
struct CompactThenRequest {
    tug_session_id: String,
    content: Value,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    floor: Option<String>,
}

impl AgentSupervisor {
    /// The hand-back handle the bridge carries.
    pub(crate) fn held_return(&self) -> HeldReturn {
        HeldReturn {
            held: Arc::clone(&self.compact_then),
            sideband: self.session_sideband.clone(),
        }
    }

    /// Hand a held prompt back when the session's claude goes away.
    pub(crate) fn return_held_on_session_end(&self, session: &str) {
        self.held_return().session_ended(session);
    }

    fn publish_held(&self, session: &str) {
        let payload = compact_then_payload(self.compact_then.lock().get(session));
        self.session_sideband.publish(session, &payload);
    }

    /// The held entry's sideband frame, for a card binding to the session.
    pub(crate) fn compact_then_replay(&self, session: &str) -> Option<Vec<u8>> {
        self.compact_then
            .lock()
            .get(session)
            .map(|held| compact_then_payload(Some(held)))
    }

    /// Record a refusal or a failure as a returned prompt and publish it.
    fn return_unsent(&self, session: &str, content: Value, reason: &'static str) {
        self.compact_then.lock().insert(
            session.to_owned(),
            HeldPrompt {
                content,
                queued_at_ms: crate::session_ledger::now_millis(),
                compactor: None,
                boundaries_at_issue: 0,
                turns_ended_at_issue: 0,
                state: HeldState::Returned(reason),
            },
        );
        self.publish_held(session);
    }

    /// Switch the live model for the compaction (`Some`) or back (`None`),
    /// without touching the model the user chose.
    async fn send_model_override(&self, session: &str, model: Option<&str>) {
        let payload = serde_json::json!({
            "type": "model_override",
            "tug_session_id": session,
            "model": model,
        });
        self.dispatch_one(Frame::new(
            FeedId::CODE_INPUT,
            serde_json::to_vec(&payload).expect("a json object serializes"),
        ))
        .await;
    }

    /// `compact_then` and `compact_then_dismiss`.
    pub(super) async fn handle_compact_then_control(
        &self,
        action: ControlAction,
        payload: &[u8],
    ) -> ControlOutcome {
        match action {
            ControlAction::CompactThen => {
                let Ok(request) = serde_json::from_slice::<CompactThenRequest>(payload) else {
                    return ControlOutcome::Error(ControlError::Malformed);
                };
                if request.tug_session_id.is_empty() {
                    return ControlOutcome::Error(ControlError::MissingSessionId);
                }
                if !request.content.is_array() {
                    return ControlOutcome::Error(ControlError::Malformed);
                }
                self.start_compact_then(request).await;
                ControlOutcome::Handled
            }
            ControlAction::CompactThenDismiss => match parse_tug_session_id_payload(payload) {
                Ok(session) => {
                    let removed = {
                        let mut held = self.compact_then.lock();
                        match held.get(session.as_str()) {
                            Some(entry) if matches!(entry.state, HeldState::Returned(_)) => {
                                held.remove(session.as_str());
                                true
                            }
                            _ => false,
                        }
                    };
                    if removed {
                        self.publish_held(session.as_str());
                    }
                    ControlOutcome::Handled
                }
                Err(e) => ControlOutcome::Error(e),
            },
            _ => ControlOutcome::PassThrough,
        }
    }

    async fn start_compact_then(&self, request: CompactThenRequest) {
        let session = request.tug_session_id.as_str();
        // One prompt at a time. The card refuses before it gets here; a
        // second request that does is not answered on the sideband, because
        // the deck keeps one frame per session and a refusal would overwrite
        // the held state the row and the cover are drawn from.
        if self.compact_then.lock().contains_key(session) {
            warn!(session, "compact_then: a prompt is already held; ignoring");
            return;
        }
        let entry_arc = {
            let ledger = self.ledger.lock().await;
            ledger.get(&TugSessionId::new(session)).cloned()
        };
        let Some(entry_arc) = entry_arc else {
            self.return_unsent(session, request.content, "not_live");
            return;
        };
        let (live, busy, reading, context, boundaries, turns_ended) = {
            let entry = entry_arc.lock().await;
            (
                entry.spawn_state == SpawnState::Live,
                entry.turn_active(),
                entry.last_turn_cache.clone(),
                entry.context_window_tokens,
                entry.compact_boundaries,
                entry.turns_ended,
            )
        };
        if !live {
            self.return_unsent(session, request.content, "not_live");
            return;
        }
        if busy {
            self.return_unsent(session, request.content, "busy");
            return;
        }

        let compactor = match choose_compactor(
            reading.as_ref(),
            Instant::now(),
            request.model.as_deref().and_then(family_of),
            request.floor.as_deref().and_then(family_of),
            context,
        ) {
            Compactor::Current => None,
            Compactor::Switch(selector) => Some(selector),
        };
        if let Some(selector) = compactor {
            self.send_model_override(session, Some(selector)).await;
        }

        let prompt_text = prompt_text_of(&request.content);
        self.compact_then.lock().insert(
            session.to_owned(),
            HeldPrompt {
                content: request.content,
                queued_at_ms: crate::session_ledger::now_millis(),
                compactor,
                boundaries_at_issue: boundaries,
                turns_ended_at_issue: turns_ended,
                state: HeldState::Held,
            },
        );
        self.publish_held(session);

        let submission_id = uuid::Uuid::new_v4().to_string();
        self.code_output.publish_tagged(Frame::new(
            FeedId::CODE_OUTPUT,
            notice_payload(session, "user", "/compact", None, Some(&submission_id)),
        ));
        let accepted = self
            .dispatch_accepted(Frame::new(
                FeedId::CODE_INPUT,
                user_message_payload(
                    session,
                    &format!("/compact {}", compact_instructions(&prompt_text)),
                    &submission_id,
                ),
            ))
            .await;
        if !accepted {
            if compactor.is_some() {
                self.send_model_override(session, None).await;
            }
            if let Some(entry) = self.compact_then.lock().get_mut(session) {
                entry.state = HeldState::Returned("dispatch_failed");
            }
            self.publish_held(session);
        }
    }

    /// Run when a turn ends on a session holding a prompt: once the
    /// compaction turn has ended, send the prompt on success and hand it back
    /// otherwise. A turn end that is not the compaction's (none has ended
    /// since issue) leaves the prompt held.
    pub(crate) async fn settle_compact_then(&self, session: &str) {
        let Some(held) = self.compact_then.lock().get(session).cloned() else {
            return;
        };
        if held.state != HeldState::Held {
            return;
        }
        let entry_arc = {
            let ledger = self.ledger.lock().await;
            ledger.get(&TugSessionId::new(session)).cloned()
        };
        let Some(entry_arc) = entry_arc else {
            return;
        };
        let (turns_ended, boundaries, cancelled) = {
            let entry = entry_arc.lock().await;
            (
                entry.turns_ended,
                entry.compact_boundaries,
                entry.turn_cancelled,
            )
        };
        if turns_ended <= held.turns_ended_at_issue {
            return;
        }
        let outcome = if boundaries > held.boundaries_at_issue {
            None
        } else if cancelled {
            Some("canceled")
        } else {
            Some("failed")
        };
        // Claim the entry before any await, so a second settle racing this
        // one finds nothing to do.
        {
            let mut map = self.compact_then.lock();
            match map.get_mut(session) {
                Some(entry) if entry.state == HeldState::Held => match outcome {
                    None => {
                        map.remove(session);
                    }
                    Some(reason) => entry.state = HeldState::Returned(reason),
                },
                _ => return,
            }
        }
        if held.compactor.is_some() {
            self.send_model_override(session, None).await;
        }
        self.publish_held(session);
        if outcome.is_some() {
            return;
        }

        // The prompt, as the user's own turn: the row they typed, chips and
        // images included, and the message carrying the same blocks.
        let submission_id = uuid::Uuid::new_v4().to_string();
        self.code_output.publish_tagged(Frame::new(
            FeedId::CODE_OUTPUT,
            user_notice_payload(
                session,
                &prompt_text_of(&held.content),
                &held.content,
                &submission_id,
            ),
        ));
        let accepted = self
            .dispatch_accepted(Frame::new(
                FeedId::CODE_INPUT,
                content_message_payload(session, &held.content, &submission_id),
            ))
            .await;
        if !accepted {
            self.return_unsent(session, held.content, "dispatch_failed");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compact_then::{CacheReading, Family};
    use crate::feeds::agent_bridge::{CrashBudget, SessionMode};
    use crate::feeds::agent_supervisor::{LedgerEntry, edit_turn_latch, test_minimal_supervisor};
    use crate::feeds::workspace_registry::WorkspaceKey;
    use serde_json::json;
    use std::time::Duration;
    use tokio::sync::{Mutex, broadcast, mpsc};

    const SID: &str = "sess-1";

    struct Harness {
        sup: Arc<AgentSupervisor>,
        entry: Arc<Mutex<LedgerEntry>>,
        /// What the dispatcher forwarded to the session's tugcode.
        input: mpsc::Receiver<Frame>,
        sideband: broadcast::Receiver<Frame>,
        output: broadcast::Receiver<Frame>,
        _register: mpsc::Receiver<crate::feeds::agent_supervisor::MergerRegistration>,
    }

    /// A live, idle session whose last turn ran on Opus `ago` ago with a
    /// one-hour cache, holding `context` tokens.
    async fn harness(ago: Duration, context: Option<i64>) -> Harness {
        let (sup, register) = test_minimal_supervisor();
        let id = TugSessionId::new(SID.to_string());
        let mut entry = LedgerEntry::new(
            id.clone(),
            WorkspaceKey::from_test_str("ws-test"),
            std::path::PathBuf::from("/tmp"),
            SessionMode::New,
            CrashBudget::new(3, Duration::from_secs(60)),
        );
        let (tx, input) = mpsc::channel(64);
        entry.spawn_state = SpawnState::Live;
        entry.input_tx = Some(tx);
        entry.turns_ended = 4;
        entry.context_window_tokens = context;
        entry.last_turn_cache = Some(CacheReading {
            at: Instant::now() - ago,
            family: Some(Family::Opus),
            lifetime: Some(Duration::from_secs(3600)),
        });
        let entry = Arc::new(Mutex::new(entry));
        sup.ledger.lock().await.insert(id, entry.clone());
        let sideband = sup.session_sideband.subscribe();
        let output = sup.code_output.subscribe();
        Harness {
            sup,
            entry,
            input,
            sideband,
            output,
            _register: register,
        }
    }

    fn request() -> Vec<u8> {
        serde_json::to_vec(&json!({
            "tug_session_id": SID,
            "content": [{"type": "text", "text": "Fix the bug"}],
            "model": "claude-opus-5-5",
            "floor": "sonnet",
        }))
        .unwrap()
    }

    async fn issue(h: &Harness) {
        let outcome = h
            .sup
            .handle_compact_then_control(ControlAction::CompactThen, &request())
            .await;
        assert!(matches!(outcome, ControlOutcome::Handled));
    }

    fn drain(rx: &mut mpsc::Receiver<Frame>) -> Vec<Value> {
        let mut out = Vec::new();
        while let Ok(frame) = rx.try_recv() {
            out.push(serde_json::from_slice(&frame.payload).unwrap());
        }
        out
    }

    fn drain_broadcast(rx: &mut broadcast::Receiver<Frame>) -> Vec<Value> {
        let mut out = Vec::new();
        while let Ok(frame) = rx.try_recv() {
            out.push(serde_json::from_slice(&frame.payload).unwrap());
        }
        out
    }

    fn sideband_states(rx: &mut broadcast::Receiver<Frame>) -> Vec<Value> {
        drain_broadcast(rx)
            .into_iter()
            .filter(|v| v["type"] == "compact_then")
            .collect()
    }

    /// The compaction turn ends: a boundary (when it compacted) and the turn
    /// end, as the merger counts them, then the settle the merger spawns.
    async fn end_compaction(h: &Harness, compacted: bool, cancelled: bool) {
        edit_turn_latch(&h.entry, |entry| {
            if compacted {
                entry.compact_boundaries += 1;
            }
            entry.turns_ended += 1;
            entry.turn_cancelled = cancelled;
            entry.close_turn();
        })
        .await;
        h.sup.settle_compact_then(SID).await;
    }

    #[tokio::test]
    async fn a_cold_request_switches_holds_and_compacts() {
        let mut h = harness(Duration::from_secs(61 * 60), Some(150_000)).await;
        issue(&h).await;

        let sent = drain(&mut h.input);
        assert_eq!(sent.len(), 2, "{sent:?}");
        assert_eq!(sent[0]["type"], "model_override");
        assert_eq!(sent[0]["model"], "sonnet");
        assert_eq!(sent[1]["type"], "user_message");
        let text = sent[1]["content"][0]["text"].as_str().unwrap();
        assert!(text.starts_with("/compact Compact so that"), "{text}");
        assert!(text.ends_with("The next request is: Fix the bug"), "{text}");

        let notices: Vec<Value> = drain_broadcast(&mut h.output)
            .into_iter()
            .filter(|v| v["type"] == "tug_notice")
            .collect();
        assert_eq!(notices.len(), 1);
        assert_eq!(notices[0]["origin"], "user");
        assert_eq!(notices[0]["text"], "/compact");
        assert_eq!(notices[0]["submission_id"], sent[1]["submission_id"]);

        let states = sideband_states(&mut h.sideband);
        assert_eq!(states.len(), 1);
        assert_eq!(states[0]["state"], "held");
        assert_eq!(states[0]["compactor"], "sonnet");
        assert_eq!(states[0]["tug_session_id"], SID);
    }

    #[tokio::test]
    async fn a_successful_compaction_restores_the_model_and_sends_the_prompt() {
        let mut h = harness(Duration::from_secs(61 * 60), Some(150_000)).await;
        issue(&h).await;
        drain(&mut h.input);
        drain_broadcast(&mut h.output);
        sideband_states(&mut h.sideband);

        end_compaction(&h, true, false).await;

        let sent = drain(&mut h.input);
        assert_eq!(sent.len(), 2, "{sent:?}");
        assert_eq!(sent[0]["type"], "model_override");
        assert_eq!(sent[0]["model"], Value::Null);
        assert_eq!(sent[1]["type"], "user_message");
        assert_eq!(
            sent[1]["content"],
            json!([{"type": "text", "text": "Fix the bug"}]),
            "the prompt's own blocks, unchanged"
        );

        let notices: Vec<Value> = drain_broadcast(&mut h.output)
            .into_iter()
            .filter(|v| v["type"] == "tug_notice")
            .collect();
        assert_eq!(notices.len(), 1);
        assert_eq!(notices[0]["origin"], "user");
        assert_eq!(notices[0]["submission_id"], sent[1]["submission_id"]);
        assert_eq!(notices[0]["content"], sent[1]["content"]);

        let states = sideband_states(&mut h.sideband);
        assert_eq!(states.last().unwrap()["state"], "none");
        assert!(h.sup.compact_then.lock().is_empty());
    }

    #[tokio::test]
    async fn a_cancelled_compaction_hands_the_prompt_back_and_dismiss_clears_it() {
        let mut h = harness(Duration::from_secs(61 * 60), Some(150_000)).await;
        issue(&h).await;
        drain(&mut h.input);
        sideband_states(&mut h.sideband);

        end_compaction(&h, false, true).await;

        let sent = drain(&mut h.input);
        assert_eq!(sent.len(), 1, "only the model is restored: {sent:?}");
        assert_eq!(sent[0]["type"], "model_override");
        let states = sideband_states(&mut h.sideband);
        assert_eq!(states.last().unwrap()["state"], "returned");
        assert_eq!(states.last().unwrap()["reason"], "canceled");

        h.sup
            .handle_compact_then_control(
                ControlAction::CompactThenDismiss,
                &serde_json::to_vec(&json!({"tug_session_id": SID})).unwrap(),
            )
            .await;
        let states = sideband_states(&mut h.sideband);
        assert_eq!(states.last().unwrap()["state"], "none");
        assert!(h.sup.compact_then.lock().is_empty());
    }

    #[tokio::test]
    async fn a_turn_with_no_boundary_failed() {
        let mut h = harness(Duration::from_secs(61 * 60), Some(150_000)).await;
        issue(&h).await;
        drain(&mut h.input);
        sideband_states(&mut h.sideband);

        end_compaction(&h, false, false).await;

        assert!(
            drain(&mut h.input)
                .iter()
                .all(|v| v["type"] != "user_message"),
            "a failed compaction sends nothing"
        );
        let states = sideband_states(&mut h.sideband);
        assert_eq!(states.last().unwrap()["reason"], "failed");
    }

    #[tokio::test]
    async fn a_busy_session_refuses_and_sends_nothing() {
        let mut h = harness(Duration::from_secs(61 * 60), Some(150_000)).await;
        edit_turn_latch(&h.entry, |entry| entry.open_turn(Some("t".into()))).await;
        issue(&h).await;

        assert!(drain(&mut h.input).is_empty());
        let states = sideband_states(&mut h.sideband);
        assert_eq!(states.len(), 1);
        assert_eq!(states[0]["state"], "returned");
        assert_eq!(states[0]["reason"], "busy");
    }

    #[tokio::test]
    async fn a_second_request_while_held_is_ignored() {
        let mut h = harness(Duration::from_secs(61 * 60), Some(150_000)).await;
        issue(&h).await;
        // The compaction turn is open now; close it so only the guard on the
        // held entry can refuse.
        edit_turn_latch(&h.entry, |entry| entry.close_turn()).await;
        drain(&mut h.input);
        sideband_states(&mut h.sideband);

        issue(&h).await;

        assert!(drain(&mut h.input).is_empty());
        assert!(sideband_states(&mut h.sideband).is_empty());
        assert_eq!(
            h.sup.compact_then.lock().get(SID).unwrap().state,
            HeldState::Held
        );
    }

    #[tokio::test]
    async fn a_session_that_ends_hands_the_prompt_back_and_a_bind_republishes_it() {
        let mut h = harness(Duration::from_secs(61 * 60), Some(150_000)).await;
        issue(&h).await;
        sideband_states(&mut h.sideband);

        h.sup.return_held_on_session_end(SID);
        let states = sideband_states(&mut h.sideband);
        assert_eq!(states.len(), 1);
        assert_eq!(states[0]["reason"], "ended");

        // A second end, or a child-gone after the return, leaves it alone.
        h.sup.held_return().session_ended(SID);
        assert!(sideband_states(&mut h.sideband).is_empty());

        let replay: Value =
            serde_json::from_slice(&h.sup.compact_then_replay(SID).unwrap()).unwrap();
        assert_eq!(replay["state"], "returned");
        assert_eq!(replay["reason"], "ended");
    }

    #[tokio::test]
    async fn a_warm_session_compacts_on_its_own_model() {
        let mut h = harness(Duration::from_secs(10 * 60), Some(150_000)).await;
        issue(&h).await;
        let sent = drain(&mut h.input);
        assert!(
            sent.iter().all(|v| v["type"] != "model_override"),
            "{sent:?}"
        );

        end_compaction(&h, true, false).await;
        let sent = drain(&mut h.input);
        assert!(
            sent.iter().all(|v| v["type"] != "model_override"),
            "no switch, so nothing to clear: {sent:?}"
        );
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0]["type"], "user_message");
    }
}
