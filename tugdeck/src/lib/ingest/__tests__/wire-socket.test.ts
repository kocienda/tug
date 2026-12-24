/**
 * `WireSocket` keeps one live socket: a connect retires the socket before it,
 * and a retired socket is never heard again. Driven on a manual clock, because
 * what went wrong without the rule was a loop paced by timers: two sockets on
 * one page, the silent one closed by tugcast, and that close costing the
 * healthy one its heartbeat.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { FeedId, decodeFrame } from "@/protocol";
import { WireSocket } from "../wire-socket";
import { FakeWebSocket, ManualClock, handshake, installFakeWebSocket } from "../testing/fake-websocket";

const OPEN = 1;

let restoreWebSocket: () => void = () => {};

beforeEach(() => {
  restoreWebSocket = installFakeWebSocket();
});

afterEach(() => {
  restoreWebSocket();
});

function openWire(): { wire: WireSocket; clock: ManualClock; states: string[]; chunks: Uint8Array[] } {
  const clock = new ManualClock();
  const states: string[] = [];
  const chunks: Uint8Array[] = [];
  const wire = new WireSocket(
    "ws://test.invalid/ws",
    {
      wireState: (payload) => states.push(payload.state),
      disconnectState: () => {},
      bytes: (chunk) => chunks.push(chunk),
      handshakeComplete: () => {},
      endOfEvent: () => {},
    },
    clock.timers,
  );
  return { wire, clock, states, chunks };
}

const last = (): FakeWebSocket => FakeWebSocket.last!;
const openSockets = (): FakeWebSocket[] => FakeWebSocket.all.filter((ws) => ws.readyState === OPEN);

function heartbeats(ws: FakeWebSocket): number {
  return ws.sent.filter((d) => typeof d !== "string" && decodeFrame(d as ArrayBuffer).feedId === FeedId.HEARTBEAT)
    .length;
}

/** A live wire whose tugcast died, its own retry under way and not yet answered. */
function retryUnderWay(): ReturnType<typeof openWire> & { retry: FakeWebSocket } {
  const opened = openWire();
  opened.wire.connect();
  handshake(last());
  last().fireClose(1006);
  opened.clock.advance(2_000);
  const retry = last();
  expect(FakeWebSocket.all.length).toBe(2);
  opened.states.length = 0;
  return { ...opened, retry };
}

describe("WireSocket — one live socket", () => {
  test("a forced reconnect replaces an attempt already under way, whose close is then not heard", () => {
    const { wire, clock, states, retry } = retryUnderWay();

    wire.forceReconnect();
    const forced = last();
    expect(forced).not.toBe(retry);
    expect(retry.readyState).not.toBe(OPEN);
    handshake(forced);
    retry.fireClose(1006);
    clock.advance(30_000);

    expect(last()).toBe(forced);
    expect(openSockets()).toEqual([forced]);
    expect(states).toEqual(["will-open", "open"]);
    expect(wire.connected).toBe(true);
  });

  test("ten minutes after that takeover there is still one socket, with a steady heartbeat", () => {
    const { wire, clock, retry } = retryUnderWay();
    wire.forceReconnect();
    const forced = last();
    handshake(forced);
    retry.fireClose(1006);

    const before = heartbeats(forced);
    clock.advance(600_000);

    expect(FakeWebSocket.all.length).toBe(3);
    expect(openSockets()).toEqual([forced]);
    expect(heartbeats(forced) - before).toBe(40);
  });

  test("two forced reconnects in a row leave the second one's socket", () => {
    const { wire, clock, retry } = retryUnderWay();
    wire.forceReconnect();
    const first = last();
    wire.forceReconnect();
    const second = last();
    handshake(second);
    first.fireClose(1006);
    retry.fireClose(1006);
    clock.advance(30_000);

    expect(last()).toBe(second);
    expect(openSockets()).toEqual([second]);
  });

  test("a retired socket that opens and speaks late is neither answered nor heard", () => {
    const { wire, states, chunks, retry } = retryUnderWay();
    wire.forceReconnect();
    const forced = last();

    handshake(retry);
    expect(retry.sent).toEqual([]);
    expect(states).toEqual([]);
    expect(wire.connected).toBe(false);

    handshake(forced);
    retry.fireMessage(new Uint8Array([1, 2, 3]).buffer);
    expect(chunks).toEqual([]);
    expect(states).toEqual(["will-open", "open"]);
  });

  test("a connect over a live socket reports it closed once, and its late close adds nothing", () => {
    const { wire, clock, states } = openWire();
    wire.connect();
    const first = last();
    handshake(first);

    wire.connect();
    handshake(last());
    first.fireClose(1006);
    clock.advance(30_000);

    expect(states).toEqual(["will-open", "open", "closed", "will-open", "open"]);
    expect(FakeWebSocket.all.length).toBe(2);
  });

  test("a deliberate close is reported when it lands, and nothing reconnects", () => {
    const { wire, clock, states } = openWire();
    wire.connect();
    const ws = last();
    handshake(ws);

    wire.close();
    expect(wire.open).toBe(false);
    ws.fireClose(1000);
    clock.advance(60_000);

    expect(states).toEqual(["will-open", "open", "closed"]);
    expect(FakeWebSocket.all.length).toBe(1);
  });

  test("an unexpected close still reconnects by itself", () => {
    const { wire, clock, retry } = retryUnderWay();
    retry.fireClose(1006);
    clock.advance(4_000);
    const next = last();
    expect(next).not.toBe(retry);
    handshake(next);
    expect(wire.connected).toBe(true);
    expect(openSockets()).toEqual([next]);
  });
});
