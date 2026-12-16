/**
 * Reducer tests for `handlePermissionModeRefused` and its clearing.
 *
 * A `permission_mode_refused` frame says claude refused a mode change and
 * tugcode put the session back. The reducer records it on
 * `permissionModeRefused` with no phase change, and the user's next ask for a
 * mode clears it, so the notice stands until then and a second refusal of the
 * same change shows again.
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

const REFUSED: CodeSessionEvent = {
  type: "permission_mode_refused",
  mode: "bypassPermissions",
  currentMode: "auto",
  error: "Cannot set permission mode to bypassPermissions",
};

describe("reducer — permission_mode_refused", () => {
  it("records the refusal with no phase change", () => {
    const before = fresh();
    const after = reduce(before, REFUSED).state;
    expect(after.permissionModeRefused).toMatchObject({
      mode: "bypassPermissions",
      currentMode: "auto",
      error: "Cannot set permission mode to bypassPermissions",
    });
    expect(typeof after.permissionModeRefused?.at).toBe("number");
    expect(after.phase).toBe(before.phase);
  });

  it("is cleared by the next ask for a mode, which still sends its frame", () => {
    const refused = reduce(fresh(), REFUSED).state;
    const { state, effects } = reduce(refused, {
      type: "set_permission_mode",
      mode: "plan",
    } as CodeSessionEvent);
    expect(state.permissionModeRefused).toBeNull();
    expect(effects).toEqual([
      { kind: "send-frame", msg: { type: "permission_mode", mode: "plan" } },
    ]);
  });

  it("leaves state untouched by an ask when nothing was refused", () => {
    const before = fresh();
    const { state } = reduce(before, {
      type: "set_permission_mode",
      mode: "plan",
    } as CodeSessionEvent);
    expect(state).toBe(before);
  });
});
