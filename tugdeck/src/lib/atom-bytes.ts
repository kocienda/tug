/**
 * The atom bytes contract: what one entry holds, and what a store of them
 * answers. Types only, alone in a leaf module.
 *
 * `atom-bytes-store.ts` builds the store; the editor kit names this contract
 * for the store a host hands it, and the clipboard's wire format names the
 * entry, so neither reaches the store module to say what it holds.
 *
 * Laws:
 *  - [L19] file structure / docstring discipline.
 *
 * @module lib/atom-bytes
 */

/**
 * One entry in the bytes-store. `content` is base64 of the
 * downsampled bytes; `mediaType` is the effective output MIME after
 * the downsample pipeline (may differ from the source — e.g., PNG
 * sources that hit the JPEG quality ladder come back as `image/jpeg`).
 *
 * Plain values only — no Blobs, no ArrayBuffers, no functions — so
 * the snapshot is JSON-serializable.
 */
export interface AtomBytesEntry {
  /** Base64-encoded image bytes (no `data:` prefix). */
  content: string;
  /**
   * RFC 6838 media type — `image/png`, `image/jpeg`, `image/gif`,
   * `image/webp`, `image/heic`, `image/heif`, `image/avif`. The set
   * the downsample pipeline produces; not enforced here (the store
   * trusts its producers).
   */
  mediaType: string;
  /**
   * Inline thumbnail data URL — `data:image/<mime>;base64,<bytes>` —
   * baked at `THUMBNAIL_MAX_EDGE_PX` max edge by the downsample
   * pipeline (drop / paste) or by the synthesizer's thumbnail-bake on
   * the replay path.
   *
   * Optional because:
   *  - the drop / paste pipeline lands a `DownsampleResult` synchronously
   *    with the thumbnail in hand; the synthesizer's replay path bakes
   *    asynchronously and fills this in when the worker returns;
   *  - the bake can fail silently on the replay path (corrupt bytes,
   *    exotic format that round-tripped through JSONL but the canvas
   *    can't redecode) — the thumbnail strip can render a fallback tile.
   *
   * The synthesizer treats an entry that already carries a thumbnail
   * as fully populated and does not re-bake — this preserves the
   * drop-time bake across the submit boundary.
   */
  thumbnailDataUrl?: string;
  /**
   * Absolute path of the **original** dropped file, as tugcast rested it.
   *
   * This is the durable half of the entry. `content` is the downsampled copy
   * and is far too large to persist; the path is tens of bytes, so a card
   * state that would have thrown its attachments away can carry a reference
   * to them instead and read the bytes back on restore.
   *
   * Optional because it arrives late and may never arrive: the upload runs in
   * the background after the chip is already on screen, and a refused media
   * type or an unreachable server simply leaves it absent. An entry with no
   * path behaves exactly as every entry did before there were paths.
   *
   * Note that the path names the original, while `mediaType` describes
   * `content` — the downsample output. They can disagree (a PNG that hit the
   * JPEG ladder), which is why the upload sends the `File`'s own type.
   */
  path?: string;
  /**
   * The name the file had when it was dropped.
   *
   * `path` names a file tugcast rested under a UUID, because a draft
   * attachment lives in a flat per-instance folder where two `photo.png`
   * would collide. The name the user knows it by is thrown away at that
   * point unless it is kept here — and it is what a destination writing this
   * attachment into a document's `assets/` should name the file and label the
   * link. Without it, copying a chip out of the prompt entry and pasting it
   * into a Text card leaves a UUID sitting in the user's own directory.
   *
   * Absent for a pasted screenshot, which genuinely has no name; the
   * destination mints one where the write happens.
   */
  name?: string;
}

/**
 * The store contract. See module docstring for lifetime + scoping.
 */
export interface AtomBytesStore {
  /**
   * Stash bytes for an atom or attachment, keyed by id. Idempotent —
   * a second `put` with the same id replaces the previous entry.
   * Producers (drop / paste, reducer commit path) call this with the
   * UUID that lives on the corresponding `AtomSegment.id` /
   * `AttachmentRecord.id`.
   */
  put(id: string, entry: AtomBytesEntry): void;

  /**
   * Look up bytes by id. Returns `null` if the id is unknown — which
   * is the explicit signal `buildWirePayload` uses to skip an image
   * atom whose bytes have been evicted (e.g., the user dropped an
   * image, then deleted the chip from the prompt before submit).
   */
  get(id: string): AtomBytesEntry | null;

  /**
   * Remove bytes by id. Idempotent on unknown ids — deleting a
   * never-stored id is a no-op rather than a throw, so consumers don't
   * have to track which ids they previously put.
   *
   * Currently called when an atom is removed from the editor before
   * submit (the bytes would otherwise leak across the card's
   * lifetime). The reducer commit path does NOT delete on commit —
   * the bytes still need to survive until the user navigates away
   * (click-to-enlarge from the transcript may want them).
   */
  delete(id: string): void;

  /**
   * Number of entries currently in the store. Exposed for diagnostics
   * (heap profile, [Q01] resolution) and for the rare consumer that
   * wants a cheap is-empty check without iterating `snapshot()`.
   */
  size(): number;

  /**
   * JSON-serializable snapshot for state preservation. Returns a
   * fresh plain object — callers can stash it on a `CardStateBag`
   * slot, send it through `JSON.stringify`, and round-trip it back
   * via `restore` after a cold boot.
   *
   * Producing a fresh object each call (rather than the store's
   * internal map) keeps the snapshot decoupled from later mutations.
   */
  snapshot(): Record<string, AtomBytesEntry>;

  /**
   * Restore from a snapshot. Additive on existing keys: entries
   * already in the store are kept; entries in the snapshot are added
   * or replace overlapping ids. Useful when a `useCardStatePreservation`
   * cycle delivers a snapshot for the in-flight prompt-entry atoms
   * while the live store has already accumulated unrelated entries
   * from drops that happened after the snapshot was taken (rare in
   * practice, but the semantics are unambiguous).
   *
   * Pass an empty object `{}` to no-op the call.
   */
  restore(snap: Record<string, AtomBytesEntry>): void;

  /**
   * Drop all entries. Used at card unmount / store disposal to
   * release any retained bytes. Idempotent.
   */
  clear(): void;

  /**
   * Subscribe to store mutations. The listener fires once per call
   * to `put`, `delete`, `restore`, or `clear` — coalesced (no
   * per-key info passed); subscribers re-query whatever ids they
   * care about.
   *
   * Returns an unsubscribe function. Idempotent — calling
   * unsubscribe twice is a no-op.
   *
   * Used by the drop / paste pipeline's pending-atom sync: an atom
   * inserted synchronously with an `id` but no bytes-store entry
   * renders in a "pending" appearance; when the matching byte
   * payload eventually lands via `put`, subscribers fire and the
   * pending-sync `ViewPlugin` mutates `data-pending` off the
   * widget's DOM element ([L06] — appearance via DOM, no widget
   * rebuild).
   */
  subscribe(listener: () => void): () => void;
}

