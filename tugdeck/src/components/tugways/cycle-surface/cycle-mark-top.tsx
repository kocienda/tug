/**
 * `CycleMarkTop` — the top of an opened mark on the full-size Cycles & Arcs
 * card: what names it at the leading edge, and its verbs (`CycleArcVerbs`) in
 * the top right corner, level with the first line, as a question's Cancel and
 * Submit stand in its block's header. A long name wraps beside the verbs.
 *
 * Laws: [L06] appearance via CSS; [L19] component authoring guide.
 *
 * @module components/tugways/cycle-surface/cycle-mark-top
 */

import "./cycle-mark-top.css";

import React from "react";

export interface CycleMarkTopProps {
  /** The mark's verbs: a `CycleArcVerbs`, which draws nothing when it has none. */
  verbs: React.ReactNode;
  /** What names the mark and says how it stands. */
  children: React.ReactNode;
}

export function CycleMarkTop({ verbs, children }: CycleMarkTopProps): React.ReactElement {
  return (
    <div className="cycle-mark-top" data-slot="cycle-mark-top">
      <div className="cycle-mark-top-named">{children}</div>
      {verbs}
    </div>
  );
}
