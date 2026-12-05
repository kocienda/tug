/**
 * A session's dark calls — the long Bash calls that ran with no report —
 * read from tugcast's gaps record for the Session card's JOBS placard, so
 * the adoption loop `tugtool report gaps` drives is visible to the user and
 * not only to a model that remembers to ask.
 *
 * The record is tugcast's (`GET /api/report-gaps?session=<id>`), and a read
 * is taken each time the placard opens: the list changes at the end of a
 * long call, never while one is being looked at. A failed read keeps what
 * was shown. Reads enter React through `useSyncExternalStore` [L02].
 *
 * The placard's Clear hides the calls it showed, as it clears finished jobs:
 * a per-session mark at the newest call cleared, so a later read keeps only
 * calls that ended after it. The mark is saved in the record
 * (`POST /api/report-gaps/clear`), so the list stays cleared across a
 * restart, and nothing is deleted: every gap row stays for `tugtool report
 * gaps`. The mark is also held here, so a read already in flight when Clear
 * is pressed cannot bring the calls back.
 */

import { useEffect } from "react";

import { useSyncExternalStore } from "@/lib/gesture-scope";

/** One dark call, as the record holds it. */
export interface SessionGap {
  head: string;
  wallMs: number;
  endedAtMs: number;
}

const EMPTY: readonly SessionGap[] = Object.freeze([]);
const gapsBySession = new Map<string, readonly SessionGap[]>();
/** Per session, the `endedAtMs` of the newest call Clear hid. */
const clearedThroughBySession = new Map<string, number>();
const listeners = new Set<() => void>();

/** The record's answer, narrowed: a row with a field of the wrong type is dropped. */
export function narrowSessionGaps(body: unknown): SessionGap[] {
  if (typeof body !== "object" || body === null) return [];
  const raw = (body as { gaps?: unknown }).gaps;
  if (!Array.isArray(raw)) return [];
  const out: SessionGap[] = [];
  for (const r of raw) {
    if (typeof r !== "object" || r === null) continue;
    const row = r as Record<string, unknown>;
    if (
      typeof row.head === "string" &&
      row.head.length > 0 &&
      typeof row.wallMs === "number" &&
      typeof row.endedAtMs === "number"
    ) {
      out.push({ head: row.head, wallMs: row.wallMs, endedAtMs: row.endedAtMs });
    }
  }
  return out;
}

/** The calls that ended after `clearedThroughMs`; all of them when nothing was cleared. */
export function gapsAfterClear(
  gaps: readonly SessionGap[],
  clearedThroughMs: number | undefined,
): readonly SessionGap[] {
  if (clearedThroughMs === undefined) return gaps;
  return gaps.filter((g) => g.endedAtMs > clearedThroughMs);
}

function notify(): void {
  for (const cb of [...listeners]) cb();
}

/**
 * Hide every dark call `tugSessionId` shows now, and save that the clear was
 * asked for; later calls still appear. A failed save keeps the clear for this
 * run of the app.
 */
export function clearSessionGaps(tugSessionId: string): void {
  const shown = gapsBySession.get(tugSessionId) ?? EMPTY;
  if (shown.length === 0) return;
  const newest = Math.max(...shown.map((g) => g.endedAtMs));
  const prior = clearedThroughBySession.get(tugSessionId) ?? newest;
  const through = Math.max(newest, prior);
  clearedThroughBySession.set(tugSessionId, through);
  gapsBySession.set(tugSessionId, EMPTY);
  notify();
  void fetch(
    `/api/report-gaps/clear?session=${encodeURIComponent(tugSessionId)}&through=${through}`,
    { method: "POST" },
  ).catch(() => undefined);
}

/** Read `tugSessionId`'s dark calls from the record and publish them. */
export async function refreshSessionGaps(tugSessionId: string): Promise<void> {
  if (tugSessionId.length === 0) return;
  try {
    const response = await fetch(
      `/api/report-gaps?session=${encodeURIComponent(tugSessionId)}`,
    );
    if (!response.ok) return;
    gapsBySession.set(
      tugSessionId,
      gapsAfterClear(
        narrowSessionGaps(await response.json()),
        clearedThroughBySession.get(tugSessionId),
      ),
    );
  } catch {
    return;
  }
  notify();
}

/**
 * `tugSessionId`'s dark calls, newest first, read afresh whenever `open`
 * turns true — the placard opening.
 */
export function useSessionGaps(
  tugSessionId: string,
  open: boolean,
): readonly SessionGap[] {
  useEffect(() => {
    if (open) void refreshSessionGaps(tugSessionId);
  }, [tugSessionId, open]);
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => gapsBySession.get(tugSessionId) ?? EMPTY,
    () => EMPTY,
  );
}
