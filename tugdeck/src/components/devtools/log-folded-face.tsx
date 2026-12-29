/**
 * log-folded-face — the folded DevTools card on Log: the newest lines the
 * open card lists, one line each.
 *
 * It is a picture and holds no control (`chrome/card-folded-face`), so a line
 * has no disclosure for its data.
 *
 * Laws: [L06] shown by the card host's fold mark, in CSS; [L19] component
 *       authoring guide; [L20] placement only, the labels and the badge keep
 *       their own tokens.
 *
 * @module components/devtools/log-folded-face
 */

import "./log-folded-face.css";

import React from "react";

import { CardFoldedFace } from "@/components/chrome/card-folded-face";
import { TugBadge } from "@/components/tugways/tug-badge";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import type { TugDevLogEntry } from "@/lib/tug-dev-log-store/types";

import { formatTimestamp, LEVEL_BADGE } from "./log-row";

export function LogFoldedFace({
  lines,
  emptyWords,
}: {
  lines: readonly TugDevLogEntry[];
  /** Said when there are no lines. */
  emptyWords: string;
}): React.ReactElement {
  return (
    <CardFoldedFace>
      <div className="devlog-folded" data-slot="devlog-folded">
        {lines.length === 0 ? <TugStateLine>{emptyWords}</TugStateLine> : null}
        {lines.map((entry) => (
          <div key={entry.id} className="devlog-folded-line" data-slot="devlog-folded-line">
            <TugLabel size="3xs" mono volume="calm">
              {formatTimestamp(entry.timestamp)}
            </TugLabel>
            <TugBadge size="2xs" className="devlog-folded-level" {...LEVEL_BADGE[entry.level]}>
              {entry.level}
            </TugBadge>
            <TugLabel size="3xs" mono volume="calm">
              {entry.source}
            </TugLabel>
            <TugLabel size="xs" maxLines={1} className="devlog-folded-message" data-slot="devlog-folded-message">
              {entry.message}
            </TugLabel>
          </div>
        ))}
      </div>
    </CardFoldedFace>
  );
}
