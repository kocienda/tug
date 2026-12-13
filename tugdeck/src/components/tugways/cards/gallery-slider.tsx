/**
 * GallerySlider — TugSlider as the app uses it.
 *
 * The app has two kinds of slider, and this page shows both: a numeric
 * value picker with its value field and a formatter (the transcript's
 * magnification, `md`), and a stepped track whose notches carry names and
 * whose value field is hidden (the reasoning effort, `sm`). Every slider
 * binds its value through `useResponderForm`'s `setValueNumber` slot: the
 * slider dispatches `set-value` through the chain at each phase, and the
 * page's responder sets the value the slider reads back [L11].
 *
 * @shows tug-slider
 *
 * @module components/tugways/cards/gallery-slider
 */

import React, { useId, useState } from "react";
import { TugSlider } from "@/components/tugways/tug-slider";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { createNumberFormatter } from "@/lib/tug-format";
import "./gallery-slider.css";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const MAGNIFICATION_FORMATTER = createNumberFormatter({ decimals: 2 });
const EFFORT_LEVELS = ["Low", "Medium", "High", "Extra-High", "Max"];

export function GallerySlider() {
  const [focusValue, setFocusValue] = useState(30);
  const [magnification, setMagnification] = useState(1);
  const [effort, setEffort] = useState(2);

  const focusId = useId();
  const magnificationId = useId();
  const effortId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    setValueNumber: {
      [focusId]: setFocusValue,
      [magnificationId]: setMagnification,
      [effortId]: setEffort,
    },
  });

  return (
    <ResponderScope>
    <div
      className="cg-content"
      data-testid="gallery-slider"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >
      {/* ---- Focus Language ---- */}
      {/* First, so the thumb sits above the fold for native clicks. The slider
          is authored into a focus group, so the engine drives Tab in this card:
          Tab lands the key view on the thumb (ring on keyboard focus), and the
          arrows step the value. */}
      <div className="cg-section" data-testid="slider-focus-demo">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title" data-testid="slider-focus-title">Focus Language</TugLabel>
        <TugSlider
          size="md"
          value={focusValue}
          senderId={focusId}
          min={0}
          max={100}
          step={5}
          label="Focus"
          focusGroup="gallery-slider-focus"
          focusOrder={0}
        />
      </div>

      <TugSeparator />

      {/* ---- Value picker ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Value Picker</TugLabel>
        <TugLabel size="2xs" volume="calm">
          A continuous value with its field beside the track, written by a
          formatter; the field is editable and commits on Return or blur.
        </TugLabel>
        <div className="gs-layout-item">
          <TugSlider
            size="md"
            value={magnification}
            senderId={magnificationId}
            min={0.5}
            max={1.5}
            step={0.05}
            valueWidth="3.5rem"
            formatter={MAGNIFICATION_FORMATTER}
            label="Magnification"
          />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Stepped track ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Stepped Track</TugLabel>
        <TugLabel size="2xs" volume="calm">
          `tickLabel` names each notch, so the scale reads as named levels rather
          than numbers; the slider stays numeric and the caller maps index to name.
        </TugLabel>
        <div className="gs-layout-item">
          <TugSlider
            size="sm"
            value={effort}
            senderId={effortId}
            min={0}
            max={EFFORT_LEVELS.length - 1}
            step={1}
            showTicks
            showValue={false}
            tickLabel={(_value, index) => EFFORT_LEVELS[index]}
            aria-label="Reasoning effort"
          />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Disabled ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <TugLabel size="2xs" volume="calm">A stepped track with no levels to choose from is disabled.</TugLabel>
        <div className="gs-layout-item">
          <TugSlider
            size="sm"
            value={0}
            min={0}
            max={0}
            step={1}
            showTicks
            showValue={false}
            disabled
            aria-label="Reasoning effort (unavailable)"
          />
        </div>
      </div>
    </div>
    </ResponderScope>
  );
}
