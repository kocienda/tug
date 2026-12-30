/**
 * The switch for written summaries: on until it is turned off, and what a title
 * may show either way.
 */

import { describe, expect, test } from "bun:test";

import { DESCRIBE_COMMANDS_KEY, SUMMARIZE_WORK_KEY, TRANSCRIPT_DOMAIN } from "../../settings-api";
import { shownSummaries, type SummarizeWorkBank, SummarizeWorkStore } from "../summarize-work-store";
import type { TaggedValue } from "../tugbank-client";

/** A store over a bank held in a map, and a way to write to the bank. */
function storeOver(stored?: boolean) {
  const values = new Map<string, TaggedValue>();
  const listeners = new Set<Parameters<SummarizeWorkBank["onDomainChanged"]>[0]>();
  const write = (key: string, value: boolean): void => {
    values.set(`${TRANSCRIPT_DOMAIN}/${key}`, { kind: "bool", value });
    for (const listener of listeners) listener(TRANSCRIPT_DOMAIN, {});
  };
  if (stored !== undefined) write(SUMMARIZE_WORK_KEY, stored);
  const store = new SummarizeWorkStore();
  store.install({
    get: (domain, key) => values.get(`${domain}/${key}`),
    onDomainChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  });
  return { store, write };
}

describe("SummarizeWorkStore", () => {
  test("is on before a bank is read and until one says off", () => {
    expect(new SummarizeWorkStore().getSnapshot()).toBe(true);
    expect(storeOver().store.getSnapshot()).toBe(true);
    expect(storeOver(false).store.getSnapshot()).toBe(false);
  });

  test("follows its own key, and not the one that describes commands", () => {
    const { store, write } = storeOver();
    let told = 0;
    store.subscribe(() => {
      told += 1;
    });
    write(DESCRIBE_COMMANDS_KEY, false);
    write(SUMMARIZE_WORK_KEY, true);
    expect([store.getSnapshot(), told]).toEqual([true, 0]);
    write(SUMMARIZE_WORK_KEY, false);
    expect([store.getSnapshot(), told]).toEqual([false, 1]);
  });
});

test("a line already written is shown only while the switch is on", () => {
  const written = { "row a b": "Traced the inset" };
  expect(shownSummaries(true, written)).toBe(written);
  expect(shownSummaries(false, written)).toEqual({});
  expect(shownSummaries(false, written)).toBe(shownSummaries(false, {}));
});
