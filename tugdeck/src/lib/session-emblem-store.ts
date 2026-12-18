/**
 * session-emblem-store.ts — each line's own emblem, by line id.
 *
 * A line of work is given an emblem when it is born, and keeps it for its
 * life, as it keeps its callsign. The emblem lives in tugcast's ledger and
 * rides the same rows the callsign does: `list_sessions_ok` rows,
 * `session_updated` pushes, card-binding rows and `session_line_rebound`. This
 * store indexes `lineId → emblem id` so an identity surface can subscribe by
 * id ([L02]), the way `session-tag-store.ts` does for the callsign.
 *
 * The id is one of `@/lib/emblems`; a reader turns it into a picture and a
 * name with `emblemById`. The store holds only the line's **own** emblem: the
 * cycle emblem a session wears while it runs an arc is the resolver's choice,
 * never stored here.
 *
 * @module lib/session-emblem-store
 */

import { Subscribable } from "./subscribable";

class SessionEmblemStore extends Subscribable {
  private emblems = new Map<string, string>();
  private version = 0;

  /** A token that bumps on every change, for a consumer reading many lines. */
  getVersion = (): number => this.version;

  /** The emblem id for `lineId`, or `null` when none is known. */
  getEmblem = (lineId: string): string | null => this.emblems.get(lineId) ?? null;

  /**
   * Populate from a row. An emblem never legitimately becomes blank once
   * given, so a `null` or blank value (a row read before the emblem landed,
   * or an older tugcast that omits it) is a no-op rather than a clear. A
   * different real value overwrites. No notify when unchanged.
   */
  seedEmblem(lineId: string, emblem: string | null | undefined): void {
    const trimmed = emblem?.trim() ?? "";
    if (trimmed.length === 0) return;
    if (this.emblems.get(lineId) === trimmed) return;
    this.emblems.set(lineId, trimmed);
    this.version += 1;
    this.notify();
  }
}

/** Module-scope singleton, as the other per-line identity stores are. */
export const sessionEmblemStore = new SessionEmblemStore();
