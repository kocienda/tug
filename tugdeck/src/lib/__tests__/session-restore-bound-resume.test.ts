/**
 * session-restore-bound-resume.test.ts — a bound card that resumes another
 * conversation sends one plain spawn, and nothing that closes.
 *
 * The Resume sheet's pick and `/resume <callsign>` both reach `fireRestore`
 * on a card that already holds a session. tugcast closes every other session
 * a card holds once its spawn is acknowledged, so the spawn names nothing the
 * card leaves. And the deck sends no `close_session` beside it: that close
 * sweeps every bridge the card holds, the one it is moving onto included,
 * and a close sent before a refused spawn would leave the card with nothing.
 */

import { afterEach, describe, expect, test } from "bun:test";
import type { TugConnection } from "../../connection";
import { cardSessionBindingStore } from "../card-session-binding-store";
import { fireRestore, sessionRestoreRegistry } from "../session-restore";

const CARD = "bound-resume-card";

function recorder(): { sent: Array<Record<string, unknown>>; connection: TugConnection } {
  const sent: Array<Record<string, unknown>> = [];
  const connection = {
    send: (_feed: number, payload: Uint8Array) => {
      sent.push(JSON.parse(new TextDecoder().decode(payload)));
    },
    trySend: () => true,
    onFrame: () => () => {},
    sendControlFrame: () => {},
  } as unknown as TugConnection;
  return { sent, connection };
}

afterEach(() => {
  sessionRestoreRegistry._clear(CARD);
  cardSessionBindingStore.clearBinding(CARD);
});

describe("fireRestore", () => {
  test("a bound card's resume of another session is one plain spawn, with no close", () => {
    cardSessionBindingStore.setBinding(CARD, {
      tugSessionId: "old-session",
      lineId: "line-old",
      workspaceKey: "/work/a",
      projectDir: "/work/a",
      sessionMode: "new",
    });
    const { sent, connection } = recorder();
    fireRestore(CARD, "other-session", "/work/a", connection, "restore-open");

    const spawns = sent.filter((frame) => frame.action === "spawn_session");
    expect(spawns).toHaveLength(1);
    expect(spawns[0]).toMatchObject({
      card_id: CARD,
      tug_session_id: "other-session",
      session_mode: "resume",
    });
    expect("replaces" in spawns[0]!).toBe(false);
    expect(sent.some((frame) => frame.action === "close_session")).toBe(false);
  });

  test("a card holding no session sends the same plain spawn", () => {
    const { sent, connection } = recorder();
    fireRestore(CARD, "tug-1", "/work/a", connection, "launch");

    const spawn = sent.find((frame) => frame.action === "spawn_session");
    expect(spawn).toMatchObject({ tug_session_id: "tug-1", session_mode: "resume" });
    expect("replaces" in spawn!).toBe(false);
    expect(sent.some((frame) => frame.action === "close_session")).toBe(false);
  });
});
