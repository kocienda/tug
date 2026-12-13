/**
 * gallery-tug-named-icon.tsx — `TugNamedIcon` page for the Component Gallery.
 *
 * An icon looked up by the name a registration or a record carries, at the
 * sizes the app draws one; a name with no icon draws nothing.
 *
 * @shows tug-named-icon
 * @module components/tugways/cards/gallery-tug-named-icon
 */

import React from "react";

import { TugNamedIcon } from "@/components/tugways/tug-named-icon";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const NAMES = ["FileText", "GitBranch", "Terminal", "Layers", "SquareCheck"];
const ROW: React.CSSProperties = { display: "flex", gap: "12px", alignItems: "center" };

export function GalleryTugNamedIcon() {
  return (
    <div className="cg-content" data-testid="gallery-tug-named-icon">
      {[12, 16, 20].map((size) => (
        <div className="cg-section" key={size}>
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">{`${size}px`}</TugLabel>
          <div style={ROW}>
            {NAMES.map((name) => (
              <TugNamedIcon key={name} name={name} size={size} aria-hidden="true" />
            ))}
          </div>
        </div>
      ))}

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">An unknown name draws nothing</TugLabel>
        <div style={ROW}>
          <TugLabel size="xs" volume="calm">NotAnIcon:</TugLabel>
          <TugNamedIcon name="NotAnIcon" size={16} aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
