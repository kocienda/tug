/**
 * gallery-tug-block-fold-cue.tsx — `TugBlockFoldCue` page for the Component
 * Gallery.
 *
 * The cue a block or a row carries to fold its body: icon with text and
 * icon-only, at the two sizes the app sets, and disabled. Folding is the
 * view's own state, so the cue reports through `onToggle`.
 *
 * @shows tug-block-fold-cue
 * @module components/tugways/cards/gallery-tug-block-fold-cue
 */

import React, { useState } from "react";

import { TugBlockFoldCue } from "@/components/tugways/tug-block-fold-cue";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const ROW: React.CSSProperties = { display: "flex", gap: "16px", alignItems: "center" };

export function GalleryTugBlockFoldCue() {
  const [textCollapsed, setTextCollapsed] = useState(true);
  const [iconCollapsed, setIconCollapsed] = useState(false);

  return (
    <div className="cg-content" data-testid="gallery-tug-block-fold-cue">
      {(["2xs", "xs"] as const).map((size) => (
        <div className="cg-section" key={size}>
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">{size}</TugLabel>
          <div style={ROW}>
            <TugBlockFoldCue
              open={!textCollapsed}
              onOpenChange={(open) => setTextCollapsed(!open)}
              collapsedLabel="Show output"
              expandedLabel="Hide output"
              collapsedAriaLabel="Show the output"
              expandedAriaLabel="Hide the output"
              size={size}
              subtype="icon-text"
              stabilizeScroll={false}
            />
            <TugBlockFoldCue
              open={!iconCollapsed}
              onOpenChange={(open) => setIconCollapsed(!open)}
              collapsedLabel="Expand"
              expandedLabel="Collapse"
              collapsedAriaLabel="Expand steps"
              expandedAriaLabel="Collapse steps"
              size={size}
              subtype="icon"
              stabilizeScroll={false}
            />
          </div>
        </div>
      ))}

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <TugBlockFoldCue
          open={false}
          onOpenChange={() => {}}
          collapsedLabel="Show output"
          collapsedAriaLabel="Show the output"
          expandedAriaLabel="Hide the output"
          size="xs"
          stabilizeScroll={false}
          disabled
        />
      </div>
    </div>
  );
}
