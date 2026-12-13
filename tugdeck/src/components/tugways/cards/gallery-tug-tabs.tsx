/**
 * gallery-tug-tabs.tsx — the tabs family page for the Component Gallery.
 *
 * A horizontal `TugTabs` over a fixed set, and a `TugTabView` with its
 * vertical list and the selected panel. Each reports its selection through
 * the responder chain's `selectTab`.
 *
 * @shows tug-tabs
 * @shows tug-tab-view
 * @module components/tugways/cards/gallery-tug-tabs
 */

import React, { useId, useState } from "react";
import { TugTabs, renderTabIcon, type TugTabsItem } from "@/components/tugways/tug-tabs";
import { TugTabView, TugTabViewItem } from "@/components/tugways/tug-tab-view";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const DEMO_FIXED_TABS: readonly TugTabsItem[] = [
  { value: "one", label: "One", icon: renderTabIcon("Diamond") },
  { value: "two", label: "Two", icon: renderTabIcon("Star") },
  { value: "three", label: "Three", icon: renderTabIcon("Circle") },
  { value: "four", label: "Disabled", icon: renderTabIcon(undefined), disabled: true },
];

/** A horizontal `TugTabs` over a fixed set, its selection in local state. */
export function TugTabsDemo() {
  const [value, setValue] = useState("one");
  const senderId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectTab: { [senderId]: setValue },
  });
  return (
    <ResponderScope>
      <div ref={responderRef as (el: HTMLDivElement | null) => void}>
        <TugTabs
          items={DEMO_FIXED_TABS}
          value={value}
          senderId={senderId}
          focusGroup="gallery-tugtabs-focus"
          data-testid="gallery-tugtabs"
        />
        <TugLabel size="2xs" volume="calm">{`Selected: ${value}`}</TugLabel>
      </div>
    </ResponderScope>
  );
}

/** A `TugTabView`: the vertical list and the selected panel. */
export function TugTabViewDemo() {
  const [value, setValue] = useState("general");
  const senderId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectTab: { [senderId]: setValue },
  });
  return (
    <ResponderScope>
      <div
        ref={responderRef as (el: HTMLDivElement | null) => void}
        style={{ height: 220 }}
        data-testid="gallery-tugtabview"
      >
        <TugTabView value={value} senderId={senderId} focusGroup="gallery-tugtabview-focus">
          <TugTabViewItem value="general" label="General" icon={renderTabIcon("Settings")}>
            <TugLabel size="sm">The General panel.</TugLabel>
          </TugTabViewItem>
          <TugTabViewItem value="appearance" label="Appearance" icon={renderTabIcon("Palette")}>
            <TugLabel size="sm">The Appearance panel.</TugLabel>
          </TugTabViewItem>
          <TugTabViewItem value="advanced" label="Advanced" icon={renderTabIcon(undefined)} disabled>
            <TugLabel size="sm">Never shown.</TugLabel>
          </TugTabViewItem>
        </TugTabView>
      </div>
    </ResponderScope>
  );
}

// ---------------------------------------------------------------------------
// GalleryTabBar
// ---------------------------------------------------------------------------

/** The tabs family page. */
export function GalleryTugTabs() {
  return (
    <div className="cg-content" data-testid="gallery-tug-tabs">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">TugTabs — a fixed set</TugLabel>
        <TugTabsDemo />
      </div>
      <TugSeparator />
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">TugTabView — a vertical list</TugLabel>
        <TugTabViewDemo />
      </div>
    </div>
  );
}
