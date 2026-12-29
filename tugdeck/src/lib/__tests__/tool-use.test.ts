/**
 * tool-use — what a stored answer, a missing one and a probe that could not
 * tell each come to for an optional tool.
 */

import { afterEach, describe, expect, test } from "bun:test";

import type { TaggedValue } from "../tugbank-client";
import { setTugbankClient } from "../tugbank-singleton";
import {
  answerOnLeavingSetup,
  readToolAnswer,
  readToolOffered,
  subscribeToolsOffered,
  toolInUse,
  toolOffered,
  writeToolAnswer,
  type ToolId,
} from "../tool-use";

const TOOLS: readonly ToolId[] = ["codex", "github", "gitlab"];
const SEEN: Record<string, TaggedValue> = {
  "dev.tugapp.app/setup-seen": { kind: "bool", value: true },
};

/** Install a tugbank cache holding `values`, keyed `domain/key`; returns its listeners. */
function bank(values: Record<string, TaggedValue>): Set<(domain: string) => void> {
  const listeners = new Set<(domain: string) => void>();
  setTugbankClient({
    get: (domain: string, key: string) => values[`${domain}/${key}`],
    put: (domain: string, key: string, value: TaggedValue) => {
      values[`${domain}/${key}`] = value;
      for (const listener of listeners) listener(domain);
    },
    onDomainChanged: (listener: (domain: string) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as never);
  return listeners;
}

afterEach(() => setTugbankClient(null));

describe("a tool the user has answered for", () => {
  test("the answer settles it, whatever setup and the probe say", () => {
    for (const answer of [true, false]) {
      for (const seen of [true, false]) {
        expect(toolOffered(answer, seen)).toBe(answer);
        for (const ready of [true, false, null]) {
          expect(toolInUse(answer, seen, ready)).toBe(answer);
          expect(answerOnLeavingSetup(answer, seen, ready)).toBe(answer);
        }
      }
    }
  });
});

describe("a tool nobody has answered for", () => {
  test("in a first run it is not in use, however ready it is, and finishing says so", () => {
    expect(toolOffered(null, false)).toBe(false);
    for (const ready of [true, false, null]) {
      expect(toolInUse(null, false, ready)).toBe(false);
      expect(answerOnLeavingSetup(null, false, ready)).toBe(false);
    }
  });

  test("on a machine already set up it is offered, and in use when it is ready", () => {
    expect(toolOffered(null, true)).toBe(true);
    expect(toolInUse(null, true, true)).toBe(true);
    expect(toolInUse(null, true, false)).toBe(false);
    expect(answerOnLeavingSetup(null, true, true)).toBe(true);
    expect(answerOnLeavingSetup(null, true, false)).toBe(false);
  });

  test("a probe that failed or has not answered leaves it unanswered", () => {
    expect(toolInUse(null, true, null)).toBe(false);
    expect(answerOnLeavingSetup(null, true, null)).toBeNull();
  });
});

describe("what is stored", () => {
  test("each tool has an answer of its own", () => {
    for (const tool of TOOLS) {
      bank({ ...SEEN });
      expect(readToolAnswer(tool)).toBeNull();
      writeToolAnswer(tool, false);
      expect(readToolAnswer(tool)).toBe(false);
      for (const other of TOOLS) expect(readToolOffered(other)).toBe(other !== tool);
      writeToolAnswer(tool, true);
      expect(readToolAnswer(tool)).toBe(true);
    }
  });

  test("nothing is offered before tugbank loads, or in a first run", () => {
    for (const tool of TOOLS) {
      setTugbankClient(null);
      expect(readToolAnswer(tool)).toBeNull();
      expect(readToolOffered(tool)).toBe(false);
      bank({});
      expect(readToolOffered(tool)).toBe(false);
    }
  });

  test("a listener hears an answer and the end of setup, and nothing else", () => {
    const listeners = bank({});
    let heard = 0;
    const stop = subscribeToolsOffered(() => (heard += 1));
    writeToolAnswer("codex", true);
    for (const listener of listeners) listener("dev.tugapp.app");
    for (const listener of listeners) listener("dev.tugapp.engine");
    expect(heard).toBe(2);
    stop();
    expect(listeners.size).toBe(0);
  });
});
