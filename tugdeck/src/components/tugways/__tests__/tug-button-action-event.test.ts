/**
 * The event a button reports a press with in chain-action mode.
 *
 * The base button (behind `TugPushButton` and `TugPopupButton`) and
 * `TugIconButton` both build their event through `tugButtonActionEvent`, so
 * a handler reads the same `value` and `sender` whichever button pressed.
 * Before the base carried them, a push button's press arrived with no sender
 * and dropped its payload onto the DOM as the native `value` attribute.
 */

import { describe, expect, test } from "bun:test";

import { tugButtonActionEvent } from "../internal/tug-button";
import { TUG_ACTIONS } from "../action-vocabulary";

describe("tugButtonActionEvent", () => {
  test("carries the action, its payload and the sender as one discrete event", () => {
    const payload = { sessionId: "s-1" };
    expect(tugButtonActionEvent(TUG_ACTIONS.SET_VALUE, payload, "sender-a")).toEqual({
      action: TUG_ACTIONS.SET_VALUE,
      value: payload,
      sender: "sender-a",
      phase: "discrete",
    });
  });

  test("a press with no payload still names its sender", () => {
    const event = tugButtonActionEvent(TUG_ACTIONS.SET_VALUE, undefined, "sender-b");
    expect(event.sender).toBe("sender-b");
    expect(event.value).toBeUndefined();
  });
});
