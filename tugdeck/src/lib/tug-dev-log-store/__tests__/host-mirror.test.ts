/**
 * The host mirror must never feed on its own refusals.
 *
 * Every `warn` is echoed to tugcast as a CONTROL frame, and a frame refused
 * on a closed socket is itself reported with a `warn`. Before the fix each
 * refusal's echo was refused in turn, recursing until the stack ran out: a
 * user's Log tab held 937 identical "a frame was refused" entries stamped in
 * one millisecond. The fake connection here refuses exactly as `trySend`
 * does, warning through the store, so the loop is the real one.
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { tugDevLogStore } from "@/lib/tug-dev-log-store/tug-dev-log-store";
import { setConnection } from "@/lib/connection-singleton";
import type { TugConnection } from "@/connection";

const REFUSED = "a frame was refused: the socket is not open";

/** A connection that reports `open` and refuses every frame as `trySend` would. */
function refusingConnection(open: boolean): { conn: TugConnection; sends: () => number } {
  let sends = 0;
  const conn = {
    isSocketOpen: () => open,
    trySend: (feedId: number, payload: Uint8Array) => {
      sends += 1;
      tugDevLogStore.warn("connection", REFUSED, { feedId, bytes: payload.byteLength });
      return false;
    },
  } as unknown as TugConnection;
  return { conn, sends: () => sends };
}

beforeEach(() => {
  (tugDevLogStore as unknown as { _disposeForTest: () => void })._disposeForTest();
});

afterEach(() => {
  setConnection(null as unknown as TugConnection);
});

describe("TugDevLogStore — host mirror", () => {
  it("a warn on a closed socket is kept in the log and offers no frame", async () => {
    const { conn, sends } = refusingConnection(false);
    setConnection(conn);
    tugDevLogStore.warn("restore", "ledger restore not yet answered");
    await Promise.resolve();
    expect(sends()).toBe(0);
    expect(tugDevLogStore.getSnapshot().entries.map((e) => e.message)).toEqual([
      "ledger restore not yet answered",
    ]);
  });

  it("a send refused after the socket read open raises one refusal, never a chain", async () => {
    const { conn, sends } = refusingConnection(true);
    setConnection(conn);
    tugDevLogStore.warn("restore", "ledger restore not yet answered");
    await Promise.resolve();
    expect(sends()).toBe(1);
    expect(tugDevLogStore.getSnapshot().entries.map((e) => e.message)).toEqual([
      "ledger restore not yet answered",
      REFUSED,
    ]);
  });
});
