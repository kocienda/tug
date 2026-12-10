/**
 * dropped-file-paths.ts — where on disk each file in a drop lives.
 *
 * A `File` carries a name and no path, and WebKit hides a Finder drag's
 * locations from the page: `text/uri-list` reads empty when the drag holds
 * files. So the host reads the drag's file URLs off its pasteboard as the
 * drag enters a page and hands them over as `onDragFiles` (emit site:
 * `ClickThroughWebView.routeDrag`). The latest list is kept here.
 *
 * A drop surface calls {@link droppedFiles} instead of reading
 * `dataTransfer.files` itself: it returns the same files, each tagged with its
 * absolute path when the host (or, in a browser that exposes it,
 * `text/uri-list`) named one. The tag rides the `File` object through every
 * route a drop takes — over the editor, over the composer chrome, over the
 * card, parked in the store — and {@link droppedFilePath} reads it back where
 * the file finally lands. A pasted or synthesized file carries no tag.
 *
 * The host also judges each path — whether Tug can open it in a card — and
 * {@link hostDraggedFiles} answers with the paths and those verdicts. A
 * surface that opens what is dropped on it reads that during the drag, when
 * `dataTransfer.files` is still empty and the bytes are out of reach.
 *
 * @module lib/dropped-file-paths
 */

import { installHostChannel, onHostMessage } from "@/host/channel";
import { dragFilesToPage } from "@/host/declarations/services";

/** The paths the host reported for the drag in progress, in its order. */
let hostPaths: readonly string[] = [];

/** The host's verdict on each of {@link hostPaths}, in the same order. */
let hostOpenable: readonly boolean[] = [];

let installed = false;

/** Take `__tugBridge.onDragFiles({paths, openable})` in this page, once. */
export function installDroppedFilePathsBridge(): void {
  installHostChannel();
  if (installed) return;
  installed = true;
  onHostMessage(dragFilesToPage, ({ paths, openable }) => {
    hostPaths = paths;
    hostOpenable = openable;
  });
}

/** One file of the drag in progress, as the host named and judged it. */
export interface HostDraggedFile {
  /** Its absolute path. */
  readonly path: string;
  /** Whether Tug can open it in a card. */
  readonly openable: boolean;
}

/**
 * The files the host named for the drag in progress, in its order, each with
 * the host's verdict. Empty when the host named none — a drag with no files,
 * or a page outside the host. A path the host sent no verdict for reads as
 * not openable, so a short list can only refuse, never admit.
 */
export function hostDraggedFiles(): readonly HostDraggedFile[] {
  return hostPaths.map((path, i) => ({ path, openable: hostOpenable[i] === true }));
}

/** Path of each file a drop carried, keyed by the `File` object itself. */
const pathOf = new WeakMap<File, string>();

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Basename → absolute path, from the drag's `text/uri-list`, when exposed. */
function uriListPaths(dataTransfer: DataTransfer): Map<string, string> {
  const out = new Map<string, string>();
  let list = "";
  try {
    list = dataTransfer.getData("text/uri-list");
  } catch {
    return out;
  }
  for (const line of list.split(/\r?\n/)) {
    const url = line.trim();
    if (!url.startsWith("file://")) continue;
    let path: string;
    try {
      path = decodeURIComponent(new URL(url).pathname);
    } catch {
      continue;
    }
    const name = basename(path);
    if (name.length > 0) out.set(name, path);
  }
  return out;
}

/**
 * The files a drop carries, each tagged with its absolute path where one is
 * known. Matched by basename, so the host's list and the page's files need
 * not agree on order, and a stale list from an earlier drag names nothing
 * here unless a file of the same name is dropped.
 */
export function droppedFiles(dataTransfer: DataTransfer | null): File[] {
  if (dataTransfer === null) return [];
  const files = Array.from(dataTransfer.files);
  if (files.length === 0) return files;
  const byName = uriListPaths(dataTransfer);
  for (const path of hostPaths) {
    const name = basename(path);
    if (name.length > 0) byName.set(name, path);
  }
  for (const file of files) {
    const path = byName.get(file.name);
    if (path !== undefined) pathOf.set(file, path);
  }
  return files;
}

/** The absolute path {@link droppedFiles} found for `file`, if any. */
export function droppedFilePath(file: File): string | undefined {
  return pathOf.get(file);
}
