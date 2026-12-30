/**
 * The transcript switches as one snapshot: what changes it, and what does not.
 */

import { describe, expect, test } from "bun:test";

import type { TaggedValue } from "../tugbank-client";
import {
  transcriptViewAttribute,
  TranscriptViewStore,
  TRANSCRIPT_VIEW_OFF,
  type TranscriptViewBank,
} from "../transcript-view-store";
import { DESCRIBE_COMMANDS_DOMAIN, TRANSCRIPT_VIEW_KEYS } from "../../settings-api";

/** A bank held in a map, that tells its listener which domain moved. */
function bankOver(values: Map<string, TaggedValue>) {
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
  const write = (domain: string, key: string, value: boolean): void => {
    values.set(`${domain}/${key}`, { kind: "bool", value });
    for (const listener of listeners) listener(domain, {});
  };
  return { bank, write, listeners };
}

describe("TranscriptViewStore", () => {
  test("every switch is off until one is stored on", () => {
    const store = new TranscriptViewStore();
    store.install(bankOver(new Map()).bank);
    expect(store.getSnapshot()).toBe(TRANSCRIPT_VIEW_OFF);
    expect(Object.values(TRANSCRIPT_VIEW_OFF)).toEqual(TRANSCRIPT_VIEW_KEYS.map(() => false));
  });

  test("reads what is already stored when it is installed", () => {
    const store = new TranscriptViewStore();
    store.install(
      bankOver(
        new Map([[`${DESCRIBE_COMMANDS_DOMAIN}/turn_time`, { kind: "bool", value: true }]]),
      ).bank,
    );
    expect(store.getSnapshot()).toEqual({ ...TRANSCRIPT_VIEW_OFF, turn_time: true });
  });

  test("one changed key is one new snapshot, told once", () => {
    const { bank, write } = bankOver(new Map());
    const store = new TranscriptViewStore();
    store.install(bank);
    let told = 0;
    store.subscribe(() => {
      told += 1;
    });
    const before = store.getSnapshot();
    write(DESCRIBE_COMMANDS_DOMAIN, "group_checks", true);
    expect(store.getSnapshot()).not.toBe(before);
    expect(store.getSnapshot()).toEqual({ ...before, group_checks: true });
    expect(told).toBe(1);
  });

  test("another domain, another key and an unchanged value keep the snapshot", () => {
    const { bank, write } = bankOver(new Map());
    const store = new TranscriptViewStore();
    store.install(bank);
    write(DESCRIBE_COMMANDS_DOMAIN, "group_checks", true);
    let told = 0;
    store.subscribe(() => {
      told += 1;
    });
    const before = store.getSnapshot();
    write("dev.tugapp.autoresume", "group_checks", false);
    write(DESCRIBE_COMMANDS_DOMAIN, "describe_commands", true);
    write(DESCRIBE_COMMANDS_DOMAIN, "group_checks", true);
    expect(store.getSnapshot()).toBe(before);
    expect(told).toBe(0);
  });

  test("installing over another bank lets go of the first", () => {
    const first = bankOver(new Map());
    const store = new TranscriptViewStore();
    store.install(first.bank);
    store.install(bankOver(new Map()).bank);
    expect(first.listeners.size).toBe(0);
  });
});

describe("transcriptViewAttribute", () => {
  test("spells a key with hyphens", () => {
    expect(transcriptViewAttribute("group_reading")).toBe("data-transcript-group-reading");
    expect(transcriptViewAttribute("reds_made_good")).toBe("data-transcript-reds-made-good");
  });
});
