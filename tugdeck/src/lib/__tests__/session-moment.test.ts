/**
 * session-moment — which turn a moment is in, and what a card does to show it.
 */

import { describe, expect, test } from "bun:test";

import type { TurnEntry } from "@/lib/code-session-store/types";
import { momentOf, momentStep, SessionMomentStore, turnIndexAtMoment } from "../session-moment";

/** A turn from `start` to `end`: its first message at `start`, unless it has none. */
const turn = (start: number, end: number, messages = true): TurnEntry =>
  ({
    turnKey: `t${start}`,
    endedAt: end,
    wallClockMs: messages ? 0 : end - start,
    messages: messages ? [{ kind: "user_message", createdAt: start }] : [],
  }) as unknown as TurnEntry;

const TURNS = [turn(100, 200), turn(300, 400, false)];

const session = (over: Partial<Parameters<typeof momentStep>[0]> = {}): Parameters<typeof momentStep>[0] => ({
  phase: "idle",
  sessionMode: "resume",
  replayPreflightActive: false,
  lastError: null,
  replayEverCompleted: true,
  coldRevealSettled: true,
  loadingPrevious: false,
  replayWindow: null,
  transcript: TURNS,
  ...over,
});

const OLDER = { firstLoadedTurnIndex: 30, totalTurns: 32, hasOlder: true };

describe("turnIndexAtMoment", () => {
  test("finds the turn whose span holds the moment, by its message or its length", () => {
    expect(turnIndexAtMoment(TURNS, 150)).toBe(0);
    expect(turnIndexAtMoment(TURNS, 350)).toBe(1);
  });

  test("a moment between turns, or in two at once, is in none", () => {
    expect(turnIndexAtMoment(TURNS, 250)).toBeNull();
    expect(turnIndexAtMoment([turn(100, 200), turn(150, 250)], 175)).toBeNull();
  });
});

describe("momentStep", () => {
  test("waits while the transcript is restored, revealed or paged", () => {
    expect(momentStep(session({ replayEverCompleted: false }), 150)).toBe("wait");
    expect(momentStep(session({ phase: "replaying" }), 150)).toBe("wait");
    expect(momentStep(session({ coldRevealSettled: false }), 150)).toBe("wait");
    expect(momentStep(session({ loadingPrevious: true }), 150)).toBe("wait");
  });

  test("a session never resumed has no reveal to wait for", () => {
    expect(momentStep(session({ sessionMode: "new", coldRevealSettled: false }), 150)).toBeNumber();
  });

  test("goes to a row of the turn", () => {
    expect(momentStep(session(), 150)).toBe(0);
  });

  test("asks for older turns only when the moment is before the loaded ones and there are more", () => {
    expect(momentStep(session({ replayWindow: OLDER }), 50)).toBe("older");
    expect(momentStep(session({ replayWindow: OLDER }), 250)).toBeNull();
    expect(momentStep(session({ replayWindow: { ...OLDER, hasOlder: false } }), 50)).toBeNull();
    expect(momentStep(session(), 50)).toBeNull();
  });

  test("a turn in flight is not disturbed to page", () => {
    expect(momentStep(session({ replayWindow: OLDER, phase: "streaming" }), 50)).toBeNull();
  });
});

describe("the asks", () => {
  test("an ask stands until it is answered, and a newer one outlives the older's answer", () => {
    const store = new SessionMomentStore();
    store.ask("card", 1);
    store.ask("card", 2);
    store.settle("card", 1);
    expect(store.askedOf("card")).toBe(2);
    store.settle("card", 2);
    expect(store.askedOf("card")).toBeNull();
  });

  test("text that is no instant is no moment", () => {
    expect(momentOf("2026-12-20T10:00:00Z")).toBe(Date.UTC(2026, 11, 20, 10));
    expect(momentOf("soon")).toBeNull();
    expect(momentOf(undefined)).toBeNull();
  });
});
