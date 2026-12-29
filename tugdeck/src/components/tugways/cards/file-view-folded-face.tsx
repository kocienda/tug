/**
 * file-view-folded-face — the folded viewer card: a thumbnail of what the file
 * shows and one short fact about it, or one line of words when there is
 * nothing to show.
 *
 * Each kind of file supplies its own picture: {@link ImageFoldedFace} the
 * whole image, the PDF surface the page the reader is on, the video player the
 * frame it stands at. The last two copy ink that is already drawn
 * ({@link drawThumbnail}) rather than opening the file a second time.
 *
 * The picture stays mounted behind the words, because it is what the words are
 * waiting for. The face is a picture and holds no control
 * (`chrome/card-folded-face`).
 *
 * Laws: [L06] shown by the card host's fold mark, in CSS; [L19] component
 *       authoring guide; [L20] the label and the state line keep their own
 *       tokens.
 *
 * @module components/tugways/cards/file-view-folded-face
 */

import "./file-view-folded-face.css";

import React from "react";

import { CardFoldedFace } from "@/components/chrome/card-folded-face";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import { blobUrl } from "@/lib/file-kinds";
import type { ImageBackground } from "@/lib/image-card-settings";
import { mediaFailureText, probeMediaFailure, type MediaFailure } from "@/lib/media-failure";

/** What the face says while the file is on its way. */
export const FOLDED_FILE_LOADING = "Loading…";

/** Taller than the band, so a thumbnail stays sharp when the page is zoomed in. */
const THUMBNAIL_HEIGHT_PX = 96;

export interface FileViewFoldedFaceProps {
  /** The thumbnail. */
  picture?: React.ReactNode;
  /** The one fact beside it. */
  caption?: string | null;
  /** Said in place of the picture and the caption. */
  words?: string | null;
}

export function FileViewFoldedFace({
  picture,
  caption = null,
  words = null,
}: FileViewFoldedFaceProps): React.ReactElement {
  return (
    <CardFoldedFace>
      <div className="file-view-folded" data-slot="file-view-folded" data-words={words !== null ? "" : undefined}>
        {picture}
        {words !== null ? (
          <TugStateLine>{words}</TugStateLine>
        ) : caption !== null ? (
          <TugLabel size="sm" maxLines={1} className="file-view-folded-caption" data-slot="file-view-folded-caption">
            {caption}
          </TugLabel>
        ) : null}
      </div>
    </CardFoldedFace>
  );
}

/** Copy `source`, `width` by `height`, into `canvas` at a thumbnail's size. */
export function drawThumbnail(
  canvas: HTMLCanvasElement,
  source: HTMLCanvasElement | HTMLVideoElement,
  width: number,
  height: number,
): void {
  if (width <= 0 || height <= 0) return;
  canvas.height = Math.round(THUMBNAIL_HEIGHT_PX * (window.devicePixelRatio || 1));
  canvas.width = Math.max(1, Math.round((canvas.height * width) / height));
  const context = canvas.getContext("2d");
  if (context === null) return;
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
}

/** The whole image, never drawn larger than it is, with its pixel dimensions. */
export function ImageFoldedFace({
  path,
  ground,
  smoothing,
}: {
  path: string;
  /** What the open card paints behind the image, for one with transparency. */
  ground: ImageBackground;
  smoothing: boolean;
}): React.ReactElement {
  const [size, setSize] = React.useState<{ width: number; height: number } | null>(null);
  const [failure, setFailure] = React.useState<MediaFailure | null>(null);
  const src = blobUrl(path);
  const words =
    failure !== null ? mediaFailureText(failure, "image") : size === null ? FOLDED_FILE_LOADING : null;
  return (
    <FileViewFoldedFace
      words={words}
      caption={size !== null && size.width > 0 ? `${size.width} × ${size.height}` : null}
      picture={
        <img
          src={src}
          alt=""
          className="file-view-folded-image"
          data-slot="file-view-folded-picture"
          data-ground={ground}
          data-smoothing={smoothing ? "on" : "off"}
          onLoad={(event) => {
            const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
            setSize({ width, height });
          }}
          onError={() => void probeMediaFailure(src).then(setFailure)}
        />
      }
    />
  );
}
