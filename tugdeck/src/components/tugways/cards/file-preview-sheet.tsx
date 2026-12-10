/**
 * file-preview-sheet.tsx — a viewable file (an image or a PDF) previewed in
 * a sheet over its card, and the header thumbnail that opens it.
 *
 * A transcript names files the model looked at: a Read of
 * `skull-schematic.png` is a header row and nothing else, so the reader
 * cannot see what the model saw. For the kinds the deck can display
 * (`classifyFileKind` in `lib/file-kinds.ts`), the header's file glyph gains
 * a small **thumbnail** ({@link FilePreviewThumbnail}) and a click on it
 * opens the file in a **sheet** ({@link useFilePreviewSheet}):
 *
 *  - An image is shown whole, as large as the sheet allows.
 *  - A PDF is the viewer card's own surface (`PdfView`), so paging, zoom and
 *    the text layer come with it.
 *  - The footer offers **Open**, which hands the path to `OPEN_FILE` so the
 *    file becomes a card of its own, and **Done**, the default.
 *
 * The sheet fades in place (`scale-fade`, no slide) and rests on the card's
 * modal rest line, growing upward as every modal surface on a Session card
 * does (`modal-rest-line.ts`).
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
 *  - [L11] Open dispatches `OPEN_FILE`; nothing reaches into the deck.
 *  - [L19] file pair, exported props interfaces, `data-slot` on each root.
 *  - [L20] composes `TugPushButton`, `PdfView` and `useTugSheet`; owns the
 *    `--tugx-file-preview-*` slot family.
 *
 * @module components/tugways/cards/file-preview-sheet
 */

import "./file-preview-sheet.css";

import React from "react";
import { FileText } from "lucide-react";

import { dispatchCommand } from "@/command-dispatch";
import { TUG_ACTIONS } from "@/lib/action-vocabulary";
import { blobUrl, classifyFileKind, type FileKind } from "@/lib/file-kinds";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import {
  osThumbnailFor,
  requestOSThumbnail,
  subscribeToOSThumbnails,
} from "@/lib/os-thumbnail-store";
import { useTugSheet } from "@/components/tugways/tug-sheet";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useSeedKeyView } from "@/components/tugways/use-focusable";
import { useCardId } from "@/components/tugways/use-card-state-preservation";
import { PdfView } from "./pdf-view";
import { MODAL_REST_LINE } from "./modal-rest-line";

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

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * Edge, in device pixels, a PDF's QuickLook thumbnail is asked for: the
 * thumbnail's CSS edge at 2× plus headroom, so it is never upscaled.
 */
const QUICKLOOK_EDGE_PX = 96;

// ---------------------------------------------------------------------------
// The sheet
// ---------------------------------------------------------------------------

const OPEN_ORDER = 0;
const DONE_ORDER = 1;

export interface FilePreviewSheetProps {
  /** Absolute path of the file previewed. */
  path: string;
  /** Its kind — decides between the image and the PDF surface. */
  kind: PreviewKind;
  /** The hosting card, so a PDF can claim the host's zoom commands. */
  cardId: string | null;
  /** Dismiss — wired to the sheet's `close`. */
  onClose: () => void;
}

/** The sheet's content: the file, large, over Open and Done. */
export function FilePreviewSheet({
  path,
  kind,
  cardId,
  onClose,
}: FilePreviewSheetProps): React.ReactElement {
  const focusGroup = React.useId();
  // Done is the default: seeded as the key view and wearing the persistent
  // default ring, so Return dismisses.
  useSeedKeyView(`${focusGroup}:${DONE_ORDER}`);
  const open = React.useCallback((): void => {
    onClose();
    dispatchCommand(TUG_ACTIONS.OPEN_FILE, {
      path,
      ...(cardId !== null ? { originCardId: cardId } : {}),
    });
  }, [onClose, path, cardId]);

  return (
    <div className="tug-file-preview-sheet" data-slot="tug-file-preview-sheet" data-kind={kind}>
      <div className="tug-file-preview-sheet-body">
        {kind === "pdf" ? (
          <PdfView path={path} cardId={cardId ?? ""} />
        ) : (
          <img
            className="tug-file-preview-sheet-image"
            src={blobUrl(path)}
            alt={basename(path)}
          />
        )}
      </div>
      <div className="tug-file-preview-sheet-footer">
        <TugPushButton
          emphasis="outlined"
          role="action"
          minWidth="action"
          onClick={open}
          focusGroup={focusGroup}
          focusOrder={OPEN_ORDER}
        >
          Open
        </TugPushButton>
        <TugPushButton
          emphasis="primary"
          role="action"
          minWidth="action"
          onClick={onClose}
          focusGroup={focusGroup}
          focusOrder={DONE_ORDER}
          persistentDefaultRing
        >
          Done
        </TugPushButton>
      </div>
    </div>
  );
}

/**
 * The preview sheet, owned by the calling component: `openFilePreview(path)`
 * shows it, and `renderSheet()` must be mounted where the sheet portals from.
 */
export function useFilePreviewSheet(): {
  openFilePreview: (path: string) => void;
  renderSheet: () => React.ReactNode;
} {
  const { showSheet, renderSheet } = useTugSheet();
  const cardId = useCardId();
  const openFilePreview = React.useCallback(
    (path: string): void => {
      const kind = previewKindOf(path);
      if (kind === null) return;
      void showSheet({
        title: basename(path),
        // Fade in place, resting on the modal rest line — no slide.
        presentation: "scale-fade",
        bottomAnchorSelector: MODAL_REST_LINE,
        displayWidth: "xl",
        resizable: true,
        maxHostFraction: 0.95,
        content: (close) => (
          <FilePreviewSheet path={path} kind={kind} cardId={cardId} onClose={() => close()} />
        ),
      });
    },
    [showSheet, cardId],
  );
  return { openFilePreview, renderSheet };
}

// ---------------------------------------------------------------------------
// The header thumbnail
// ---------------------------------------------------------------------------

export interface FilePreviewThumbnailProps {
  /** Absolute path of the file; its kind decides where the pixels come from. */
  path: string;
  kind: PreviewKind;
  /** Activation — opens the preview sheet. */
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
  onActivate,
}: FilePreviewThumbnailProps): React.ReactElement {
  React.useEffect(() => {
    if (kind === "pdf") requestOSThumbnail(path, QUICKLOOK_EDGE_PX);
  }, [kind, path]);
  const quickLook = useSyncExternalStore(
    subscribeToOSThumbnails,
    () => osThumbnailFor(path),
    () => osThumbnailFor(path),
  );
  const src = kind === "image" ? blobUrl(path) : quickLook;
  const handleError = React.useCallback(
    (event: React.SyntheticEvent<HTMLImageElement>): void => {
      event.currentTarget.parentElement?.setAttribute("data-status", "error");
    },
    [],
  );
  return (
    <button
      type="button"
      tabIndex={-1}
      className="tug-file-preview-thumbnail"
      data-slot="tug-file-preview-thumbnail"
      data-kind={kind}
      data-status={src === null ? "empty" : undefined}
      aria-label={`Preview ${basename(path)}`}
      onClick={onActivate}
    >
      {src !== null ? <img src={src} alt="" onError={handleError} /> : null}
      <FileText className="tug-file-preview-thumbnail-glyph" aria-hidden="true" />
    </button>
  );
}
