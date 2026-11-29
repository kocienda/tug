/**
 * What a cycle surface keeps across a reload: the view each card chose, and
 * the keeper changes someone has opened on each cycle.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { entryKey } from "@/components/tugways/cycle-map-layout";
import type { CycleRead, CycleReadAct } from "@/components/tugways/cycle-surface/cycle-read";
import { cycleDotOf } from "@/components/tugways/cycle-surface/cycle-surface-view";
import { CYCLE_SEEN_DOMAIN, cycleSeenAfter, markCycleSeen, readCycleSeen } from "@/lib/cycle-seen-store";
import { CYCLE_VIEW_DOMAIN, readCycleView, writeCycleView } from "@/lib/cycle-view-pref";
import type { TaggedValue, TugbankClient } from "@/lib/tugbank-client";
import { getTugbankClient, setTugbankClient } from "@/lib/tugbank-singleton";

/** A tugbank client that holds what it is given: the cache, its writes and its listeners. */
function fakeClient(): { client: TugbankClient; puts: Array<[string, string, TaggedValue]>; heard: string[] } {
  const cache = new Map<string, Record<string, TaggedValue>>();
  const listeners: Array<(domain: string) => void> = [];
  const puts: Array<[string, string, TaggedValue]> = [];
  const heard: string[] = [];
  const client = {
    getValue: (domain: string, key: string): unknown => cache.get(domain)?.[key]?.value,
    put(domain: string, key: string, value: TaggedValue): void {
      cache.set(domain, { ...cache.get(domain), [key]: value });
      puts.push([domain, key, value]);
      for (const cb of listeners) cb(domain);
    },
    onDomainChanged(cb: (domain: string) => void): () => void {
      listeners.push(cb);
      return () => {};
    },
  } as unknown as TugbankClient;
  client.onDomainChanged((domain) => heard.push(domain));
  return { client, puts, heard };
}

let original: TugbankClient | null;
let bank: ReturnType<typeof fakeClient>;

beforeEach(() => {
  original = getTugbankClient();
  bank = fakeClient();
  setTugbankClient(bank.client);
});

afterEach(() => {
  setTugbankClient(original);
});

describe("the view a card keeps", () => {
  test("a card that has never chosen shows Active", () => {
    expect(readCycleView("card-a")).toBe("active");
  });

  test("a choice is kept under the card that made it, and no other", () => {
    writeCycleView("card-a", "all");
    writeCycleView("card-b", "pending");
    expect(readCycleView("card-a")).toBe("all");
    expect(readCycleView("card-b")).toBe("pending");
    expect(readCycleView("card-c")).toBe("active");
    expect(bank.puts[0]).toEqual([CYCLE_VIEW_DOMAIN, "card-a", { kind: "string", value: "all" }]);
    expect(bank.heard).toEqual([CYCLE_VIEW_DOMAIN, CYCLE_VIEW_DOMAIN]);
  });

  test("a stored value that is no view reads as Active", () => {
    bank.client.put(CYCLE_VIEW_DOMAIN, "card-a", { kind: "string", value: "everything" });
    expect(readCycleView("card-a")).toBe("active");
  });

  test("with no tugbank the default stands and a write is dropped", () => {
    setTugbankClient(null);
    writeCycleView("card-a", "all");
    expect(readCycleView("card-a")).toBe("active");
  });
});

function act(id: string, on: string): CycleReadAct {
  return { id, on, mark: "Placed by the keeper", what: "Placed it", why: "It was named", when: "Nov 26", evidence: [] };
}

/** A read that carries two changes of the keeper's, on entries 1 and 2. */
const READ = {
  id: "cycle-1",
  sketches: [],
  keeper: { acts: [act("act-1", entryKey(1)), act("act-2", entryKey(2))], pins: [] },
} as unknown as CycleRead;

describe("the keeper changes seen on a cycle", () => {
  test("a change is new until it is marked seen, and then it is seen for the cycle", () => {
    expect(cycleDotOf(READ, readCycleSeen(READ.id), entryKey(1), 1)).toBe("fresh");
    expect(cycleDotOf(READ, readCycleSeen(READ.id), entryKey(2), 2)).toBe("fresh");

    markCycleSeen(READ.id, ["act-1"]);

    // Every surface that draws the cycle reads the one store.
    expect(cycleDotOf(READ, readCycleSeen(READ.id), entryKey(1), 1)).toBeUndefined();
    expect(cycleDotOf(READ, readCycleSeen(READ.id), entryKey(2), 2)).toBe("fresh");
    expect(bank.puts).toEqual([[CYCLE_SEEN_DOMAIN, "cycle-1", { kind: "json", value: ["act-1"] }]]);
  });

  test("what is seen is the cycle's: another cycle's changes stay new", () => {
    markCycleSeen("cycle-1", ["act-1", "act-2"]);
    expect([...readCycleSeen("cycle-1")]).toEqual(["act-1", "act-2"]);
    expect(readCycleSeen("cycle-2").size).toBe(0);
  });

  test("marking a change already seen writes nothing", () => {
    markCycleSeen("cycle-1", ["act-1"]);
    markCycleSeen("cycle-1", ["act-1"]);
    expect(bank.puts.length).toBe(1);
    markCycleSeen("cycle-1", ["act-1", "act-2", "act-2"]);
    expect(bank.puts[1]![2]).toEqual({ kind: "json", value: ["act-1", "act-2"] });
  });

  test("the set read is the same one until a change is added", () => {
    markCycleSeen("cycle-1", ["act-1"]);
    const first = readCycleSeen("cycle-1");
    expect(readCycleSeen("cycle-1")).toBe(first);
    markCycleSeen("cycle-1", ["act-2"]);
    expect(readCycleSeen("cycle-1")).not.toBe(first);
  });

  test("a stored value that is no list holds nothing", () => {
    bank.client.put(CYCLE_SEEN_DOMAIN, "cycle-1", { kind: "string", value: "act-1" });
    expect(readCycleSeen("cycle-1").size).toBe(0);
  });

  test("cycleSeenAfter adds only what is new, once each", () => {
    expect(cycleSeenAfter(new Set(["a"]), ["a"])).toBeNull();
    expect(cycleSeenAfter(new Set(["a"]), ["b", "a", "b"])).toEqual(["a", "b"]);
  });
});
