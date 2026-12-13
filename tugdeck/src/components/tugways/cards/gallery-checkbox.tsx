/**
 * gallery-checkbox.tsx -- TugCheckbox as the app uses it.
 *
 * Every checkbox here is controlled and reports through the chain, as every
 * app call site does: it carries a `senderId`, dispatches `toggle` when
 * pressed, and the page's responder (`useResponderForm`) sets the state
 * the `checked` prop reads back [L11]. The sizes are the two the app
 * passes, `sm` and the default `md`; no call site passes a role.
 *
 * @shows tug-checkbox
 *
 * @module components/tugways/cards/gallery-checkbox
 */

import React, { useId, useState } from "react";
import { TugCheckbox } from "@/components/tugways/tug-checkbox";
import type { TugCheckedState } from "@/components/tugways/tug-checkbox";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

/** A checked state and its chain binding, keyed by a gensym'd sender id. */
function useBoundCheck(initial: TugCheckedState): [string, TugCheckedState, (v: boolean) => void] {
  const id = useId();
  const [checked, setChecked] = useState<TugCheckedState>(initial);
  return [id, checked, setChecked];
}

export function GalleryCheckbox() {
  const [focusAId, focusA, setFocusA] = useBoundCheck(false);
  const [focusBId, focusB, setFocusB] = useBoundCheck(true);
  const [smId, sm, setSm] = useBoundCheck(true);
  const [mdId, md, setMd] = useBoundCheck(true);
  const [offId, off, setOff] = useBoundCheck(false);
  const [onId, on, setOn] = useBoundCheck(true);
  const [mixedId, mixed, setMixed] = useBoundCheck("indeterminate");
  const [bareId, bare, setBare] = useBoundCheck(true);

  const { ResponderScope, responderRef } = useResponderForm({
    toggle: {
      [focusAId]: setFocusA,
      [focusBId]: setFocusB,
      [smId]: setSm,
      [mdId]: setMd,
      [offId]: setOff,
      [onId]: setOn,
      [mixedId]: setMixed,
      [bareId]: setBare,
    },
  });

  return (
    <ResponderScope>
    <div
      className="cg-content"
      data-testid="gallery-checkbox"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >
      {/* ---- Focus Language ---- */}
      {/* First, so the focusables sit above the fold for native clicks. One
          focus group drives the engine Tab walk in this card: the ring shows
          on keyboard focus, Space toggles, and a mouse click leaves no ring. */}
      <div className="cg-section" data-testid="checkbox-focus-demo">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title" data-testid="checkbox-focus-title">Focus Language</TugLabel>
        <div style={{ display: "flex", gap: "16px", alignItems: "center" }}>
          <TugCheckbox
            checked={focusA}
            senderId={focusAId}
            label="Focus A"
            focusGroup="gallery-checkbox-focus"
            focusOrder={0}
            data-testid="checkbox-focus-a"
          />
          <TugCheckbox
            checked={focusB}
            senderId={focusBId}
            label="Focus B"
            focusGroup="gallery-checkbox-focus"
            focusOrder={1}
            data-testid="checkbox-focus-b"
          />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Sizes ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Sizes</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <TugCheckbox size="sm" checked={sm} senderId={smId} label="sm" />
          <TugCheckbox checked={md} senderId={mdId} label="md (default)" />
        </div>
      </div>

      <TugSeparator />

      {/* ---- States ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">States</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <TugCheckbox checked={off} senderId={offId} label={`Unchecked → ${String(off)}`} />
          <TugCheckbox checked={on} senderId={onId} label={`Checked → ${String(on)}`} />
          <TugCheckbox checked={mixed} senderId={mixedId} label={`Indeterminate → ${String(mixed)}`} />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Without a label ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Without a Label</TugLabel>
        <TugLabel size="2xs" volume="calm">A checkbox in a row that names it elsewhere carries an `aria-label` instead.</TugLabel>
        <div style={{ display: "flex", gap: "16px", alignItems: "center" }}>
          <TugCheckbox size="sm" checked={bare} senderId={bareId} aria-label="Include this file" />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Disabled ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <TugCheckbox disabled checked={false} label="Disabled unchecked" />
          <TugCheckbox disabled checked label="Disabled checked" />
          <TugCheckbox disabled checked="indeterminate" label="Disabled indeterminate" />
        </div>
      </div>
    </div>
    </ResponderScope>
  );
}
