/**
 * gallery-tug-segmented-badge.tsx — `TugSegmentedBadge` page for the Component
 * Gallery.
 *
 * A choice among a few named things, each over what is known of it. Shown as
 * the app uses it: two engines with their versions, one of them cautioned; a
 * segment that cannot be chosen, with its reason on the second line; a
 * segment nothing is known of; and the whole badge disabled. It reports
 * `selectValue` through the responder chain, as `TugSegmentedControl` does.
 *
 * @shows tug-segmented-badge
 * @module components/tugways/cards/gallery-tug-segmented-badge
 */

import React, { useId, useState } from "react";

import {
  TugSegmentedBadge,
  type TugSegmentedBadgeItem,
} from "@/components/tugways/tug-segmented-badge";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";
import { useResponderForm } from "@/components/tugways/use-responder-form";

const VERSIONS: TugSegmentedBadgeItem[] = [
  { value: "claude", label: "Claude Code", detail: "2.1.311" },
  { value: "codex", label: "OpenAI Codex", detail: "0.179.0" },
];

const DRIFTED: TugSegmentedBadgeItem[] = [
  { value: "claude", label: "Claude Code", detail: "2.1.312 · 2 events", caution: true },
  { value: "codex", label: "OpenAI Codex", detail: "0.179.0" },
];

const UNAVAILABLE: TugSegmentedBadgeItem[] = [
  { value: "claude", label: "Claude Code", detail: "2.1.311" },
  {
    value: "codex",
    label: "OpenAI Codex",
    detail: "Not installed",
    disabled: true,
    tooltip: "Install Codex",
  },
];

const UNKNOWN: TugSegmentedBadgeItem[] = [
  { value: "claude", label: "Claude Code" },
  { value: "codex", label: "OpenAI Codex", detail: "0.179.0" },
];

export function GalleryTugSegmentedBadge() {
  const [versions, setVersions] = useState("claude");
  const [drifted, setDrifted] = useState("claude");
  const [unknown, setUnknown] = useState("codex");

  const versionsId = useId();
  const driftedId = useId();
  const unknownId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [versionsId]: setVersions, [driftedId]: setDrifted, [unknownId]: setUnknown },
  });

  return (
    <ResponderScope>
      <div
        className="cg-content"
        data-testid="gallery-tug-segmented-badge"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A name over what is known of it</TugLabel>
          <TugSegmentedBadge
            items={VERSIONS}
            value={versions}
            senderId={versionsId}
            aria-label="Engine"
            data-testid="gallery-segmented-badge-versions"
          />
        </div>

        <TugSeparator />

        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A detail to look into</TugLabel>
          <TugSegmentedBadge
            items={DRIFTED}
            value={drifted}
            senderId={driftedId}
            aria-label="Engine, with drift"
            data-testid="gallery-segmented-badge-caution"
          />
        </div>

        <TugSeparator />

        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A segment that cannot be chosen says why</TugLabel>
          <TugSegmentedBadge
            items={UNAVAILABLE}
            value="claude"
            aria-label="Engine, one unavailable"
            data-testid="gallery-segmented-badge-unavailable"
          />
        </div>

        <TugSeparator />

        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Nothing known, and disabled</TugLabel>
          <TugSegmentedBadge
            items={UNKNOWN}
            value={unknown}
            senderId={unknownId}
            aria-label="Engine, version unknown"
            data-testid="gallery-segmented-badge-unknown"
          />
          <TugSegmentedBadge
            items={VERSIONS}
            value="claude"
            disabled
            aria-label="Engine, disabled"
            data-testid="gallery-segmented-badge-disabled"
          />
        </div>
      </div>
    </ResponderScope>
  );
}
