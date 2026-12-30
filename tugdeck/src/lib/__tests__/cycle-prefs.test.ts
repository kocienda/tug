/**
 * What a cycle surface keeps across a reload: the keeper changes someone has
 * opened on each cycle, what someone has folded away or shown under each
 * opened mark, and the order an opened mark's sections stand in.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { entryKey } from "@/components/tugways/cycle-surface/cycle-map-layout";
import type { CycleRead, CycleReadAct } from "@/components/tugways/cycle-surface/cycle-read";
import { cycleDotOf } from "@/components/tugways/cycle-surface/cycle-surface-view";
import {
  arrangeMarkSections,
  CYCLE_CONVERSATION_DOMAIN,
  CYCLE_SECTIONS_DOMAIN,
  CYCLE_STEPS_DOMAIN,
  CYCLE_SUMMARY_DOMAIN,
  keepConversationFolded,
  keepMarkSectionOrder,
  keepStepsShown,
  keepSummaryFolded,
  MARK_SECTIONS,
  readConversationsFolded,
  readMarkSectionOrder,
  readStepsShown,
  readSummariesFolded,
} from "@/lib/cycle-conversation-store";
import { CYCLE_SEEN_DOMAIN, cycleSeenAfter, markCycleSeen, readCycleSeen } from "@/lib/cycle-seen-store";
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

function act(id: string, on: string): CycleReadAct {
  return { id, on, mark: "Placed by the keeper", what: "Placed it", why: "It was named", when: "Nov 26", evidence: [] };
}

/** A read that carries two changes of the keeper's, on entries 1 and 2. */
const READ = {
  id: "cycle-1",
  sketches: [],
  keeper: { acts: [act("act-1", entryKey(1)), act("act-2", entryKey(2))], pins: [] },
} as unknown as CycleRead;

describe("the conversations folded away on a cycle", () => {
  test("each mark keeps its own, shown until it is folded and again when it is unfolded", () => {
    expect(readConversationsFolded("cycle-1").size).toBe(0);
    keepConversationFolded("cycle-1", "e1", true);
    keepConversationFolded("cycle-1", "e2", true);
    keepConversationFolded("cycle-1", "e1", false);
    expect([...readConversationsFolded("cycle-1")]).toEqual(["e2"]);
    expect(readConversationsFolded("cycle-2").size).toBe(0);
    expect(bank.puts.every(([domain]) => domain === CYCLE_CONVERSATION_DOMAIN)).toBe(true);
  });

  test("keeping what is kept already writes nothing", () => {
    keepConversationFolded("cycle-1", "e1", false);
    expect(bank.puts).toEqual([]);
  });

  test("a summary is shown until it is folded and steps are folded until they are shown, each kept apart", () => {
    expect(readSummariesFolded("cycle-1").size).toBe(0);
    expect(readStepsShown("cycle-1").size).toBe(0);
    keepSummaryFolded("cycle-1", "e1", true);
    keepStepsShown("cycle-1", "e2", true);
    expect([...readSummariesFolded("cycle-1")]).toEqual(["e1"]);
    expect([...readStepsShown("cycle-1")]).toEqual(["e2"]);
    expect(readConversationsFolded("cycle-1").size).toBe(0);
    expect(bank.puts.map(([domain]) => domain)).toEqual([CYCLE_SUMMARY_DOMAIN, CYCLE_STEPS_DOMAIN]);
    keepStepsShown("cycle-1", "e2", false);
    expect(readStepsShown("cycle-1").size).toBe(0);
  });
});

describe("the order an opened mark's sections stand in", () => {
  test("the steps head the list, then the summary, then the conversation, until one is moved", () => {
    expect(MARK_SECTIONS).toEqual(["steps", "summary", "conversation"]);
    expect(readMarkSectionOrder()).toEqual(["steps", "summary", "conversation"]);
  });

  test("a drop is kept, and read back by every mark", () => {
    keepMarkSectionOrder(["conversation", "steps", "summary"]);
    expect(readMarkSectionOrder()).toEqual(["conversation", "steps", "summary"]);
    expect(bank.puts).toEqual([[CYCLE_SECTIONS_DOMAIN, "order", { kind: "json", value: ["conversation", "steps", "summary"] }]]);
    expect(readMarkSectionOrder()).toBe(readMarkSectionOrder());
  });

  test("a mark that draws only some sections moves only those", () => {
    // No steps drawn: the conversation is set down above the summary.
    keepMarkSectionOrder(["conversation", "summary"]);
    expect(readMarkSectionOrder()).toEqual(["steps", "conversation", "summary"]);
  });

  test("setting them down where they stood writes nothing", () => {
    keepMarkSectionOrder(["steps", "summary", "conversation"]);
    keepMarkSectionOrder(["summary", "conversation"]);
    expect(bank.puts).toEqual([]);
  });

  test("what was kept is read for what it names, and the rest stand where they do by default", () => {
    expect(arrangeMarkSections("conversation")).toEqual(["steps", "summary", "conversation"]);
    expect(arrangeMarkSections(["conversation"])).toEqual(["conversation", "steps", "summary"]);
    expect(arrangeMarkSections(["summary", "gone", "summary", 3, "steps"])).toEqual(["summary", "steps", "conversation"]);
  });
});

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
