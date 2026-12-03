/**
 * closed-cycle-pages-store.ts — a project's closed cycles past what the
 * frame sends, read a page at a time.
 *
 * The aggregate frame carries each project's twenty most recently closed
 * cycles whole, and counts the rest. A project can close hundreds over its
 * life, so the rest are never sent in every frame: the card's Completed and
 * Dropped folds ask for them over the `read_closed_cycles` CONTROL verb when
 * the user pages past what is held, and this store is the cache in front of
 * that verb.
 *
 * 1. **One ask per project at a time.** A press while a page is on its way
 *    asks for nothing more.
 * 2. **Pages append.** Each page is the next run of the project's closed
 *    cycles, newest closed first; a cycle already held is not held twice,
 *    since a cycle closing between two asks moves every later one down.
 * 3. **Forget on reconnect.** A wire bounce may have crossed a reopen.
 *
 * **Laws:** [L02] — a component reads it through `useClosedCyclePages`, which
 * is `useSyncExternalStore` over this store. [L27] — the reconnect
 * observer's unregister is held and released by `dispose()`.
 *
 * @module lib/closed-cycle-pages-store
 */

import { useSyncExternalStore } from "@/lib/gesture-scope";

import type { CycleWire } from "@/lib/changeset-types";
import { getConnection } from "@/lib/connection-singleton";
import { getConnectionLifecycle } from "@/lib/connection-lifecycle";
import { encodeReadClosedCycles, type ReadClosedCyclesOk } from "@/protocol";

/** How many closed cycles one page asks for: the folds show this many at a time. */
export const CLOSED_PAGE_SIZE = 20;

/** The pages held for one project. */
export interface ClosedCyclePages {
  /** The cycles read past the frame's, in the order they were read. */
  cycles: readonly CycleWire[];
  /** How many closed cycles follow the last page read. */
  more: number;
  /** Where the next page starts: the last page's offset and length, in the server's order. */
  next: number;
}

const NONE: ReadonlyMap<string, ClosedCyclePages> = new Map();

/**
 * The store's state machine with no transport attached. Exported for its own
 * tests, which exercise it over plain objects.
 */
export class ClosedCyclePagesStore {
  private pages: ReadonlyMap<string, ClosedCyclePages> = NONE;
  private asked = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private disposers: (() => void)[] = [];
  private reconnectHooked = false;

  /**
   * @param send — how an ask goes out; the default writes a CONTROL frame on
   * the live connection and reports `false` when there is none.
   */
  constructor(
    private readonly send: (projectDir: string, offset: number, limit: number) => boolean = sendOverConnection,
  ) {}

  private ensureReconnectHook(): void {
    if (this.reconnectHooked) return;
    const lifecycle = getConnectionLifecycle();
    if (lifecycle === null) return;
    this.reconnectHooked = true;
    this.disposers.push(lifecycle.observeConnectionDidReconnect(() => this.forgetAll()));
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Every project's pages, as one value that changes when any page lands. */
  getSnapshot = (): ReadonlyMap<string, ClosedCyclePages> => this.pages;

  /** Whether a page for `projectDir` is on its way. */
  isAsking(projectDir: string): boolean {
    return this.asked.has(projectDir);
  }

  /**
   * Ask for the page of `projectDir`'s closed cycles that starts at
   * `offset`, unless one is already on its way for the project.
   */
  request(projectDir: string, offset: number, limit: number = CLOSED_PAGE_SIZE): void {
    this.ensureReconnectHook();
    if (projectDir === "" || this.asked.has(projectDir)) return;
    if (this.send(projectDir, offset, limit)) this.asked.add(projectDir);
  }

  /** Apply a `read_closed_cycles_ok` frame: append its cycles to the project's pages. */
  applyPage(response: ReadClosedCyclesOk): void {
    this.asked.delete(response.projectDir);
    const held = this.pages.get(response.projectDir);
    const known = new Set((held?.cycles ?? []).map((c) => c.id));
    const cycles = [...(held?.cycles ?? []), ...response.cycles.filter((c) => !known.has(c.id))];
    const next = new Map(this.pages);
    next.set(response.projectDir, { cycles, more: response.more, next: response.offset + response.cycles.length });
    this.pages = next;
    this.notify();
  }

  /**
   * A refused ask says nothing about the project, so the next press asks
   * again. `projectDir` is the request id the ask went out under; without
   * one every ask in flight is given up.
   */
  applyFailed(projectDir: string | null): void {
    if (projectDir === null) this.asked.clear();
    else this.asked.delete(projectDir);
  }

  /** Drop every page. Called on reconnect. */
  forgetAll(): void {
    this.asked.clear();
    if (this.pages.size === 0) return;
    this.pages = NONE;
    this.notify();
  }

  /** Release the lifecycle registration ([L27]). Test/teardown only. */
  dispose(): void {
    for (const off of this.disposers) off();
    this.disposers = [];
    this.reconnectHooked = false;
    this.listeners.clear();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

function sendOverConnection(projectDir: string, offset: number, limit: number): boolean {
  const connection = getConnection();
  if (connection === null) return false;
  const frame = encodeReadClosedCycles(projectDir, offset, limit, projectDir);
  connection.send(frame.feedId, frame.payload);
  return true;
}

/** Module-scope singleton — the page's one cache of closed-cycle pages. */
export const closedCyclePagesStore = new ClosedCyclePagesStore();

/** Every project's closed-cycle pages read so far. */
export function useClosedCyclePages(): ReadonlyMap<string, ClosedCyclePages> {
  return useSyncExternalStore(closedCyclePagesStore.subscribe, closedCyclePagesStore.getSnapshot);
}
