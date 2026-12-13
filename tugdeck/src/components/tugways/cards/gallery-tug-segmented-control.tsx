/**
 * gallery-tug-segmented-control.tsx — `TugSegmentedControl` page for the
 * Component Gallery.
 *
 * A value picker, not a view switcher (that is `TugTabs`). Shown as the app
 * uses it: single selection at the sizes the app sets (`2xs`, `xs`, `sm`),
 * labelled, icon-only and icon with label, the `ghost` emphasis, a role, and
 * disabled; and multiple selection, where each segment toggles on its own. A
 * single control reports `selectValue` through the responder chain, a
 * multiple one `setValue` with the whole set.
 *
 * @shows tug-segmented-control
 * @module components/tugways/cards/gallery-tug-segmented-control
 */

import React, { useId, useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, Bold, Italic, Underline } from "lucide-react";

import {
  TugSegmentedControl,
  type TugSegmentedControlItem,
  type TugSegmentedControlSize,
} from "@/components/tugways/tug-segmented-control";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";
import { useResponderForm } from "@/components/tugways/use-responder-form";

const VIEW: TugSegmentedControlItem[] = [
  { value: "list", label: "List" },
  { value: "grid", label: "Grid" },
  { value: "columns", label: "Columns" },
];

const ALIGN: TugSegmentedControlItem[] = [
  { value: "left", icon: <AlignLeft size={14} />, "aria-label": "Align left" },
  { value: "center", icon: <AlignCenter size={14} />, "aria-label": "Align center" },
  { value: "right", icon: <AlignRight size={14} />, "aria-label": "Align right" },
];

const ALIGN_LABELLED: TugSegmentedControlItem[] = [
  { value: "left", label: "Left", icon: <AlignLeft size={12} /> },
  { value: "center", label: "Center", icon: <AlignCenter size={12} /> },
  { value: "right", label: "Right", icon: <AlignRight size={12} /> },
];

const STYLE: TugSegmentedControlItem[] = [
  { value: "bold", icon: <Bold size={14} />, "aria-label": "Bold" },
  { value: "italic", icon: <Italic size={14} />, "aria-label": "Italic" },
  { value: "underline", icon: <Underline size={14} />, "aria-label": "Underline" },
];

const SIZES: TugSegmentedControlSize[] = ["2xs", "xs", "sm"];
const ROW: React.CSSProperties = { display: "flex", gap: "16px", alignItems: "center", flexWrap: "wrap" };

export function GalleryTugSegmentedControl() {
  const [view, setView] = useState("list");
  const [align, setAlign] = useState("left");
  const [styles, setStyles] = useState<string[]>(["bold"]);

  const viewId = useId();
  const alignId = useId();
  const stylesId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [viewId]: setView, [alignId]: setAlign },
    setValueStringArray: { [stylesId]: setStyles },
  });

  return (
    <ResponderScope>
      <div
        className="cg-content"
        data-testid="gallery-tug-segmented-control"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Single selection — sizes</TugLabel>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", alignItems: "flex-start" }}>
            {SIZES.map((size) => (
              <div style={ROW} key={size}>
                <TugSegmentedControl items={VIEW} value={view} senderId={viewId} size={size} />
                <TugLabel size="2xs" volume="calm">{size}</TugLabel>
              </div>
            ))}
          </div>
        </div>

        <TugSeparator />

        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Icons, icons with labels, ghost, a role</TugLabel>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", alignItems: "flex-start" }}>
            <TugSegmentedControl items={ALIGN} value={align} senderId={alignId} size="sm" aria-label="Alignment" />
            <TugSegmentedControl items={ALIGN_LABELLED} value={align} senderId={alignId} size="sm" />
            <TugSegmentedControl items={VIEW} value={view} senderId={viewId} size="xs" emphasis="ghost" />
            <TugSegmentedControl items={VIEW} value={view} senderId={viewId} size="xs" role="action" />
          </div>
        </div>

        <TugSeparator />

        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Multiple selection — each segment toggles</TugLabel>
          <div style={ROW}>
            <TugSegmentedControl
              selection="multiple"
              items={STYLE}
              value={styles}
              senderId={stylesId}
              size="sm"
              aria-label="Text style"
            />
            <TugLabel size="2xs" volume="calm">{styles.length > 0 ? styles.join(", ") : "none"}</TugLabel>
          </div>
        </div>

        <TugSeparator />

        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Disabled</TugLabel>
          <TugSegmentedControl items={VIEW} value="grid" size="sm" disabled />
        </div>

        <TugSeparator />

        <TugLabel size="2xs" volume="calm" data-testid="gallery-tug-segmented-control-result">{`View: ${view} · Align: ${align}`}</TugLabel>
      </div>
    </ResponderScope>
  );
}
