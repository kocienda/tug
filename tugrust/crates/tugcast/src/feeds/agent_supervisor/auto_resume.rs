//! The supervisor's share of auto-resume after a usage limit: what the
//! scheduler in `crate::auto_resume` reads off a live session, the arc resume
//! it fires through, and the three control actions it is sent.
//!
//! The scheduler owns the decision and the `auto_resumes` table; the
//! supervisor only answers for the sessions it holds and forwards the deck's
//! presses, so neither re-derives what the other knows.

use tugcast_core::ControlAction;
use tugcast_core::protocol::TugSessionId;

use super::control::arc::BindArcPayload;
use super::spawn_state::SpawnState;
use super::{AgentSupervisor, ControlOutcome, parse_tug_session_id_payload};
use crate::auto_resume::{AutoResumeEvent, AutoResumePress};

impl AgentSupervisor {
    /// Whether the session is up and can take a turn, and whether a turn is
    /// in flight on it: the `live` and `busy` facts a due row waits on. A
    /// session this process does not hold reads as neither.
    pub(crate) async fn auto_resume_liveness(&self, session: &str) -> (bool, bool) {
        let entry_arc = {
            let ledger = self.ledger.lock().await;
            ledger.get(&TugSessionId::new(session)).cloned()
        };
        let Some(entry_arc) = entry_arc else {
            return (false, false);
        };
        let entry = entry_arc.lock().await;
        (entry.spawn_state == SpawnState::Live, entry.turn_active())
    }

    /// Resume a stopped arc on its bound session, as the receipt's Resume
    /// press does — the same handler, so the deck hears the same
    /// `bind_arc_ok` and `arc_resume_ok` — and wake the arc runner so the
    /// stage starts on this sweep rather than the minute clock's. A refusal
    /// is returned, and wakes nothing.
    pub(crate) async fn auto_resume_arc(
        &self,
        session: &str,
        project_dir: &str,
        arc: &str,
    ) -> Result<(), String> {
        self.do_arc_resume(&BindArcPayload {
            tug_session_id: session.to_owned(),
            project_dir: project_dir.to_owned(),
            arc: arc.to_owned(),
        })
        .await?;
        if let Some(tx) = self.arc_tick_tx.as_ref() {
            let _ = tx.try_send(session.to_owned());
        }
        Ok(())
    }

    /// Tell the scheduler something it reads: a turn refused at a limit, a
    /// turn opened or ended, a card closed, or a press. The channel is
    /// unbounded: a dropped refusal is a resume that never arms, and a dropped
    /// turn-opened a "continue" the user did not want. Dropped quietly only
    /// when no scheduler is wired, which is every test that builds a bare
    /// supervisor.
    pub(crate) fn notify_auto_resume(&self, event: AutoResumeEvent) {
        if let Some(tx) = self.auto_resume_tx.as_ref() {
            let _ = tx.send(event);
        }
    }

    /// `auto_resume_cancel` / `auto_resume_arm` / `auto_resume_now`: each
    /// names a session and nothing else, and is forwarded to the scheduler,
    /// which answers by publishing the row's new state on SESSION_SIDEBAND.
    pub(super) fn handle_auto_resume_control(
        &self,
        action: ControlAction,
        payload: &[u8],
    ) -> ControlOutcome {
        let press = match action {
            ControlAction::AutoResumeCancel => AutoResumePress::Cancel,
            ControlAction::AutoResumeArm => AutoResumePress::Arm,
            ControlAction::AutoResumeNow => AutoResumePress::Now,
            _ => return ControlOutcome::PassThrough,
        };
        match parse_tug_session_id_payload(payload) {
            Ok(session) => {
                self.notify_auto_resume(AutoResumeEvent::Press {
                    session: session.as_str().to_owned(),
                    press,
                });
                ControlOutcome::Handled
            }
            Err(e) => ControlOutcome::Error(e),
        }
    }
}
