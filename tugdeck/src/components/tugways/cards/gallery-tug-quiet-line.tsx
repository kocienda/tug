/**
 * gallery-tug-quiet-line.tsx — `TugQuietLine` demo tab for the Component
 * Gallery.
 *
 * Shows the three tones, the label / description / detail slots alone and
 * together, and the block layout for a markdown description.
 *
 * @shows tug-quiet-line
 *
 * @module components/tugways/cards/gallery-tug-quiet-line
 */

import React from "react";
import { AlarmClock, CircleCheck, CircleX, Megaphone, Terminal } from "lucide-react";

import { TugQuietLine, type TugQuietLineTone } from "@/components/tugways/tug-quiet-line";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugMarkdownBlock } from "@/components/tugways/tug-markdown-block";
import { TugSeparator } from "@/components/tugways/tug-separator";

import "./gallery-tug-quiet-line.css";

const TONES: { tone: TugQuietLineTone; icon: React.ReactNode; label: string }[] = [
  { tone: "quiet", icon: <CircleCheck size={16} />, label: "Completed" },
  { tone: "primary", icon: <Terminal size={16} />, label: "Background command completed" },
  { tone: "danger", icon: <CircleX size={16} />, label: "Failed" },
];

export function GalleryTugQuietLine() {
  return (
    <div className="cg-content" data-testid="gallery-tug-quiet-line">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Tones</TugLabel>
        {TONES.map(({ tone, icon, label }) => (
          <TugQuietLine key={tone} tone={tone} icon={icon} label={label} description={`tone="${tone}"`} />
        ))}
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Slots</TugLabel>
        <TugQuietLine icon={<CircleCheck size={16} />} label="Label only" />
        <TugQuietLine
          icon={<Terminal size={16} />}
          label="Completed"
          description="bun test src/lib — a long description wraps below the first row rather than pushing the label"
          detail="exit 0 · 4.2s"
        />
        <TugQuietLine
          tone="danger"
          icon={<CircleX size={16} />}
          description="An error row carries its whole message in the description slot"
        />
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">
          Block layout — layout=block
        </TugLabel>
        <TugQuietLine
          layout="block"
          icon={<AlarmClock size={16} />}
          description={
            <TugMarkdownBlock
              className="gallery-quiet-line-md"
              initialText={"A **markdown** description fills the row.\n\n- it keeps its own blocks\n- and wraps at the row's width"}
            />
          }
        />
        <TugQuietLine
          layout="block"
          icon={<Megaphone size={16} />}
          label="base-motion"
          description={
            <TugMarkdownBlock
              className="gallery-quiet-line-md"
              initialText={"Beside a label the block is a second column: `main` moved, so the arc replayed its rounds onto the new base and every line of this run wraps inside its own column."}
            />
          }
        />
      </div>
    </div>
  );
}
