/**
 * spike-transcript-previews.tsx — where should a transcript show a preview of
 * a file that can be looked at, and what does clicking it open?
 *
 * Today a Read of an image or a PDF is a bare header row: "Read
 * skull-schematic.png" and nothing else. The model looked at the picture; the
 * reader cannot. Images and PDFs are the obvious viewable kinds
 * (`lib/file-kinds.ts` already names them), and the prompt entry already has
 * the gesture the reader expects: click an attachment tile and the file opens
 * in a sheet over the card.
 *
 * The settled placement is the HEADER THUMBNAIL: no body at all, the file
 * glyph in the header becomes a small thumbnail (33 px), and everything in the
 * header row is centred on it: the status dot, the tool name, the file ref.
 * Clicking it fades in a sheet resting on the bottom of the card (the Session
 * card's modal rest line, which this spike stands in for with a line of its
 * own) holding a large preview, with two
 * buttons: Open (the file as a card of its own, the `OPEN_FILE` command) and
 * Done, the default. It is mounted on the real `BlockChrome` between two real
 * neighbours so the rhythm of the transcript is part of the judgment.
 *
 * Two other placements were tried and set aside: the shipped attachment tile
 * in the block's `figures` slot, and a fit-width figure under the header.
 *
 * The samples are files every Mac carries, so the spike needs nothing on disk
 * of its own. Thumbnails of PDFs come from the host's QuickLook bridge; in a
 * browser with no host they fall back to the glyph, which is itself a case
 * worth seeing.
 */

import "./spike.css";
import "./spike-transcript-previews.css";

import React from "react";
import { FileText } from "lucide-react";

import { dispatchCommand } from "@/command-dispatch";
import { TUG_ACTIONS } from "@/lib/action-vocabulary";

import type { SpikeDef } from "./spike-registry";
import { BlockChrome } from "@/components/tugways/blocks/block-chrome";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useTugSheet } from "@/components/tugways/tug-sheet";
import { PdfView } from "@/components/tugways/cards/pdf-view";
import { blobUrl, classifyFileKind } from "@/lib/file-kinds";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import {
  osThumbnailFor,
  requestOSThumbnail,
  subscribeToOSThumbnails,
} from "@/lib/os-thumbnail-store";

// ---------------------------------------------------------------------------
// Samples — files every Mac has.
// ---------------------------------------------------------------------------

interface Sample {
  path: string;
}

const IMAGE_WIDE: Sample = {
  path: "/System/Library/Photos/Resources/Media/MemoriesCard.png",
};

const IMAGE_SQUARE: Sample = {
  path: "/System/Library/Desktop Pictures/.thumbnails/Big Sur Coastline.heic",
};

const PDF_DOC: Sample = {
  path: "/Library/Documentation/License.lpdf/Contents/Resources/English.lproj/License.pdf",
};

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

// ---------------------------------------------------------------------------
// The sheet a click opens.
// ---------------------------------------------------------------------------

type ShowSheet = ReturnType<typeof useTugSheet>["showSheet"];

/** The spike's stand-in for the Session card's `MODAL_REST_LINE`. */
const SPIKE_REST_LINE = ".sp-tp-rest-line";

/**
 * Open `path` in a sheet presented from the bottom of the card. An image is a
 * lightbox; a PDF is the viewer card's own surface, so paging, zoom and the
 * text layer come with it. Open hands the file to `OPEN_FILE`, which opens it
 * as a card of its own; Done is the default and dismisses.
 */
function openPreviewSheet(showSheet: ShowSheet, path: string, cardId: string): void {
  const kind = classifyFileKind(path);
  void showSheet({
    title: basename(path),
    // Fade in place, resting on the bottom line — no slide. On a Session card
    // the anchor is MODAL_REST_LINE; the spike card has no view slot, so it
    // carries a rest line of its own.
    presentation: "scale-fade",
    bottomAnchorSelector: SPIKE_REST_LINE,
    displayWidth: "xl",
    resizable: true,
    maxHostFraction: 0.95,
    content: (close) => (
      <div className="sp-tp-sheet" data-kind={kind}>
        <div className="sp-tp-sheet-body">
          {kind === "pdf" ? (
            <PdfView path={path} cardId={cardId} />
          ) : (
            <img className="sp-tp-sheet-image" src={blobUrl(path)} alt={basename(path)} />
          )}
        </div>
        <div className="sp-tp-sheet-footer">
          <TugPushButton
            emphasis="outlined"
            role="action"
            minWidth="action"
            onClick={() => {
              close();
              dispatchCommand(TUG_ACTIONS.OPEN_FILE, { path, originCardId: cardId });
            }}
          >
            Open
          </TugPushButton>
          <TugPushButton
            emphasis="primary"
            role="action"
            minWidth="action"
            onClick={() => close()}
            persistentDefaultRing
          >
            Done
          </TugPushButton>
        </div>
      </div>
    ),
  });
}

/** The picture a placement paints: the file itself for an image, QuickLook for a PDF. */
function usePreviewSrc(path: string, size: number): string | null {
  const isImage = classifyFileKind(path) === "image";
  React.useEffect(() => {
    if (!isImage) requestOSThumbnail(path, size);
  }, [isImage, path, size]);
  const thumb = useSyncExternalStore(
    subscribeToOSThumbnails,
    () => osThumbnailFor(path),
    () => osThumbnailFor(path),
  );
  return isImage ? blobUrl(path) : thumb;
}

// ---------------------------------------------------------------------------
// Neighbours — so a preview is judged in the transcript's rhythm.
// ---------------------------------------------------------------------------

function BashNeighbour({ command }: { command: string }): React.ReactElement {
  return (
    <BlockChrome
      toolName="Bash"
      status="ready"
      phase="success"
      command={<code className="sp-tp-command">{command}</code>}
    >
      {null}
    </BlockChrome>
  );
}

function fileRef(path: string): React.ReactElement {
  return <TugAtomRef entity={{ kind: "file", path }} />;
}

// ---------------------------------------------------------------------------
// Header thumbnail — the glyph becomes the picture.
// ---------------------------------------------------------------------------

function HeaderThumbRead({ sample, cardId }: { sample: Sample; cardId: string }): React.ReactElement {
  const { showSheet, renderSheet } = useTugSheet();
  const src = usePreviewSrc(sample.path, 144);
  const identity = (
    <span className="sp-tp-header-identity">
      <button
        type="button"
        className="sp-tp-header-thumb"
        onClick={() => openPreviewSheet(showSheet, sample.path, cardId)}
        aria-label={`Preview ${basename(sample.path)}`}
      >
        {src !== null ? <img src={src} alt="" /> : <FileText size={14} />}
      </button>
      {fileRef(sample.path)}
    </span>
  );
  return (
    <>
      <BlockChrome
        toolName="Read"
        status="ready"
        phase="success"
        identity={identity}
        className="sp-tp-read"
      >
        {null}
      </BlockChrome>
      {renderSheet()}
    </>
  );
}

// ---------------------------------------------------------------------------
// The spike
// ---------------------------------------------------------------------------

const BEFORE = ".build/debug/liven still reels/skull-schematic.liven --at 0 --out reels/out/skull.png";
const AFTER = "tugtool file edit -q <<'EDIT' …";

function Stack({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div className="sp-tp-stack">
      <BashNeighbour command={BEFORE} />
      {children}
      <BashNeighbour command={AFTER} />
    </div>
  );
}

function SpikeTranscriptPreviews({ cardId }: { cardId: string }): React.ReactElement {
  return (
    <div className="sp-tp-root">
      <div className="sp-content">
        <section className="sp-section">
          <h2 className="sp-section-title">Today</h2>
          <Stack>
            <BlockChrome
              toolName="Read"
              status="ready"
              phase="success"
              identity={fileRef(IMAGE_WIDE.path)}
            >
              {null}
            </BlockChrome>
          </Stack>
        </section>

        <section className="sp-section">
          <h2 className="sp-section-title">Header thumbnail</h2>
          <Stack>
            <HeaderThumbRead sample={IMAGE_WIDE} cardId={cardId} />
            <HeaderThumbRead sample={IMAGE_SQUARE} cardId={cardId} />
            <HeaderThumbRead sample={PDF_DOC} cardId={cardId} />
          </Stack>
        </section>
      </div>
      <div className="sp-tp-rest-line" aria-hidden="true" />
    </div>
  );
}

export const spike: SpikeDef = {
  name: "transcript-previews",
  title: "Transcript Previews",
  blurb: "A Read of an image or a PDF shows a header thumbnail that opens a bottom sheet",
  icon: "Image",
  component: (cardId) => <SpikeTranscriptPreviews cardId={cardId} />,
};
