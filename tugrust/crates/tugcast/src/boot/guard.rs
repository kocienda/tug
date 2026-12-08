//! `boot::guard` — run a startup step tugcast can serve without, so that a
//! panic inside it costs that step and never the server.
//!
//! Startup runs on the thread `main` blocks on, so a panic anywhere in it
//! unwinds out of `main` and tugcast exits 101. Tug.app then respawns it into
//! the same panic, and the launch never gets past "starting tugcast" (issue
//! #178). Most of what startup does is not essential: a migration, a sweep, a
//! ledger whose absence already has an `Err` path that disables one feature.
//! Each such step runs under [`optional`] or [`optional_async`], which turns a
//! panic into that same `None`.
//!
//! A skipped step is never silent. The panic is logged with its location by
//! the panic hook, a line naming the step goes to the log and to stderr, and
//! the step is kept here: [`skipped_steps`] rides the `ready` message, and
//! Tug.app tells the user the launch is missing something.
//!
//! Under the app-test harness nothing is caught: a startup panic there is a
//! regression, and a tugcast that survives it would let the run pass. The one
//! exception is a launch that forces a step to panic (`TUG_FORCE_BOOT_PANIC`,
//! debug builds only), which is the test of the catching itself.

use std::any::Any;
use std::future::Future;
use std::panic::{AssertUnwindSafe, catch_unwind};

use futures::FutureExt;
use parking_lot::Mutex;
use serde::Serialize;
use tracing::error;

/// One startup step a panic made tugcast skip.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub(crate) struct SkippedStep {
    /// What the step does, in a few words a user can read.
    pub step: String,
    /// The panic, as the hook rendered it: `panicked at <file:line>: <message>`.
    pub panic: String,
}

static SKIPPED: Mutex<Vec<SkippedStep>> = Mutex::new(Vec::new());

/// Run `f`, a startup step tugcast can serve without. Its value, or `None`
/// when it panicked, in which case the step is logged and kept.
pub(crate) fn optional<T>(step: &str, f: impl FnOnce() -> T) -> Option<T> {
    if !catches() {
        return Some(f());
    }
    match catch_unwind(AssertUnwindSafe(|| {
        force(step);
        f()
    })) {
        Ok(value) => Some(value),
        Err(payload) => {
            skipped(step, payload.as_ref());
            None
        }
    }
}

/// [`optional`] for a step that awaits.
pub(crate) async fn optional_async<T>(step: &str, fut: impl Future<Output = T>) -> Option<T> {
    if !catches() {
        return Some(fut.await);
    }
    let forced = async {
        force(step);
        fut.await
    };
    match AssertUnwindSafe(forced).catch_unwind().await {
        Ok(value) => Some(value),
        Err(payload) => {
            skipped(step, payload.as_ref());
            None
        }
    }
}

/// Every step skipped so far in this process, oldest first.
pub(crate) fn skipped_steps() -> Vec<SkippedStep> {
    SKIPPED.lock().clone()
}

/// Whether a panic in a guarded step is caught on this launch.
fn catches() -> bool {
    catches_given(
        crate::shared_agent::app_test_gated(),
        forced_step().is_some(),
    )
}

/// Caught everywhere but under the app-test harness, and there too when the
/// launch forces a step to panic.
fn catches_given(app_test: bool, forcing: bool) -> bool {
    !app_test || forcing
}

/// The step `TUG_FORCE_BOOT_PANIC` names, which panics when it runs. A fault
/// hook for testing the guard end to end; release builds never read it.
fn forced_step() -> Option<String> {
    if cfg!(debug_assertions) {
        std::env::var("TUG_FORCE_BOOT_PANIC")
            .ok()
            .filter(|step| !step.is_empty())
    } else {
        None
    }
}

/// The value of `TUG_FORCE_BOOT_PANIC` that panics outside every guard.
const FATAL: &str = "fatal";

/// Panic, unguarded, when the launch asks for it: the test of what Tug.app
/// shows when startup dies of something no guard can absorb.
pub(crate) fn force_fatal() {
    if forced_step().as_deref() == Some(FATAL) {
        panic!("TUG_FORCE_BOOT_PANIC forced a fatal panic in startup");
    }
}

fn force(step: &str) {
    if forced_step().as_deref() == Some(step) {
        panic!("TUG_FORCE_BOOT_PANIC forced a panic in startup step \"{step}\"");
    }
}

fn skipped(step: &str, payload: &(dyn Any + Send)) {
    // First, before anything can move the task: the hook's report is
    // thread-local.
    let panic = crate::panic_hook::describe_caught(payload);
    error!(step, "startup step skipped: {panic}");
    eprintln!("tugcast: error: startup step \"{step}\" {panic}; tugcast starts without it");
    SKIPPED.lock().push(SkippedStep {
        step: step.to_string(),
        panic,
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kept(step: &str) -> Option<SkippedStep> {
        skipped_steps().into_iter().find(|s| s.step == step)
    }

    #[test]
    fn a_step_that_returns_gives_its_value_and_is_not_kept() {
        assert_eq!(optional("guard test: returns", || 7), Some(7));
        assert_eq!(kept("guard test: returns"), None);
    }

    #[test]
    fn a_step_that_panics_is_none_and_is_kept_with_its_message() {
        let got: Option<u8> = optional("guard test: panics", || panic!("guard-marker-sync"));
        assert_eq!(got, None);
        let skipped = kept("guard test: panics").expect("the step is kept");
        assert!(
            skipped.panic.contains("guard-marker-sync"),
            "{}",
            skipped.panic
        );
    }

    #[test]
    fn nothing_is_caught_under_app_test_unless_a_step_is_forced() {
        assert!(catches_given(false, false));
        assert!(catches_given(false, true));
        assert!(!catches_given(true, false), "an app-test launch fails fast");
        assert!(
            catches_given(true, true),
            "a forced panic is the guard's own test"
        );
    }

    #[tokio::test]
    async fn an_awaiting_step_that_panics_is_none_and_is_kept() {
        let got: Option<u8> = optional_async("guard test: async panics", async {
            tokio::task::yield_now().await;
            panic!("guard-marker-async")
        })
        .await;
        assert_eq!(got, None);
        let skipped = kept("guard test: async panics").expect("the step is kept");
        assert!(
            skipped.panic.contains("guard-marker-async"),
            "{}",
            skipped.panic
        );
        assert_eq!(
            optional_async("guard test: async returns", async { 3 }).await,
            Some(3)
        );
    }
}
