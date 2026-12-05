/**
 * The body visibility store and its dormant clock, over a hand-driven clock.
 *
 * @covers tugdeck/src/lib/body-visibility-store.ts
 */

import { describe, expect, test } from "bun:test";
import { BodyVisibilityStore, DORMANT_AFTER_MS, type DormantClock } from "../body-visibility-store";

/** A clock that only moves when the test says so. */
class ManualClock implements DormantClock {
  private t = 1_000_000;
  private next = 1;
  private readonly timers = new Map<number, { at: number; fire: () => void }>();

  now(): number {
    return this.t;
  }
  setTimeout(fire: () => void, ms: number): unknown {
    const id = this.next++;
    this.timers.set(id, { at: this.t + ms, fire });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  get pending(): number {
    return this.timers.size;
  }
  advance(ms: number): void {
    this.t += ms;
    for (const [id, timer] of [...this.timers].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at > this.t) continue;
      this.timers.delete(id);
      timer.fire();
    }
  }
}

function setup(delay = 60_000) {
  const clock = new ManualClock();
  const store = new BodyVisibilityStore(clock, delay);
  let notified = 0;
  store.subscribe(() => notified++);
  return { clock, store, notifications: () => notified };
}

describe("BodyVisibilityStore", () => {
  test("a page the host has said nothing to reads as shown and awake", () => {
    const { store, clock } = setup();
    expect(store.getSnapshot()).toEqual({ shown: true, since: 0, dormant: false, kept: false, restFrom: 0 });
    expect(clock.pending).toBe(0);
  });

  test("the host's dormant declaration is the fact, whatever the page's own clock did", () => {
    // WebKit froze the page's timer: it never fires, and the host's word
    // arrives with the hide's own `since`.
    const { store, clock, notifications } = setup(60_000);
    const since = clock.now();
    store.apply({ shown: false, since, dormant: false });
    expect(store.getSnapshot().dormant).toBe(false);
    store.apply({ shown: false, since, dormant: true });
    expect(store.getSnapshot()).toEqual({ shown: false, since, dormant: true, kept: false, restFrom: 0 });
    expect(notifications()).toBe(2);
    expect(clock.pending, "no clock left to run").toBe(0);

    // Said twice, nothing moves; shown again, it stays dormant until it has
    // caught up, as a body its own clock put to sleep does.
    store.apply({ shown: false, since, dormant: true });
    expect(notifications()).toBe(2);
    store.apply({ shown: true, since: since + 90_000, dormant: false });
    expect(store.getSnapshot()).toEqual({ shown: true, since: since + 90_000, dormant: true, kept: false, restFrom: 0 });
    store.wake();
    expect(store.getSnapshot().dormant).toBe(false);
  });

  test("a dormant flag on a shown body declares nothing", () => {
    const { store } = setup(60_000);
    store.apply({ shown: true, since: 5, dormant: true });
    expect(store.getSnapshot().dormant).toBe(false);
  });

  test("hidden for the delay goes dormant, and not a moment before", () => {
    const { store, clock, notifications } = setup(60_000);
    store.apply({ shown: false, since: clock.now() });
    expect(store.getSnapshot().shown).toBe(false);
    clock.advance(59_999);
    expect(store.getSnapshot().dormant).toBe(false);
    clock.advance(1);
    expect(store.getSnapshot().dormant).toBe(true);
    expect(notifications()).toBe(2);
  });

  test("the clock counts from the host's since, not from when the message arrived", () => {
    const { store, clock } = setup(60_000);
    store.apply({ shown: false, since: clock.now() - 50_000 });
    clock.advance(10_000);
    expect(store.getSnapshot().dormant).toBe(true);
  });

  test("shown before the delay cancels the clock", () => {
    const { store, clock } = setup(60_000);
    store.apply({ shown: false, since: clock.now() });
    clock.advance(30_000);
    store.apply({ shown: true, since: clock.now() });
    expect(clock.pending).toBe(0);
    clock.advance(60_000);
    expect(store.getSnapshot().dormant).toBe(false);
  });

  test("a dormant body shown again stays dormant until it wakes", () => {
    const { store, clock } = setup(1000);
    store.apply({ shown: false, since: clock.now() });
    clock.advance(1000);
    store.apply({ shown: true, since: clock.now() });
    expect(store.getSnapshot()).toMatchObject({ shown: true, dormant: true });
    store.wake();
    expect(store.getSnapshot()).toMatchObject({ shown: true, dormant: false });
    expect(clock.pending).toBe(0);
  });

  test("a body that wakes while still hidden starts a fresh clock from when it was hidden", () => {
    const { store, clock } = setup(1000);
    store.apply({ shown: false, since: clock.now() });
    clock.advance(1000);
    store.wake();
    // Hidden longer than the delay already: dormant again at once.
    clock.advance(0);
    expect(store.getSnapshot().dormant).toBe(true);
  });

  test("a repeated word changes nothing and notifies no one", () => {
    const { store, clock, notifications } = setup();
    const since = clock.now();
    store.apply({ shown: false, since });
    store.apply({ shown: false, since });
    expect(notifications()).toBe(1);
    expect(clock.pending).toBe(1);
  });

  test("a new delay re-arms a hidden body's clock against the time already spent hidden", () => {
    const { store, clock } = setup(60_000);
    store.apply({ shown: false, since: clock.now() });
    clock.advance(20_000);
    store.setDormantAfterMs(30_000);
    clock.advance(9_999);
    expect(store.getSnapshot().dormant).toBe(false);
    clock.advance(1);
    expect(store.getSnapshot().dormant).toBe(true);
  });

  test("a delay shortened past the time spent hidden makes the body dormant at once", () => {
    const { store, clock } = setup(60_000);
    store.apply({ shown: false, since: clock.now() });
    clock.advance(20_000);
    store.setDormantAfterMs(5_000);
    clock.advance(0);
    expect(store.getSnapshot().dormant).toBe(true);
  });

  test("a new delay on a shown body arms nothing", () => {
    const { store, clock } = setup();
    store.setDormantAfterMs(1000);
    expect(store.delayMs).toBe(1000);
    expect(clock.pending).toBe(0);
  });

  test("dispose stops the clock", () => {
    const { store, clock } = setup(1000);
    store.apply({ shown: false, since: clock.now() });
    store.dispose();
    clock.advance(5000);
    expect(store.getSnapshot().dormant).toBe(false);
  });
});

describe("a card the shell keeps awake", () => {
  test("runs no clock while kept, however long it is hidden", () => {
    const { store, clock } = setup(400);
    store.apply({ shown: false, since: clock.now(), dormant: false, kept: true });
    expect(clock.pending).toBe(0);
    clock.advance(1_000);
    expect(store.getSnapshot().dormant).toBe(false);
  });

  test("an unkept hidden page sleeps at the delay", () => {
    const { store, clock } = setup(400);
    store.apply({ shown: false, since: clock.now(), dormant: false, kept: false });
    clock.advance(1_000);
    expect(store.getSnapshot().dormant).toBe(true);
  });

  test("kept alone moving is heard: told kept, a hidden page notifies and disarms", () => {
    const { store, clock, notifications } = setup(400);
    const since = clock.now();
    store.apply({ shown: false, since, dormant: false, kept: false });
    expect(clock.pending).toBe(1);
    const before = notifications();
    store.apply({ shown: false, since, dormant: false, kept: true });
    expect(notifications()).toBe(before + 1);
    expect(store.getSnapshot().kept).toBe(true);
    expect(clock.pending).toBe(0);
    clock.advance(1_000);
    expect(store.getSnapshot().dormant).toBe(false);
  });

  test("let go while hidden, its clock runs again", () => {
    const { store, clock } = setup(400);
    const since = clock.now();
    store.apply({ shown: false, since, dormant: false, kept: true });
    clock.advance(1_000);
    store.apply({ shown: false, since, dormant: false, kept: false });
    expect(clock.pending).toBe(1);
    clock.advance(1_000);
    expect(store.getSnapshot().dormant).toBe(true);
  });

  test("let go while hidden, the delay counts from the letting go, not from the hiding", () => {
    const { store, clock } = setup(400);
    const since = clock.now();
    store.apply({ shown: false, since, dormant: false, kept: true });
    clock.advance(10_000);
    const letGo = clock.now();
    store.apply({ shown: false, since, dormant: false, kept: false });
    expect(store.getSnapshot().restFrom).toBe(letGo);
    clock.advance(399);
    expect(store.getSnapshot().dormant, "not yet: 399 ms into its rest").toBe(false);
    clock.advance(1);
    expect(store.getSnapshot().dormant, "at the delay from the letting go").toBe(true);
  });

  test("let go while shown, no rest is recorded", () => {
    const { store, clock } = setup(400);
    store.apply({ shown: true, since: clock.now(), dormant: false, kept: true });
    clock.advance(1_000);
    store.apply({ shown: true, since: clock.now(), dormant: false, kept: false });
    expect(store.getSnapshot().restFrom).toBe(0);
  });
});

describe("the dormant delay", () => {
  test("is five minutes, and the clock runs to it unless told otherwise", () => {
    expect(DORMANT_AFTER_MS).toBe(300_000);
    expect(new BodyVisibilityStore().delayMs).toBe(DORMANT_AFTER_MS);
  });
});
