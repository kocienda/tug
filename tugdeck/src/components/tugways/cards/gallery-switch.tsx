/**
 * gallery-switch.tsx -- TugSwitch as the app uses it.
 *
 * Every switch here is controlled and reports through the chain, as every
 * app call site does: a `senderId`, a `toggle` dispatch, and the page's
 * responder setting the state `checked` reads back [L11]. The sizes are
 * the two the app passes, `md` (the settings rows) and `sm`; no call site
 * passes a role. Switches in a settings list are shown on the settings
 * group's page, which is where the app composes them.
 *
 * @shows tug-switch
 *
 * @module components/tugways/cards/gallery-switch
 */

import React, { useId, useState } from "react";
import { TugSwitch } from "@/components/tugways/tug-switch";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

/** A switch's state and its chain binding, keyed by a gensym'd sender id. */
function useBoundSwitch(initial: boolean): [string, boolean, (v: boolean) => void] {
  const id = useId();
  const [checked, setChecked] = useState(initial);
  return [id, checked, setChecked];
}

export function GallerySwitch() {
  const [focusAId, focusA, setFocusA] = useBoundSwitch(false);
  const [focusBId, focusB, setFocusB] = useBoundSwitch(true);
  const [mdId, md, setMd] = useBoundSwitch(true);
  const [smId, sm, setSm] = useBoundSwitch(true);
  const [offId, off, setOff] = useBoundSwitch(false);
  const [onId, on, setOn] = useBoundSwitch(true);
  const [bareId, bare, setBare] = useBoundSwitch(true);

  const { ResponderScope, responderRef } = useResponderForm({
    toggle: {
      [focusAId]: setFocusA,
      [focusBId]: setFocusB,
      [mdId]: setMd,
      [smId]: setSm,
      [offId]: setOff,
      [onId]: setOn,
      [bareId]: setBare,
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
      {/* First, so the focusables sit above the fold for native clicks. One
          focus group drives the engine Tab walk in this card: the ring shows
          on keyboard focus, Space toggles, and a mouse click leaves no ring. */}
      <div className="cg-section" data-testid="switch-focus-demo">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title" data-testid="switch-focus-title">Focus Language</TugLabel>
        <div style={{ display: "flex", gap: "16px", alignItems: "center" }}>
          <TugSwitch
            checked={focusA}
            senderId={focusAId}
            size="md"
            label="Focus A"
            focusGroup="gallery-switch-focus"
            focusOrder={0}
            data-testid="switch-focus-a"
          />
          <TugSwitch
            checked={focusB}
            senderId={focusBId}
            size="md"
            label="Focus B"
            focusGroup="gallery-switch-focus"
            focusOrder={1}
            data-testid="switch-focus-b"
          />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Sizes ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Sizes</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <TugSwitch size="md" checked={md} senderId={mdId} label="md — a settings row" />
          <TugSwitch size="sm" checked={sm} senderId={smId} label="sm" />
        </div>
      </div>

      <TugSeparator />

      {/* ---- States ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">States</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <TugSwitch size="md" checked={off} senderId={offId} label={`Off → ${String(off)}`} />
          <TugSwitch size="md" checked={on} senderId={onId} label={`On → ${String(on)}`} />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Without a label ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Without a Label</TugLabel>
        <div style={{ display: "flex", gap: "16px", alignItems: "center" }}>
          <TugSwitch size="md" checked={bare} senderId={bareId} aria-label="Enable the feature" />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Disabled ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <TugSwitch size="md" disabled checked={false} label="Disabled off" />
          <TugSwitch size="md" disabled checked label="Disabled on" />
        </div>
      </div>
    </div>
    </ResponderScope>
  );
}
