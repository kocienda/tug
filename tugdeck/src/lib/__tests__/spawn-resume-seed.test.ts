/**
 * A resumed session's seeds come from its own engine's keys: the deck reads
 * the engine the card was last spawned on, so a Codex card resumes with
 * Codex's effort and mode rather than Claude's.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { setTugbankClient } from "@/lib/tugbank-singleton";
import type { TaggedValue } from "@/lib/tugbank-client";
import type { TugConnection } from "@/connection";
import { sendSpawnSession } from "../session-lifecycle";
import { CARD_ENGINE_DOMAIN, readCardEngine } from "../engine-settings";

const CARD = "card-seed";

function bank(values: Record<string, TaggedValue>) {
  return {
    get: (domain: string, key: string) => values[`${domain}/${key}`],
    setLocalValue: () => {},
    onDomainChanged: () => () => {},
  };
}

/** Send a resume spawn and read back the frame's payload. */
function resumeFrame(): Record<string, unknown> {
  const sent: Uint8Array[] = [];
  const connection = { send: (_feed: number, payload: Uint8Array) => sent.push(payload) };
  sendSpawnSession(connection as unknown as TugConnection, CARD, "tug-1", "/work", "resume", "launch");
  return JSON.parse(new TextDecoder().decode(sent[0])) as Record<string, unknown>;
}

const EFFORTS: Record<string, TaggedValue> = {
  [`dev.effort/${CARD}`]: { kind: "string", value: "low" },
  [`dev.effort.codex/${CARD}`]: { kind: "string", value: "high" },
};

afterEach(() => setTugbankClient(null));

describe("a resumed session's seeds", () => {
  test("come from the engine the card was last spawned on", () => {
    setTugbankClient(
      bank({ ...EFFORTS, [`${CARD_ENGINE_DOMAIN}/${CARD}`]: { kind: "string", value: "codex" } }) as never,
    );
    expect(readCardEngine(CARD)).toBe("codex");
    const frame = resumeFrame();
    expect(frame.effort).toBe("high");
    // A resume names no engine: the segment runs on its own.
    expect(frame.engine).toBeUndefined();
  });

  test("come from Claude's keys when the card remembers no engine", () => {
    setTugbankClient(bank(EFFORTS) as never);
    expect(resumeFrame().effort).toBe("low");
  });
});
