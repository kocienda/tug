/**
 * card-notifier.test.ts — a notice reaches its card's bulletin now, or is
 * held until the card mounts; it is never dropped while the gesture it
 * answers is still fresh.
 *
 * @covers tugdeck/src/lib/card-notifier.ts
 */

import { afterEach, describe, expect, test } from "bun:test";
import {
  HELD_NOTICE_HORIZON_MS,
  _resetCardNotifierForTests,
  notifyCard,
  registerCardNotifier,
  type CardNotifier,
} from "../card-notifier";

afterEach(() => _resetCardNotifierForTests());

/** A notifier that records what it raised, as `kind: message`. */
function recording(): { notifier: CardNotifier; raised: string[] } {
  const raised: string[] = [];
  return {
    raised,
    notifier: {
      success: (message) => raised.push(`success: ${message}`),
      danger: (message) => raised.push(`danger: ${message}`),
    },
  };
}

describe("notifyCard", () => {
  test("raises on a mounted card at once, in its tone, and says it did", () => {
    const { notifier, raised } = recording();
    registerCardNotifier("c1", notifier);

    expect(notifyCard("c1", "danger", "refused")).toBe(true);
    expect(notifyCard("c1", "success", "moved")).toBe(true);
    expect(raised).toEqual(["danger: refused", "success: moved"]);
  });

  test("holds a notice for a card that is not mounted, and says it did not raise", () => {
    expect(notifyCard("c1", "danger", "refused")).toBe(false);

    const { notifier, raised } = recording();
    registerCardNotifier("c1", notifier);
    expect(raised).toEqual(["danger: refused"]);
  });

  test("raises held notices in the order they came, once", () => {
    notifyCard("c1", "danger", "first");
    notifyCard("c1", "success", "second");

    const first = recording();
    const release = registerCardNotifier("c1", first.notifier);
    expect(first.raised).toEqual(["danger: first", "success: second"]);

    release();
    const second = recording();
    registerCardNotifier("c1", second.notifier);
    expect(second.raised).toEqual([]);
  });

  test("holds a card's notices for that card alone", () => {
    notifyCard("c1", "danger", "refused");

    const other = recording();
    registerCardNotifier("c2", other.notifier);
    expect(other.raised).toEqual([]);
  });

  test("lets a held notice go once it is older than the horizon", () => {
    let at = 1_000;
    _resetCardNotifierForTests(() => at);
    notifyCard("c1", "danger", "stale");
    at += HELD_NOTICE_HORIZON_MS + 1;
    notifyCard("c1", "danger", "fresh");

    const { notifier, raised } = recording();
    registerCardNotifier("c1", notifier);
    expect(raised).toEqual(["danger: fresh"]);
  });

  test("keeps the newest held notices when a card gathers too many", () => {
    for (const n of [1, 2, 3, 4, 5, 6]) notifyCard("c1", "danger", `n${n}`);

    const { notifier, raised } = recording();
    registerCardNotifier("c1", notifier);
    expect(raised).toEqual(["danger: n3", "danger: n4", "danger: n5", "danger: n6"]);
  });
});

describe("registerCardNotifier", () => {
  test("a release takes down only the notifier it registered", () => {
    const old = recording();
    const releaseOld = registerCardNotifier("c1", old.notifier);
    const current = recording();
    registerCardNotifier("c1", current.notifier);

    releaseOld();

    expect(notifyCard("c1", "danger", "refused")).toBe(true);
    expect(current.raised).toEqual(["danger: refused"]);
    expect(old.raised).toEqual([]);
  });
});
