/**
 * gallery-tug-slot.tsx — `TugSlot` demo tab for the Component Gallery.
 *
 * Shows the exemplar form in each state and size, and the disabled look.
 *
 * @shows tug-slot
 *
 * @module components/tugways/cards/gallery-tug-slot
 */

import React from "react";

import { TugSlot, type TugSlotSize, type TugSlotVariant } from "@/components/tugways/tug-slot";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

import "./gallery-tug-slot.css";

const VARIANTS: TugSlotVariant[] = ["rest", "outlined", "filled"];
const SIZES: TugSlotSize[] = ["sm", "md"];

const rowStyle: React.CSSProperties = { display: "flex", gap: "8px", alignItems: "center" };

export function GalleryTugSlot() {
  return (
    <div className="cg-content" data-testid="gallery-tug-slot">
      {SIZES.map((size) => (
        <React.Fragment key={size}>
          <div className="cg-section">
            <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">{`size="${size}"`}</TugLabel>
            <div style={rowStyle}>
              {VARIANTS.map((variant, i) => (
                <TugSlot key={variant} number={i} variant={variant} size={size} aria-label={`Slot ${i + 1}, ${variant}`} />
              ))}
            </div>
          </div>
          <TugSeparator />
        </React.Fragment>
      ))}

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <div style={rowStyle}>
          {VARIANTS.map((variant, i) => (
            <TugSlot key={variant} number={i} variant={variant} disabled aria-label={`Slot ${i + 1}, disabled`} />
          ))}
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Vacant — vacant</TugLabel>
        <div style={rowStyle}>
          {/* At rest a vacant slot draws nothing; the second is shown by its host's knob. */}
          <TugSlot number={4} vacant />
          <span className="gallery-slot-vacant-shown">
            <TugSlot number={5} vacant />
          </span>
        </div>
      </div>
    </div>
  );
}
