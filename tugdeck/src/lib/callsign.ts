/**
 * callsign — what a session's callsign draws: an emblem, and a lane number
 * while the session runs an arc.
 *
 * A session wears one of two callsigns, and which is the resolver's choice
 * alone, never stored state:
 *
 * - **Bound to an arc on a cycle:** the cycle's emblem and the arc's lane
 *   number, in the lane's hue. Every arc on one cycle shares its emblem, and
 *   the number tells them apart.
 * - **Bound to no arc, and the taker of a spike on a cycle:** the cycle's
 *   emblem and the spike's number, the same way, and still once the question
 *   is answered (`spikePlace`).
 * - **Otherwise:** the line's own emblem, with no lane. A line keeps its
 *   emblem for life; when its arc binding ends, its own emblem shows again.
 *
 * The tint, a series hue 1 to 8 or none for the ink, belongs to whichever
 * emblem is drawn: the cycle's with the cycle's emblem, the line's with the
 * line's own.
 *
 * A cycle tugcast has not yet given an emblem resolves to its lane alone, so
 * a surface draws the bare lane number in its hue. An emblem id this build
 * does not know is no emblem, never a guess at another.
 *
 * The resolver is pure, over the cycles `cycle-store` already projects; the
 * hook reads them through `useCycles` by `useSyncExternalStore` ([L02]).
 */

import { useMemo } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import type { CycleWire } from "./changeset-types";
import { type ArcLane, laneHue, workPlace } from "./arc-lane";
import { useArcForSession } from "./arc-session-index";
import { cyclesNow, useCycles } from "./cycle-store";
import { type Emblem, emblemById, emblemTint } from "./emblems";
import { identityKeyForSession, sessionLineStore } from "./session-line-store";

/** A resolved callsign: what to draw for one session. */
export interface Callsign {
  /**
   * The emblem drawn: the cycle's while the session is on one, the
   * line's own otherwise. Null when there is none to draw yet.
   */
  readonly emblem: Emblem | null;
  /** The emblem's tint, a series hue 1 to 8, from the same owner; null for the ink. */
  readonly tint: number | null;
  /** The lane of the arc or the spike the session runs on a cycle; null otherwise. */
  readonly lane: ArcLane | null;
  /** The cycle the lane is on; null with no lane. */
  readonly cycleId: string | null;
}

/** What a session's callsign is resolved from. */
export interface CallsignSubject {
  /** The name of the arc the session is bound to, if any. */
  readonly arcName?: string | null;
  /** That arc's owner key, the identity the binding holds. */
  readonly arcOwnerId?: string | null;
  /** The session's line, by which a spike it took up is found. */
  readonly line?: string | null;
  /** The line's own emblem id, as its identity carries it. */
  readonly emblem?: string | null;
  /** The tint the line's own emblem wears. */
  readonly tint?: number | null;
}

/** The emblem a cycle wears, or null when it has none yet. */
export function cycleEmblem(cycle: CycleWire): Emblem | null {
  return emblemById(cycle.emblem) ?? null;
}

/**
 * The callsign of entry `n` on a cycle wearing `emblem` in `tint`: what a
 * surface that already holds the entry draws, with no session to resolve.
 */
export function laneCallsign(
  n: number,
  emblem: string | null | undefined,
  cycleId: string | null = null,
  tint: number | null | undefined = null,
): Callsign {
  return { emblem: emblemById(emblem) ?? null, tint: emblemTint(tint), lane: { n, hue: laneHue(n) }, cycleId };
}

/** Resolve a session's callsign against the projected cycles. */
export function resolveCallsign(cycles: readonly CycleWire[], subject: CallsignSubject): Callsign {
  const arc = subject.arcName ? { name: subject.arcName, ownerId: subject.arcOwnerId } : null;
  const place = workPlace(cycles, arc, subject.line);
  if (place !== null) {
    return {
      emblem: cycleEmblem(place.cycle),
      tint: emblemTint(place.cycle.tint),
      lane: place.lane,
      cycleId: place.cycle.id,
    };
  }
  return { emblem: emblemById(subject.emblem) ?? null, tint: emblemTint(subject.tint), lane: null, cycleId: null };
}

/**
 * React hook: a session's callsign. Reference-stable while the cycles and
 * the subject's fields are unchanged.
 */
export function useCallsign(subject: CallsignSubject): Callsign {
  const cycles = useCycles();
  const { arcName, arcOwnerId, line, emblem, tint } = subject;
  return useMemo(
    () => resolveCallsign(cycles, { arcName, arcOwnerId, line, emblem, tint }),
    [cycles, arcName, arcOwnerId, line, emblem, tint],
  );
}

/** React hook: the line a session is a segment of, or its own id until the pair is known. */
export function useLineOfSession(sessionId: string | null): string | null {
  return useSyncExternalStore(sessionLineStore.subscribe, () =>
    sessionId === null ? null : identityKeyForSession(sessionId),
  );
}

/**
 * React hook: the callsign of the session `sessionId`, whose line's own
 * emblem is `emblem` in `tint`. The arc binding is read from the aggregate
 * (`useArcForSession`), so the hook moves when the session binds or unbinds.
 */
export function useSessionCallsign(
  sessionId: string | null,
  emblem: string | null | undefined,
  tint: number | null | undefined = null,
): Callsign {
  const arc = useArcForSession(sessionId);
  const line = useLineOfSession(sessionId);
  return useCallsign({
    arcName: arc?.name ?? null,
    arcOwnerId: arc?.ownerId ?? null,
    line,
    emblem: emblem ?? null,
    tint: tint ?? null,
  });
}

/**
 * A session's callsign as the aggregate holds it NOW, for a renderer that
 * cannot subscribe (the canvas bake). `arc` is the session's binding, read by
 * the caller through `arcForSessionNow`.
 */
export function callsignNow(
  sessionId: string,
  arc: { readonly name: string; readonly ownerId: string } | null,
  emblem: string | null | undefined,
  tint: number | null | undefined = null,
): Callsign {
  return resolveCallsign(cyclesNow(), {
    arcName: arc?.name ?? null,
    arcOwnerId: arc?.ownerId ?? null,
    line: identityKeyForSession(sessionId),
    emblem: emblem ?? null,
    tint: tint ?? null,
  });
}
