/**
 * gallery-badge.tsx — the TugBadge page.
 *
 * Shows the badge as the app draws it: a small status pill in ghost, tinted
 * or outlined emphasis, at sizes 2xs through md. Ghost with the `inherit`
 * role is the commonest face — a quiet tag that takes the colour of the text
 * around it, as the transcript's end-state and the telemetry popovers use it.
 * Tinted pills carry a tone (the log levels, the find count), and outlined
 * ones mark a kind. One badge in the app is two lines, the find bar's
 * `RESULTS` count, a letter-spaced caption over its value.
 *
 * @shows tug-badge
 * @module components/tugways/cards/gallery-badge
 */

import React from "react";
import { ShieldAlert, Star } from "lucide-react";
import { TugBadge } from "@/components/tugways/tug-badge";
import type { TugBadgeEmphasis, TugBadgeRole, TugBadgeSize } from "@/components/tugways/tug-badge";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const SIZES: TugBadgeSize[] = ["2xs", "xs", "sm", "md"];
const EMPHASES: TugBadgeEmphasis[] = ["ghost", "tinted", "outlined"];
const ROLES: TugBadgeRole[] = ["inherit", "action", "accent", "data", "success", "caution", "danger"];

/** The devtools log's level pills: one emphasis and role per level. */
const LOG_LEVELS: { level: string; emphasis: TugBadgeEmphasis; role: TugBadgeRole }[] = [
  { level: "debug", emphasis: "ghost", role: "inherit" },
  { level: "info", emphasis: "tinted", role: "data" },
  { level: "warn", emphasis: "tinted", role: "caution" },
  { level: "error", emphasis: "tinted", role: "danger" },
];

export function GalleryBadge() {
  return (
    <div className="cg-content" data-testid="gallery-badge">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Sizes</TugLabel>
        <div className="cg-variant-row">
          <div className="cg-size-group">
            {SIZES.map((size) => (
              <TugBadge key={size} emphasis="ghost" role="inherit" size={size}>
                {size}
              </TugBadge>
            ))}
          </div>
        </div>
        <div className="cg-variant-row">
          <div className="cg-size-group">
            {SIZES.map((size) => (
              <TugBadge key={size} emphasis="tinted" role="action" size={size} icon={<Star />}>
                {size}
              </TugBadge>
            ))}
          </div>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Emphases and tones</TugLabel>
        <div className="cg-matrix">
          {EMPHASES.map((emphasis) => (
            <div key={emphasis} className="cg-variant-row">
              <TugLabel size="2xs" volume="calm">{emphasis}</TugLabel>
              <div className="cg-size-group">
                {ROLES.map((role) => (
                  <TugBadge key={role} emphasis={emphasis} role={role} size="sm">
                    {role}
                  </TugBadge>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Log levels</TugLabel>
        <div className="cg-variant-row">
          {LOG_LEVELS.map(({ level, emphasis, role }) => (
            <TugBadge key={level} emphasis={emphasis} role={role} size="xs">
              {level}
            </TugBadge>
          ))}
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Two lines</TugLabel>
        <div className="cg-variant-row" data-testid="badge-label-top-row">
          <TugBadge emphasis="tinted" role="action" size="sm" layout="label-top" label="RESULTS">
            3 of 12
          </TugBadge>
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">mono, iconSize</TugLabel>
        <div className="cg-variant-row">
          <TugBadge emphasis="ghost" role="inherit" size="sm" mono>
            63de5762a
          </TugBadge>
          <TugBadge emphasis="ghost" role="caution" size="md" icon={<ShieldAlert />}>
            Interrupted
          </TugBadge>
          <TugBadge emphasis="ghost" role="caution" size="md" icon={<ShieldAlert />} iconSize={15}>
            Interrupted, iconSize 15
          </TugBadge>
        </div>
      </div>
    </div>
  );
}
