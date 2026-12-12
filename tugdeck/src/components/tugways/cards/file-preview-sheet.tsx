/**
 * file-preview-sheet.tsx — the header thumbnail of a viewable file (an image
 * or a PDF), and the rule for which files have one.
 *
 * A transcript names files the model looked at: a Read of
 * `skull-schematic.png` is a header row and nothing else, so the reader
 * cannot see what the model saw. For the kinds the deck can display
 * (`classifyFileKind` in `lib/file-kinds.ts`), the header's file glyph gains
 * a small **thumbnail** ({@link FilePreviewThumbnail}). What a click on it
 * opens is its caller's: the Read header opens the deck's one preview
 * lightbox (`preview-lightbox.tsx`).
 *
 * Pixels come from the path, never from bytes held in JS: an image paints
 * from `/api/fs/blob`, and a PDF's thumbnail is its QuickLook rendering
 * through the host bridge (`os-thumbnail-store`). So a transcript replayed
 * long after the Read still shows the file, as long as it is still on disk;
 * a file that is gone paints the glyph instead.
 *
 * Laws:
 *  - [L02] the QuickLook thumbnail store enters React through
 *    `useSyncExternalStore`.
 *  - [L06] a thumbnail whose image fails to load is marked by a DOM
 *    attribute (`data-status="error"`) the stylesheet reads, not by state.
 *  - [L19] file pair, exported props interfaces, `data-slot` on each root.
 *  - [L20] owns the `--tugx-file-preview-*` slot family.
 *
 * @module components/tugways/cards/file-preview-sheet
 */

import "./file-preview-sheet.css";

import React from "react";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { FileText } from "lucide-react";

import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";

import {
  blobUrl,
  classifyFileKind,
  retryImageLoadOnce,
  type FileKind,
} from "@/lib/file-kinds";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import {
  osThumbnailFor,
  requestOSThumbnail,
  subscribeToOSThumbnails,
} from "@/lib/os-thumbnail-store";

/** The viewable kinds a preview exists for. */
export type PreviewKind = Exclude<FileKind, "text">;

/**
 * The preview kind for `path`, or `null` when the deck cannot display it
 * (and so the header keeps its plain glyph).
 */
export function previewKindOf(path: string | undefined): PreviewKind | null {
  if (path === undefined || path.length === 0) return null;
  const kind = classifyFileKind(path);
  return kind === "text" ? null : kind;
}

/** The file name at the end of `path`. */
export function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * Edge, in device pixels, a PDF's QuickLook thumbnail is asked for: the
 * thumbnail's CSS edge at 2× plus headroom, so it is never upscaled.
 */
const QUICKLOOK_EDGE_PX = 96;

// ---------------------------------------------------------------------------
// The header thumbnail
// ---------------------------------------------------------------------------

export interface FilePreviewThumbnailProps {
  /** Absolute path of the file; its kind decides where the pixels come from. */
  path: string;
  kind: PreviewKind;
  /**
   * Whether the file can be fetched yet. A Read's header mounts as soon as
   * its input streams in, which can be before the command that writes the
   * file has run (the two often come in one assistant message); a fetch then
   * fails, and the failure would stick. Until `ready`, the thumbnail paints
   * the glyph and fetches nothing. Defaults to `true`.
   */
  ready?: boolean;
  /**
   * What makes this look at the file its own: the image's URL carries it, so
   * two Reads of one path, before and after the file changed, each show what
   * was there when they ran. The Read passes its tool-use id.
   */
  version?: string;
  /** Activation — opens the caller's preview. */
  onActivate: () => void;
}

/**
 * A small picture of the file, for a block header. An image paints itself; a
 * PDF paints its QuickLook thumbnail. With no picture to show — no host
 * bridge, a file since deleted — it paints the file glyph.
 *
 * Not a Tab stop: the transcript's tool headers are read, not walked, and a
 * new always-live stop in every Read row would reorder each card's focus
 * cycle. The pointer opens it, as it opens the header's file ref.
 */
export function FilePreviewThumbnail({
  path,
  kind,
  ready = true,
  version,
  onActivate,
}: FilePreviewThumbnailProps): React.ReactElement {
  React.useEffect(() => {
    if (ready && kind === "pdf") requestOSThumbnail(path, QUICKLOOK_EDGE_PX);
  }, [ready, kind, path]);
  const quickLook = useSyncExternalStore(
    subscribeToOSThumbnails,
    () => osThumbnailFor(path),
    () => osThumbnailFor(path),
  );
  const src = !ready ? null : kind === "image" ? blobUrl(path, version) : quickLook;
  const handleError = React.useCallback(
    (event: React.SyntheticEvent<HTMLImageElement>): void => {
      const img = event.currentTarget;
      if (retryImageLoadOnce(img)) return;
      img.parentElement?.setAttribute("data-status", "error");
    },
    [],
  );
  return (
    <TugPressable
      tabIndex={-1}
      className="tug-file-preview-thumbnail"
      data-slot="tug-file-preview-thumbnail"
      data-kind={kind}
      data-status={!ready ? "pending" : src === null ? "empty" : undefined}
      aria-label={`Preview ${basename(path)}`}
      // Until the Read has run there is no file to show, or only an older
      // one: a lightbox opened then would fetch it and paint a broken image.
      onClick={ready ? onActivate : undefined}
    >
      {src !== null ? <img key={src} src={src} alt="" onError={handleError} /> : null}
      {ready ? (
        <FileText className="tug-file-preview-thumbnail-glyph" aria-hidden="true" />
      ) : (
        // Waiting on the Read, which can sit behind a long command: a spinner
        // says so, where an empty well reads as a failed picture.
        <TugProgressIndicator
          variant="spinner"
          state="running"
          tone="inherit"
          size={14}
          aria-hidden="true"
        />
      )}
    </TugPressable>
  );
}
