//! How many sessions start their processes at once.
//!
//! A launch restores every session card of the active workspace in one
//! pass, and each restore is a `tugcode`, the `claude` it starts, and a
//! transcript read. Started together, N cards are N of each competing for
//! the same cores while the user waits on the one card in front of them.
//! So a session's processes start behind a gate of [`SPAWNS_AT_ONCE`]
//! permits, taken in the order the spawns arrived (the deck sends the card
//! the user is looking at first), and a permit is held until the session
//! says it is past starting: `live` once `claude` has initialized, or any
//! other state that ends the start. [`SPAWN_HOLD_CAP`] bounds the hold, so
//! a start that never reports cannot keep the rest waiting.
//!
//! The gate sits in front of the process start and nowhere else. The
//! `spawn_session_ok` ack goes out before it, so a card waiting here is
//! already bound and drawing its restore placeholder, and its restore
//! timeout does not run against the queue. A spawn with nothing ahead of it
//! takes a permit at once, so a session the user opens by hand waits only
//! while a launch's restores are still starting.

use std::time::Duration;

use tokio::sync::broadcast;
use tokio::sync::broadcast::error::RecvError;
use tugcast_core::protocol::{Frame, TugSessionId};

/// Sessions whose processes may be starting at once.
pub const SPAWNS_AT_ONCE: usize = 3;

/// The longest a start holds its permit without saying it has finished.
pub(super) const SPAWN_HOLD_CAP: Duration = Duration::from_secs(15);

/// Resolve once `session` has published a state past `spawning` on the
/// SESSION_STATE broadcast `states` was subscribed to, or after `cap`. A
/// receiver that lagged or closed resolves at once: it can no longer tell.
pub(super) async fn started(
    mut states: broadcast::Receiver<Frame>,
    session: TugSessionId,
    cap: Duration,
) {
    let _ = tokio::time::timeout(cap, async {
        loop {
            match states.recv().await {
                Ok(frame) if past_spawning(&frame.payload, session.as_str()) => return,
                Ok(_) => {}
                Err(RecvError::Lagged(_) | RecvError::Closed) => return,
            }
        }
    })
    .await;
}

/// Whether a SESSION_STATE payload is `session`'s, at a state other than
/// `spawning`.
fn past_spawning(payload: &[u8], session: &str) -> bool {
    let Ok(body) = serde_json::from_slice::<serde_json::Value>(payload) else {
        return false;
    };
    body.get("tug_session_id").and_then(|v| v.as_str()) == Some(session)
        && body
            .get("state")
            .and_then(|v| v.as_str())
            .is_some_and(|state| state != "spawning")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use tokio::sync::Semaphore;
    use tugcast_core::protocol::FeedId;

    fn state(session: &str, state: &str) -> Frame {
        let body = serde_json::json!({"tug_session_id": session, "state": state, "detail": null});
        Frame::new(FeedId::SESSION_STATE, serde_json::to_vec(&body).unwrap())
    }

    #[tokio::test(start_paused = true)]
    async fn a_start_holds_its_permit_until_its_own_session_is_live() {
        let (tx, _) = broadcast::channel::<Frame>(16);
        let gate = Arc::new(Semaphore::new(1));
        let permit = Arc::clone(&gate).acquire_owned().await.unwrap();
        let session = TugSessionId::new("a".to_string());
        let held = tokio::spawn({
            let states = tx.subscribe();
            async move {
                started(states, session, SPAWN_HOLD_CAP).await;
                drop(permit);
            }
        });
        tokio::task::yield_now().await;
        tx.send(state("a", "spawning")).unwrap();
        tx.send(state("b", "live")).unwrap();
        tokio::task::yield_now().await;
        assert_eq!(
            gate.available_permits(),
            0,
            "another session's start is not this one's"
        );
        tx.send(state("a", "live")).unwrap();
        held.await.unwrap();
        assert_eq!(gate.available_permits(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn a_start_that_never_reports_lets_go_at_the_cap() {
        let (tx, _) = broadcast::channel::<Frame>(16);
        let start = tokio::spawn(started(
            tx.subscribe(),
            TugSessionId::new("a".to_string()),
            SPAWN_HOLD_CAP,
        ));
        // Let the start arm its cap before the clock moves.
        tokio::task::yield_now().await;
        tokio::time::advance(SPAWN_HOLD_CAP - Duration::from_millis(1)).await;
        tokio::task::yield_now().await;
        assert!(
            !start.is_finished(),
            "a start still holds its permit short of the cap"
        );
        tokio::time::advance(Duration::from_millis(1)).await;
        start.await.unwrap();
        drop(tx);
    }

    #[test]
    fn any_state_but_spawning_ends_the_start() {
        assert!(past_spawning(&state("a", "errored").payload, "a"));
        assert!(past_spawning(&state("a", "live").payload, "a"));
        assert!(!past_spawning(&state("a", "spawning").payload, "a"));
        assert!(!past_spawning(b"not json", "a"));
    }
}
