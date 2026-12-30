/**
 * How much of a call has been written is display state of the running turn:
 * kept while the call is written, gone when its input lands, and never a
 * Message.
 */

import { describe, expect, test } from "bun:test";

import type { CodeSessionEvent } from "@/lib/code-session-store/events";
import {
  type CodeSessionState,
  createInitialState,
  deriveActiveTurnSnapshot,
  reduce,
} from "@/lib/code-session-store/reducer";

const play = (events: readonly CodeSessionEvent[], from = createInitialState("session", "test", "new")): CodeSessionState =>
  events.reduce((state, event) => reduce(state, event).state, from);

const send: CodeSessionEvent = {
  type: "send",
  text: "x",
  atoms: [],
  content: [{ type: "text", text: "x" }],
  turnKey: "t",
};
const call = (input: object): CodeSessionEvent => ({
  type: "tool_use",
  msg_id: "m",
  seq: 1,
  tool_name: "Bash",
  tool_use_id: "c",
  input,
});
/** A streamed call as the bridge opens it. */
const opened: readonly CodeSessionEvent[] = [
  send,
  { type: "content_block_start", msg_id: "m", block_index: 0, kind: "tool_use", tool_use_id: "c", tool_name: "Bash" },
  call({}),
];
const progress = (bytes: number, file_path: string | null = null, tool_use_id = "c"): CodeSessionEvent => ({
  type: "tool_input_progress",
  msg_id: "m",
  seq: 1,
  block_index: 0,
  tool_use_id,
  tool_name: "Bash",
  bytes,
  content_lines: 0,
  file_path,
});
const turn = (state: CodeSessionState) => deriveActiveTurnSnapshot(state)!;

describe("a call being written", () => {
  test("keeps its latest progress, and no message changes", () => {
    const before = play(opened);
    expect(turn(before).inputProgress).toEqual({ c: { bytes: 0 } });
    expect(turn(before).inputLandedAt).toEqual({});

    const after = play([progress(1100), progress(2300, "/p/a.ts")], before);
    expect(turn(after).inputProgress).toEqual({ c: { bytes: 2300, path: "/p/a.ts" } });
    expect(turn(after).messages).toBe(turn(before).messages);
  });

  test("gives its progress up when the input lands, and late progress is ignored", () => {
    const landed = play([progress(1100), call({ command: "ls" })], play(opened));
    expect(turn(landed).inputProgress).toEqual({});
    expect(turn(landed).inputLandedAt.c).toBeNumber();
    expect(play([progress(9000)], landed)).toBe(landed);
  });

  test("lands with no input at all, for a call that takes none", () => {
    const landed = play([call({})], play(opened));
    expect(turn(landed).inputProgress).toEqual({});
    expect(turn(landed).inputLandedAt.c).toBeNumber();
  });

  test("is the model heard from", () => {
    const quiet = { ...play(opened), streamStalled: true };
    const heard = reduce(quiet, progress(1100));
    expect(heard.state.streamStalled).toBe(false);
    expect(heard.effects).toContainEqual(expect.objectContaining({ kind: "schedule_timer", name: "stream_stall" }));
  });
});

test("progress of a call the turn does not hold changes nothing", () => {
  const state = play(opened);
  expect(play([progress(1100, null, "other")], state)).toBe(state);
  const idle = createInitialState("session", "test", "new");
  expect(play([progress(1100)], idle)).toBe(idle);
});
