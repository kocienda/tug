/**
 * GalleryValueInput — TugValueInput as the app uses it.
 *
 * The app's value fields are `sm` integer steppers in a control row (a tab
 * width, a page gap) and, inside the slider, the field beside the track
 * written by a formatter. Each is controlled and binds through
 * `useResponderForm`'s `setValueNumber` slot: the field sends `set-value`
 * at phase `commit` when its typed text comes to rest, because until then
 * the text is not yet a number [L11].
 *
 * @shows tug-value-input
 *
 * @module components/tugways/cards/gallery-value-input
 */

import React, { useId, useState } from "react";
import { TugValueInput } from "@/components/tugways/tug-value-input";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { createNumberFormatter } from "@/lib/tug-format";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const decimalFormatter = createNumberFormatter({ decimals: 2 });

const rowStyle: React.CSSProperties = { display: "flex", alignItems: "center", gap: "0.75rem" };

export function GalleryValueInput() {
  const [tabWidth, setTabWidth] = useState(4);
  const [pageGap, setPageGap] = useState(16);
  const [scale, setScale] = useState(1);

  const tabWidthId = useId();
  const pageGapId = useId();
  const scaleId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    setValueNumber: {
      [tabWidthId]: setTabWidth,
      [pageGapId]: setPageGap,
      [scaleId]: setScale,
    },
  });

  return (
    <ResponderScope>
    <div
      className="cg-content"
      data-testid="gallery-value-input"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >
      {/* ---- Integer steppers ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Integer Steppers</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <div style={rowStyle}>
            <TugValueInput size="sm" value={tabWidth} senderId={tabWidthId} min={1} max={16} step={1} aria-label="Tab width" data-testid="value-input-tab-width" />
            <TugLabel size="2xs" volume="calm" data-testid="value-input-tab-width-readout">{`Tab width: ${tabWidth}`}</TugLabel>
          </div>
          <div style={rowStyle}>
            <TugValueInput size="sm" value={pageGap} senderId={pageGapId} min={0} max={64} step={2} aria-label="Page gap" />
            <TugLabel size="2xs" volume="calm">{`Page gap: ${pageGap}`}</TugLabel>
          </div>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Formatted ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Formatted</TugLabel>
        <TugLabel size="2xs" volume="calm">A formatter writes the value; typed text is parsed back on commit.</TugLabel>
        <div style={rowStyle}>
          <TugValueInput
            size="sm"
            value={scale}
            senderId={scaleId}
            formatter={decimalFormatter}
            min={0.5}
            max={1.5}
            step={0.05}
            aria-label="Scale"
          />
          <TugLabel size="2xs" volume="calm">{`Scale: ${scale}`}</TugLabel>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Disabled ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <TugValueInput size="sm" value={30} disabled aria-label="Disabled value" />
      </div>
    </div>
    </ResponderScope>
  );
}
