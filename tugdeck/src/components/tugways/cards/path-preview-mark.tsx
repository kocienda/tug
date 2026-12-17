/**
 * path-preview-mark — the thumbnail for a row whose path is not itself a mark.
 *
 * Most rows that name an image or a PDF are already the file's annotated
 * mark (a Glob row, a chart report's file row, a file atom), and their
 * thumbnail is a `PathPreviewChip` set inside that mark, so a press on it is
 * a press on the path. Two rows are not: a search result's file header, whose
 * press folds the file's matches, and a commit receipt's file row, which
 * names the file relative to the repository and has never opened anything.
 * For those this module draws the chip inside a mark of its own, so the
 * thumbnail opens the preview through the same click path every other path
 * takes, and the rest of the row keeps what it did.
 *
 * A commit names its files relative to the repository, so the path is
 * confirmed through the transcript's annotator before the thumbnail is
 * drawn: the same resolver that decides whether prose names a real file,
 * read through the annotation scope, and re-read as its verdicts arrive.
 * Outside a transcript there is no resolver, and a relative path draws
 * nothing rather than a guess.
 *
 * **Laws:** [L02] the verdicts enter through `useSyncExternalStore`;
 * [L19] `data-slot="path-preview-mark"` on the mark.
 *
 * @module components/tugways/cards/path-preview-mark
 */

import React from "react";

import { ANNOTATION_CLASS } from "@/lib/annotator/types";
import { useAnnotationScope } from "@/components/tugways/annotation-scope";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import { PathPreviewChip, previewKindOf, type PreviewKind } from "./file-preview-sheet";
import { pathPreviewKey } from "./open-app-preview";
import { textPaths } from "./transcript-previews";

const NO_SUBSCRIPTION = (): (() => void) => () => {};

/**
 * The image or PDF a row's path names, as an absolute path: the path itself
 * when it is absolute, else the file the transcript's annotator confirms it
 * names. `null` while unconfirmed, or when the file is neither.
 */
export function useConfirmedPreviewPath(path: string): [string, PreviewKind] | null {
  const annotation = useAnnotationScope();
  const subscribe = React.useCallback(
    (listener: () => void) =>
      annotation?.subscribe?.(() => listener()) ?? NO_SUBSCRIPTION(),
    [annotation],
  );
  // A string snapshot, so an unchanged answer is the same snapshot.
  const answer = useSyncExternalStore(
    annotation?.subscribe !== undefined ? subscribe : NO_SUBSCRIPTION,
    () => {
      if (path.startsWith("/")) return previewKindOf(path) === null ? "" : path;
      if (annotation === null) return "";
      return textPaths(path, annotation.resolvePath)[0]?.[0] ?? "";
    },
  );
  if (answer === "") return null;
  const kind = previewKindOf(answer);
  return kind === null ? null : [answer, kind];
}

export interface PathPreviewMarkProps {
  /** The absolute path of an image or a PDF. */
  path: string;
  kind: PreviewKind;
}

/**
 * The file's thumbnail inside a file-path mark of its own: a press opens the
 * preview, as a press on any image or PDF path does.
 */
export function PathPreviewMark({ path, kind }: PathPreviewMarkProps): React.ReactElement {
  return (
    <span
      className={`path-preview-mark ${ANNOTATION_CLASS}`}
      data-slot="path-preview-mark"
      data-tug-annotation="file-path"
      data-path={path}
      data-tug-focus="refuse"
      data-no-activate=""
    >
      <PathPreviewChip path={path} kind={kind} previewKey={pathPreviewKey(path)} />
    </span>
  );
}

/** Whether a press landed on a preview mark, which owns it. */
export function pressIsOnPreviewMark(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-slot="path-preview-mark"]') !== null;
}
