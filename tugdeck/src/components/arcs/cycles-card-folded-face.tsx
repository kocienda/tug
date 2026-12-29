/**
 * cycles-card-folded-face — the folded Cycles & Arcs card: a line for each
 * cycle, its entries as the discs the Discs tile draws, wearing their states.
 *
 * What the lines say is `cycles-card-folded`'s to decide. The face is a
 * picture and holds no control (`chrome/card-folded-face`).
 *
 * Laws: [L06] shown by the card host's fold mark, in CSS; [L19] component
 *       authoring guide; [L20] the tile, the label and the state line keep
 *       their own tokens.
 *
 * @module components/arcs/cycles-card-folded-face
 */

import "./cycles-card-folded-face.css";

import React from "react";

import { cyclesEmptyWords, foldedDiscs, type FoldedCycleLine, type FoldedCycles } from "@/components/arcs/cycles-card-folded";
import { CardFoldedFace } from "@/components/chrome/card-folded-face";
import { CycleMapTileFace } from "@/components/tugways/cycle-surface/cycle-map";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugStateLine } from "@/components/tugways/tug-state-line";

export function CyclesCardFoldedFace({
  folded: { lines, more },
  slots,
  all,
}: {
  folded: FoldedCycles;
  /** How many discs a line has room for. */
  slots: number;
  /** The card is on all open cycles, which an empty one says. */
  all: boolean;
}): React.ReactElement {
  return (
    <CardFoldedFace>
      <div className="cycles-card-folded" data-slot="cycles-card-folded">
        {lines.length === 0 ? <TugStateLine>{cyclesEmptyWords(all)}</TugStateLine> : null}
        {lines.map((line, i) => (
          <div key={line.id} className="cycles-card-folded-line" data-slot="cycles-card-folded-line" data-cycle={line.id}>
            <Line line={line} slots={slots} />
            {more > 0 && i === lines.length - 1 ? (
              <TugLabel size="xs" volume="calm" className="cycles-card-folded-more" data-slot="cycles-card-folded-more">
                {`+${more} more`}
              </TugLabel>
            ) : null}
          </div>
        ))}
      </div>
    </CardFoldedFace>
  );
}

function Line({ line, slots }: { line: FoldedCycleLine; slots: number }): React.ReactElement {
  if (line.kind === "words") return <TugStateLine align="start">{line.words}</TugStateLine>;
  const { before, tiles, after } = foldedDiscs(line.tiles, slots);
  return (
    <>
      {line.name !== null ? (
        <TugLabel size="sm" maxLines={1} className="cycles-card-folded-name">
          {line.name}
        </TugLabel>
      ) : null}
      <Left count={before} />
      {tiles.map((tile) => (
        <CycleMapTileFace key={tile.n} tile={tile} hues={[]} size="full" />
      ))}
      <Left count={after} />
    </>
  );
}

/** How many discs are left out at this end of the line. */
function Left({ count }: { count: number }): React.ReactElement | null {
  if (count === 0) return null;
  return (
    <TugLabel size="xs" volume="calm" align="center" className="cycles-card-folded-left" data-slot="cycles-card-folded-left">
      {`+${count}`}
    </TugLabel>
  );
}
