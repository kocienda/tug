/**
 * Opening the app-wide preview on a file a path names, from the annotator.
 *
 * A plain click on an image or PDF path opens the preview rather than a card
 * of its own. The annotator's registry is a plain module under `lib/`, and
 * the preview's opener (`open-app-preview.ts`) is a card-side component
 * module, so the registry asks through this seam: the opener registers
 * itself when its module loads, and the registry calls whichever is there.
 * With none registered the click falls back to opening the file as a card,
 * which is what it did before the preview existed.
 *
 * @module lib/path-preview-open
 */

import type { FileKind } from "./file-kinds";

/** What a path click asks the preview to open. */
export interface PathPreviewAsk {
  /** Absolute path of the image, PDF or video. */
  path: string;
  kind: Exclude<FileKind, "text">;
  /** The clicked path's mark, which the zoom runs from. */
  element?: Element;
  /** The card the click came from. */
  cardId?: string;
}

let opener: ((ask: PathPreviewAsk) => void) | null = null;

/**
 * Install the opener; returns its release, which puts back the opener it
 * replaced, so a stand-in installed for a while leaves the real one in place.
 */
export function registerPathPreviewOpener(open: (ask: PathPreviewAsk) => void): () => void {
  const previous = opener;
  opener = open;
  return () => {
    if (opener === open) opener = previous;
  };
}

/** Open the preview on `ask`'s file. Returns `false` when no opener is installed. */
export function openPathPreviewFor(ask: PathPreviewAsk): boolean {
  if (opener === null) return false;
  opener(ask);
  return true;
}
