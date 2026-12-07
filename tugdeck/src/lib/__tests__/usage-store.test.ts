/**
 * usage-store.test.ts — a `/usage` request is never left waiting.
 *
 * The sheet once sat on "Loading usage…" with Refresh greyed out when an
 * answer never came: a request sent while the socket was down was dropped,
 * and an answer addressed to the page before a reconnect went with the old
 * socket. These pin the three ways out — a resend on reconnect, a deadline
 * that turns silence into an error, and a Refresh that supersedes a request
 * still waiting — over a fake connection, with no clock and no tugcast.
 */

import { describe, expect, test } from "bun:test";
import type { TugConnection } from "@/connection";
import { FeedId } from "@/protocol";
import {
  ANSWER_DEADLINE_MS,
  NO_ANSWER_ERROR,
  UsageStore,
  type ScheduleFn,
} from "@/lib/usage-store";

interface Sent {
  requestId: string;
  force: boolean;
}

function harness() {
  const frameCbs: Array<(payload: Uint8Array) => void> = [];
  const disconnectCbs: Array<(s: { disconnected: boolean }) => void> = [];
  const sent: Sent[] = [];
  let open = true;
  const connection = {
    onFrame(feedId: number, cb: (payload: Uint8Array) => void) {
      if (feedId === FeedId.USAGE) frameCbs.push(cb);
      return () => {};
    },
    onDisconnectState(cb: (s: { disconnected: boolean }) => void) {
      disconnectCbs.push(cb);
      return () => {};
    },
    trySend(feedId: number, bytes: Uint8Array) {
      if (!open) return false;
      if (feedId === FeedId.USAGE_QUERY) {
        sent.push(JSON.parse(new TextDecoder().decode(bytes)) as Sent);
      }
      return true;
    },
  } as unknown as TugConnection;

  const timers: Array<{ fn: () => void; ms: number; live: boolean }> = [];
  const schedule: ScheduleFn = (fn, ms) => {
    const t = { fn, ms, live: true };
    timers.push(t);
    return () => {
      t.live = false;
    };
  };

  const store = new UsageStore(connection, schedule);
  return {
    store,
    sent,
    setOpen(v: boolean) {
      open = v;
      for (const cb of disconnectCbs) cb({ disconnected: !v });
    },
    answer(requestId: string, ok = true) {
      const bytes = new TextEncoder().encode(
        JSON.stringify({ request_id: requestId, ok, text: "", account: null }),
      );
      for (const cb of frameCbs) cb(bytes);
    },
    fireDeadlines() {
      for (const t of timers) {
        if (t.live && t.ms === ANSWER_DEADLINE_MS) {
          t.live = false;
          t.fn();
        }
      }
    },
  };
}

describe("a /usage request is never left waiting", () => {
  test("every open asks; the server decides whether a kept result answers", () => {
    const h = harness();
    h.store.requestUsage();
    h.answer("usage-1");
    expect(h.store.getSnapshot().phase).toBe("ready");
    h.store.requestUsage();
    expect(h.sent.map((s) => s.requestId)).toEqual(["usage-1", "usage-2"]);
    expect(h.sent.map((s) => s.force)).toEqual([false, false]);
  });

  test("a request made while the socket is down goes out when it comes back", () => {
    const h = harness();
    h.setOpen(false);
    h.store.requestUsage(true);
    expect(h.sent).toEqual([]);
    h.setOpen(true);
    expect(h.sent).toEqual([{ requestId: "usage-1", force: true }]);
  });

  test("silence past the deadline is an error that a late answer still replaces", () => {
    const h = harness();
    h.store.requestUsage();
    h.fireDeadlines();
    expect(h.store.getSnapshot().phase).toBe("error");
    expect(h.store.getSnapshot().error).toBe(NO_ANSWER_ERROR);
    // Nothing is waiting any more, so a reconnect sends nothing.
    h.setOpen(false);
    h.setOpen(true);
    expect(h.sent.length).toBe(1);
    h.answer("usage-1");
    expect(h.store.getSnapshot().phase).toBe("ready");
  });

  test("an answer disarms the deadline", () => {
    const h = harness();
    h.store.requestUsage();
    h.answer("usage-1");
    h.fireDeadlines();
    expect(h.store.getSnapshot().phase).toBe("ready");
  });

  test("Refresh supersedes a request still waiting", () => {
    const h = harness();
    h.store.requestUsage();
    h.store.requestUsage(true);
    h.answer("usage-1");
    expect(h.store.getSnapshot().phase).toBe("loading");
    h.answer("usage-2");
    expect(h.store.getSnapshot().phase).toBe("ready");
  });
});
