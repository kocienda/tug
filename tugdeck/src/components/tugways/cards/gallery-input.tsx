/**
 * gallery-input.tsx -- TugInput as the app uses it.
 *
 * The app's text fields are `sm` or the default `md`, plain text, and
 * private to their surface: a rename draft, a dialog's own query. So they
 * keep a native `onChange` and send no chain traffic, as the text-entry
 * contract says a field whose value no menu item or chord could set does
 * (tuglaws/component-authoring.md, "Text entry"). A field that does take a
 * `senderId` is shown on the combo box's page, which is the one control the
 * app builds on that path.
 *
 * The small field carries the `gallery-input/size/sm` preservation key the
 * app-test harness reads it by, and is first on the page so a test that
 * clicks into the card lands in it.
 *
 * @shows tug-input
 *
 * @module components/tugways/cards/gallery-input
 */

import React, { useState } from "react";
import { TugInput } from "@/components/tugways/tug-input";
import type { TugInputValidation } from "@/components/tugways/tug-input";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

import "./gallery-input.css";

const VALIDATIONS: TugInputValidation[] = ["default", "invalid", "valid", "warning"];

export function GalleryInput() {
  const [draft, setDraft] = useState("Untitled session");
  return (
    <div className="cg-content" data-testid="gallery-input">
      {/* ---- Sizes ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Sizes</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", maxWidth: "360px" }}>
          <TugInput size="sm" placeholder="sm" componentStatePreservationKey="gallery-input/size/sm" />
          <TugInput placeholder="md (default)" />
        </div>
      </div>

      <TugSeparator />

      {/* ---- A private draft ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Controlled Draft</TugLabel>
        <TugLabel size="2xs" volume="calm">
          A rename field: the surface holds the draft and reads it on its own
          Save, so the field reports by `onChange` and nothing else hears it.
        </TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxWidth: "360px" }}>
          <TugInput size="sm" value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Session name" />
          <TugLabel size="2xs" volume="calm">{`Draft: ${draft}`}</TugLabel>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Validation ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Validation</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", maxWidth: "360px" }}>
          {VALIDATIONS.map((v) => (
            <TugInput
              key={v}
              size="sm"
              validation={v}
              defaultValue={v === "default" ? "" : `Validation: ${v}`}
              placeholder={v === "default" ? "Default (no validation)" : undefined}
            />
          ))}
        </div>
      </div>

      <TugSeparator />

      {/* ---- Disabled ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px", maxWidth: "360px" }}>
          <TugInput size="sm" disabled defaultValue="Disabled with value" />
          <TugInput size="sm" disabled placeholder="Disabled with placeholder" />
        </div>
      </div>

      {/* ---- Inline layout ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Inline Layout</TugLabel>
        <TugLabel size="2xs" volume="calm">
          A field standing in a line of text: one line tall, in the line's type. The second sets the weight knob.
        </TugLabel>
        <div className="gallery-input-line" data-testid="gallery-input-inline">
          Renamed to <TugInput size="sm" layout="inline" defaultValue="the field" /> in place.
        </div>
        <div className="gallery-input-line gallery-input-line-strong">
          <TugInput size="sm" layout="inline" className="gallery-input-heavy" defaultValue="A heavier title" />
        </div>
      </div>
    </div>
  );
}
