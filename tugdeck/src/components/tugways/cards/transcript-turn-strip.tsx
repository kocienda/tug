/**
 * transcript-turn-strip — the pictures one assistant row's work made or looked
 * at, as a row of thumbnails.
 *
 * It stands at the foot of the work, above the answer, and is no part of the
 * "Worked" row, so the pictures are on screen whatever is condensed. Which files
 * it holds, and in what order, is `turnStrip`'s to say. Pressing one opens the
 * app preview on the transcript's walk at that file, so the arrows reach every
 * other picture in the conversation. Past the limit the rest are a count, which
 * opens the walk at the first of them still on disk. A file that is gone keeps
 * its place as a broken picture, and opens nothing.
 *
 * The transcript mounts it from the row's first call, with nothing to show
 * until a file joins, and it stays mounted through the turn's end ([L26]).
 * Files only ever join it, so it never gives back height ([L44]).
 *
 * Laws: [L02] the strip is read through `useSyncExternalStore`, [L06], [L19],
 *       [L20] the thumbnail keeps its own tokens, [L26], [L43], [L44]
 *
 * @module components/tugways/cards/transcript-turn-strip
 */

import "./transcript-turn-strip.css";

import React from "react";

import type { AnnotationContext } from "@/lib/annotator/types";
import type { Message } from "@/lib/code-session-store/types";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import { TugPressable } from "../tug-pressable";
import { useCardId } from "../use-card-state-preservation";
import { FilePreviewThumbnail } from "./file-preview-sheet";
import { openAppPreview } from "./open-app-preview";
import {
  TranscriptPreviewsContext,
  transcriptPreviewStart,
  type TurnStripAsset,
  turnStripSource,
} from "./transcript-previews";

export interface TranscriptTurnStripProps {
  /** The row's messages, as its "Worked" row reads them. */
  messages: ReadonlyArray<Message>;
  /** The transcript's resolver; without one only files the calls name outright are shown. */
  annotation?: AnnotationContext;
}

export function TranscriptTurnStrip({
  messages,
  annotation,
}: TranscriptTurnStripProps): React.ReactElement | null {
  const cardId = useCardId();
  const walk = React.useContext(TranscriptPreviewsContext);
  const source = React.useMemo(() => turnStripSource(messages, annotation ?? null), [messages, annotation]);
  const { shown, rest } = useSyncExternalStore(source.subscribe, source.getStrip);
  if (shown.length === 0) return null;

  const open = (asset: TurnStripAsset, from: HTMLElement): void => {
    const place = walk === null ? null : transcriptPreviewStart(walk, asset.item.key);
    openAppPreview({ cardId, ...(place ?? { items: [asset.item] }), from });
  };
  const next = rest.find((asset) => !asset.gone);
  return (
    <div className="transcript-turn-strip" data-slot="transcript-turn-strip" role="group" aria-label="Pictures from this turn">
      {shown.map((asset) => (
        <FilePreviewThumbnail
          key={asset.path}
          path={asset.path}
          kind={asset.kind}
          version={asset.version}
          previewKey={asset.item.key}
          onActivate={(thumbnail) => open(asset, thumbnail)}
        />
      ))}
      {rest.length > 0 ? (
        <TugPressable
          tabIndex={-1}
          className="transcript-turn-strip-more"
          data-slot="transcript-turn-strip-more"
          data-preview-key={next?.item.key}
          aria-label={next === undefined ? `${rest.length} more, no longer on disk` : `Preview ${rest.length} more`}
          refused={next === undefined}
          onClick={
            next === undefined
              ? undefined
              : (event: React.MouseEvent<HTMLElement>) => open(next, event.currentTarget)
          }
        >
          <span data-type-role="measure">+{rest.length}</span>
        </TugPressable>
      ) : null}
    </div>
  );
}
