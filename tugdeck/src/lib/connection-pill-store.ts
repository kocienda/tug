/**
 * connection-pill-store — what the connection pill says, and when.
 *
 * The pill is the deck's one word about losing tugcast. It is drawn in the
 * page nothing covers (the overlay where the host keeps one, the shell in a
 * plain browser; `app-gates.tsx`), and it reads that page's own connection,
 * because the page bus between the shell and the overlay is a tugcast feed
 * and goes down with the very thing it would report.
 *
 * # The states
 *
 * - **hidden** — connected, or lost for less than {@link GRACE_MS}. A drop
 *   that heals inside the grace is never drawn at all, which is what keeps a
 *   blip from flashing anything.
 * - **reconnecting** — lost past the grace: the next try's countdown, and Try
 *   Now.
 * - **stuck** — still lost {@link STUCK_MS} after the drop: stronger words,
 *   Try Now kept.
 * - **restoring** — the socket is back and the deck is rebuilding. It lasts
 *   at least {@link RESTORE_FLOOR_MS}, which is also the time the other
 *   pages' sockets have to come back and the shell's restore gate to cross,
 *   and then for as long as the restore gate stands, to
 *   {@link RESTORE_CAP_MS} at most. Its words say when the server restarted
 *   (`ServerIdentity`), since that is when the sessions really are restored.
 * - **back** — "Reconnected" for {@link BACK_MS}, then a fade of
 *   {@link FADE_MS}, then hidden.
 *
 * Only a pill that was drawn says "Reconnected", and a pill once drawn
 * changes its words in place: a drop while it is restoring or saying back
 * goes straight to reconnecting rather than through a second grace, so it
 * never vanishes and comes back.
 *
 * Nothing is armed before the page's first open: a launch is not a
 * reconnect, and other surfaces cover a tugcast that is slow to start.
 *
 * Every timer here is a deadline for one transition and none of them polls.
 *
 * @module lib/connection-pill-store
 */

import type { DisconnectState, TugConnection } from "../connection";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { getConnection } from "./connection-singleton";
import { restoreGateStore } from "./restore-gate-store";

/** How long a drop stays silent before the pill appears. */
export const GRACE_MS = 2_000;
/** How long after the drop the pill says the server is not answering. */
export const STUCK_MS = 30_000;
/** The least time the pill says restoring once the socket is back. */
export const RESTORE_FLOOR_MS = 1_200;
/** The most time the pill says restoring, whatever the restore gate says. */
export const RESTORE_CAP_MS = 20_000;
/** How long "Reconnected" stands before it fades. */
export const BACK_MS = 1_500;
/** The fade's length; `TugEdgePill`'s `fading` fades over the same. */
export const FADE_MS = 400;

/** What the pill shows. */
export type ConnectionPillPhase = "hidden" | "reconnecting" | "restoring" | "back" | "stuck";

export interface ConnectionPillSnapshot {
  phase: ConnectionPillPhase;
  /** On `back`: the pill is fading out. */
  fading: boolean;
  /** Seconds to the next try; 0 while a try is in flight. */
  countdown: number;
  /** Why the wire closed, when it said. */
  reason: string | null;
  /** On `restoring`: the reconnect found a new tugcast. */
  restarted: boolean;
}

export const HIDDEN: ConnectionPillSnapshot = {
  phase: "hidden",
  fading: false,
  countdown: 0,
  reason: null,
  restarted: false,
};

type Mode = "idle" | "grace" | "reconnecting" | "stuck" | "restoring" | "back" | "fading";

/** A one-shot timer: run `fn` after `ms`; the return cancels it. */
export type Schedule = (fn: () => void, ms: number) => () => void;

const windowSchedule: Schedule = (fn, ms) => {
  const id = window.setTimeout(fn, ms);
  return () => window.clearTimeout(id);
};

/**
 * The machine, fed its inputs by hand: `wire` for each disconnect state the
 * connection reports, `gate` for the restore gate. Tests drive it with a
 * fake {@link Schedule}.
 */
export class ConnectionPillMachine {
  private mode: Mode = "idle";
  private everOpened = false;
  private countdown = 0;
  private reason: string | null = null;
  private restarted = false;
  private gateOpen = false;
  private floorPassed = false;
  private snapshot: ConnectionPillSnapshot = HIDDEN;
  private readonly cancels = new Map<string, () => void>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly schedule: Schedule = windowSchedule) {}

  getSnapshot = (): ConnectionPillSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** The connection reported `state`; `restarted` is its reconnect's reading when it opened. */
  wire(state: DisconnectState, restarted = false): void {
    if (!state.disconnected) {
      this.opened(restarted);
      return;
    }
    if (!this.everOpened) return;
    this.countdown = state.reconnecting ? 0 : state.countdown;
    this.reason = state.reason;
    switch (this.mode) {
      case "idle":
        this.mode = "grace";
        this.arm("grace", GRACE_MS, () => {
          this.mode = "reconnecting";
          this.armStuck(STUCK_MS - GRACE_MS);
          this.publish();
        });
        return;
      case "grace":
        return;
      case "reconnecting":
      case "stuck":
        this.publish();
        return;
      case "restoring":
      case "back":
      case "fading":
        this.cancelAll();
        this.mode = "reconnecting";
        this.armStuck(STUCK_MS);
        this.publish();
        return;
    }
  }

  /** The restore gate opened or closed. */
  gate(open: boolean): void {
    this.gateOpen = open;
    if (this.mode === "restoring") this.maybeSettle();
  }

  /** Try Now was pressed: a try is in flight, and the stuck clock starts again. */
  retried(): void {
    if (this.mode !== "reconnecting" && this.mode !== "stuck") return;
    this.mode = "reconnecting";
    this.countdown = 0;
    this.armStuck(STUCK_MS);
    this.publish();
  }

  /** Cancel every timer: the page is going away. */
  dispose(): void {
    this.cancelAll();
  }

  private opened(restarted: boolean): void {
    this.everOpened = true;
    switch (this.mode) {
      case "grace":
        this.cancelAll();
        this.mode = "idle";
        return;
      case "reconnecting":
      case "stuck":
        this.cancelAll();
        this.mode = "restoring";
        this.restarted = restarted;
        this.countdown = 0;
        this.floorPassed = false;
        this.arm("floor", RESTORE_FLOOR_MS, () => {
          this.floorPassed = true;
          this.maybeSettle();
        });
        this.arm("cap", RESTORE_CAP_MS, () => this.toBack());
        this.publish();
        return;
      default:
        return;
    }
  }

  private maybeSettle(): void {
    if (this.floorPassed && !this.gateOpen) this.toBack();
  }

  private toBack(): void {
    this.cancelAll();
    this.mode = "back";
    this.arm("back", BACK_MS, () => {
      this.mode = "fading";
      this.arm("fade", FADE_MS, () => {
        this.mode = "idle";
        this.publish();
      });
      this.publish();
    });
    this.publish();
  }

  private armStuck(ms: number): void {
    this.arm("stuck", Math.max(0, ms), () => {
      this.mode = "stuck";
      this.publish();
    });
  }

  private arm(key: string, ms: number, fn: () => void): void {
    this.cancels.get(key)?.();
    this.cancels.set(
      key,
      this.schedule(() => {
        this.cancels.delete(key);
        fn();
      }, ms),
    );
  }

  private cancelAll(): void {
    for (const cancel of this.cancels.values()) cancel();
    this.cancels.clear();
  }

  private publish(): void {
    const next = this.read();
    const prev = this.snapshot;
    if (
      next.phase === prev.phase &&
      next.fading === prev.fading &&
      next.countdown === prev.countdown &&
      next.reason === prev.reason &&
      next.restarted === prev.restarted
    ) {
      return;
    }
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }

  private read(): ConnectionPillSnapshot {
    switch (this.mode) {
      case "idle":
      case "grace":
        return HIDDEN;
      case "fading":
        return { ...HIDDEN, phase: "back", fading: true };
      case "back":
        return { ...HIDDEN, phase: "back" };
      case "restoring":
        return { ...HIDDEN, phase: "restoring", reason: this.reason, restarted: this.restarted };
      case "reconnecting":
      case "stuck":
        return { ...HIDDEN, phase: this.mode, countdown: this.countdown, reason: this.reason };
    }
  }
}

// ---- The page's one machine ----

/** Where Try Now goes. The overlay asks the host to reconnect every page; a plain browser reconnects its one. */
let retrySink: () => void = () => getConnection()?.forceReconnect();

/** Set where Try Now goes, for this page. */
export function setConnectionRetrySink(sink: () => void): void {
  retrySink = sink;
}

let machine: ConnectionPillMachine | null = null;
let installedFor: TugConnection | null = null;

/** The page's machine, wired to its connection and its restore gate on first read. */
function pageMachine(): ConnectionPillMachine {
  if (machine === null) machine = new ConnectionPillMachine();
  const connection = getConnection();
  // A connection without the callback (a test's stand-in) is left unread.
  if (connection !== null && installedFor === null && typeof connection.onDisconnectState === "function") {
    installedFor = connection;
    const m = machine;
    // A connection tells a new callback only that it stands disconnected, at
    // once; one that says nothing at subscribe is open, and the machine is
    // told so, or a page that subscribes after its first open would never
    // hear it and would ignore every drop after.
    let told = false;
    connection.onDisconnectState((state) => {
      told = true;
      m.wire(state, connection.serverIdentity?.lastReconnect() === "server-restart");
    });
    if (!told) m.wire({ disconnected: false, countdown: 0, reason: null, reconnecting: false });
    m.gate(restoreGateStore.getSnapshot().open);
    restoreGateStore.subscribe(() => m.gate(restoreGateStore.getSnapshot().open));
  }
  return machine;
}

/** Press Try Now. */
export function retryConnection(): void {
  pageMachine().retried();
  retrySink();
}

/** What the pill shows ([L02]). */
export function useConnectionPill(): ConnectionPillSnapshot {
  const m = pageMachine();
  return useSyncExternalStore(m.subscribe, m.getSnapshot);
}

/** Whether the pill is up — what the update pill steps aside for. */
export function useConnectionPillShown(): boolean {
  return useConnectionPill().phase !== "hidden";
}
