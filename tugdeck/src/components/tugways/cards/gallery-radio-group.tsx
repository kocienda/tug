/**
 * gallery-radio-group.tsx -- TugRadioGroup demo tab for the Component Gallery.
 *
 * Shows TugRadioGroup in all sizes, orientations, roles, with labels, and
 * with disabled items/groups.
 *
 * Rules of Tugways compliance:
 *   - No root.render() after initial mount [D40, D42]
 *
 * @module components/tugways/cards/gallery-radio-group
 */

import React, { useId, useState } from "react";
import { TugRadioGroup, TugRadioItem } from "@/components/tugways/tug-radio-group";
import type { TugRadioRole } from "@/components/tugways/tug-radio-group";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { useSavedComponentState } from "@/components/tugways/use-component-state-preservation";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ALL_ROLES: TugRadioRole[] = [
  "option",
  "action",
  "agent",
  "data",
  "success",
  "caution",
  "danger",
];

// ---------------------------------------------------------------------------
// GalleryRadioGroup
// ---------------------------------------------------------------------------

export function GalleryRadioGroup() {
  // The `md` instance opts into [A9] state preservation under key
  // `radio-md`; its parent React state must also seed from the saved
  // value at mount, otherwise the controlled `value={sizeMdValue}`
  // prop overwrites the child's saved internalValue when
  // captureState fires on the next save. See AT0030 fixture contract.
  const savedRadioMd = useSavedComponentState<{ value?: string }>("radio-md");

  // Controlled state for interactive sections
  const [sizeSmValue, setSizeSmValue] = useState("b");
  const [sizeMdValue, setSizeMdValue] = useState<string>(
    () => (typeof savedRadioMd?.value === "string" ? savedRadioMd.value : "b"),
  );
  const [sizeLgValue, setSizeLgValue] = useState("b");
  // Two-line (description) demo — one group per size so the label + description
  // text scale is visible side by side.
  const [descSmValue, setDescSmValue] = useState("once");
  const [descMdValue, setDescMdValue] = useState("once");
  const [descLgValue, setDescLgValue] = useState("once");
  const [horzValue, setHorzValue] = useState("option-2");
  const [vertValue, setVertValue] = useState("option-2");
  const [labeledValue, setLabeledValue] = useState("email");
  const [disabledGroupValue, setDisabledGroupValue] = useState("b");
  // Focus Language: a radio group authored into a focus group so the engine drives Tab.
  const [focusValue, setFocusValue] = useState("a");

  // L11 migration via useResponderForm — see gallery-checkbox.tsx for the
  // annotated reference. Gensym'd sender ids for every radio group.
  const radioSmId = useId();
  const radioMdId = useId();
  const radioLgId = useId();
  const radioDescSmId = useId();
  const radioDescMdId = useId();
  const radioDescLgId = useId();
  const radioHorzId = useId();
  const radioVertId = useId();
  const radioLabeledId = useId();
  const radioDisabledId = useId();
  const radioFocusId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [radioFocusId]: setFocusValue,
      [radioSmId]: setSizeSmValue,
      [radioMdId]: setSizeMdValue,
      [radioLgId]: setSizeLgValue,
      [radioDescSmId]: setDescSmValue,
      [radioDescMdId]: setDescMdValue,
      [radioDescLgId]: setDescLgValue,
      [radioHorzId]: setHorzValue,
      [radioVertId]: setVertValue,
      [radioLabeledId]: setLabeledValue,
      [radioDisabledId]: setDisabledGroupValue,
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
      {/* First section so the items sit above the fold for native clicks. The
          group is authored into a focus group, so the engine drives Tab in this
          card: Tab lands the key view on the checked item (ring on keyboard
          focus), and arrows rove + select locally. */}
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

      {/* ---- Sizes ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Sizes</TugLabel>
        <div style={{ display: "flex", flexDirection: "row", gap: "32px", alignItems: "flex-start" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>sm</div>
            <TugRadioGroup size="sm" value={sizeSmValue} senderId={radioSmId} aria-label="Small radio group">
              <TugRadioItem value="a">Alpha</TugRadioItem>
              <TugRadioItem value="b">Beta</TugRadioItem>
              <TugRadioItem value="c">Gamma</TugRadioItem>
            </TugRadioGroup>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>md</div>
            <TugRadioGroup
              size="md"
              value={sizeMdValue}
              senderId={radioMdId}
              aria-label="Medium radio group"
              componentStatePreservationKey="radio-md"
              data-testid="gallery-radio-persistent"
            >
              <TugRadioItem value="a">Alpha</TugRadioItem>
              <TugRadioItem value="b">Beta</TugRadioItem>
              <TugRadioItem value="c">Gamma</TugRadioItem>
            </TugRadioGroup>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>lg</div>
            <TugRadioGroup size="lg" value={sizeLgValue} senderId={radioLgId} aria-label="Large radio group">
              <TugRadioItem value="a">Alpha</TugRadioItem>
              <TugRadioItem value="b">Beta</TugRadioItem>
              <TugRadioItem value="c">Gamma</TugRadioItem>
            </TugRadioGroup>
          </div>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Descriptions (two-line items) ---- */}
      {/* A radio row may carry a muted second line — the label + description
          both scale with the group size (the PermissionDialog scope uses lg). */}
      <div className="cg-section" data-testid="radio-descriptions-demo">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Descriptions (two-line)</TugLabel>
        <div style={{ display: "flex", flexDirection: "row", gap: "32px", alignItems: "flex-start" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>sm</div>
            <TugRadioGroup size="sm" value={descSmValue} senderId={radioDescSmId} aria-label="Small two-line radio group">
              <TugRadioItem value="once" description="Allow this single invocation. No rule is added.">Allow once</TugRadioItem>
              <TugRadioItem value="project" description="Add a rule for this project.">Allow for this project</TugRadioItem>
            </TugRadioGroup>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>md</div>
            <TugRadioGroup size="md" value={descMdValue} senderId={radioDescMdId} aria-label="Medium two-line radio group">
              <TugRadioItem value="once" description="Allow this single invocation. No rule is added.">Allow once</TugRadioItem>
              <TugRadioItem value="project" description="Add a rule for this project.">Allow for this project</TugRadioItem>
            </TugRadioGroup>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>lg</div>
            <TugRadioGroup size="lg" value={descLgValue} senderId={radioDescLgId} aria-label="Large two-line radio group">
              <TugRadioItem value="once" description="Allow this single invocation. No rule is added.">Allow once</TugRadioItem>
              <TugRadioItem value="project" description="Add a rule for this project.">Allow for this project</TugRadioItem>
            </TugRadioGroup>
          </div>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Orientations ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Orientations</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>horizontal</div>
            <TugRadioGroup
              orientation="horizontal"
              value={horzValue}
              senderId={radioHorzId}
              aria-label="Horizontal radio group"
            >
              <TugRadioItem value="option-1">Option 1</TugRadioItem>
              <TugRadioItem value="option-2">Option 2</TugRadioItem>
              <TugRadioItem value="option-3">Option 3</TugRadioItem>
            </TugRadioGroup>
          </div>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>vertical</div>
            <TugRadioGroup
              orientation="vertical"
              value={vertValue}
              senderId={radioVertId}
              aria-label="Vertical radio group"
            >
              <TugRadioItem value="option-1">Option 1</TugRadioItem>
              <TugRadioItem value="option-2">Option 2</TugRadioItem>
              <TugRadioItem value="option-3">Option 3</TugRadioItem>
            </TugRadioGroup>
          </div>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Roles ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Roles</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <TugRadioGroup defaultValue="on" aria-label="accent (default)">
            <TugRadioItem value="off">accent off</TugRadioItem>
            <TugRadioItem value="on">accent on</TugRadioItem>
          </TugRadioGroup>
          {ALL_ROLES.map((role) => (
            <TugRadioGroup key={role} role={role} defaultValue="on" aria-label={`${role} role`}>
              <TugRadioItem value="off">{role} off</TugRadioItem>
              <TugRadioItem value="on">{role} on</TugRadioItem>
            </TugRadioGroup>
          ))}
        </div>
      </div>

      <TugSeparator />

      {/* ---- Group Label ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Group Label</TugLabel>
        <TugRadioGroup
          label="Notification channel"
          name="notification-channel"
          value={labeledValue}
          senderId={radioLabeledId}
        >
          <TugRadioItem value="email">Email</TugRadioItem>
          <TugRadioItem value="push">Push notification</TugRadioItem>
          <TugRadioItem value="sms">SMS</TugRadioItem>
          <TugRadioItem value="slack">Slack</TugRadioItem>
        </TugRadioGroup>
      </div>

      <TugSeparator />

      {/* ---- Disabled ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>group disabled</div>
            <TugRadioGroup
              disabled
              value={disabledGroupValue}
              senderId={radioDisabledId}
              aria-label="Disabled group"
            >
              <TugRadioItem value="a">Alpha</TugRadioItem>
              <TugRadioItem value="b">Beta (selected)</TugRadioItem>
              <TugRadioItem value="c">Gamma</TugRadioItem>
            </TugRadioGroup>
          </div>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>individual item disabled</div>
            <TugRadioGroup defaultValue="b" aria-label="Partial disabled group">
              <TugRadioItem value="a">Alpha (enabled)</TugRadioItem>
              <TugRadioItem value="b">Beta (enabled, selected)</TugRadioItem>
              <TugRadioItem value="c" disabled>Gamma (disabled)</TugRadioItem>
              <TugRadioItem value="d" disabled>Delta (disabled)</TugRadioItem>
            </TugRadioGroup>
          </div>
        </div>
      </div>

    </div>
    </ResponderScope>
  );
}
