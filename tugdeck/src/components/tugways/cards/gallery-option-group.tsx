/**
 * gallery-option-group.tsx -- TugSegmentedControl (multiple selection) demo tab
 * for the Component Gallery.
 *
 * Shows `TugSegmentedControl selection="multiple"` in all sizes, roles,
 * disabled states, and inside a disabled TugBox cascade. Each item toggles
 * independently.
 *
 * Multiple selection allows zero or more items on at once; single selection
 * (`gallery-choice-group.tsx`) enforces exactly one.
 *
 * Rules of Tugways compliance:
 *   - No root.render() after initial mount [D40, D42]
 *
 * @module components/tugways/cards/gallery-option-group
 */

import React, { useId, useState } from "react";
import {
  Bold,
  Italic,
  Underline,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  List,
  LayoutGrid,
  Table,
} from "lucide-react";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import type { TugSegmentedControlRole } from "@/components/tugways/tug-segmented-control";
import { TugBox } from "@/components/tugways/tug-box";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { useSavedComponentState } from "@/components/tugways/use-component-state-preservation";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const ROLE_ENTRIES: Array<{ role: TugSegmentedControlRole | undefined; label: string }> = [
  { role: undefined,   label: "accent (default)" },
  { role: "action",    label: "action" },
  { role: "success",   label: "success" },
  { role: "danger",    label: "danger" },
];

// ---------------------------------------------------------------------------
// GalleryOptionGroup
// ---------------------------------------------------------------------------

export function GalleryOptionGroup() {
  // Section 1: Icon Only — B/I/U text formatting
  // The format-toolbar instance opts into [A9] state preservation
  // under key `option-format`; its parent React state must also seed
  // from the saved value at mount, otherwise the controlled
  // `value={formatValue}` prop would overwrite the saved value on
  // captureState. See AT0030 fixture contract.
  const savedOptionFormat = useSavedComponentState<{ value?: string[] }>(
    "option-format",
  );
  const [formatValue, setFormatValue] = useState<string[]>(
    () =>
      Array.isArray(savedOptionFormat?.value)
        ? (savedOptionFormat.value as string[])
        : ["bold"],
  );

  // Focus Language section — authored into a focus group so the engine drives Tab.
  // Starts empty so the test can prove Space toggles the focused item on.
  const [focusValue, setFocusValue] = useState<string[]>([]);

  // Section 2: Icon + Label — alignment toolbar
  const [alignValue, setAlignValue] = useState<string[]>(["left"]);

  // Section 3: Sizes — xs, sm, md, lg each with List/LayoutGrid/Table
  const [xsValue, setXsValue] = useState<string[]>(["list"]);
  const [smValue, setSmValue] = useState<string[]>(["list"]);
  const [mdValue, setMdValue] = useState<string[]>(["list"]);
  const [lgValue, setLgValue] = useState<string[]>(["list"]);

  // Section 4: Roles — one state per role entry
  const [roleValues, setRoleValues] = useState<Record<string, string[]>>(() => ({
    "accent (default)": ["b"],
    "action":           ["b"],
    "success":          ["b"],
    "danger":           ["b"],
  }));

  // Section 5: Disabled — group disabled and individual items disabled
  const [partialValue, setPartialValue] = useState<string[]>(["bold"]);

  // Section 6: TugBox cascade
  const [cascadeValue, setCascadeValue] = useState<string[]>(["bold", "italic"]);

  // Section 7: Ghost emphasis. Mirrors the single-selection ghost variant;
  // designed for action-row composition next to ghost-style push
  // buttons.
  const [ghostFormatValue, setGhostFormatValue] = useState<string[]>(["bold"]);
  const [ghostAlignValue, setGhostAlignValue] = useState<string[]>(["left"]);
  const [ghostSizeXsValue, setGhostSizeXsValue] = useState<string[]>(["bold"]);
  const [ghostSizeSmValue, setGhostSizeSmValue] = useState<string[]>(["bold"]);
  const [ghostSizeMdValue, setGhostSizeMdValue] = useState<string[]>(["bold"]);

  // L11 migration via useResponderForm — see gallery-checkbox.tsx for the
  // annotated reference. TugSegmentedControl dispatches `setValue` with a
  // `string[]` payload, so the bindings go in the `setValueStringArray`
  // slot. Gensym'd sender ids per control.
  //
  // TugSegmentedControl also dispatches `focusNext`/`focusPrevious` on
  // arrow-key roving focus. This card doesn't handle those — they
  // flow through the chain unhandled, which is fine.
  const focusId = useId();
  const formatId = useId();
  const alignId = useId();
  const xsId = useId();
  const smId = useId();
  const mdId = useId();
  const lgId = useId();
  const partialId = useId();
  const cascadeId = useId();
  const ghostFormatId = useId();
  const ghostAlignId = useId();
  const ghostSizeXsId = useId();
  const ghostSizeSmId = useId();
  const ghostSizeMdId = useId();
  const roleBaseId = useId();
  const roleIds: Record<string, string> = Object.fromEntries(
    ROLE_ENTRIES.map(({ label }) => [label, `${roleBaseId}-${label}`]),
  );

  const setValueStringArrayBindings: Record<string, (v: string[]) => void> = {
    [focusId]: setFocusValue,
    [formatId]: setFormatValue,
    [alignId]: setAlignValue,
    [xsId]: setXsValue,
    [smId]: setSmValue,
    [mdId]: setMdValue,
    [lgId]: setLgValue,
    [partialId]: setPartialValue,
    [cascadeId]: setCascadeValue,
    [ghostFormatId]: setGhostFormatValue,
    [ghostAlignId]: setGhostAlignValue,
    [ghostSizeXsId]: setGhostSizeXsValue,
    [ghostSizeSmId]: setGhostSizeSmValue,
    [ghostSizeMdId]: setGhostSizeMdValue,
  };
  for (const { label } of ROLE_ENTRIES) {
    setValueStringArrayBindings[roleIds[label]] = (v: string[]) =>
      setRoleValues((prev) => ({ ...prev, [label]: v }));
  }

  const { ResponderScope, responderRef } = useResponderForm({
    setValueStringArray: setValueStringArrayBindings,
  });

  return (
    <ResponderScope>
    <div
      className="cg-content"
      data-testid="gallery-option-group"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >

      {/* ---- Focus Language ---- */}
      {/* First section so the items sit above the fold for native clicks. The
          group is authored into a focus group, so the engine drives Tab in this
          card: Tab lands the key view on the focused item (ring on keyboard
          focus), arrows rove focus locally, and Space/Enter toggles the focused
          item (focus is separate from selection — multi-select). */}
      <div className="cg-section" data-testid="option-focus-demo">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title" data-testid="option-focus-title">Focus Language</TugLabel>
        {/* Plain block wrapper so the inline-grid group stays content-width
            instead of being stretched by `.cg-section`'s column flex (a stretched
            1fr grid distributes fractional width and shifts on resize). */}
        <div>
          <TugSegmentedControl selection="multiple"
            value={focusValue}
            senderId={focusId}
            aria-label="Focus language option group"
            focusGroup="gallery-option-focus"
            focusOrder={0}
            items={[
              { value: "alpha", label: "Alpha" },
              { value: "beta",  label: "Beta" },
              { value: "gamma", label: "Gamma" },
            ]}
          />
        </div>
      </div>

      <TugSeparator />

      {/* ---- Icon Only (Text Formatting) ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Icon Only (Text Formatting)</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ fontSize: "0.8125rem", color: "var(--tug7-element-field-text-normal-label-rest)" }}>
            Classic B/I/U toolbar — each item toggles independently.
          </div>
          <TugSegmentedControl selection="multiple"
            value={formatValue}
            senderId={formatId}
            aria-label="Text formatting"
            componentStatePreservationKey="option-format"
            data-testid="gallery-option-persistent"
            items={[
              { value: "bold",      icon: <Bold />,      "aria-label": "Bold" },
              { value: "italic",    icon: <Italic />,    "aria-label": "Italic" },
              { value: "underline", icon: <Underline />, "aria-label": "Underline" },
            ]}
          />
          <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)" }}>
            Active:{" "}
            <strong>
              {formatValue.length === 0 ? "none" : formatValue.join(", ")}
            </strong>
          </div>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Icon + Label (Alignment) ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Icon + Label</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ fontSize: "0.8125rem", color: "var(--tug7-element-field-text-normal-label-rest)" }}>
            Alignment toolbar — icon and label together.
          </div>
          <TugSegmentedControl selection="multiple"
            value={alignValue}
            senderId={alignId}
            aria-label="Text alignment"
            items={[
              { value: "left",    label: "Left",    icon: <AlignLeft /> },
              { value: "center",  label: "Center",  icon: <AlignCenter /> },
              { value: "right",   label: "Right",   icon: <AlignRight /> },
              { value: "justify", label: "Justify", icon: <AlignJustify /> },
            ]}
          />
          <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)" }}>
            Active:{" "}
            <strong>
              {alignValue.length === 0 ? "none" : alignValue.join(", ")}
            </strong>
          </div>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Sizes ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Sizes</TugLabel>
        <div style={{ display: "flex", flexDirection: "row", gap: "32px", alignItems: "flex-start" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>xs</div>
            <TugSegmentedControl selection="multiple"
              size="xs"
              value={xsValue}
              senderId={xsId}
              aria-label="Extra-small option group"
              items={[
                { value: "list",   icon: <List />,       "aria-label": "List" },
                { value: "grid",   icon: <LayoutGrid />, "aria-label": "Grid" },
                { value: "table",  icon: <Table />,      "aria-label": "Table" },
              ]}
            />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>sm</div>
            <TugSegmentedControl selection="multiple"
              size="sm"
              value={smValue}
              senderId={smId}
              aria-label="Small option group"
              items={[
                { value: "list",   icon: <List />,       "aria-label": "List" },
                { value: "grid",   icon: <LayoutGrid />, "aria-label": "Grid" },
                { value: "table",  icon: <Table />,      "aria-label": "Table" },
              ]}
            />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>md</div>
            <TugSegmentedControl selection="multiple"
              size="md"
              value={mdValue}
              senderId={mdId}
              aria-label="Medium option group"
              items={[
                { value: "list",   icon: <List />,       "aria-label": "List" },
                { value: "grid",   icon: <LayoutGrid />, "aria-label": "Grid" },
                { value: "table",  icon: <Table />,      "aria-label": "Table" },
              ]}
            />
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>lg</div>
            <TugSegmentedControl selection="multiple"
              size="lg"
              value={lgValue}
              senderId={lgId}
              aria-label="Large option group"
              items={[
                { value: "list",   icon: <List />,       "aria-label": "List" },
                { value: "grid",   icon: <LayoutGrid />, "aria-label": "Grid" },
                { value: "table",  icon: <Table />,      "aria-label": "Table" },
              ]}
            />
          </div>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Roles ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Roles</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {ROLE_ENTRIES.map(({ role, label }) => (
            <div key={label} style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: "16px" }}>
              <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", width: "120px", flexShrink: 0 }}>
                {label}
              </div>
              <TugSegmentedControl selection="multiple"
                role={role}
                value={roleValues[label]}
                senderId={roleIds[label]}
                aria-label={`${label} option group`}
                items={[
                  { value: "b", icon: <Bold />,      "aria-label": "Bold" },
                  { value: "i", icon: <Italic />,    "aria-label": "Italic" },
                  { value: "u", icon: <Underline />, "aria-label": "Underline" },
                ]}
              />
            </div>
          ))}
        </div>
      </div>

      <TugSeparator />

      {/* ---- Disabled ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>
              group disabled (selected items still visible)
            </div>
            <TugSegmentedControl selection="multiple"
              disabled
              value={["bold", "italic"]}
              aria-label="Disabled option group"
              items={[
                { value: "bold",      icon: <Bold />,      "aria-label": "Bold" },
                { value: "italic",    icon: <Italic />,    "aria-label": "Italic" },
                { value: "underline", icon: <Underline />, "aria-label": "Underline" },
              ]}
            />
          </div>
          <div>
            <div style={{ fontSize: "0.75rem", color: "var(--tug7-element-field-text-normal-label-rest)", marginBottom: "6px" }}>
              individual items disabled
            </div>
            <TugSegmentedControl selection="multiple"
              value={partialValue}
              senderId={partialId}
              aria-label="Partial disabled option group"
              items={[
                { value: "bold",      icon: <Bold />,      "aria-label": "Bold" },
                { value: "italic",    icon: <Italic />,    "aria-label": "Italic (disabled)", disabled: true },
                { value: "underline", icon: <Underline />, "aria-label": "Underline" },
              ]}
            />
          </div>
        </div>
      </div>

      <TugSeparator />

      {/* ---- TugBox Cascade ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">TugBox Cascade</TugLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ fontSize: "0.8125rem", color: "var(--tug7-element-field-text-normal-label-rest)" }}>
            TugSegmentedControl inside a disabled TugBox — all items inherit the disabled state.
          </div>
          <TugBox disabled label="Formatting Options" variant="bordered">
            <TugSegmentedControl selection="multiple"
              value={cascadeValue}
              senderId={cascadeId}
              aria-label="Cascaded disabled option group"
              items={[
                { value: "bold",      icon: <Bold />,      "aria-label": "Bold" },
                { value: "italic",    icon: <Italic />,    "aria-label": "Italic" },
                { value: "underline", icon: <Underline />, "aria-label": "Underline" },
              ]}
            />
          </TugBox>
        </div>
      </div>

      <TugSeparator />

      {/* ---- Ghost emphasis ---- */}
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Emphasis: ghost</TugLabel>
        <p
          style={{
            margin: "0 0 16px",
            fontSize: "0.75rem",
            color: "var(--tug7-element-field-text-normal-label-rest)",
            lineHeight: 1.5,
            maxWidth: "44rem",
          }}
        >
          Quiet variant mirroring{" "}
          <code>TugSegmentedControl emphasis="ghost"</code>. Drops the framing
          pill, paints the on-state with{" "}
          <code>--tug7-surface-control-primary-ghost-action-hover</code>, and
          applies uppercase + 0.06em letter-spacing matching{" "}
          <code>tug-push-button.css</code>. Role-driven coloring is
          suppressed; pipes between items retire.
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: "24px" }}>
          {/* Default vs ghost side-by-side at 2xs */}
          <div>
            <div
              style={{
                fontSize: "0.75rem",
                color: "var(--tug7-element-field-text-normal-label-rest)",
                marginBottom: "6px",
              }}
            >
              default vs ghost @ <code>size="2xs"</code> (icon + label, B/I/U)
            </div>
            <div
              style={{
                display: "flex",
                flexDirection: "row",
                gap: "32px",
                alignItems: "center",
              }}
            >
              <TugSegmentedControl selection="multiple"
                size="2xs"
                value={ghostFormatValue}
                senderId={ghostFormatId}
                aria-label="Text formatting (default)"
                items={[
                  { value: "bold", label: "Bold", icon: <Bold /> },
                  { value: "italic", label: "Italic", icon: <Italic /> },
                  { value: "underline", label: "Underline", icon: <Underline /> },
                ]}
              />
              <TugSegmentedControl selection="multiple"
                size="2xs"
                emphasis="ghost"
                value={ghostFormatValue}
                senderId={ghostFormatId}
                aria-label="Text formatting (ghost)"
                items={[
                  { value: "bold", label: "Bold", icon: <Bold /> },
                  { value: "italic", label: "Italic", icon: <Italic /> },
                  { value: "underline", label: "Underline", icon: <Underline /> },
                ]}
              />
            </div>
          </div>

          {/* Ghost icon-only at 2xs — verify the framing-less treatment
              reads cleanly even without labels. */}
          <div>
            <div
              style={{
                fontSize: "0.75rem",
                color: "var(--tug7-element-field-text-normal-label-rest)",
                marginBottom: "6px",
              }}
            >
              icon-only — alignment toolbar at <code>size="2xs"</code>
            </div>
            <TugSegmentedControl selection="multiple"
              size="2xs"
              emphasis="ghost"
              value={ghostAlignValue}
              senderId={ghostAlignId}
              aria-label="Text alignment (ghost)"
              items={[
                { value: "left", icon: <AlignLeft />, "aria-label": "Left" },
                { value: "center", icon: <AlignCenter />, "aria-label": "Center" },
                { value: "right", icon: <AlignRight />, "aria-label": "Right" },
                { value: "justify", icon: <AlignJustify />, "aria-label": "Justify" },
              ]}
            />
          </div>

          {/* Ghost across sizes — same as choice-group: the variant works
              at every scale, not just 2xs. */}
          <div>
            <div
              style={{
                fontSize: "0.75rem",
                color: "var(--tug7-element-field-text-normal-label-rest)",
                marginBottom: "6px",
              }}
            >
              ghost across sizes (xs / sm / md)
            </div>
            <div
              style={{
                display: "flex",
                flexDirection: "row",
                gap: "32px",
                alignItems: "center",
              }}
            >
              <TugSegmentedControl selection="multiple"
                size="xs"
                emphasis="ghost"
                value={ghostSizeXsValue}
                senderId={ghostSizeXsId}
                aria-label="Ghost xs"
                items={[
                  { value: "bold", label: "Bold", icon: <Bold /> },
                  { value: "italic", label: "Italic", icon: <Italic /> },
                  { value: "underline", label: "Underline", icon: <Underline /> },
                ]}
              />
              <TugSegmentedControl selection="multiple"
                size="sm"
                emphasis="ghost"
                value={ghostSizeSmValue}
                senderId={ghostSizeSmId}
                aria-label="Ghost sm"
                items={[
                  { value: "bold", label: "Bold", icon: <Bold /> },
                  { value: "italic", label: "Italic", icon: <Italic /> },
                  { value: "underline", label: "Underline", icon: <Underline /> },
                ]}
              />
              <TugSegmentedControl selection="multiple"
                size="md"
                emphasis="ghost"
                value={ghostSizeMdValue}
                senderId={ghostSizeMdId}
                aria-label="Ghost md"
                items={[
                  { value: "bold", label: "Bold", icon: <Bold /> },
                  { value: "italic", label: "Italic", icon: <Italic /> },
                  { value: "underline", label: "Underline", icon: <Underline /> },
                ]}
              />
            </div>
          </div>

          {/* Disabled — ghost variant honors disabled. */}
          <div>
            <div
              style={{
                fontSize: "0.75rem",
                color: "var(--tug7-element-field-text-normal-label-rest)",
                marginBottom: "6px",
              }}
            >
              disabled — items dim; on-state items keep their rest fill
            </div>
            <TugSegmentedControl selection="multiple"
              size="2xs"
              emphasis="ghost"
              disabled
              value={["bold"]}
              aria-label="Disabled ghost formatting"
              items={[
                { value: "bold", label: "Bold", icon: <Bold /> },
                { value: "italic", label: "Italic", icon: <Italic /> },
                { value: "underline", label: "Underline", icon: <Underline /> },
              ]}
            />
          </div>
        </div>
      </div>

    </div>
    </ResponderScope>
  );
}
