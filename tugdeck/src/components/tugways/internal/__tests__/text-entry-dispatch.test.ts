/**
 * text-entry-dispatch.test.ts — the three moments a text field reports, and
 * the exact events they build.
 */

import { describe, expect, test } from "bun:test";

import { TUG_ACTIONS } from "../../action-vocabulary";
import { textEntryEvent } from "../text-entry-dispatch";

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
