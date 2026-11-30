/**
 * Reducer tests for `handleArcNote` — the two seats an arc gesture's quiet
 * line ([P12]) can take.
 *
 * Mid-turn (the seated session ran the verb between two of its own tool
 * calls) the note goes into the active turn's scratch as a `system_note`
 * with `source: "arc"`, at its own clock position among the turn's
 * messages, so it renders between the tool calls it happened among and
 * commits with the turn. With no open turn (a hand-run verb, a
 * run-start line between stages) it falls back to its own quiet ink row —
 * an `ingest-ink-turn` effect whose entry carries the exchangeId the restore
 * path mints for the same ledger row, so a later ledger replay upserts the
 * same turn key instead of drawing the gesture twice.
 *
 * Pins:
 *   - mid-turn: a `source:"arc"` system_note is appended carrying the
 *     server-derived sentence verbatim, without displacing the opener,
 *   - mid-turn: the note also carries the gesture's synthetic command, which
 *     is what lets this seat render a bold verb and a glyph at all ([B02]),
 *   - two mid-turn notes take distinct message keys (the systemNoteSeq),
 *   - a note that arrives after a later message lands before it, by its
 *     own clock, not at the end by its arrival,
 *   - idle: state unchanged + one `ingest-ink-turn` effect whose sole
 *     message is a settled `arc …` shell exchange with the sentence as its
 *     output and the given exchangeId.
 *   - a note written BEFORE the open turn was asked for takes the idle seat
 *     too: it introduces that turn rather than narrating it.
 */

import { describe, it, expect } from "bun:test";

import {
  reduce,
  createInitialState,
  type CodeSessionState,
} from "@/lib/code-session-store/reducer";
import type { CodeSessionEvent } from "@/lib/code-session-store/events";
import { FIXTURE_IDS } from "@/lib/code-session-store/testing/golden-catalog";

function fresh(): CodeSessionState {
  return createInitialState(FIXTURE_IDS.TUG_SESSION_ID, "test", "new");
}

const SEND: CodeSessionEvent = {
  type: "send",
  text: "hi",
  atoms: [],
  content: [{ type: "text" as const, text: "hi" }],
  turnKey: "k1",
} as CodeSessionEvent;

/**
 * When a note is written: during the turn it narrates. `send` stamps the
 * turn's `submitAt` with the wall clock, and a note that narrates the turn
 * was written after it — a fixed literal from the past would read as a note
 * that predates every turn.
 */
const DURING = Date.now() + 60_000;

function arcNote(
  text: string,
  exchangeId = "restored-7",
  command = "arc step demo start",
  timestamp = DURING,
): CodeSessionEvent {
  return {
    type: "arc_note",
    exchangeId,
    command,
    text,
    cwd: "/tmp/demo",
    timestamp,
  };
}

describe("reducer — handleArcNote", () => {
  it("appends an arc system_note to the active turn mid-turn", () => {
    let s = fresh();
    s = reduce(s, SEND).state;
    const { state, effects } = reduce(s, arcNote("demo: step 1/3 started — carve"));
    expect(effects).toEqual([]);
    const entry = state.scratch.get("k1");
    expect(entry).toBeDefined();
    const note = entry!.messages.find((m) => m.kind === "system_note");
    expect(note).toBeDefined();
    if (note && note.kind === "system_note") {
      expect(note.source).toBe("arc");
      expect(note.text).toBe("demo: step 1/3 started — carve");
      // The marker, carried through to the seat that could not read one
      // before ([B02]) — the sentence alone can only ever be a flat line.
      expect(note.command).toBe("arc step demo start");
    }
    // The opening user_message is still at the head, undisturbed.
    expect(entry!.messages[0]?.kind).toBe("user_message");
  });

  it("keys each mid-turn note on its own ledger identity", () => {
    // Every note is its own ledger row, so keys derive from the exchangeId —
    // the identity `absorbArcNotes` dedups a post-relaunch replay against.
    let s = fresh();
    s = reduce(s, SEND).state;
    s = reduce(s, arcNote("demo: run declared through step 3", "restored-7")).state;
    s = reduce(s, arcNote("demo: step 1/3 started — carve", "restored-8")).state;
    const notes = s.scratch
      .get("k1")!
      .messages.filter((m) => m.kind === "system_note");
    expect(notes.length).toBe(2);
    expect(notes[0]!.messageKey).toBe("arc-note-restored-7");
    expect(notes[1]!.messageKey).toBe("arc-note-restored-8");
  });

  it("falls back to a quiet ink row when no turn is open", () => {
    const { state, effects } = reduce(fresh(), arcNote("demo: arc created"));
    expect(state.scratch.size).toBe(0);
    expect(effects.length).toBe(1);
    const effect = effects[0]!;
    if (effect.kind !== "ingest-ink-turn") {
      throw new Error(`expected ingest-ink-turn, got ${effect.kind}`);
    }
    expect(effect.entry.origin).toBe("shell");
    expect(effect.entry.turnKey).toBe("shell-restored-7");
    const msg = effect.entry.messages[0];
    expect(msg?.kind).toBe("shell_exchange");
    if (msg?.kind === "shell_exchange") {
      expect(msg.command).toBe("arc step demo start");
      expect(msg.output).toBe("demo: arc created");
      expect(msg.exitCode).toBe(0);
      expect(msg.settledAtMs).toBe(DURING);
    }
  });

  it("seats a note written before the open turn's ask above the turn, not in it", () => {
    // The Wheel says a pick-up before it sends the ask that resumes the stage,
    // and the ask can still open the turn first. The note's own clock is what
    // says which came first, and it introduces the turn rather than narrating
    // it — so it is the between-turns row, which sorts above the pending
    // submission by that clock.
    let s = fresh();
    s = reduce(s, SEND).state;
    const submitAt = s.pendingTurn!.submitAt;
    const { state, effects } = reduce(
      s,
      arcNote(
        "demo: picked back up · a resume asked for it",
        "restored-9",
        "arc resume demo",
        submitAt - 5,
      ),
    );
    expect(
      state.scratch.get("k1")!.messages.some((m) => m.kind === "system_note"),
    ).toBe(false);
    expect(effects.length).toBe(1);
    const effect = effects[0]!;
    if (effect.kind !== "ingest-ink-turn") {
      throw new Error(`expected ingest-ink-turn, got ${effect.kind}`);
    }
    const msg = effect.entry.messages[0];
    expect(msg?.kind === "shell_exchange" ? msg.startedAtMs : null).toBe(submitAt - 5);
    expect(msg?.kind === "shell_exchange" ? msg.command : null).toBe("arc resume demo");
  });

  it("seats a late-arriving note at its own clock, before a later message", () => {
    // Notes travel on their own channel, so one can arrive after a message
    // that happened later than it. Its seat comes from its clock, never from
    // its arrival: the restore pass would put it there, so the live seat must.
    let s = fresh();
    s = reduce(s, SEND).state;
    s = reduce(
      s,
      arcNote("demo: round 999353ca1 — carve", "restored-12", "arc commit demo", DURING + 1_000),
    ).state;
    const { state, effects } = reduce(
      s,
      arcNote("demo: step 1/3 started — carve", "restored-11", "arc step demo start", DURING),
    );
    expect(effects).toEqual([]);
    const keys = state.scratch.get("k1")!.messages.map((m) => m.messageKey);
    expect(keys.slice(1)).toEqual(["arc-note-restored-11", "arc-note-restored-12"]);
    expect(state.scratch.get("k1")!.messages[0]?.kind).toBe("user_message");
  });

  it("carries each gesture's own command, not one shape for all of them", () => {
    // The command is what tells the gestures apart, so a seat that pinned only
    // one of them would pass while every row rendered the same verb.
    let s = fresh();
    s = reduce(s, SEND).state;
    s = reduce(s, arcNote("demo: arc created", "restored-1", "arc create demo")).state;
    s = reduce(
      s,
      arcNote("demo: round 999353ca1 — carve", "restored-2", "arc commit demo"),
    ).state;
    const notes = s.scratch
      .get("k1")!
      .messages.filter((m) => m.kind === "system_note");
    expect(notes.map((n) => n.command)).toEqual(["arc create demo", "arc commit demo"]);
  });
});
