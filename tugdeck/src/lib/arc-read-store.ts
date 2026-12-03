/**
 * arc-read-store.ts — one arc's whole record, read on demand.
 *
 * A cycle's frame carries what its rows need to be drawn: each arc's state,
 * its name, and a running arc's steps. What it leaves out is still kept, in
 * the arc's documents while it runs and in the arc archive once it has
 * ended, neither of which the deck can read. So the server answers for one
 * arc over the `read_arc` CONTROL verb, with the same reading `tugtool arc
 * show` prints, and this store is the cache in front of it. A surface that
 * draws an arc asks here to open it: no arc on the page is one whose steps
 * cannot be shown.
 *
 * 1. **An ended arc is asked about once.** Its record cannot change, so the
 *    answer is kept until the wire reconnects.
 * 2. **An arc still open is asked about again each time.** Its ledger moves
 *    as it is walked; the last answer shows while the new one is fetched.
 * 3. **Absent is an answer.** An arc nothing on the machine records settles
 *    as `absent`, and is asked about again next time, since it may yet exist.
 * 4. **Forget on reconnect.** A wire bounce may have crossed a join.
 *
 * An arc is keyed by its project, its name and its generation's start: a
 * name is reused, and two generations of one name are two arcs.
 *
 * **Laws:** [L02] — a component reads it through `useArcRead`, which is
 * `useSyncExternalStore` over this store. [L27] — the reconnect observer's
 * unregister is held and released by `dispose()`.
 *
 * @module lib/arc-read-store
 */

import { useEffect } from "react";

import { useSyncExternalStore } from "@/lib/gesture-scope";

import type { ArcStep } from "@/lib/changeset-types";
import { getConnection } from "@/lib/connection-singleton";
import { getConnectionLifecycle } from "@/lib/connection-lifecycle";
import { encodeReadArc, type ReadArcOk } from "@/protocol";

/** How an arc's record stands. `absent`: nothing on this machine answers for it. */
export type ArcRecordStatus = "live" | "joined" | "discarded" | "abandoned" | "paperwork" | "absent";

/** One arc's record, as the server read it. */
export interface ArcRecord {
  status: ArcRecordStatus;
  /** Its steps: as they stand for an open arc, as they stood for an ended one. */
  steps: readonly ArcStep[];
  /** The document the steps were read from, or null when the arc kept none. */
  stepsFrom: "plan" | "tasks" | null;
  /** The commit an arc that joined landed as. */
  joinSha: string | null;
  endedAt: string | null;
  /** The documents the record holds, by kind, each with its path on disk. */
  documents: readonly { kind: string; path: string }[];
}

/** The key one generation of one arc is held under. */
export function arcReadKey(projectDir: string, name: string, created: string | undefined): string {
  return `${projectDir}\n${name}\n${created ?? ""}`;
}

const ENDED: ReadonlySet<ArcRecordStatus> = new Set(["joined", "discarded", "abandoned"]);

/**
 * The store's state machine with no transport attached. Exported for its own
 * tests, which exercise it over plain objects.
 */
export class ArcReadStore {
  private records = new Map<string, ArcRecord>();
  private asked = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private disposers: (() => void)[] = [];
  private reconnectHooked = false;

  /**
   * @param send — how an ask goes out; the default writes a CONTROL frame on
   * the live connection and reports `false` when there is none.
   */
  constructor(
    private readonly send: (
      projectDir: string,
      name: string,
      created: string | undefined,
      key: string,
    ) => boolean = sendOverConnection,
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

  /** The record held under `key`, without asking. Undefined until one is read. */
  getRecord(key: string): ArcRecord | undefined {
    return this.records.get(key);
  }

  /**
   * Ask the server for one arc's record, unless an ask for it is in flight or
   * it has ended and its record is already held.
   */
  request(projectDir: string, name: string, created: string | undefined): void {
    this.ensureReconnectHook();
    if (projectDir === "" || name === "") return;
    const key = arcReadKey(projectDir, name, created);
    if (this.asked.has(key)) return;
    const held = this.records.get(key);
    if (held !== undefined && ENDED.has(held.status)) return;
    if (this.send(projectDir, name, created, key)) this.asked.add(key);
  }

  /** Apply a `read_arc_ok` frame: hold its record under the key it was asked by. */
  applyRead(response: ReadArcOk): void {
    const key = arcReadKey(response.projectDir, response.name, response.created ?? undefined);
    this.asked.delete(key);
    this.records.set(key, response.record);
    this.notify();
  }

  /**
   * A refused ask says nothing about the arc, so nothing is held for it and
   * the next request asks again. `key` is the request id the ask went out
   * under; without one every ask in flight is given up.
   */
  applyFailed(key: string | null): void {
    if (key === null) this.asked.clear();
    else this.asked.delete(key);
  }

  /**
   * Hold a record without asking for it. For a fixture, which draws arcs no
   * server knows, and for tests.
   */
  seed(projectDir: string, name: string, created: string | undefined, record: ArcRecord): void {
    this.records.set(arcReadKey(projectDir, name, created), record);
    this.notify();
  }

  /** Drop every record. Called on reconnect. */
  forgetAll(): void {
    this.asked.clear();
    if (this.records.size === 0) return;
    this.records.clear();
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

function sendOverConnection(
  projectDir: string,
  name: string,
  created: string | undefined,
  key: string,
): boolean {
  const connection = getConnection();
  if (connection === null) return false;
  const frame = encodeReadArc(projectDir, name, created, key);
  connection.send(frame.feedId, frame.payload);
  return true;
}

/** Module-scope singleton — the page's one cache of arc records. */
export const arcReadStore = new ArcReadStore();

/**
 * One arc's record, asked for while `wanted` holds: undefined until the
 * server has answered. A surface passes `wanted` as "this arc's row is open",
 * so an arc nobody has opened costs nothing.
 */
export function useArcRead(
  projectDir: string,
  name: string | undefined,
  created: string | undefined,
  wanted: boolean,
): ArcRecord | undefined {
  const key = name !== undefined ? arcReadKey(projectDir, name, created) : "";
  useEffect(() => {
    if (wanted && name !== undefined) arcReadStore.request(projectDir, name, created);
  }, [wanted, projectDir, name, created]);
  return useSyncExternalStore(arcReadStore.subscribe, () => (key === "" ? undefined : arcReadStore.getRecord(key)));
}
