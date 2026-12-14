/**
 * gallery-tug-pressable.tsx — `TugPressable` page for the Component Gallery.
 *
 * The bare press: a hit target that draws its own face (`bare`), a press set
 * in running text (`link`), and each disabled. The presses here are private to
 * the page, so they take `onClick`; a press that is a command takes an
 * `action` and travels the responder chain instead.
 *
 * @shows tug-pressable
 * @module components/tugways/cards/gallery-tug-pressable
 */

import React, { useState } from "react";

import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const TILE: React.CSSProperties = {
  display: "inline-flex",
  alignSelf: "flex-start",
  padding: "6px 10px",
  border: "1px solid var(--tug7-element-global-border-normal-default-rest)",
  borderRadius: "4px",
};

export function GalleryTugPressable() {
  const [pressed, setPressed] = useState("nothing yet");

  return (
    <div className="cg-content" data-testid="gallery-tug-pressable">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Bare — a hit target that draws its own face</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <TugPressable style={TILE} onClick={() => setPressed("the thumbnail")} data-testid="gallery-tug-pressable-tile">
            <TugLabel>A thumbnail that opens its preview</TugLabel>
          </TugPressable>
          <TugPressable style={TILE} disabled onClick={() => setPressed("the disabled tile")}>
            <TugLabel>Disabled</TugLabel>
          </TugPressable>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Link — a press in running text</TugLabel>
        <TugLabel>
          A press that acts rather than navigates reads as text:{" "}
          <TugPressable variant="link" style={{ textDecoration: "underline" }} onClick={() => setPressed("open the folder")}>
            open the folder
          </TugPressable>{" "}
          in the Finder.
        </TugLabel>
      </div>

      <TugSeparator />

      <TugLabel size="2xs" volume="calm" data-testid="gallery-tug-pressable-result">{`Pressed: ${pressed}`}</TugLabel>
    </div>
  );
}
