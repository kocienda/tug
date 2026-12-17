/**
 * tool-header-thumbnail — the thumbnail a file tool's header carries.
 *
 * Read, Write, Edit and NotebookEdit each name one file in their header. When
 * that file is an image or a PDF the header carries its thumbnail as the
 * accessory, the first of its right-hand sections, and pressing it opens the
 * app preview. The thumbnail is keyed and versioned by the call's tool-use id,
 * the same key the transcript's preview walk gives the call, so in a live
 * transcript the preview opens on this call with every other preview around
 * it; anywhere else, or before the call has finished and joined the walk, it
 * shows this file alone.
 *
 * A call that failed carries no thumbnail: the file it named may not exist,
 * and the chrome's error band is the header's news.
 */

import React from "react";

import { FilePreviewThumbnail, previewKindOf } from "../file-preview-sheet";
import { openAppPreview } from "../open-app-preview";
import { useCardId } from "../../use-card-state-preservation";
import {
  readLightboxItem,
  TranscriptPreviewsContext,
  transcriptPreviewStart,
} from "../transcript-previews";
import type { ToolBlockProps } from "../../blocks/types";

export interface ToolHeaderThumbnailProps {
  /** The file the header names. */
  path: string | undefined;
  /** The call's tool-use id: the thumbnail's version and its preview key. */
  toolUseId: string;
  status: ToolBlockProps["status"];
}

/**
 * The header thumbnail for a file tool, or `null` when the file is not an
 * image or a PDF, or the call failed.
 */
export function ToolHeaderThumbnail({
  path,
  toolUseId,
  status,
}: ToolHeaderThumbnailProps): React.ReactElement | null {
  const cardId = useCardId();
  const transcriptPreviews = React.useContext(TranscriptPreviewsContext);
  const kind = status === "error" ? null : previewKindOf(path);
  if (kind === null || path === undefined) return null;
  return (
    <FilePreviewThumbnail
      path={path}
      kind={kind}
      ready={status !== "streaming"}
      version={toolUseId}
      previewKey={toolUseId}
      onActivate={(thumbnail) => {
        const walk =
          transcriptPreviews !== null
            ? transcriptPreviewStart(transcriptPreviews, toolUseId)
            : null;
        openAppPreview({
          cardId,
          ...(walk ?? { items: [readLightboxItem(path, kind, toolUseId)] }),
          from: thumbnail,
        });
      }}
    />
  );
}

/**
 * The header accessory for a file tool: the thumbnail when the header names
 * a previewable file, else nothing. Returned as `undefined` rather than a
 * null-rendering element so the chrome lays out no empty accessory section.
 */
export function toolHeaderThumbnail(
  path: string | undefined,
  toolUseId: string,
  status: ToolBlockProps["status"],
): React.ReactElement | undefined {
  if (path === undefined || path.length === 0) return undefined;
  if (status === "error" || previewKindOf(path) === null) return undefined;
  return <ToolHeaderThumbnail path={path} toolUseId={toolUseId} status={status} />;
}
