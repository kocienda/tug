/**
 * gallery-switch.tsx -- TugSwitch demo tab for the Component Gallery.
 *
 * Shows TugSwitch in all sizes, states, with labels, and disabled.
 *
 * Rules of Tugways compliance:
 *   - No root.render() after initial mount [D40, D42]
 *
 * @module components/tugways/cards/gallery-switch
 */

import React, { useId, useState } from "react";
import { TugSwitch } from "@/components/tugways/tug-switch";
import type { TugSwitchRole, TugSwitchSize } from "@/components/tugways/tug-switch";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ALL_SIZES: TugSwitchSize[] = ["xs", "sm", "md", "lg"];

const ALL_ROLES: TugSwitchRole[] = [
  "option",
  "action",
  "agent",
  "data",
  "success",
  "caution",
  "danger",
];

// ---------------------------------------------------------------------------
// GallerySwitch
// ---------------------------------------------------------------------------

export function GallerySwitch() {
  // Controlled state for the interactive demo.
  const [enabled1, setEnabled1] = useState(false);
  const [enabled2, setEnabled2] = useState(true);

  // L11 migration pattern via useResponderForm — see gallery-checkbox.tsx
  // for the annotated reference. Gensym'd sender ids, declarative bindings.
  const sw1Id = useId();
  const sw2Id = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    toggle: {
      [sw1Id]: setEnabled1,
      [sw2Id]: setEnabled2,
    },
  });

  return (
    <ResponderScope>
    <div
      className="cg-content"
      data-testid="gallery-switch"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >

      {/* ---- Focus Language ---- */}
      {/* First section so the focusables sit above the fold for native clicks.
          Two switches authored into one focus group drive the engine Tab walk
          in this card. The app-test Tabs to reach them (ring on keyboard focus),
          presses Space to toggle (data-state flips), and confirms a mouse click
          leaves no ring. */}
      <div className="cg-section" data-testid="switch-focus-demo">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title" data-testid="switch-focus-title">Focus Language</TugLabel>
        <div style={{ display: "flex", gap: "16px", alignItems: "center" }}>
          <TugSwitch
            label="Focus A"
            focusGroup="gallery-switch-focus"
            focusOrder={0}
            data-testid="switch-focus-a"
          />
          <TugSwitch
            label="Focus B"
            focusGroup="gallery-switch-focus"
            focusOrder={1}
            data-testid="switch-focus-b"
          />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Size Variants ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Size Variants</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {ALL_SIZES.map((size) => (
            <TugSwitch
              key={size}
              size={size}
              label={`Size: ${size}`}
              defaultChecked
              componentStatePreservationKey={size === "md" ? "switch-md" : undefined}
              data-testid={size === "md" ? "gallery-switch-persistent" : undefined}
            />
          ))}
        </div>
      </div>

      <TugSeparator />

      {/* ---- States (Controlled) ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">States (Controlled)</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <TugSwitch
            checked={enabled1}
            senderId={sw1Id}
            label={`Off → ${String(enabled1)}`}
          />
          <TugSwitch
            checked={enabled2}
            senderId={sw2Id}
            label={`On → ${String(enabled2)}`}
          />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Without Labels ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Without Labels</TugLabel>
        <div style={{ display: "flex", gap: "16px", alignItems: "center" }}>
          <TugSwitch aria-label="Feature A" />
          <TugSwitch aria-label="Feature B" defaultChecked />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Disabled ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <TugSwitch disabled label="Disabled off" />
          <TugSwitch disabled defaultChecked label="Disabled on" />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Settings Example ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Settings Example</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <TugSwitch label="Dark mode" defaultChecked />
          <TugSwitch label="Auto-save" defaultChecked />
          <TugSwitch label="Sound effects" />
          <TugSwitch label="Notifications" defaultChecked />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Role Variants ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Role Variants</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <TugSwitch defaultChecked label="accent (default)" />
          {ALL_ROLES.map((role) => (
            <TugSwitch
              key={role}
              role={role}
              defaultChecked
              label={role}
            />
          ))}
        </div>
      </div>

    </div>
    </ResponderScope>
  );
}
