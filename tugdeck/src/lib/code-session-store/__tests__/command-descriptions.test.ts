/**
 * The reducer's hold of the one line written for a Bash call that arrived
 * with no description of its own: a line per call, the first one kept, held
 * in every phase so a replayed frame restores what a live one showed.
 */

import { describe, expect, test } from "bun:test";

import { createInitialState, reduce } from "@/lib/code-session-store/reducer";
import type { CommandDescriptionsEvent } from "@/lib/code-session-store/events";

const fresh = () => createInitialState("sess-describe", "describe", "new");

const frame = (...calls: [string, string][]): CommandDescriptionsEvent => ({
  type: "command_descriptions",
  calls: calls.map(([toolUseId, text]) => ({ toolUseId, text })),
});

describe("command_descriptions", () => {
  test("a fresh session holds no line, under one identity", () => {
    expect(fresh().commandDescriptions).toEqual({});
    expect(fresh().commandDescriptions).toBe(fresh().commandDescriptions);
  });

  test("a frame's lines are held by call, and nothing else moves", () => {
    const before = fresh();
    const { state, effects } = reduce(before, frame(["tu1", "Run the tests"], ["tu2", "List the files"]));
    expect(state.commandDescriptions).toEqual({ tu1: "Run the tests", tu2: "List the files" });
    expect(effects).toEqual([]);
    expect(state.phase).toBe(before.phase);
    expect(state.jobs).toBe(before.jobs);
  });

  test("the first line a call is given stays", () => {
    const first = reduce(fresh(), frame(["tu1", "Run the tests"])).state;
    const again = reduce(first, frame(["tu1", "A second answer"]));
    expect(again.state).toBe(first);
    const mixed = reduce(first, frame(["tu1", "A second answer"], ["tu2", "List the files"])).state;
    expect(mixed.commandDescriptions).toEqual({ tu1: "Run the tests", tu2: "List the files" });
  });

  test("an empty line, an empty id and an empty frame change nothing", () => {
    const before = fresh();
    expect(reduce(before, frame(["tu1", ""], ["", "Run the tests"])).state).toBe(before);
    expect(reduce(before, frame()).state).toBe(before);
  });

  test("a call named like an object's own method still gets its line", () => {
    const { state } = reduce(fresh(), frame(["toString", "Run the tests"]));
    expect(state.commandDescriptions).toEqual({ toString: "Run the tests" });
  });

  test("a replayed frame is held too, so a reload reads the line back", () => {
    const replaying = { ...fresh(), phase: "replaying" as const };
    const { state } = reduce(replaying, frame(["tu1", "Run the tests"]));
    expect(state.commandDescriptions).toEqual({ tu1: "Run the tests" });
    expect(state.phase).toBe("replaying");
  });
});
