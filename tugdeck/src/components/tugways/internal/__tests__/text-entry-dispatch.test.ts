/**
 * text-entry-dispatch.test.ts — the three moments a text field reports, the
 * exact events they build, and the resting value that keeps a field from
 * committing the same value twice when focus leaves it.
 */

import { describe, expect, test } from "bun:test";

import { TUG_ACTIONS } from "../../action-vocabulary";
import { TextEntryRestingValue, textEntryEvent } from "../text-entry-dispatch";

describe("textEntryEvent", () => {
  test("change carries the value at phase change", () => {
    expect(textEntryEvent("change", "field", "abc")).toEqual({
      action: TUG_ACTIONS.SET_VALUE,
      value: "abc",
      sender: "field",
      phase: "change",
    });
  });

  test("commit carries the value at phase commit", () => {
    expect(textEntryEvent("commit", "field", 42)).toEqual({
      action: TUG_ACTIONS.SET_VALUE,
      value: 42,
      sender: "field",
      phase: "commit",
    });
  });

  test("submit is discrete and has no value key", () => {
    const event = textEntryEvent("submit", "field", "ignored");
    expect(event).toEqual({ action: TUG_ACTIONS.SUBMIT, sender: "field", phase: "discrete" });
    expect("value" in event).toBe(false);
  });
});

describe("TextEntryRestingValue", () => {
  test("leaving a field that has reported nothing commits", () => {
    expect(new TextEntryRestingValue().leavingCommits("~/src")).toBe(true);
  });

  test("Enter then blur on the same value is one commit, not two", () => {
    const resting = new TextEntryRestingValue();
    resting.committed("~/src");
    expect(resting.leavingCommits("~/src")).toBe(false);
  });

  test("leaving on a value that moved since the last commit still commits", () => {
    const resting = new TextEntryRestingValue();
    resting.committed("~/src");
    expect(resting.leavingCommits("~/src/tug")).toBe(true);
    resting.committed("~/src/tug");
    expect(resting.leavingCommits("~/src/tug")).toBe(false);
  });
});
