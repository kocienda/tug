/** A reading stands long enough to be read, and what follows it is true. */

import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";

import { pacedReading } from "@/lib/paced-reading";
import { createSubscribable } from "@/lib/subscribable";

const STAND_MS = 600;

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

/** A store of one word, read at the pace. A word in capitals is urgent, and a longer one more of the same. */
function paced(first: string) {
  const changes = createSubscribable();
  let word = first;
  const reading = pacedReading({
    subscribe: changes.subscribe,
    read: () => word,
    same: (a, b) => a === b,
    urgent: (_, next) => next === next.toUpperCase(),
    more: (a, b) => b.startsWith(a),
    standMs: STAND_MS,
  });
  const shown = [reading.getSnapshot()];
  const leave = reading.subscribe(() => shown.push(reading.getSnapshot()));
  const say = (next: string): void => {
    word = next;
    changes.notify();
  };
  return { say, shown, leave, changes };
}

describe("a paced reading", () => {
  test("shows a change at once when what is shown has stood long enough", () => {
    const { say, shown } = paced("a");
    jest.advanceTimersByTime(STAND_MS);
    say("b");
    expect(shown).toEqual(["a", "b"]);
  });

  test("passes over what came and went while a reading stood", () => {
    const { say, shown } = paced("a");
    say("b");
    say("c");
    jest.advanceTimersByTime(STAND_MS - 1);
    expect(shown).toEqual(["a"]);
    say("d");
    jest.advanceTimersByTime(1);
    expect(shown).toEqual(["a", "d"]);
  });

  test("shows nothing new when the store is back where it was", () => {
    const { say, shown } = paced("a");
    say("b");
    say("a");
    jest.advanceTimersByTime(STAND_MS * 2);
    expect(shown).toEqual(["a"]);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("shows more of the same at once, and gives it no longer to stand", () => {
    const { say, shown } = paced("a");
    jest.advanceTimersByTime(STAND_MS - 1);
    say("aa");
    say("b");
    expect(shown).toEqual(["a", "aa"]);
    jest.advanceTimersByTime(1);
    expect(shown).toEqual(["a", "aa", "b"]);
  });

  test("keeps an urgent change waiting for nothing", () => {
    const { say, shown } = paced("a");
    say("b");
    say("STOP");
    expect(shown).toEqual(["a", "STOP"]);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("leaves the store and its timer when nobody is reading", () => {
    const { say, shown, leave, changes } = paced("a");
    say("b");
    leave();
    expect(changes.listenerCount).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
    jest.advanceTimersByTime(STAND_MS);
    expect(shown).toEqual(["a"]);
  });
});
