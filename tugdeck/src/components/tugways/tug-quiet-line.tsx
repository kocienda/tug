/**
 * TugQuietLine — a single low-emphasis transcript "Voice-3" event row.
 *
 * The Code-route transcript narrates lifecycle and system events beside
 * the assistant's prose: task updates (Created / Started / Completed), a
 * background command finishing, a scheduled wake, an agent completing, a
 * plumbing tool running. This is the shared register for all of them: a
 * leading state icon, a label, a muted description, and an optional trailing
 * detail on a second line (exit code, elapsed, tokens). One row per event,
 * sharing the tool-call header's line geometry so a run of notices reads
 * in the transcript's row rhythm without a card.
 *
 * Three tones. `primary` (task steps) — a semibold label in the normal
 * text tone over a muted glyph. `quiet` (background/system notices) — a
 * lighter label in the muted tone over a subtle glyph, one step quieter
 * than a task step. `danger` (the error row) — the one place danger
 * color is spent, tinting glyph + text the true red. Color comes from the
 * real muted / subtle / danger text tokens, never an `opacity` fade, so
 * the register is theme-correct.
 *
 * The component owns no outer margin — the consuming context (the
 * transcript stack, a gallery group) owns inter-item spacing.
 *
 * Laws: [L06] appearance via CSS, [L16] pairings declared, [L19] component
 *       authoring guide, [L20] token sovereignty (owns `--tugx-quiet-line-*`)
 */

import "./tug-quiet-line.css";
import type { TugTone } from "./tug-vocabulary";

import React from "react";
import { cn } from "@/lib/utils";

export type TugQuietLineTone = Extract<TugTone, "primary" | "quiet" | "danger">;

/**
 * How the description sits in the head. `inline` (the default) runs it in
 * one text flow after the label; `block` takes a description that is a block
 * (a rendered markdown run): it fills the row's width, and beside a label it
 * is a second column, so the label stays at the left and the block wraps
 * within its own column instead of dropping under the label.
 */
export type TugQuietLineLayout = "inline" | "block";

export interface TugQuietLineProps
  extends React.ComponentPropsWithoutRef<"div"> {
  /** Leading state glyph — a 16px lucide icon. */
  icon: React.ReactNode;
  /**
   * The bold verb / notice ("Completed", "Background command completed").
   * Omit for a row whose whole message rides the description slot (the error
   * row). `white-space: nowrap` — long text belongs in `description`.
   */
  label?: React.ReactNode;
  /** The muted text after the label. Wraps below row 1 when long. */
  description?: React.ReactNode;
  /** Optional second line — exit code, elapsed time, token count. */
  detail?: React.ReactNode;
  /**
   * Emphasis register.
   * @selector [data-tone="primary"] | [data-tone="quiet"] | [data-tone="danger"]
   * @default "quiet"
   */
  tone?: TugQuietLineTone;
  /**
   * How the description sits beside the label. See {@link TugQuietLineLayout}.
   * @selector [data-layout="block"]
   * @default "inline"
   */
  layout?: TugQuietLineLayout;
}

export const TugQuietLine = React.forwardRef<HTMLDivElement, TugQuietLineProps>(
  function TugQuietLine(
    {
      icon,
      label,
      description,
      detail,
      tone = "quiet",
      layout = "inline",
      className,
      ...rest
    },
    ref,
  ) {
    return (
      <div
        ref={ref}
        data-slot="tug-quiet-line"
        className={cn("tug-quiet-line", className)}
        {...rest}
        data-tone={tone}
        data-layout={layout}
      >
        <span className="tug-quiet-line-icon tug-line-box" aria-hidden="true">
          {icon}
        </span>
        <div className="tug-quiet-line-main">
          <div className="tug-quiet-line-head">
            {label !== undefined && label !== null ? (
              <span className="tug-quiet-line-label">{label}</span>
            ) : null}
            {description !== undefined && description !== null ? (
              <span className="tug-quiet-line-description">{description}</span>
            ) : null}
          </div>
          {detail !== undefined && detail !== null ? (
            <span className="tug-quiet-line-detail">{detail}</span>
          ) : null}
        </div>
      </div>
    );
  },
);
