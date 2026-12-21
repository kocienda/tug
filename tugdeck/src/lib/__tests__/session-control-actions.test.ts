/**
 * The session-domain acks moved out of the dispatcher, and the shell still
 * registers every one of them; a body's card filter admits its own card's
 * acks and its own session's pushes and refuses every other card's and
 * session's. A refused spawn on a card that is still bound says why on that
 * card, mounted or not yet, and leaves the picker's error store alone.
 *
 * @covers tugdeck/src/lib/session-control-actions.ts
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { TugConnection } from "../../connection";
import { _resetPageForTest, installPage } from "../../bus/page";
import { _resetActionRegistryForTest, getRegistryHandler } from "../../action-registry";
import {
  SESSION_CONTROL_ACTIONS,
  bodyCardFilter,
  registerSessionControlActions,
} from "../session-control-actions";
import { cardSessionBindingStore } from "../card-session-binding-store";
import {
  _resetDirectoryChangeForTests,
  beginDirectoryChange,
} from "../directory-change";
import { _resetCardNotifierForTests, registerCardNotifier } from "../card-notifier";
import { sessionSpawnErrorStore, spawnErrorMessage } from "../session-spawn-error-store";
import { sessionRestoreRegistry } from "../session-restore";

afterEach(() => {
  _resetActionRegistryForTest();
});

describe("the shell's registration", () => {
  test("registers the same session acks the dispatcher registered before", () => {
    expect([...SESSION_CONTROL_ACTIONS].sort()).toEqual(
      [
        "bind_arc_err",
        "bind_arc_ok",
        "engine_turn_retry_offer",
        "list_card_bindings_err",
        "list_card_bindings_ok",
        "list_refs_ok",
        "list_shell_exchanges_ok",
        "rename_session_err",
        "rename_session_ok",
        "session_line_rebound",
        "session_line_seated",
        "session_updated",
        "set_session_private_err",
        "set_session_private_ok",
        "spawn_session_error",
        "spawn_session_ok",
        "unbind_arc_ok",
      ],
    );
    registerSessionControlActions();
    for (const action of SESSION_CONTROL_ACTIONS) {
      expect(getRegistryHandler(action)).toBeDefined();
    }
  });
});

describe("a body's card filter", () => {
  // The filter's card is its page's.
  beforeAll(() => installPage({ role: "body", cardId: "c1", componentId: "session" }));
  afterAll(() => _resetPageForTest());
  const filter = bodyCardFilter(() => ({
    sessionIds: ["s1"],
    lineId: "line-1",
  }));

  test("admits its own card's spawn ack and refuses another card's", () => {
    const own = { card_id: "c1", tug_session_id: "s1", workspace_key: "/w" };
    expect(filter("spawn_session_ok", own)).toBe(own);
    expect(filter("spawn_session_ok", { card_id: "c2", tug_session_id: "s2", workspace_key: "/w" })).toBe(null);
    expect(filter("spawn_session_error", { card_id: "c2", detail: "x" })).toBe(null);
  });

  test("admits its own session's row push and refuses another session's", () => {
    const own = { session_id: "s1", fields: { line_id: "line-1" } };
    expect(filter("session_updated", own)).toBe(own);
    expect(filter("session_updated", { session_id: "s2", fields: { line_id: "line-2" } })).toBe(null);
    expect(filter("set_session_private_ok", { session_id: "s2", private: true })).toBe(null);
    expect(filter("rename_session_ok", { line_id: "line-1", name: "n" })).not.toBe(null);
    expect(filter("rename_session_ok", { line_id: "line-2", name: "n" })).toBe(null);
  });

  test("admits a cited session's row push, and still nothing else of it", () => {
    // at0521: an arc record on this card names a stage's segment, and the
    // stage's cost moves by that segment's push, not the card's own.
    const citing = bodyCardFilter(() => ({ sessionIds: ["s1"], lineId: "line-1" }), {
      cites: (id) => id === "stage-1",
    });
    const stage = { session_id: "stage-1", usage: { turns: 1, tokens: 10, active_ms: 5 } };
    expect(citing("session_updated", stage)).toBe(stage);
    expect(citing("session_updated", { session_id: "s9", usage: {} })).toBe(null);
    expect(citing("set_session_private_ok", { session_id: "stage-1", private: true })).toBe(null);
    // With no citer, a session the card does not wear stays refused.
    expect(filter("session_updated", stage)).toBe(null);
  });

  test("cuts the bindings list to its own card's row", () => {
    const admitted = filter("list_card_bindings_ok", {
      bindings: [{ card_id: "c1", session_id: "s1" }, { card_id: "c2", session_id: "s2" }],
    });
    expect(admitted?.bindings).toEqual([{ card_id: "c1", session_id: "s1" }]);
  });
});

describe("a listing body's card filter", () => {
  // The Cards card lists every card's session, a parked workspace's too, and
  // holds no session of its own. A cut bindings list would replace its page's
  // whole bindings cache with one row.
  beforeAll(() => installPage({ role: "body", cardId: "cards", componentId: "cards" }));
  afterAll(() => _resetPageForTest());
  const filter = bodyCardFilter(() => ({ sessionIds: [], lineId: null }), { lists: true });

  test("is shown every session's row push", () => {
    const other = { session_id: "s2", fields: { line_id: "line-2" } };
    expect(filter("session_updated", other)).toBe(other);
  });

  test("is shown the whole bindings list, every card's row", () => {
    const payload = {
      bindings: [{ card_id: "c1", session_id: "s1" }, { card_id: "c2", session_id: "s2" }],
    };
    expect(filter("list_card_bindings_ok", payload)?.bindings).toEqual(payload.bindings);
  });

  test("still drives no session but its own card's", () => {
    expect(filter("spawn_session_ok", { card_id: "c2", tug_session_id: "s2", workspace_key: "/w" })).toBe(null);
    expect(filter("session_line_seated", { card_id: "c2", session_id: "s2", line_id: "line-2" })).toBe(null);
    expect(filter("bind_arc_ok", { card_id: "c2", tug_session_id: "s2" })).toBe(null);
    expect(filter("rename_session_ok", { line_id: "line-2", name: "n" })).toBe(null);
    expect(filter("set_session_private_ok", { session_id: "s2", private: true })).toBe(null);
  });
});

describe("a refused spawn", () => {
  const dangers: string[] = [];

  function refuse(cardId: string, detail: string): void {
    registerSessionControlActions();
    getRegistryHandler("spawn_session_error")?.({ card_id: cardId, detail });
  }

  afterEach(() => {
    dangers.length = 0;
    _resetDirectoryChangeForTests();
    _resetCardNotifierForTests();
    cardSessionBindingStore.clearBinding("bound");
    sessionSpawnErrorStore.clear("bound");
    sessionSpawnErrorStore.clear("unbound");
    sessionRestoreRegistry._clear("bound");
  });

  test("on a bound card says why on the card and writes no picker error", () => {
    cardSessionBindingStore.setBinding("bound", {
      tugSessionId: "s1",
      lineId: "line-1",
      workspaceKey: "/w",
      projectDir: "/w",
      sessionMode: "new",
    });
    registerCardNotifier("bound", {
      success: () => {},
      danger: (message) => dangers.push(message),
    });

    refuse("bound", "concurrent_session_cap_exceeded");

    expect(dangers).toEqual([spawnErrorMessage("concurrent_session_cap_exceeded")]);
    expect(sessionSpawnErrorStore.get("bound")).toBe(null);
    expect(cardSessionBindingStore.getBinding("bound")?.tugSessionId).toBe("s1");
  });

  test("on a bound card drops the hold a Resume pick armed", () => {
    cardSessionBindingStore.setBinding("bound", {
      tugSessionId: "s1",
      lineId: "line-1",
      workspaceKey: "/w",
      projectDir: "/w",
      sessionMode: "new",
    });
    sessionRestoreRegistry._register(
      "bound",
      { tugSessionId: "s2", projectDir: "/w", reason: "restore-open" },
      () => {},
    );

    refuse("bound", "session_live_in_terminal");

    expect(sessionRestoreRegistry.has("bound")).toBe(false);
    expect(cardSessionBindingStore.getBinding("bound")?.tugSessionId).toBe("s1");
  });

  test("of a directory change says why in the wording every refusal uses", () => {
    cardSessionBindingStore.setBinding("bound", {
      tugSessionId: "s1",
      lineId: "line-1",
      workspaceKey: "/w",
      projectDir: "/w",
      sessionMode: "new",
    });
    registerCardNotifier("bound", {
      success: () => {},
      danger: (message) => dangers.push(message),
    });
    beginDirectoryChange({
      cardId: "bound",
      binding: cardSessionBindingStore.getBinding("bound")!,
      targetDir: "/gone",
      connection: { send: () => {} } as unknown as TugConnection,
    });

    refuse("bound", "does_not_exist");

    expect(dangers).toEqual([spawnErrorMessage("does_not_exist")]);
    expect(sessionSpawnErrorStore.get("bound")).toBe(null);
    expect(cardSessionBindingStore.getBinding("bound")?.tugSessionId).toBe("s1");
  });

  test("on a bound card that is not mounted is said when the card mounts", () => {
    cardSessionBindingStore.setBinding("bound", {
      tugSessionId: "s1",
      lineId: "line-1",
      workspaceKey: "/w",
      projectDir: "/w",
      sessionMode: "new",
    });

    refuse("bound", "spawn_rate_limited");
    expect(dangers).toEqual([]);
    expect(sessionSpawnErrorStore.get("bound")).toBe(null);

    registerCardNotifier("bound", {
      success: () => {},
      danger: (message) => dangers.push(message),
    });
    expect(dangers).toEqual([spawnErrorMessage("spawn_rate_limited")]);
  });

  test("on an unbound card still reaches the picker's inline alert", () => {
    registerCardNotifier("unbound", {
      success: () => {},
      danger: (message) => dangers.push(message),
    });

    refuse("unbound", "does_not_exist");

    expect(dangers).toEqual([]);
    expect(sessionSpawnErrorStore.get("unbound")?.reason).toBe("does_not_exist");
  });
});
