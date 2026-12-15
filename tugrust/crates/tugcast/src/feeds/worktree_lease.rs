//! The worktree lease: a stage turn holds its arc's worktree until it ends.
//!
//! Base-motion rewrites an arc's worktree (a replay, a quiet re-stamp) when the
//! base moves, and the only thing that may move a worktree under a live turn is
//! that turn. Its gate used to be the bound session's busyness alone, read by
//! the binding's id, and that id names a *segment*: after a rotation or a
//! resume no supervisor entry is keyed by it, so the gate read a working audit
//! as idle and replayed under it. The lease is the second, independent fact:
//! the arc runner takes it whenever it sends a stage a turn (an opening, a
//! step's ask, a continue or a resume), keyed by the arc rather than by any
//! session id, and base-motion skips a leased worktree.
//!
//! **It lives in memory, beside the replay's own `in_flight`, and that is
//! the choice that survives a restart.** The join journal is on disk because
//! a join outlives the process that began it and must be finished by the next
//! one. A turn does not: the bridge that carries it is this process's child,
//! so a turn ends with the tugcast that sent it. What a restart leaves is a
//! bound card whose session no supervisor entry runs yet, and base-motion
//! reads that as busy (`bound_session`), so the window a restart opens is
//! closed by the unknown-is-busy rule, not by a lease file that a crash would
//! leave behind to be read as a turn nobody is taking.
//!
//! A lease ends by being read: it is held while its holder's entry is still
//! working, and the first read that finds the turn it was taken for opened and
//! ended, or the holder's entry gone, drops it. A turn that never opens (a
//! dispatch that went nowhere) gives the lease up after
//! [`LEASE_OPENING_HORIZON`].

use parking_lot::Mutex;
use std::collections::HashMap;
use std::path::Path;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use tugcast_core::protocol::TugSessionId;

use super::agent_supervisor::Ledger;
use super::arc_runner::arc_key_for;

/// How long a lease waits for the turn it was taken for to open. Past it, a
/// dispatch that opened nothing holds nothing.
pub const LEASE_OPENING_HORIZON: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone)]
struct Lease {
    /// The card address the turn was sent to: the supervisor's own key.
    holder: TugSessionId,
    /// The holder's turn id when the lease was taken, and whether that turn
    /// was open. A quiet entry naming another turn is the leased turn over.
    turn_at_take: Option<String>,
    active_at_take: bool,
    taken: Instant,
}

fn leases() -> &'static Mutex<HashMap<String, Lease>> {
    static LEASES: OnceLock<Mutex<HashMap<String, Lease>>> = OnceLock::new();
    LEASES.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Lease `arc`'s worktree to the turn about to be sent to `holder`. Taken
/// **before** the dispatch, so the turn id it records is the one the dispatch
/// will move past.
pub async fn take(ledger: &Ledger, project: &Path, arc: &str, holder: &TugSessionId) {
    let entry = ledger.lock().await.get(holder).cloned();
    let (turn_at_take, active_at_take) = match entry {
        Some(entry) => {
            let entry = entry.lock().await;
            (entry.turn_id().map(str::to_owned), entry.turn_active())
        }
        None => (None, false),
    };
    leases().lock().insert(
        arc_key_for(project, arc),
        Lease {
            holder: holder.clone(),
            turn_at_take,
            active_at_take,
            taken: Instant::now(),
        },
    );
}

/// Give a lease up without reading it: the arc stopped. `key` is the
/// runner's own key for the arc ([`arc_key_for`]).
pub fn release(key: &str) {
    leases().lock().remove(key);
}

/// Whether `arc`'s worktree is leased to a live turn. A lease read as over is
/// dropped here.
pub async fn held(ledger: &Ledger, project: &Path, arc: &str) -> bool {
    let key = arc_key_for(project, arc);
    let Some(lease) = leases().lock().get(&key).cloned() else {
        return false;
    };
    let entry = ledger.lock().await.get(&lease.holder).cloned();
    let still = match entry {
        // The card is gone, and its turn with it.
        None => false,
        Some(entry) => {
            let entry = entry.lock().await;
            standing(
                &lease,
                entry.is_quiet(),
                entry.turn_id(),
                lease.taken.elapsed(),
            )
        }
    };
    if !still {
        let mut map = leases().lock();
        // Only the lease that was read: a newer one taken meanwhile stands.
        if map.get(&key).is_some_and(|l| l.taken == lease.taken) {
            map.remove(&key);
        }
    }
    still
}

/// The lease's verdict over the holder's entry, with no IO.
fn standing(lease: &Lease, quiet: bool, turn_id: Option<&str>, age: Duration) -> bool {
    if !quiet {
        return true;
    }
    let opened_since = lease.active_at_take || turn_id != lease.turn_at_take.as_deref();
    if opened_since {
        return false;
    }
    age < LEASE_OPENING_HORIZON
}

#[cfg(test)]
pub(crate) fn take_for_test(project: &Path, arc: &str, holder: &str, turn: Option<&str>) {
    leases().lock().insert(
        arc_key_for(project, arc),
        Lease {
            holder: TugSessionId::new(holder.to_owned()),
            turn_at_take: turn.map(str::to_owned),
            active_at_take: false,
            taken: Instant::now(),
        },
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lease(turn: Option<&str>, active: bool) -> Lease {
        Lease {
            holder: TugSessionId::new("card".to_owned()),
            turn_at_take: turn.map(str::to_owned),
            active_at_take: active,
            taken: Instant::now(),
        }
    }

    /// The lease is held from the dispatch until the turn it was taken for
    /// has opened and ended, and no longer.
    #[test]
    fn a_lease_stands_through_its_turn_and_ends_with_it() {
        let taken = lease(Some("t1"), false);
        let young = Duration::from_secs(1);
        assert!(
            standing(&taken, true, Some("t1"), young),
            "the dispatch has not opened its turn yet"
        );
        assert!(
            standing(&taken, false, Some("t2"), young),
            "its turn is running"
        );
        assert!(
            !standing(&taken, true, Some("t2"), young),
            "its turn opened and ended"
        );
    }

    /// A prompt sent into an open turn joins it, so the latch keeps the old
    /// id; the lease ends when that turn does.
    #[test]
    fn a_lease_taken_inside_an_open_turn_ends_when_it_does() {
        let taken = lease(Some("t1"), true);
        let young = Duration::from_secs(1);
        assert!(standing(&taken, false, Some("t1"), young));
        assert!(!standing(&taken, true, Some("t1"), young));
    }

    /// A dispatch that never opened a turn does not hold the worktree forever.
    #[test]
    fn a_turn_that_never_opens_gives_the_lease_up_at_the_horizon() {
        let taken = lease(None, false);
        assert!(standing(&taken, true, None, Duration::from_secs(60)));
        assert!(!standing(&taken, true, None, LEASE_OPENING_HORIZON));
    }
}
