/**
 * gallery-tug-state-mark.tsx — `TugStateMark` demo tab for the Component
 * Gallery.
 *
 * Shows the four tones in the `line` and `band` layouts, a band with
 * something to do and one with nothing, and the `run` layout inside a
 * sentence of its host's.
 *
 * @shows tug-state-mark
 *
 * @module components/tugways/cards/gallery-tug-state-mark
 */

import React from "react";
import { CirclePause, Loader, MessageCircleQuestion, TriangleAlert } from "lucide-react";

import { TugLabel } from "@/components/tugways/tug-label";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSeparator } from "@/components/tugways/tug-separator";
import { TugStateMark, type TugStateMarkTone } from "@/components/tugways/tug-state-mark";

const STATES: { tone: TugStateMarkTone; icon: React.ReactNode; label: string; why: string }[] = [
  { tone: "default", icon: <CirclePause />, label: "You stopped it", why: "in implement" },
  { tone: "danger", icon: <TriangleAlert />, label: "Stalled", why: "in implement, it went quiet" },
  { tone: "caution", icon: <MessageCircleQuestion />, label: "Asked", why: "waiting on your answer" },
  { tone: "active", icon: <Loader />, label: "Compacting", why: "context, 1m24s" },
];

export function GalleryTugStateMark() {
  return (
    <div className="cg-content" data-testid="gallery-tug-state-mark">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Line — the default</TugLabel>
        {STATES.map(({ tone, icon, label, why }) => (
          <TugStateMark key={tone} tone={tone} icon={icon} label={label} description={why} />
        ))}
        <TugStateMark
          labelGives
          tone="active"
          icon={<Loader />}
          label="A label in somebody's own words gives way where the line is short, and the description after it keeps the whole of its width however long the words before it run on"
          description="1m24s"
        />
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Band — layout=band</TugLabel>
        {STATES.map(({ tone, icon, label, why }) => (
          <TugStateMark
            key={tone}
            layout="band"
            tone={tone}
            icon={icon}
            label={label}
            description={why}
            trailing={
              <TugPushButton size="2xs" subtype="text" emphasis="ghost">
                {tone === "active" ? "Stop" : "Resume"}
              </TugPushButton>
            }
          />
        ))}
        <TugStateMark
          layout="band"
          tone="danger"
          icon={<TriangleAlert />}
          label="Audit did not mark"
          description="in audit, a band with nothing to do about it has no trailing edge, and a long description elides"
        />
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Run — layout=run</TugLabel>
        <TugStateMark layout="run" tone="active" icon={<Loader />} label="Compacting" description="context" />
      </div>
    </div>
  );
}
