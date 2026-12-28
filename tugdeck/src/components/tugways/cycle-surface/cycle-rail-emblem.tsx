/**
 * CycleRailEmblem — a cycle's emblem disc: the emblem alone in a ring, which
 * leads the cycle's header wherever a cycle is headed, and a card's masthead
 * when the card is on one cycle.
 *
 * It is the one place on the sidebar card a cycle's emblem is drawn whole: the
 * map's tiles carry their numbers alone. A right-click on it offers the
 * emblem's menu, as a right-click on a tile does. The Shelved section's rows
 * lead with it too.
 *
 * It stands apart from the rail (`cycle-rail`) so that the chrome can draw it
 * without loading the rail.
 *
 * Laws: [L16] pairings declared; [L19] component authoring guide.
 *
 * @module components/tugways/cycle-surface/cycle-rail-emblem
 */

import "./cycle-rail-emblem.css";

import React from "react";

import { useCycleEmblemMenu } from "@/components/tugways/cycle-surface/cycle-emblem-menu";
import type { CycleRead } from "@/components/tugways/cycle-surface/cycle-read";
import { emblemById, emblemTint } from "@/lib/emblems";

export function CycleRailEmblem({
  read,
}: {
  read: Pick<CycleRead, "id" | "emblem" | "tint" | "landedText">;
}): React.ReactElement {
  const emblemMenu = useCycleEmblemMenu(read.id);
  const Icon = read.emblem !== undefined ? emblemById(read.emblem)?.icon : undefined;
  return (
    <span
      className="cycle-rail-emblem"
      data-slot="cycle-rail-emblem"
      data-tint={emblemTint(read.tint ?? null) ?? undefined}
      title={read.landedText}
      onContextMenu={emblemMenu.onContextMenu}
    >
      {Icon !== undefined ? (
        <span className="cycle-rail-emblem-glyph" aria-hidden="true">
          <Icon size="1em" strokeWidth={2} />
        </span>
      ) : null}
      {emblemMenu.menu}
    </span>
  );
}
