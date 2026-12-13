/**
 * gallery-tug-seal.tsx — `TugSeal` demo tab for the Component Gallery.
 *
 * Shows both shapes across the eight hues, and the unhued edge.
 *
 * @shows tug-seal
 *
 * @module components/tugways/cards/gallery-tug-seal
 */

import React from "react";

import { TugSeal } from "@/components/tugways/tug-seal";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const HUES = [1, 2, 3, 4, 5, 6, 7, 8];
const ROW: React.CSSProperties = { display: "flex", gap: "8px", alignItems: "center" };

export function GalleryTugSeal() {
  return (
    <div className="cg-content" data-testid="gallery-tug-seal">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Ring</TugLabel>
        <div style={ROW}>
          <TugSeal>A</TugSeal>
          {HUES.map((hue) => (
            <TugSeal key={hue} hue={hue}>
              {hue}
            </TugSeal>
          ))}
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Tile</TugLabel>
        <div style={ROW}>
          <TugSeal variant="tile">A</TugSeal>
          {HUES.map((hue) => (
            <TugSeal key={hue} variant="tile" hue={hue}>
              {String.fromCharCode(64 + hue)}
            </TugSeal>
          ))}
        </div>
      </div>
    </div>
  );
}
