/**
 * `atom-bytes-store` — per-session-card side-table of base64 bytes for
 * inline image atoms (drop / paste).
 *
 * ## What lives here, and why a separate store
 *
 * The substrate's `AtomSegment` carries display data only — `kind`,
 * `type`, `label`, `value`, and (post-Step 2) an optional `id`. It
 * does *not* carry the underlying image bytes. Storing 5 MB of base64
 * on `AtomSegment.value` would balloon every state-preservation
 * snapshot, every CASE-A interrupt restore, every undo history entry.
 *
 * This module is the side-table. Keyed by atom id (a UUID minted at
 * drop / paste time), it holds the post-downsample base64 bytes + the
 * effective media type. Atoms remain lightweight; the bytes-store is
 * the single source of truth for image-attachment payload bytes
 * between insert and turn-commit, and between turn-commit and
 * card-unmount (the JSON-serializable snapshot rides
 * `useCardStatePreservation`).
 *
 * ## Lifetimes
 *
 * One instance per `CodeSessionStore` (per-session-card scope). The
 * store is created in the `CodeSessionStore` constructor and disposed
 * when the store is disposed. Entries live from `put()` until
 * `delete()` or store disposal; state preservation (`snapshot()` →
 * `restore()`) round-trips the map across HMR / pane restore / cold
 * boot.
 *
 * Why per-card and not per-session: a single Tug session can host
 * multiple cards (the session card surface is the primary one but
 * future cards may attach the same session). Each card has its own
 * editor and drop / paste affordances, so each card's bytes are
 * scoped to its own store. This keeps cross-card paste of identities
 * a clean separate question (currently out of scope per the
 * non-goals).
 *
 * ## Why a class, not a Map directly
 *
 * Three reasons. First, [Spec S02] mandates a contract (`put`, `get`,
 * `delete`, `snapshot`, `restore`); the class gives us a stable
 * shape for that contract. Second, `restore` is not just `Object.assign`
 * — we want to be explicit about merge semantics (additive on existing
 * keys, see below). Third, the consumer surface (drop extension,
 * paste handler, reducer commit path, state preservation) is wider
 * than just "stick a Map somewhere"; a named factory clarifies the
 * intent at the call site.
 *
 * ## Pure-logic, no DOM
 *
 * This file has no DOM, no React, no canvas, no async. It is data
 * plumbing. Tested as a pure module in `__tests__/atom-bytes-store.test.ts`.
 *
 * Laws:
 *  - [L02] external state — this store IS external state from React's
 *    perspective. Consumers do not subscribe to it through
 *    `useSyncExternalStore` because no rendering depends on its
 *    contents (the substrate's atom array drives rendering;
 *    bytes-store reads happen at submit / commit time only, off the
 *    render path).
 *  - [L19] file structure / docstring discipline.
 *  - [L23] state preservation — the `snapshot` / `restore` methods
 *    are the bytes-store's contribution to the [A9] protocol so user
 *    state survives cold boot / pane restore / HMR.
 *
 * References:
 *  - [Spec S02] AtomBytesStore interface — `arc/dev-atoms.md#s02-atom-bytes-store`
 *  - [D03] per-card bytes-store keyed by UUID — `arc/dev-atoms.md#d03-atom-bytes-store`
 *  - [D04] no raw bytes on the React snapshot — `arc/dev-atoms.md#d04-no-bytes-on-snapshot`
 *  - [Table T02] persistence tiers — `arc/dev-atoms.md#t02-persistence-tiers`
 */

import { createSubscribable } from "./subscribable";
import type { AtomBytesEntry, AtomBytesStore } from "./atom-bytes";

export type { AtomBytesEntry, AtomBytesStore } from "./atom-bytes";

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Construct a fresh, empty `AtomBytesStore`. The returned object is
 * the only handle the caller needs — there is no shared global state.
 *
 * Implementation note: the backing is a plain `Map<string, AtomBytesEntry>`.
 * Identity-equality on the entries is not required; consumers compare
 * by id only. Snapshot output cloning is shallow — `AtomBytesEntry`
 * fields are primitives, so a structured clone is unnecessary.
 *
 * @example
 * ```ts
 * const store = createAtomBytesStore();
 * store.put("abc-123", { content: "iVBORw0KGgo…", mediaType: "image/png" });
 * store.get("abc-123"); // → { content, mediaType }
 * const snap = store.snapshot();
 * // JSON.stringify(snap) round-trips through state preservation;
 * // store2.restore(snap) on the receiving side re-populates.
 * ```
 */
export function createAtomBytesStore(): AtomBytesStore {
  const map = new Map<string, AtomBytesEntry>();
  const listeners = createSubscribable();

  /**
   * Fire every registered listener. Errors in one listener don't
   * block siblings — wrapped in try/catch so a buggy subscriber
   * can't corrupt the store's notification cycle. We log via
   * `console.error` rather than re-throwing so the producer (the
   * code that called `put` / `delete` / etc.) sees its operation
   * succeed; subscriber bugs surface in the dev console.
   */
  function notify(): void {
    listeners.notifyCatching((err) => {
      console.error("[atom-bytes-store] subscriber threw:", err);
    });
  }

  return {
    put(id, entry) {
      map.set(id, entry);
      notify();
    },
    get(id) {
      const entry = map.get(id);
      return entry === undefined ? null : entry;
    },
    delete(id) {
      const had = map.delete(id);
      if (had) notify();
    },
    size() {
      return map.size;
    },
    snapshot() {
      const out: Record<string, AtomBytesEntry> = {};
      for (const [id, entry] of map) {
        const e: AtomBytesEntry = {
          content: entry.content,
          mediaType: entry.mediaType,
        };
        if (entry.thumbnailDataUrl !== undefined) {
          e.thumbnailDataUrl = entry.thumbnailDataUrl;
        }
        if (entry.path !== undefined) {
          e.path = entry.path;
        }
        if (entry.name !== undefined) {
          e.name = entry.name;
        }
        out[id] = e;
      }
      return out;
    },
    restore(snap) {
      let added = 0;
      for (const [id, entry] of Object.entries(snap)) {
        // Defensive: filter to entries that look like AtomBytesEntry.
        // A malformed snapshot (corrupt persistence, schema drift)
        // skips bad keys rather than crashing the restore. The
        // good-key entries still land.
        if (
          entry === null ||
          typeof entry !== "object" ||
          typeof (entry as AtomBytesEntry).content !== "string" ||
          typeof (entry as AtomBytesEntry).mediaType !== "string"
        ) {
          continue;
        }
        const e = entry as AtomBytesEntry;
        const next: AtomBytesEntry = { content: e.content, mediaType: e.mediaType };
        if (typeof e.thumbnailDataUrl === "string") {
          next.thumbnailDataUrl = e.thumbnailDataUrl;
        }
        // The durable reference. A restored entry whose `content` is the
        // empty string is the normal shape here — the bytes were left on
        // disk rather than persisted, and this path is how they come back.
        if (typeof e.path === "string") {
          next.path = e.path;
        }
        if (typeof e.name === "string") {
          next.name = e.name;
        }
        map.set(id, next);
        added += 1;
      }
      // Single notification per restore call, fired only when the
      // snapshot actually contributed entries. Subscribers re-query
      // whatever ids they care about.
      if (added > 0) notify();
    },
    clear() {
      const wasEmpty = map.size === 0;
      map.clear();
      if (!wasEmpty) notify();
    },
    subscribe(listener) {
      return listeners.subscribe(listener);
    },
  };
}
