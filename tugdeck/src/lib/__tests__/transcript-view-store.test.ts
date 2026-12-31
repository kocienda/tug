/**
 * The transcript view as one value: what changes it, and what does not.
 */

import { describe, expect, test } from "bun:test";

import type { TaggedValue } from "../tugbank-client";
import { TranscriptViewStore, type TranscriptViewBank } from "../transcript-view-store";
import { TRANSCRIPT_DOMAIN, TRANSCRIPT_VIEW_KEY } from "../../settings-api";

/** A bank held in a map, that tells its listener which domain moved. */
function bankOver(stored?: string) {
  const values = new Map<string, TaggedValue>();
  const listeners = new Set<Parameters<TranscriptViewBank["onDomainChanged"]>[0]>();
  const bank: TranscriptViewBank = {
    get: (domain, key) => values.get(`${domain}/${key}`),
    onDomainChanged: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const write = (domain: string, key: string, value: string): void => {
    values.set(`${domain}/${key}`, { kind: "string", value });
    for (const listener of listeners) listener(domain, {});
  };
  if (stored !== undefined) write(TRANSCRIPT_DOMAIN, TRANSCRIPT_VIEW_KEY, stored);
  return { bank, write, listeners };
}

describe("TranscriptViewStore", () => {
  test("is verbose with no bank, and condensed over one that holds nothing", () => {
    const store = new TranscriptViewStore();
    expect(store.getSnapshot()).toBe("verbose");
    store.install(bankOver().bank);
    expect(store.getSnapshot()).toBe("condensed");
  });

  test("reads what is already stored when it is installed", () => {
    const store = new TranscriptViewStore();
    store.install(bankOver("verbose").bank);
    expect(store.getSnapshot()).toBe("verbose");
  });

  test("follows its own key, and tells once for each change", () => {
    const { bank, write } = bankOver();
    const store = new TranscriptViewStore();
    store.install(bank);
    let told = 0;
    store.subscribe(() => {
      told += 1;
    });
    write("dev.tugapp.autoresume", TRANSCRIPT_VIEW_KEY, "verbose");
    write(TRANSCRIPT_DOMAIN, "settings", "verbose");
    write(TRANSCRIPT_DOMAIN, TRANSCRIPT_VIEW_KEY, "condensed");
    expect([store.getSnapshot(), told]).toEqual(["condensed", 0]);
    write(TRANSCRIPT_DOMAIN, TRANSCRIPT_VIEW_KEY, "verbose");
    expect([store.getSnapshot(), told]).toEqual(["verbose", 1]);
    write(TRANSCRIPT_DOMAIN, TRANSCRIPT_VIEW_KEY, "condensed");
    expect([store.getSnapshot(), told]).toEqual(["condensed", 2]);
  });

  test("installing over another bank lets go of the first", () => {
    const first = bankOver();
    const store = new TranscriptViewStore();
    store.install(first.bank);
    store.install(bankOver().bank);
    expect(first.listeners.size).toBe(0);
  });
});
