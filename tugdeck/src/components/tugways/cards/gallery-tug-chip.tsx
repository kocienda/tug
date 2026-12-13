/**
 * gallery-tug-chip.tsx — `TugChip` page for the Component Gallery.
 *
 * A chip names one staged thing. One with a remove button reports the removal
 * through the responder chain with its `removeAction` and `value`, never a
 * callback.
 *
 * @shows tug-chip
 * @module components/tugways/cards/gallery-tug-chip
 */

import React from "react";

import { TugChip } from "@/components/tugways/tug-chip";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";

const ROW: React.CSSProperties = { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" };

export function GalleryTugChip() {
  return (
    <div className="cg-content" data-testid="gallery-tug-chip">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Plain</TugLabel>
        <div style={ROW}>
          <TugChip>notes.md</TugChip>
          <TugChip>src/app.ts</TugChip>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Removable — staged context</TugLabel>
        <div style={ROW}>
          <TugChip
            removeAction={TUG_ACTIONS.UNSTAGE_CONTEXT}
            value="shell-output"
            removeLabel="Remove the staged shell output"
          >
            staged shell output
          </TugChip>
          <TugChip
            removeAction={TUG_ACTIONS.UNSTAGE_CONTEXT}
            value="selection"
            removeLabel="Remove the staged selection"
          >
            12 lines of app.ts
          </TugChip>
        </div>
      </div>
    </div>
  );
}
