/**
 * gallery-radio-group.tsx -- TugRadioGroup as the app uses it.
 *
 * The app's radio groups are vertical, `md`, controlled, and report through
 * the chain: a `senderId`, a `selectValue` dispatch, and the page's
 * responder setting the value the group reads back [L11]. Their items carry
 * a muted description line (a permission scope, a choice in a sheet). No
 * call site passes a role, a size other than `md`, or a horizontal
 * orientation.
 *
 * @shows tug-radio-group
 *
 * @module components/tugways/cards/gallery-radio-group
 */

import React, { useId, useState } from "react";
import { TugRadioGroup, TugRadioItem } from "@/components/tugways/tug-radio-group";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

export function GalleryRadioGroup() {
  const [focusValue, setFocusValue] = useState("a");
  const [scopeValue, setScopeValue] = useState("once");
  const [disabledValue, setDisabledValue] = useState("b");

  const radioFocusId = useId();
  const radioScopeId = useId();
  const radioDisabledId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [radioFocusId]: setFocusValue,
      [radioScopeId]: setScopeValue,
      [radioDisabledId]: setDisabledValue,
    },
  });

  return (
    <ResponderScope>
    <div
      className="cg-content"
      data-testid="gallery-radio-group"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >
      {/* ---- Focus Language ---- */}
      {/* First, so the items sit above the fold for native clicks. The group
          is authored into a focus group, so the engine drives Tab in this
          card: Tab lands the key view on the checked item (ring on keyboard
          focus), and arrows rove and select. */}
      <div className="cg-section" data-testid="radio-focus-demo">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title" data-testid="radio-focus-title">Focus Language</TugLabel>
        <TugRadioGroup
          value={focusValue}
          senderId={radioFocusId}
          aria-label="Focus language radio group"
          focusGroup="gallery-radio-focus"
          focusOrder={0}
        >
          <TugRadioItem value="a">Alpha</TugRadioItem>
          <TugRadioItem value="b">Beta</TugRadioItem>
          <TugRadioItem value="c">Gamma</TugRadioItem>
        </TugRadioGroup>
      </div>

      <TugSeparator />

      {/* ---- Descriptions ---- */}
      <div className="cg-section" data-testid="radio-descriptions-demo">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Descriptions</TugLabel>
        <TugLabel size="2xs" volume="calm">Each item may carry a muted second line saying what choosing it does.</TugLabel>
        <TugRadioGroup value={scopeValue} senderId={radioScopeId} aria-label="Permission scope">
          <TugRadioItem value="once" description="Allow this single invocation. No rule is added.">Allow once</TugRadioItem>
          <TugRadioItem value="session" description="Allow until this session ends.">Allow for this session</TugRadioItem>
          <TugRadioItem value="project" description="Add a rule for this project.">Allow for this project</TugRadioItem>
        </TugRadioGroup>
      </div>

      <TugSeparator />

      {/* ---- Disabled ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <TugRadioGroup disabled value={disabledValue} senderId={radioDisabledId} aria-label="Disabled group">
          <TugRadioItem value="a">Alpha</TugRadioItem>
          <TugRadioItem value="b">Beta (selected)</TugRadioItem>
          <TugRadioItem value="c">Gamma</TugRadioItem>
        </TugRadioGroup>
      </div>
    </div>
    </ResponderScope>
  );
}
