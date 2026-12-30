/**
 * tugproto/control — the CONTROL request actions the deck sends, as one list.
 *
 * Every CONTROL frame the deck builds names its `action` from
 * {@link ControlAction}, so a misspelled or retired action is a type error
 * rather than a frame tugcast silently re-broadcasts. tugcast's side of the
 * same vocabulary is the `ControlAction` enum in
 * `tugrust/crates/tugcast-core/src/control.rs`, and a tugcast-core unit test
 * reads {@link CONTROL_ACTIONS} below as text and compares the two sets — so
 * keep it one string literal per line.
 *
 * Pure constants — no React, no DOM, no Node/Bun API.
 *
 * @module tugproto/control
 */

/** Every CONTROL action the deck sends. */
export const CONTROL_ACTIONS = [
  // Router-internal: answered on the connection, never forwarded.
  "subscribe_feeds",
  "page_bind",

  // Supervisor: session lifecycle.
  "spawn_session",
  "close_session",
  "reset_session",
  "list_sessions",
  "list_card_bindings",
  "resolve_sessions",
  "search_sessions",
  "request_replay",
  "request_inflight",

  // Supervisor: arcs.
  "bind_arc",
  "arc_resume",
  "arc_answer",
  "arc_keep_stopped",
  "arc_run",
  "arc_stop",
  "unbind_arc",
  "resolve_arcs",

  // Supervisor: auto-resume after a usage limit.
  "auto_resume_cancel",
  "auto_resume_arm",
  "auto_resume_now",

  // Supervisor: compact, then send the prompt that was waiting.
  "compact_then",
  "compact_then_dismiss",

  // Supervisor: arc and sketch records.
  "search_arcs",
  "resolve_sketches",
  "resolve_cycles",
  "search_sketches",
  "read_arc",
  "read_closed_cycles",

  // Supervisor: a cycle's sketch lineage, written from a cycle surface.
  "cycle_confirm_want",
  "cycle_keep_following",

  // Supervisor: dropping what will not run on a cycle, from a cycle surface.
  "cycle_drop",
  "cycle_drop_all",

  // Supervisor: stopping the session writing a stub's brief,
  // from a cycle surface.
  "cycle_stop_brief",

  // Supervisor: setting a cycle aside whole and bringing it back, from a
  // cycle surface.
  "cycle_shelve",
  "cycle_unshelve",

  // Supervisor: moving a finished cycle to Completed and back, from a
  // cycle surface.
  "cycle_complete",
  "cycle_uncomplete",

  // Supervisor: answering and working a spike, on a cycle or on none.
  "spike_choose",
  "spike_ask_again",
  "spike_blocks",
  "spike_informs",
  "spike_keep",
  "spike_drop",

  // Supervisor: working a checklist and its items, on a cycle or on none.
  "checklist_add",
  "checklist_check",
  "checklist_drop_item",
  "checklist_put_back",
  "checklist_ordered",
  "checklist_unordered",
  "checklist_drop",

  // Supervisor: changesets, landings and joins.
  "changeset_git_init",
  "changeset_commit",
  "changeset_push",
  "changeset_claim",
  "changeset_disclaim",
  "changeset_refresh",
  "changeset_draft_request",
  "changeset_draft_cancel",
  "changeset_draft_set",
  "landing_receipt",
  "changeset_join",
  "changeset_join_resolve_base",
  "changeset_join_resolve_base_undo",
  "changeset_discard",
  "changeset_delete_documents",
  "changeset_replay",

  // Supervisor: deck placement.
  "deck_seatings",
  "deck_log",
  "deck_projects",

  // Supervisor: session rows.
  "trash_session",
  "rename_session",
  "set_session_private",
  "attend_session",
  // A cycle's or a line's emblem and tint, picked by hand.
  "set_emblem",
  // The emblems the rotation has used this round, for the picker to mark.
  "emblem_marks",

  // Supervisor: telemetry records and reads.
  "record_turn_telemetry",
  "record_context_breakdown",
  "record_session_state_change",
  "list_session_state_changes",
  "list_digest_lines",
  "list_overview_posts",
  "list_shell_exchanges",
  "list_refs",

  // Supervisor: one written line for a finished stretch of work.
  "write_work_summary",

  // Supervisor: sharing turns.
  "scrub_share_text",

  // `dispatch_action`: replies to a `/api/eval` or an ask, settled by id.
  "eval-response",
  "ask-response",

  // `dispatch_action`: host, auth, and Claude Code installation.
  "check_auth",
  "check_host_tools",
  "offer_host_tools",
  "install_claude",
  "claude_download_resume",
  "claude_download_pause",
  "claude_download_cancel",
  "check_claude_version",
  "update_claude",
  "claude_sign_in",
  "claude_logout",
  "openai_check",
  "openai_sign_in",
  "openai_sign_in_cancel",
  "openai_sign_out",
  "openai_models",
  "openai_add_key",
  "openai_remove_key",
  "openai_choose_account",
  "check_codex_version",

  // `dispatch_action`: GitHub's `gh`, for the setup wizard.
  "check_gh",
  "check_glab",
] as const;

/** A CONTROL request action the deck may send. */
export type ControlAction = (typeof CONTROL_ACTIONS)[number];
