/**
 * session-lifecycle-clear.test.ts — the wire shape of `/clear`.
 *
 * tugcast resolves a `close_session` to the whole card: it closes every
 * bridge the card holds. A `/clear` that sent a close for the old session
 * beside its spawn lost the new session to that sweep, and the card's next
 * prompt was answered `session_unknown` (kocienda/tug#179). So a clear is one
 * frame, a plain spawn that names nothing it leaves, and tugcast closes what
 * the card held.
 */

import { describe, expect, test } from "bun:test";
import type { TugConnection } from "../../connection";
import { sendClearSession } from "../session-lifecycle";

describe("sendClearSession", () => {
  function clear(): { sent: Array<Record<string, unknown>>; newId: string } {
    const sent: Array<Record<string, unknown>> = [];
    const connection = {
      send: (_feed: number, payload: Uint8Array) => {
        sent.push(JSON.parse(new TextDecoder().decode(payload)));
      },
    } as unknown as TugConnection;
    const newId = sendClearSession(connection, "card-1", {
      tugSessionId: "old-session",
      projectDir: "/work/a",
    });
    return { sent, newId };
  }

  test("sends one plain spawn, and no close", () => {
    const { sent, newId } = clear();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      action: "spawn_session",
      card_id: "card-1",
      tug_session_id: newId,
      project_dir: "/work/a",
      session_mode: "new",
    });
    expect(Object.values(sent[0]!)).not.toContain("old-session");
    expect(sent.some((frame) => frame.action === "close_session")).toBe(false);
  });

  test("the new session is a different id on a line of its own, not a fork", () => {
    const { sent, newId } = clear();
    expect(newId).not.toBe("old-session");
    expect(typeof sent[0]!.line_id).toBe("string");
    expect((sent[0]!.line_id as string).length).toBeGreaterThan(0);
    expect("relocate_from" in sent[0]!).toBe(false);
  });
});
