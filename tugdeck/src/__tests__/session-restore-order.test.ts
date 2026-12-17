/**
 * A launch's restore pass sends the card the user is looking at first. tugcast
 * starts a few sessions' processes at a time, in the order their spawns
 * arrive, so the order the pass sends them in is the order the cards come up.
 *
 * @covers tugdeck/src/lib/session-restore.ts
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { TugConnection } from "../connection";
import { _resetPageForTest } from "../bus/page";
import { restoreRanks, restoreSessions, sessionRestoreRegistry } from "../lib/session-restore";
import { publishListCardBindingsOk } from "../lib/session-ledger-events";

let spawnedCards: string[];

const connection = {
  send: (_feedId: number, payload: Uint8Array) => {
    const body = JSON.parse(new TextDecoder().decode(payload)) as {
      action?: string;
      card_id?: string;
    };
    if (body.action === "spawn_session" && body.card_id !== undefined) {
      spawnedCards.push(body.card_id);
    }
  },
  trySend: () => true,
  onFrame: () => () => {},
  sendControlFrame: () => {},
} as unknown as TugConnection;

const CARDS = ["s1", "s2", "s3", "s4"];

/** Two panes: the active one shows s2, the other shows s4. */
const deck = {
  getSnapshot: () => ({
    cards: CARDS.map((id) => ({ id, componentId: "session" })),
    panes: [
      { id: "pane-a", cardIds: ["s1", "s4"], activeCardId: "s4" },
      { id: "pane-b", cardIds: ["s2", "s3"], activeCardId: "s2" },
    ],
    activePaneId: "pane-b",
  }),
} as never;

const row = (cardId: string) => ({
  card_id: cardId,
  session_id: `tug-${cardId}`,
  project_dir: "/p",
  turn_count: 3,
  state: "live" as const,
  has_jsonl: true,
});

beforeEach(() => {
  spawnedCards = [];
});

afterEach(() => {
  _resetPageForTest();
  for (const id of CARDS) sessionRestoreRegistry._clear(id);
});

describe("a restore pass's order", () => {
  test("the active pane's card first, the other shown cards next, the rest in ledger order", () => {
    restoreSessions(deck, connection, { reason: "launch" });
    // The ledger lists newest first.
    publishListCardBindingsOk({ bindings: CARDS.map(row) });
    expect(spawnedCards).toEqual(["s2", "s4", "s1", "s3"]);
  });

  test("a deck with no panes keeps the ledger's order", () => {
    expect(restoreRanks({}).size).toBe(0);
  });
});
