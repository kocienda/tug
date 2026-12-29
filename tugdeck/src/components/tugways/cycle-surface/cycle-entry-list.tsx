/**
 * cycle-entry-list — entries of a cycle as rows: the tile each wears on the
 * map, its title, and a word at the far end when there is one. A row opens
 * the entry it names, where the host can open one (`CycleHostParts.onMark`).
 *
 * `CycleRelations` heads such lists with how their entries stand to the
 * opened one: `Blocking:`, `Informed by:` and the rest (`cycle-relations`).
 *
 * Laws: [L16] pairings declared; [L19] component authoring guide; [L20] the
 *       tile keeps its own tokens.
 *
 * @module components/tugways/cycle-surface/cycle-entry-list
 */

import "./cycle-entry-list.css";

import React from "react";

import { CycleMapTileFace } from "@/components/tugways/cycle-surface/cycle-map";
import { CycleHostPartsContext } from "@/components/tugways/cycle-surface/cycle-parts";
import type { CycleRead, CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import type { CycleRelation } from "@/components/tugways/cycle-surface/cycle-relations";
import { TugPressable } from "@/components/tugways/tug-pressable";

export interface CycleEntryListProps {
  read: Pick<CycleRead, "tiles">;
  entries: readonly Pick<CycleReadEntry, "n" | "key" | "title">[];
  /** What stands at a row's far end. */
  trailing?: (n: number) => string | undefined;
}

export function CycleEntryList({ read, entries, trailing }: CycleEntryListProps): React.ReactElement {
  const { onMark } = React.useContext(CycleHostPartsContext);
  return (
    <ul className="cycle-entry-list" data-slot="cycle-entry-list">
      {entries.map(({ n, key, title }) => {
        const tile = read.tiles.find((one) => one.n === n);
        const said = trailing?.(n);
        const face = (
          <>
            <span className="cycle-entry-list-tile">
              {tile !== undefined ? <CycleMapTileFace tile={tile} hues={[]} size="compact" /> : n}
            </span>
            <span className="cycle-entry-list-title">{title}</span>
            {said !== undefined ? <span className="cycle-entry-list-said">{said}</span> : null}
          </>
        );
        return (
          <li key={key}>
            {onMark !== undefined ? (
              <TugPressable
                className="cycle-entry-list-row"
                data-slot="cycle-entry-list-row"
                data-to={key}
                onClick={(e) => onMark(key, e.shiftKey)}
              >
                {face}
              </TugPressable>
            ) : (
              <span className="cycle-entry-list-row" data-slot="cycle-entry-list-row" data-to={key}>
                {face}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Entries under a heading of their own. */
export function CycleEntryGroup({ heading, ...list }: CycleEntryListProps & { heading: string }): React.ReactElement {
  return (
    <div className="cycle-entry-group" data-slot="cycle-entry-group">
      <span className="cycle-entry-group-heading">{heading}</span>
      <CycleEntryList {...list} />
    </div>
  );
}

/** How the opened entry stands to others. Nothing at all when it stands alone. */
export function CycleRelations({
  read,
  relations,
}: {
  read: Pick<CycleRead, "tiles">;
  relations: readonly CycleRelation[];
}): React.ReactElement | null {
  if (relations.length === 0) return null;
  return (
    <div className="cycle-relations" data-slot="cycle-relations">
      {relations.map(({ kind, heading, entries }) => (
        <CycleEntryGroup key={kind} heading={heading} read={read} entries={entries} />
      ))}
    </div>
  );
}
