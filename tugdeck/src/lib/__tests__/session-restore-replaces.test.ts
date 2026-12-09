/**
 * session-restore-replaces.test.ts — a bound card that resumes another
 * conversation names the session it leaves.
 *
 * tugcast retires a card's bridge on its own only for a segment of the same
 * line. A resume of a conversation on another line, sent with nothing to
 * close, left the card's first session running: a subprocess nobody was
 * looking at, on a ledger row that read live and so could not be resumed
 * from the very list the card had just picked from. The Resume sheet's
 * sends now carry `replaces`, as a `/clear` does, and tugcast does the
 * closing once the resume is acknowledged.
 */

import { afterEach, describe, expect, test } from "bun:test";
import type { TugConnection } from "../../connection";
import { cardSessionBindingStore } from "../card-session-binding-store";
import { fireRestore, resumeInBoundCard, sessionRestoreRegistry } from "../session-restore";

const CARD = "replaces-card";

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

describe("resumeInBoundCard", () => {
  test("the resume names the session the card is bound to, and sends no close", () => {
    cardSessionBindingStore.setBinding(CARD, {
      tugSessionId: "old-session",
      lineId: "line-old",
      workspaceKey: "/work/a",
      projectDir: "/work/a",
      sessionMode: "new",
    });
    const { sent, connection } = recorder();
    resumeInBoundCard(CARD, "other-session", "/work/a", connection);

    const spawns = sent.filter((frame) => frame.action === "spawn_session");
    expect(spawns).toHaveLength(1);
    expect(spawns[0]).toMatchObject({
      card_id: CARD,
      tug_session_id: "other-session",
      session_mode: "resume",
      replaces: "old-session",
    });
    expect(sent.some((frame) => frame.action === "close_session")).toBe(false);
  });

  test("a card holding no session names none", () => {
    const { sent, connection } = recorder();
    resumeInBoundCard(CARD, "other-session", "/work/a", connection);

    const spawn = sent.find((frame) => frame.action === "spawn_session");
    expect(spawn).toBeDefined();
    expect("replaces" in spawn!).toBe(false);
  });
});

describe("fireRestore", () => {
  test("a restore that replaces nothing writes no replaces", () => {
    const { sent, connection } = recorder();
    fireRestore(CARD, "tug-1", "/work/a", connection, "launch");

    const spawn = sent.find((frame) => frame.action === "spawn_session");
    expect(spawn).toMatchObject({ tug_session_id: "tug-1", session_mode: "resume" });
    expect("replaces" in spawn!).toBe(false);
  });
});
