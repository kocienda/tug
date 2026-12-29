/**
 * card-folded-line.tsx — a folded face that is one line: what the card is on,
 * and a quieter word about it.
 *
 * For a card with no picture of its own to show, such as Settings on a
 * section. What the line says is the card's.
 *
 * Laws: [L06] shown by the card host's fold mark, in CSS; [L19] component
 *       authoring guide; [L20] placement only, the labels keep their own
 *       tokens.
 *
 * @module components/chrome/card-folded-line
 */

import "./card-folded-line.css";

import React from "react";

import { CardFoldedFace } from "@/components/chrome/card-folded-face";
import { TugLabel } from "@/components/tugways/tug-label";

export function CardFoldedLine({
  icon,
  title,
  detail,
}: {
  icon: React.ReactNode;
  title: string;
  detail?: string;
}): React.ReactElement {
  return (
    <CardFoldedFace>
      <div className="card-folded-line" data-slot="card-folded-line">
        <TugLabel icon={icon} maxLines={1} className="card-folded-line-title" data-slot="card-folded-line-title">
          {title}
        </TugLabel>
        {detail !== undefined ? (
          <TugLabel size="sm" volume="calm" maxLines={1} className="card-folded-line-detail" data-slot="card-folded-line-detail">
            {detail}
          </TugLabel>
        ) : null}
      </div>
    </CardFoldedFace>
  );
}
