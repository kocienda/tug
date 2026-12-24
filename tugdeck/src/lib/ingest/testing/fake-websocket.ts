/**
 * A fake `WebSocket` for tests that drive the ingest host's wire half on the
 * calling thread: install it as the global, and drive the socket the host
 * opened through {@link FakeWebSocket.last}, or any it ever opened through
 * {@link FakeWebSocket.all}. Timers come from {@link QUIET_TIMERS}, which
 * record nothing and never fire, for the lifecycles that are event-driven, or
 * from a {@link ManualClock} for the ones that turn on when a timer fires.
 */

import type { WireTimers } from "../wire-socket";

export class FakeWebSocket {
  static last: FakeWebSocket | null = null;
  /** Every socket opened since the install, oldest first. */
  static all: FakeWebSocket[] = [];
  binaryType = "blob";
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  readonly sent: Array<string | ArrayBufferLike> = [];
  constructor(readonly url: string) {
    FakeWebSocket.last = this;
    FakeWebSocket.all.push(this);
  }
  send(data: string | ArrayBufferLike): void {
    this.sent.push(data);
  }
  /** CLOSING, as a real socket reads at once; its `onclose` is the test's to fire. */
  close(): void {
    if (this.readyState < 2) this.readyState = 2;
  }
  fireOpen(): void {
    this.readyState = 1;
    this.onopen?.({} as Event);
  }
  fireMessage(data: string | ArrayBuffer): void {
    this.onmessage?.({ data } as MessageEvent);
  }
  fireClose(code = 1006, reason = ""): void {
    this.readyState = 3;
    this.onclose?.({ code, reason } as CloseEvent);
  }
}

/** Timers that record and never fire. */
export const QUIET_TIMERS: WireTimers = {
  setTimeout: () => 1,
  clearTimeout: () => {},
  setInterval: () => 1,
  clearInterval: () => {},
};

/** Timers that fire, in order, only as a test moves the clock. */
export class ManualClock {
  private now = 0;
  private nextId = 0;
  private readonly armed = new Map<number, { at: number; every: number | null; cb: () => void }>();

  readonly timers: WireTimers = {
    setTimeout: (cb, ms) => this.arm(cb, ms, null),
    clearTimeout: (handle) => void this.armed.delete(handle as number),
    setInterval: (cb, ms) => this.arm(cb, ms, ms),
    clearInterval: (handle) => void this.armed.delete(handle as number),
  };

  /** Move the clock on by `ms`, firing everything that comes due on the way. */
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      let due: [number, { at: number; every: number | null; cb: () => void }] | null = null;
      for (const entry of this.armed) {
        if (entry[1].at <= end && (due === null || entry[1].at < due[1].at)) due = entry;
      }
      if (due === null) break;
      const [id, timer] = due;
      this.now = timer.at;
      if (timer.every === null) this.armed.delete(id);
      else timer.at += timer.every;
      timer.cb();
    }
    this.now = end;
  }

  private arm(cb: () => void, ms: number, every: number | null): number {
    this.nextId += 1;
    this.armed.set(this.nextId, { at: this.now + ms, every, cb });
    return this.nextId;
  }
}

/** Install {@link FakeWebSocket} as the global; returns a restore. */
export function installFakeWebSocket(): () => void {
  const original = (globalThis as { WebSocket?: unknown }).WebSocket;
  (globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWebSocket;
  FakeWebSocket.all = [];
  return () => {
    (globalThis as unknown as { WebSocket: unknown }).WebSocket = original;
    FakeWebSocket.last = null;
    FakeWebSocket.all = [];
  };
}

/** Open the socket and answer tugcast's handshake. */
export function handshake(ws: FakeWebSocket): void {
  ws.fireOpen();
  ws.fireMessage(JSON.stringify({ protocol: "tugcast", version: 1 }));
}
