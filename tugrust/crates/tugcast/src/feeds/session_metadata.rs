//! Session metadata detection helper.
//!
//! Historically this module latched `system_metadata` frames from the shared
//! CODE_OUTPUT broadcast onto a single `watch::channel<Frame>` owned by the
//! router. Under the multi-session router, latching a single slot would
//! clobber concurrent per-session metadata updates — see [D14]. The supervisor now owns the
//! detection inline in its merger task and stores the frame on
//! `LedgerEntry::latest_metadata` (per-session) AND publishes it on a
//! dedicated SESSION_SIDEBAND broadcast sender.
//!
//! All that remains of this module is the byte-level needle-scan helper:
//! scanning the payload for `"type":"system_metadata"` is significantly
//! cheaper than a full JSON parse on every CODE_OUTPUT frame, and the
//! merger is called per-token so the hot-path micro-optimization still
//! matters.

/// Needle bytes for identifying `system_metadata` events without a full
/// JSON parse.
const SYSTEM_METADATA_NEEDLE: &[u8] = b"\"type\":\"system_metadata\"";

/// Check if a payload contains a `system_metadata` event by scanning for
/// the type field. Avoids a full JSON parse on every CODE_OUTPUT frame.
pub fn is_system_metadata(payload: &[u8]) -> bool {
    payload
        .windows(SYSTEM_METADATA_NEEDLE.len())
        .any(|w| w == SYSTEM_METADATA_NEEDLE)
}

/// Needle bytes for identifying `session_capabilities` events — the
/// turn-free `initialize`-handshake capabilities tugcode emits once per
/// spawn (model list, command catalog, …).
const SESSION_CAPABILITIES_NEEDLE: &[u8] = b"\"type\":\"session_capabilities\"";

/// Check if a payload is a `session_capabilities` event. Like
/// `system_metadata`, these are routed onto the low-churn
/// SESSION_SIDEBAND feed (the FeedStore keeps only the latest payload
/// per feed, so a CODE_OUTPUT consumer would lose it amid transcript
/// frames). The client store discriminates the two by their `type`.
pub fn is_session_capabilities(payload: &[u8]) -> bool {
    payload
        .windows(SESSION_CAPABILITIES_NEEDLE.len())
        .any(|w| w == SESSION_CAPABILITIES_NEEDLE)
}

/// Needle bytes for identifying `rate_limit_event` frames — the
/// per-turn subscription-quota broadcast tugcode forwards from claude
/// 2.1.x (status / resetsAt / overage).
const RATE_LIMIT_EVENT_NEEDLE: &[u8] = b"\"type\":\"rate_limit_event\"";

/// Check if a payload is a `rate_limit_event` frame. Routed onto the
/// SESSION_SIDEBAND feed for the same reason as `system_metadata` and
/// `session_capabilities`: the per-turn quota broadcast carries the
/// chrome state the Z4B rate-limit chip reads, and the FeedStore keeps
/// only the latest payload per feed, so leaving it on the high-churn
/// CODE_OUTPUT stream would clobber it amid transcript frames before
/// the metadata store could observe it. The client store discriminates
/// all three by their `type`.
pub fn is_rate_limit_event(payload: &[u8]) -> bool {
    payload
        .windows(RATE_LIMIT_EVENT_NEEDLE.len())
        .any(|w| w == RATE_LIMIT_EVENT_NEEDLE)
}

/// Needle bytes for identifying `activity_delta` frames — the binned
/// per-channel work samples tugcode emits from `dispatchEventToTurn`
/// ([P13]).
const ACTIVITY_DELTA_NEEDLE: &[u8] = b"\"type\":\"activity_delta\"";

/// Check if a payload is an `activity_delta` frame. The merger diverts
/// these off the CODE_OUTPUT transcript stream onto the ACTIVITY feed
/// ([P15]) — re-tagged, splice preserved — so per-session activity
/// samples never ride CODE_OUTPUT or its shared replay buffer.
pub fn is_activity_delta(payload: &[u8]) -> bool {
    payload
        .windows(ACTIVITY_DELTA_NEEDLE.len())
        .any(|w| w == ACTIVITY_DELTA_NEEDLE)
}

/// Needle bytes for the two turn-closing frame types. The merger flips the
/// session's `turn_active` flag off when either crosses the pipe, so the
/// activity sampler stops attributing OS work the moment the turn ends —
/// an idle session's beat reads zero, not the claude process's idle
/// event-loop heartbeat.
const TURN_COMPLETE_NEEDLE: &[u8] = b"\"type\":\"turn_complete\"";
const TURN_CANCELLED_NEEDLE: &[u8] = b"\"type\":\"turn_cancelled\"";

/// Needle bytes for `wake_started` — a wake turn opens with no inbound
/// `user_message`, so this outbound marker is its turn-open signal.
const WAKE_STARTED_NEEDLE: &[u8] = b"\"type\":\"wake_started\"";

/// Check if a payload ends a turn (`turn_complete` / `turn_cancelled`).
pub fn is_turn_end(payload: &[u8]) -> bool {
    payload
        .windows(TURN_COMPLETE_NEEDLE.len())
        .any(|w| w == TURN_COMPLETE_NEEDLE)
        || payload
            .windows(TURN_CANCELLED_NEEDLE.len())
            .any(|w| w == TURN_CANCELLED_NEEDLE)
}

/// Check if a payload is a `wake_started` marker (opens a wake turn).
pub fn is_wake_started(payload: &[u8]) -> bool {
    payload
        .windows(WAKE_STARTED_NEEDLE.len())
        .any(|w| w == WAKE_STARTED_NEEDLE)
}

/// Needle bytes for `command_lifecycle`, one submission's progress through
/// claude's input queue as tugcode forwards it.
const COMMAND_LIFECYCLE_NEEDLE: &[u8] = b"\"type\":\"command_lifecycle\"";

/// A `command_lifecycle` frame's submission id and state (`queued`,
/// `started`, `completed`, `cancelled`, `discarded`, `refused`), or `None`
/// for any other frame. The needle is checked first, so the frames that are
/// not one cost a byte scan and no parse.
pub fn command_lifecycle(payload: &[u8]) -> Option<(String, String)> {
    if !payload
        .windows(COMMAND_LIFECYCLE_NEEDLE.len())
        .any(|w| w == COMMAND_LIFECYCLE_NEEDLE)
    {
        return None;
    }
    let value: serde_json::Value = serde_json::from_slice(payload).ok()?;
    if value.get("type")?.as_str()? != "command_lifecycle" {
        return None;
    }
    Some((
        value.get("submissionId")?.as_str()?.to_owned(),
        value.get("state")?.as_str()?.to_owned(),
    ))
}

/// Needle bytes for `replay_complete` — a replay bracket's close, at which the
/// supervisor puts back the turn latch the bracket opened over.
const REPLAY_COMPLETE_NEEDLE: &[u8] = b"\"type\":\"replay_complete\"";

/// Check if a payload could close a replay bracket (`replay_complete`).
pub fn is_replay_complete(payload: &[u8]) -> bool {
    payload
        .windows(REPLAY_COMPLETE_NEEDLE.len())
        .any(|w| w == REPLAY_COMPLETE_NEEDLE)
}

/// Needle bytes for the three frames that open and close a background job.
///
/// `task_started` fires when a `Bash` or `Agent` is launched with
/// `run_in_background: true` (and for foreground subagents, which are
/// shape-identical on the wire); `task_updated` carries the status flip that
/// ends one. `wake_started` is the third: tugcode translates claude's
/// `system/task_notification` into it, so a job whose only terminal is a
/// notification — the foreground Agent's shape — closes there or nowhere.
/// Together they tell a session that has merely *stopped
/// speaking* from one that is actually finished: a turn ends the moment the
/// model stops, while the tests it backgrounded keep running, and their
/// completion wakes a new turn seconds later.
///
/// A `wake_started` reaching `apply_job_edge` is harmless when it carries no
/// job: `parse_job_edge` reads its `wake_trigger.task_id` and answers `None`.
const TASK_STARTED_NEEDLE: &[u8] = b"\"type\":\"task_started\"";
const TASK_UPDATED_NEEDLE: &[u8] = b"\"type\":\"task_updated\"";

/// Needle bytes for a `tool_use` frame — the launching call a `task_started`
/// is later matched against. The needle can false-positive on a frame whose
/// *text* quotes the bytes (an `assistant_text` discussing this very wire);
/// that costs one parse, which then reads the real top-level `type` and
/// answers honestly — the same posture every needle here takes.
const TOOL_USE_NEEDLE: &[u8] = b"\"type\":\"tool_use\"";

/// Check if a payload could be a `tool_use` frame — the cheap gate in front
/// of the parse that reads a launch's name, id, and `run_in_background`.
pub fn is_tool_use(payload: &[u8]) -> bool {
    payload
        .windows(TOOL_USE_NEEDLE.len())
        .any(|w| w == TOOL_USE_NEEDLE)
}

/// Needle bytes for `tool_result` — the answer to a `tool_use`. An errored one
/// is the only word a launch that never ran will ever get: a call the
/// PreToolUse gate denied produces no `task_started`, no `task_updated` and no
/// wake, so its provisional job has nothing else to close it.
const TOOL_RESULT_NEEDLE: &[u8] = b"\"type\":\"tool_result\"";

/// Check if a payload could be a `tool_result` frame — the cheap gate in front
/// of the parse that reads its `tool_use_id` and `is_error`.
pub fn is_tool_result(payload: &[u8]) -> bool {
    payload
        .windows(TOOL_RESULT_NEEDLE.len())
        .any(|w| w == TOOL_RESULT_NEEDLE)
}

/// Needle bytes for `task_progress` — a background agent's heartbeat. Not a
/// job edge (a job ticking is a job still open), but it refreshes the job's
/// liveness stamp so the reaper knows work is genuinely running.
const TASK_PROGRESS_NEEDLE: &[u8] = b"\"type\":\"task_progress\"";

/// Check if a payload could be a `task_progress` heartbeat.
pub fn is_task_progress(payload: &[u8]) -> bool {
    payload
        .windows(TASK_PROGRESS_NEEDLE.len())
        .any(|w| w == TASK_PROGRESS_NEEDLE)
}

/// Needle bytes for `background_tasks_changed` — claude's whole background
/// roster, forwarded by tugcode since the Step 1 capture found it being
/// dropped. Not a job edge and not a heartbeat: it states which jobs claude
/// believes are running, which is the fact a disagreement with the supervisor's
/// own open-job set is diagnosed against.
const BACKGROUND_TASKS_CHANGED_NEEDLE: &[u8] = b"\"type\":\"background_tasks_changed\"";

/// Check if a payload could be a `background_tasks_changed` roster frame.
pub fn is_background_tasks_changed(payload: &[u8]) -> bool {
    payload
        .windows(BACKGROUND_TASKS_CHANGED_NEEDLE.len())
        .any(|w| w == BACKGROUND_TASKS_CHANGED_NEEDLE)
}

/// Needle bytes for `stop_all_work_done` — tugcode's answer to the stop's
/// teardown verb ([P12]). It is not a job edge and not a turn edge: it is the
/// statement that the session's claude, and the process group its background
/// work ran in, are gone and a fresh one has been resumed in their place.
///
/// The supervisor folds it by clearing the entry's open jobs wholesale,
/// because no closing edge for those jobs can ever arrive — the claude that
/// would have sent them is dead, and the respawn has never heard of them.
const STOP_ALL_WORK_DONE_NEEDLE: &[u8] = b"\"type\":\"stop_all_work_done\"";

/// Check if a payload could be tugcode's answer to a `stop_all_work`.
pub fn is_stop_all_work_done(payload: &[u8]) -> bool {
    payload
        .windows(STOP_ALL_WORK_DONE_NEEDLE.len())
        .any(|w| w == STOP_ALL_WORK_DONE_NEEDLE)
}

/// Check if a payload could open or close a background job — a cheap needle
/// gate in front of the parse that reads its task id ([P08]).
pub fn is_task_edge(payload: &[u8]) -> bool {
    payload
        .windows(TASK_STARTED_NEEDLE.len())
        .any(|w| w == TASK_STARTED_NEEDLE)
        || payload
            .windows(TASK_UPDATED_NEEDLE.len())
            .any(|w| w == TASK_UPDATED_NEEDLE)
        || is_wake_started(payload)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_system_metadata() {
        let payload =
            br#"{"type":"system_metadata","session_id":"abc","cwd":"/tmp","slash_commands":[]}"#;
        assert!(is_system_metadata(payload));
    }

    #[test]
    fn rejects_non_metadata() {
        let payload = br#"{"type":"assistant","content":"hello"}"#;
        assert!(!is_system_metadata(payload));
    }

    #[test]
    fn rejects_empty() {
        assert!(!is_system_metadata(b""));
    }

    #[test]
    fn rejects_other_type() {
        let payload = br#"{"type":"system","subtype":"init"}"#;
        assert!(!is_system_metadata(payload));
    }

    #[test]
    fn detects_session_capabilities() {
        let payload = br#"{"type":"session_capabilities","models":[],"commands":[]}"#;
        assert!(is_session_capabilities(payload));
        assert!(!is_system_metadata(payload));
    }

    #[test]
    fn rejects_capabilities_for_non_capabilities() {
        let payload = br#"{"type":"system_metadata","model":"x"}"#;
        assert!(!is_session_capabilities(payload));
    }

    #[test]
    fn detects_rate_limit_event() {
        let payload = br#"{"type":"rate_limit_event","rate_limit_info":{"status":"warning","resetsAt":1234567890}}"#;
        assert!(is_rate_limit_event(payload));
        assert!(!is_system_metadata(payload));
        assert!(!is_session_capabilities(payload));
    }

    #[test]
    fn rejects_rate_limit_for_non_rate_limit() {
        let payload = br#"{"type":"system_metadata","model":"x"}"#;
        assert!(!is_rate_limit_event(payload));
    }

    #[test]
    fn detects_activity_delta() {
        let payload = br#"{"tug_session_id":"s1","type":"activity_delta","channels":{"text":42}}"#;
        assert!(is_activity_delta(payload));
        assert!(!is_system_metadata(payload));
        assert!(!is_session_capabilities(payload));
        assert!(!is_rate_limit_event(payload));
    }

    #[test]
    fn rejects_activity_delta_for_non_activity() {
        let payload = br#"{"type":"assistant_text","text":"hi"}"#;
        assert!(!is_activity_delta(payload));
    }

    #[test]
    fn detects_turn_end_for_both_closers() {
        assert!(is_turn_end(
            br#"{"type":"turn_complete","msg_id":"m","seq":3}"#
        ));
        assert!(is_turn_end(
            br#"{"type":"turn_cancelled","msg_id":"m","seq":4}"#
        ));
        assert!(!is_turn_end(br#"{"type":"assistant_text","text":"hi"}"#));
    }

    #[test]
    fn detects_wake_started() {
        assert!(is_wake_started(
            br#"{"type":"wake_started","session_id":"x"}"#
        ));
        assert!(!is_wake_started(br#"{"type":"turn_complete"}"#));
    }

    #[test]
    fn detects_a_tool_use_frame() {
        assert!(is_tool_use(
            br#"{"type":"tool_use","tool_name":"Bash","tool_use_id":"toolu_1","input":{}}"#
        ));
        // `tool_use_id` alone is a field on many frames, not the launch.
        assert!(!is_tool_use(
            br#"{"type":"tool_result","tool_use_id":"toolu_1","output":""}"#
        ));
    }

    #[test]
    fn detects_both_ends_of_a_background_job() {
        assert!(is_task_edge(
            br#"{"type":"task_started","task_id":"t1","task_type":"local_bash"}"#
        ));
        assert!(is_task_edge(
            br#"{"type":"task_updated","task_id":"t1","status":"completed"}"#
        ));
        // A wake carries the only terminal a foreground Agent's job ever gets.
        assert!(is_task_edge(
            br#"{"type":"wake_started","wake_trigger":{"task_id":"t1","status":"completed"}}"#
        ));
        // The progress tick is neither end — a job ticking is a job still open.
        assert!(!is_task_edge(br#"{"type":"task_progress","task_id":"t1"}"#));
        // It is the liveness heartbeat instead, read on its own needle.
        assert!(is_task_progress(
            br#"{"type":"task_progress","task_id":"t1"}"#
        ));
        assert!(!is_task_progress(
            br#"{"type":"task_started","task_id":"t1"}"#
        ));
        assert!(!is_task_edge(br#"{"type":"turn_complete"}"#));
    }
}
