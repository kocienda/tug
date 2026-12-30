/**
 * landed-arc-index — the newest arc a session has landed, for its row on the
 * Workspaces card.
 *
 * When an arc joins, its session is released and `arc-session-index` stops
 * answering for it, which is right: nothing is running there. The session's
 * title drops the arc with it. The row's standing line still names the arc,
 * marked as landed, and the card's filter finds it, so the user can find who
 * did the work. That is this module's one answer.
 *
 * It is kept apart from `arc-session-index` on purpose. Everything that asks
 * what a session is bound to reads that one: the CYCLE:ARC cell, the join
 * controls, the callsign, the rule of one card to an arc. None of them may
 * ever meet a landed arc, so no landed arc is ever put there.
 *
 * A live arc takes the line. {@link landedArcForSession} answers null while
 * the session is on one, so no caller has to remember to ask first.
 *
 * The server names only public lines (`landed_arcs`), so a private session is
 * never here.
 *
 * Laws: [L02] read through `useSyncExternalStore`; [D138] composed on the
 *       server, projected here.
 *
 * @module lib/landed-arc-index
 */

import { useMemo } from "react";

import { arcForSession } from "./arc-session-index";
import { cardSessionBindingStore } from "./card-session-binding-store";
import { useChangesetAll } from "./changeset-all-store";
import type { WorkspacesChangesetSnapshot } from "./changeset-types";
import { useSyncExternalStore } from "./gesture-scope";
import { sessionLineStore } from "./session-line-store";

/** An arc a session landed. */
export interface LandedArcFact {
  readonly name: string;
  readonly landedAt: string;
}

/** The newest landed arc of each line, filed under the line and the segment the wire names. */
export function buildLandedArcIndex(snapshot: WorkspacesChangesetSnapshot): ReadonlyMap<string, LandedArcFact> {
  const index = new Map<string, LandedArcFact>();
  for (const project of snapshot.projects) {
    for (const arc of project.landed_arcs ?? []) {
      // A line can land arcs in two projects, each naming its own newest.
      const held = index.get(arc.line_id);
      if (held !== undefined && held.landedAt >= arc.landed_at) continue;
      const fact: LandedArcFact = { name: arc.name, landedAt: arc.landed_at };
      index.set(arc.line_id, fact);
      index.set(arc.session_id, fact);
    }
  }
  return index;
}

const _cache = new WeakMap<WorkspacesChangesetSnapshot, ReadonlyMap<string, LandedArcFact>>();

function landedArcIndex(snapshot: WorkspacesChangesetSnapshot): ReadonlyMap<string, LandedArcFact> {
  let index = _cache.get(snapshot);
  if (index === undefined) {
    index = buildLandedArcIndex(snapshot);
    _cache.set(snapshot, index);
  }
  return index;
}

/**
 * The arc `sessionId`'s row names as landed: the newest its line landed, or
 * null when it landed none, or is on a live arc now.
 */
export function landedArcForSession(
  snapshot: WorkspacesChangesetSnapshot,
  sessionId: string | null,
): LandedArcFact | null {
  if (sessionId === null || sessionId === "") return null;
  const index = landedArcIndex(snapshot);
  if (index.size === 0) return null;
  // The line first: a segment is filed by what the wire last named it for.
  const line = sessionLineStore.lineOf(sessionId);
  const landed = (line !== null ? index.get(line) : undefined) ?? index.get(sessionId) ?? null;
  return landed !== null && arcForSession(snapshot, sessionId) === null ? landed : null;
}

/** React hook: {@link landedArcForSession} on the account-global aggregate ([L02]). */
export function useLandedArcForSession(sessionId: string | null): LandedArcFact | null {
  const data = useChangesetAll();
  // Change tokens, as `useArcForSession` takes them: a seat or a line that
  // arrives after the aggregate moves the answer.
  const seats = useSyncExternalStore(cardSessionBindingStore.subscribe, cardSessionBindingStore.getSnapshot);
  const lines = useSyncExternalStore(sessionLineStore.subscribe, sessionLineStore.getVersion);
  return useMemo(
    () => landedArcForSession(data, sessionId),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `seats` and `lines` are the invalidation keys named above
    [data, sessionId, seats, lines],
  );
}
