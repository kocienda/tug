//! tugcast's two tiers of work.
//!
//! The upper tier is everything the user is waiting on: feed delivery,
//! session traffic, and the answer to a request they made. It runs where it
//! always has, on the runtime's workers and the default blocking pool.
//!
//! The lower tier is work nobody is waiting on: indexing reads, backups and
//! checkpoints, the warm scan, the janitor, catch-up walks and the
//! process-table walk. It runs at the utility QoS ([`tugcore::qos`]), so on a
//! constrained Mac it takes the cores the user's work leaves idle instead of
//! competing with it as an equal. [`spawn_blocking`] is the one door for a
//! lower-tier closure on the blocking pool; a lower-tier thread of its own
//! calls [`tugcore::qos::enter_utility`] when it starts.

use tokio::task::JoinHandle;

/// `tokio::task::spawn_blocking` for lower-tier work: the closure runs at
/// the utility QoS, and the pooled thread returns to its tier after, so the
/// next caller's work is not lowered with it.
pub(crate) fn spawn_blocking<F, T>(f: F) -> JoinHandle<T>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    tokio::task::spawn_blocking(move || tugcore::qos::at_utility(f))
}

/// Run blocking work that borrows from an async caller without holding a
/// runtime worker: on the multi-thread runtime the worker hands its queued
/// tasks to another thread for the duration ([`tokio::task::block_in_place`]),
/// so a ledger query in the middle of a compose no longer stalls every other
/// task scheduled on that worker. On a current-thread runtime (a unit test)
/// there is no other worker to hand to, and the work runs in place.
///
/// This is the upper tier's door: the caller is answering something a page
/// is waiting on, so the work keeps its tier and only leaves the worker.
pub(crate) fn off_worker<T>(f: impl FnOnce() -> T) -> T {
    let multi_thread = tokio::runtime::Handle::try_current()
        .is_ok_and(|h| h.runtime_flavor() == tokio::runtime::RuntimeFlavor::MultiThread);
    if multi_thread {
        tokio::task::block_in_place(f)
    } else {
        f()
    }
}
