/**
 * The marker that opens the `tug:handover` block: the turns of a line one
 * engine has not seen, put at the head of the first ordinary message a
 * session sends it after an engine switch. Machinery, not the user's words,
 * so every reader drops or folds it.
 *
 * This is its one declaration. tugcode writes it and the deck recognises it
 * through this module; Rust's `tugcore::session_transcript::HANDOVER_MARKER`
 * is pinned to this line by a test that reads this file.
 */
export const HANDOVER_MARKER = "<!-- tug:handover -->";
