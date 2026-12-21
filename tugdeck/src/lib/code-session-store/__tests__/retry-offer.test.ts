/**
 * The retry offer's reducer: one standing offer per session, set by the
 * push and cleared by the press or any other submission.
 */

import { describe, expect, test } from "bun:test";

import {
  engineRetryOfferStore,
  failedTurnPrompt,
  reduceRetryOffers,
  type RetryOffers,
} from "../retry-offer";
import type { TurnEntry } from "../types";

const none: RetryOffers = new Set();

describe("reduceRetryOffers", () => {
  test("an offer stands for its own session only", () => {
    const one = reduceRetryOffers(none, { type: "offered", sessionId: "a" });
    expect(one.has("a")).toBe(true);
    expect(one.has("b")).toBe(false);
  });

  test("clearing one session leaves another's offer standing", () => {
    const both = reduceRetryOffers(
      reduceRetryOffers(none, { type: "offered", sessionId: "a" }),
      { type: "offered", sessionId: "b" },
    );
    const left = reduceRetryOffers(both, { type: "cleared", sessionId: "a" });
    expect(left.has("a")).toBe(false);
    expect(left.has("b")).toBe(true);
  });

  test("an event that changes nothing returns the same state", () => {
    const one = reduceRetryOffers(none, { type: "offered", sessionId: "a" });
    expect(reduceRetryOffers(one, { type: "offered", sessionId: "a" })).toBe(one);
    expect(reduceRetryOffers(one, { type: "cleared", sessionId: "b" })).toBe(one);
  });
});

describe("engineRetryOfferStore", () => {
  test("tells its listeners when an offer is set and when it is cleared", () => {
    let calls = 0;
    const stop = engineRetryOfferStore.subscribe(() => {
      calls += 1;
    });
    engineRetryOfferStore.offer("store-session");
    engineRetryOfferStore.offer("store-session");
    expect(engineRetryOfferStore.has("store-session")).toBe(true);
    engineRetryOfferStore.clear("store-session");
    expect(engineRetryOfferStore.has("store-session")).toBe(false);
    stop();
    expect(calls).toBe(2);
  });
});

describe("failedTurnPrompt", () => {
  const turn = (messages: unknown[]): TurnEntry => ({ messages }) as unknown as TurnEntry;

  test("is the last message the user sent", () => {
    const transcript = [
      turn([{ kind: "user_message", text: "first", attachments: [] }]),
      turn([
        { kind: "user_message", text: "second", attachments: [] },
        { kind: "assistant", text: "it failed" },
      ]),
    ];
    expect(failedTurnPrompt(transcript)).toEqual({ text: "second", atoms: [] });
  });

  test("is null when the user has sent nothing", () => {
    expect(failedTurnPrompt([turn([{ kind: "assistant", text: "hello" }])])).toBeNull();
  });
});
