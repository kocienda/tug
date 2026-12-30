/**
 * session-activity-line.ts — what a session's third line says at rest.
 *
 * The row was a placeholder much of the time it was on screen. These are facts
 * the ledger already holds and a reader actually wants: how much conversation
 * there has been, how big it has grown, when it last moved.
 *
 *   `7 turns, 48.2 KB. Last updated: Aug 9, 9:41 AM. Ready.`
 *
 * The turns segment always prints — a fresh session's line is
 * `No turns, 8 KB. Ready.` and nothing more, because "no conversation yet" is a
 * fact worth a reader's glance, not an absence. It is spelled `No turns` rather
 * than `0 turns`: the segment is prose, and a leading zero reads as a
 * measurement that came back empty. Only genuinely unknown values
 * drop out: an unknown size drops its segment, and the labeled stamp appears
 * only for a session with turns to have been updated by. `Last updated:` is
 * labeled because a bare date-time beside a size and a count is ambiguous
 * about which of the three it dates. `Ready.` always closes the line — the
 * session is on disk and one gesture from another turn wherever the row is
 * read — except while a turn's answer stands unread: a turn that completed
 * while the user looked elsewhere closes the line `Done.` until they attend
 * the session, the same fact the dot's `done` key carries, and `Ready.`
 * returns the moment attention spends it. The word and the state agree, so a
 * copied or searched line says the true thing.
 *
 * **During a turn this line is not used at all** — the live beat replaces it,
 * with its own dwell pacing and middle truncation. This is the rest form only.
 *
 * This module owns the wall stamp ({@link formatRestingStamp}) and the
 * turn-end marker ({@link TURN_DONE_MARKER}) as well as the sentence, and it
 * is the one module that recognizes either. It borrows the picker's byte
 * formatter rather than re-deriving it: two surfaces spelling one number two
 * ways is the failure the shared formatters exist to prevent.
 *
 * @module lib/session-activity-line
 */

import { type NowLineSnapshot, nowLineWords, sessionNowLine } from "@/lib/now-line";
import { formatByteSize } from "@/lib/session-picker-format";

/**
 * The turn-end beat, verbatim as the digester emits it
 * (`feeds/session_digest.rs`'s `on_turn_end`). Recognized here rather than
 * rewritten upstream: the marker is what the ledger, the history popover, and
 * a copied line carry, and only the row's reading of it changes.
 */
export const TURN_DONE_MARKER = "Done";

/**
 * Wall stamp for a session's line: `Jun 17, 6:11 AM`. Locale-formatted, so a
 * 24-hour locale gets its own clock and a locale that writes the day first
 * gets that.
 *
 * The day and the clock are formatted separately and joined here rather than
 * asked for in one call: a single `toLocaleString` for both writes its own
 * connective — `Jun 17 at 6:11 AM` — which reads as a second preposition
 * inside a sentence that already supplies one.
 *
 * The DAY is always there, never dropped for a timestamp that happens to be
 * today's. A rail of rows is read by comparing them to each other, and a
 * column where some rows carry a day and some do not is a column the eye has
 * to sort before it can compare — and the one row that stayed short is
 * exactly the one whose day the reader then has to infer.
 */
export function formatRestingStamp(atMs: number): string {
  const at = new Date(atMs);
  const day = at.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  const clock = at.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${day}, ${clock}`;
}

/** The facts the rest line is made of — a `SessionRow`'s, or a fixture's. */
export interface SessionActivityFacts {
  /** The engine's turn count. Always printed; zero reads `No turns`. */
  turnCount: number;
  /** On-disk JSONL size in bytes. `null` or 0 drops the size segment. */
  fileSize: number | null;
  /** When the session was last used, in ms. `null` drops the stamp. */
  lastUsedAtMs: number | null;
  /**
   * Whether a turn completed while the user was not attending the session and
   * they have not attended it since. Closes the line `Done.` rather than
   * `Ready.`; omitted reads as seen.
   */
  turnEndUnseen?: boolean;
}

/**
 * The activity line's rest form.
 *
 * `<turns> turns, <size>. Last updated: <stamp>. Ready.` — the stamp omitted
 * at zero turns (a session never used has nothing to date), the size omitted
 * when unknown, the turns and the closer always present. The closer is
 * `Done.` while an unread turn end stands, `Ready.` otherwise.
 */
export function sessionActivityRestLine(facts: SessionActivityFacts): string {
  return `${sessionActivityFactsLine(facts)} ${sessionActivityRestCloser(facts)}`;
}

/**
 * The rest line's FACTS, without its closer: `<turns> turns, <size>. Last
 * updated: <stamp>.` The Workspaces card's rows say these on a standing line
 * of their own when no arc holds it, so the line under them can close on the
 * session's state alone ({@link sessionActivityRestCloser}). Composed here so
 * the split and the joined sentence are one grammar.
 */
export function sessionActivityFactsLine(facts: SessionActivityFacts): string {
  const segments: string[] = [];

  const turns = facts.turnCount > 0 ? facts.turnCount : 0;
  const size =
    facts.fileSize !== null && facts.fileSize > 0
      ? `, ${formatByteSize(facts.fileSize)}`
      : "";
  // `No turns`, never `0 turns`: the count is prose here, and a leading zero
  // reads as a measurement that came back empty rather than as a session
  // waiting for its first prompt.
  const count =
    turns === 0 ? "No turns" : `${turns} ${turns === 1 ? "turn" : "turns"}`;
  segments.push(`${count}${size}.`);

  if (turns > 0 && facts.lastUsedAtMs !== null) {
    segments.push(`Last updated: ${formatRestingStamp(facts.lastUsedAtMs)}.`);
  }

  return segments.join(" ");
}

/** The rest line's closer: `Done.` while an unread turn end stands, else `Ready.` */
export function sessionActivityRestCloser(facts: SessionActivityFacts): string {
  return facts.turnEndUnseen === true ? `${TURN_DONE_MARKER}.` : "Ready.";
}

/**
 * What the copy menu's activity item copies, or `null` when it has nothing.
 *
 * A page that holds the session's store copies the now line's words, so the
 * item and the line at the foot of the card cannot say different things, and
 * at rest it copies nothing. A page that does not hold it, such as the Cards
 * card listing a session, copies the digest's newest beat.
 */
export function sessionActivityCopy(session: NowLineSnapshot | null, beat: string | null): string | null {
  if (session === null) return beat;
  const line = sessionNowLine(session);
  return line === null ? null : nowLineWords(line);
}

/**
 * A beat worth putting on the activity line, or `null`.
 *
 * There is exactly one line the voice emits that is not news: the bare
 * turn-end marker `Done` ({@link TURN_DONE_MARKER}, written by the digester's
 * `on_turn_end`). It is a fine wire marker and a poor thing to read off a row —
 * it says a run ended and nothing about when, and it sits there unchanged for
 * however long the session then stays quiet. It is also, precisely, the state
 * the REST SENTENCE describes, which says the same thing with the facts in it
 * and appears nowhere in the gallery as the word `Done`.
 *
 * So the marker is not shown, and the surfaces that show a beat call this on
 * the way in. Recognized here rather than suppressed upstream: the marker is
 * what the beat-history popover and a copied line carry, and
 * only this reading changes.
 */
export function sessionActivityBeat<T extends { text: string }>(
  beat: T | null,
): T | null {
  if (beat === null) return null;
  return beat.text.trim() === TURN_DONE_MARKER ? null : beat;
}
