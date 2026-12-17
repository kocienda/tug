/**
 * os-thumbnail-store — QuickLook thumbnails, for the files that have no pixels
 * of their own and for images too large to paint whole in a small chip.
 *
 * An image attachment paints itself. A `.txt`, a `.pdf`, a `.key`, a `.zip`
 * cannot, and a generic document glyph says nothing about *which* file it is —
 * which is exactly what a preview strip exists to answer. macOS already knows
 * how to draw all of these, and QuickLook is the only way to ask: the thumbnail
 * is rendered by the owning app's extension, out of process. Nothing in the web
 * layer can reach that, so the request goes through the host bridge
 * (`thumbnailPath` in `tugapp/Sources/MainWindow.swift`).
 *
 * ## Why a store rather than an effect in the tile
 *
 * The answer arrives asynchronously and outlives the component that asked for
 * it — a strip re-renders on every keystroke that touches a link, and a tile
 * that re-requested its thumbnail each time would round-trip to a QuickLook
 * extension per keystroke. So the result is cached here, keyed by path and
 * version, and read through `useSyncExternalStore` ([L02]) like every other
 * external state.
 * A key is requested at most once per session; the entry it settles into is
 * what every later mount reads.
 *
 * ## The key carries a version
 *
 * A path alone names a file, not the picture in it: a transcript that Reads
 * `chart.png`, rewrites it, and Reads it again shows two pictures. So a caller
 * that knows which look at the file it stands for (a Read passes its tool-use
 * id) passes it as `version`, and the cache key is the path and the version
 * together ({@link osThumbnailKey}). A rewritten file asked for under a new
 * version is asked of QuickLook again and shows its new picture; one asked for
 * under the version it already has reads the settled answer. A caller with no
 * version keys on the path alone, as before.
 *
 * ## Images go through QuickLook too
 *
 * An image painted from `/api/fs/blob` into a 24 px chip loads the whole file
 * to draw a few hundred pixels, and a transcript full of chips loads every one.
 * QuickLook renders it at the size asked for, out of process, so an image chip
 * costs what a PDF chip costs. Where there is no host bridge (a browser tab),
 * the caller falls back to the blob, lazily.
 *
 * A path with no thumbnail settles to `null` and stays there. That is a real
 * answer, not a pending one — the tile falls back to its glyph and never asks
 * again.
 *
 * @module lib/os-thumbnail-store
 */

import { createSubscribable } from "./subscribable";
import { hostAvailable, onHostMessage, postToHost } from "../host/channel";
import { thumbnailPathToHost, thumbnailToPage } from "../host/declarations/services";

/**
 * Settled results, keyed by {@link osThumbnailKey}: a PNG data URL, or `null`
 * for "asked, and there is no thumbnail". A key absent from the map has not
 * been asked yet.
 */
const thumbnails = new Map<string, string | null>();

/** Keys with a request in flight, so a re-render never starts a second one. */
const inFlight = new Set<string>();

const listeners = createSubscribable();

function notify(): void {
  listeners.notify();
}

/** Subscribe to thumbnail arrivals — the `useSyncExternalStore` half. */
export function subscribeToOSThumbnails(listener: () => void): () => void {
  return listeners.subscribe(listener);
}

/**
 * The cache key for `path` at `version`: the path alone when there is no
 * version, else the path and the version joined by a NUL, which no path or
 * id contains, so two (path, version) pairs never share a key.
 */
export function osThumbnailKey(path: string, version?: string): string {
  return version === undefined || version.length === 0 ? path : `${path}\u0000${version}`;
}

/**
 * The thumbnail for `path` at `version`, or `null` when there is none *or*
 * one has not arrived yet. Snapshot-stable: the same string identity until a
 * new answer lands, so `useSyncExternalStore` does not loop.
 */
export function osThumbnailFor(path: string, version?: string): string | null {
  return thumbnails.get(osThumbnailKey(path, version)) ?? null;
}

/** True when the page is running inside Tug.app with the handler registered. */
export function hasOSThumbnailBridge(): boolean {
  return hostAvailable(thumbnailPathToHost);
}

/**
 * A QuickLook render can spin up an out-of-process extension, so it is slower
 * than a clipboard read by a wide margin. Giving up early costs a glyph where
 * a preview would have been, which is the pre-existing appearance.
 */
const THUMBNAIL_TIMEOUT_MS = 10_000;

/** Settlers by request id; a reply's `dataUrl` is null when QuickLook had nothing. */
const pending = new Map<string, (dataUrl: string | null) => void>();

let callbackInstalled = false;
let requestSeq = 0;

function installCallback(): void {
  if (callbackInstalled) return;
  callbackInstalled = true;
  onHostMessage(thumbnailToPage, ({ requestId, dataUrl }) => {
    const settle = pending.get(requestId);
    if (settle) settle(dataUrl);
  });
}

/**
 * Ask the host for `path`'s thumbnail at `version`, once.
 *
 * Returns immediately; the answer lands in the store and notifies. A repeat
 * call for a key already settled or already in flight does nothing, which is
 * what makes this safe to call from a render that runs on every keystroke. A
 * new `version` of the same path is a new key, and is asked again.
 *
 * `size` is the tile's edge in points — the host scales it by the window's
 * backing factor, so a retina tile gets retina pixels.
 */
export function requestOSThumbnail(path: string, size: number, version?: string): void {
  if (path.length === 0) return;
  const key = osThumbnailKey(path, version);
  if (thumbnails.has(key) || inFlight.has(key)) return;
  if (!hostAvailable(thumbnailPathToHost)) return;

  installCallback();
  inFlight.add(key);
  const requestId = `tug-thumb-${Date.now()}-${requestSeq++}`;
  let settled = false;
  const settle = (dataUrl: string | null): void => {
    if (settled) return;
    settled = true;
    pending.delete(requestId);
    inFlight.delete(key);
    clearTimeout(timeoutHandle);
    thumbnails.set(key, dataUrl);
    notify();
  };
  const timeoutHandle = setTimeout(() => {
    // Left OUT of the settled map on a timeout: a slow render is not the same
    // answer as "there is no thumbnail", and the next mount should try again.
    if (settled) return;
    settled = true;
    pending.delete(requestId);
    inFlight.delete(key);
  }, THUMBNAIL_TIMEOUT_MS);
  pending.set(requestId, settle);
  postToHost(thumbnailPathToHost, { requestId, path, size });
}

/**
 * Run `run` once, the first time `element` is on screen, and never again.
 *
 * A thumbnail is asked for only when its row can be seen, so a transcript of
 * a thousand rows asks QuickLook for the dozen in view, and for the rest as
 * they scroll in. The observer watches the viewport rather than a scroller,
 * so a card moved to another pane or stack keeps its observer's root, and it
 * disconnects at the first sighting: there is no state left to go stale.
 * Where the page has no `IntersectionObserver` it runs at once. Returns the
 * release, for the unmount.
 */
export function onceOnScreen(element: Element, run: () => void): () => void {
  if (typeof IntersectionObserver === "undefined") {
    run();
    return () => {};
  }
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    run();
  });
  observer.observe(element);
  return () => observer.disconnect();
}

/** Forget every answer and request: for tests, which share one module. */
export function _resetOSThumbnailsForTest(): void {
  thumbnails.clear();
  inFlight.clear();
  pending.clear();
}
