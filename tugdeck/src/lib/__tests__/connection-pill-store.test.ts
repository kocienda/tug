/**
 * The connection pill's machine: a blip draws nothing, a drop is drawn past
 * its grace and ends by saying so, and a pill once drawn changes its words
 * in place rather than vanishing and coming back.
 *
 * The reason a wire closed is still named while the pill stands (the
 * guarantee the old banner's line carried): it rides the snapshot into the
 * pill's tooltip.
 *
 * @covers tugdeck/src/lib/connection-pill-store.ts
 * @covers tugdeck/src/components/chrome/connection-pill.tsx
 */

import { describe, expect, test } from "bun:test";

import type { DisconnectState } from "@/connection";
import { INGEST_WORKER_FAILED_REASON } from "@/connection";
import { connectionPillDetail, connectionPillSentence } from "@/components/chrome/connection-pill";
import {
  BACK_MS,
  ConnectionPillMachine,
  FADE_MS,
  GRACE_MS,
  RESTORE_CAP_MS,
  RESTORE_FLOOR_MS,
  STUCK_MS,
  type Schedule,
} from "../connection-pill-store";

/** A clock the test moves by hand. */
function fakeClock(): { schedule: Schedule; advance: (ms: number) => void } {
  let now = 0;
  let timers: { at: number; fn: () => void; live: boolean }[] = [];
  const schedule: Schedule = (fn, ms) => {
    const timer = { at: now + ms, fn, live: true };
    timers.push(timer);
    return () => {
      timer.live = false;
    };
  };
  const advance = (ms: number): void => {
    const until = now + ms;
    for (;;) {
      const due = timers.filter((t) => t.live && t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      now = due.at;
      due.live = false;
      due.fn();
    }
    timers = timers.filter((t) => t.live);
    now = until;
  };
  return { schedule, advance };
}

const OPEN: DisconnectState = { disconnected: false, countdown: 0, reason: null, reconnecting: false };
const lost = (countdown: number, reason: string | null = null): DisconnectState => ({
  disconnected: true,
  countdown,
  reason,
  reconnecting: false,
});
const trying = (reason: string | null = null): DisconnectState => ({
  disconnected: true,
  countdown: 0,
  reason,
  reconnecting: true,
});

function opened(): { machine: ConnectionPillMachine; advance: (ms: number) => void } {
  const clock = fakeClock();
  const machine = new ConnectionPillMachine(clock.schedule);
  machine.wire(OPEN);
  return { machine, advance: clock.advance };
}

describe("ConnectionPillMachine", () => {
  test("nothing is drawn before the page's first open", () => {
    const clock = fakeClock();
    const machine = new ConnectionPillMachine(clock.schedule);
    machine.wire(lost(2));
    clock.advance(STUCK_MS * 2);
    expect(machine.getSnapshot().phase).toBe("hidden");
  });

  test("a blip that heals inside the grace is never drawn", () => {
    const { machine, advance } = opened();
    const seen: string[] = [];
    machine.subscribe(() => seen.push(machine.getSnapshot().phase));
    machine.wire(lost(2));
    advance(GRACE_MS - 1);
    machine.wire(OPEN);
    advance(GRACE_MS * 2);
    expect(seen).toEqual([]);
    expect(machine.getSnapshot().phase).toBe("hidden");
  });

  test("a drop past the grace counts down, restores, says Reconnected and fades", () => {
    const { machine, advance } = opened();
    machine.wire(lost(2));
    advance(GRACE_MS);
    expect(machine.getSnapshot()).toMatchObject({ phase: "reconnecting", countdown: 2 });
    machine.wire(lost(1));
    expect(machine.getSnapshot().countdown).toBe(1);
    machine.wire(trying());
    expect(machine.getSnapshot()).toMatchObject({ phase: "reconnecting", countdown: 0 });

    machine.wire(OPEN, true);
    expect(machine.getSnapshot()).toMatchObject({ phase: "restoring", restarted: true });
    advance(RESTORE_FLOOR_MS - 1);
    expect(machine.getSnapshot().phase).toBe("restoring");
    advance(1);
    expect(machine.getSnapshot()).toMatchObject({ phase: "back", fading: false });
    advance(BACK_MS);
    expect(machine.getSnapshot()).toMatchObject({ phase: "back", fading: true });
    advance(FADE_MS);
    expect(machine.getSnapshot().phase).toBe("hidden");
  });

  test("restoring waits out an open restore gate, to its cap", () => {
    const { machine, advance } = opened();
    machine.wire(lost(2));
    advance(GRACE_MS);
    machine.gate(true);
    machine.wire(OPEN);
    advance(RESTORE_FLOOR_MS * 3);
    expect(machine.getSnapshot().phase).toBe("restoring");
    machine.gate(false);
    expect(machine.getSnapshot().phase).toBe("back");

    machine.wire(lost(2));
    machine.wire(OPEN);
    machine.gate(true);
    advance(RESTORE_CAP_MS);
    expect(machine.getSnapshot().phase).toBe("back");
  });

  test("a drop while restoring or saying back changes the words in place, with no second grace", () => {
    const { machine, advance } = opened();
    machine.wire(lost(2));
    advance(GRACE_MS);
    machine.wire(OPEN);
    machine.wire(lost(4));
    expect(machine.getSnapshot()).toMatchObject({ phase: "reconnecting", countdown: 4 });

    machine.wire(OPEN);
    advance(RESTORE_FLOOR_MS);
    expect(machine.getSnapshot().phase).toBe("back");
    machine.wire(lost(2));
    expect(machine.getSnapshot().phase).toBe("reconnecting");
  });

  test("a long outage is stuck, and Try Now starts the clock again", () => {
    const { machine, advance } = opened();
    machine.wire(lost(2));
    advance(STUCK_MS - 1);
    expect(machine.getSnapshot().phase).toBe("reconnecting");
    advance(1);
    expect(machine.getSnapshot().phase).toBe("stuck");

    machine.retried();
    expect(machine.getSnapshot()).toMatchObject({ phase: "reconnecting", countdown: 0 });
    advance(STUCK_MS);
    expect(machine.getSnapshot().phase).toBe("stuck");
    machine.wire(OPEN);
    expect(machine.getSnapshot().phase).toBe("restoring");
  });

  test("a failed ingest Worker is named while the pill stands", () => {
    const { machine, advance } = opened();
    machine.wire(trying(INGEST_WORKER_FAILED_REASON));
    advance(GRACE_MS);
    const snapshot = machine.getSnapshot();
    expect(snapshot.reason).toBe(INGEST_WORKER_FAILED_REASON);
    expect(connectionPillDetail(snapshot)).toContain(INGEST_WORKER_FAILED_REASON);
  });
});

describe("the pill's words", () => {
  test("each phase reads as one sentence", () => {
    const base = { fading: false, countdown: 0, reason: null, restarted: false } as const;
    expect(connectionPillSentence({ ...base, phase: "reconnecting", countdown: 3 })).toBe(
      "Reconnecting to Tug's server · next try in 3s",
    );
    expect(connectionPillSentence({ ...base, phase: "reconnecting" })).toBe("Reconnecting to Tug's server…");
    expect(connectionPillSentence({ ...base, phase: "restoring", restarted: true })).toBe(
      "Tug's server restarted · restoring your sessions…",
    );
    expect(connectionPillSentence({ ...base, phase: "restoring" })).toBe("Restoring your sessions…");
    expect(connectionPillSentence({ ...base, phase: "back" })).toBe("Reconnected");
    expect(connectionPillSentence({ ...base, phase: "stuck" })).toBe("Tug's server isn't answering");
  });
});
