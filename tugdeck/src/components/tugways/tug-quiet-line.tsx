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
 * Three tones. `primary` (task steps) — the label in the normal text tone
 * over a muted glyph. `quiet` (background/system notices) — the label in the
 * muted tone over a subtle glyph, one step quieter than a task step. `danger`
 * (the error row) — the one place danger color is spent, tinting glyph + text
 * the true red. Color comes from the real muted / subtle / danger text
 * tokens, never an `opacity` fade, so the register is theme-correct.
 *
 * The type is by role (`tuglaws/transcript-type.md`): the label is a `name`,
 * the description an `aside`, and the detail a `measure` unless the host says
 * it is words.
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

/** The label's tone, and a danger row's words with it. */
const LABEL_TONE = { primary: undefined, quiet: "muted", danger: "bad" } as const;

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
   * The detail is words, such as why a call failed, and not a figure.
   * @default false
   */
  detailIsWords?: boolean;
  /**
   * How deep the row stands: `read` in the transcript's column, `inner` inside
   * a block.
   * @selector [data-type-depth="read"] | [data-type-depth="inner"]
   * @default "read"
   */
  depth?: "read" | "inner";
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
      detailIsWords = false,
      depth = "read",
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
        data-type-depth={depth}
      >
        <span className="tug-quiet-line-icon tug-line-box" aria-hidden="true">
          {icon}
        </span>
        <div className="tug-quiet-line-main">
          <div className="tug-quiet-line-head">
            {label !== undefined && label !== null ? (
              <span className="tug-quiet-line-label" data-type-role="name" data-type-tone={LABEL_TONE[tone]}>
                {label}
              </span>
            ) : null}
            {description !== undefined && description !== null ? (
              <span
                className="tug-quiet-line-description"
                data-type-role="aside"
                data-type-tone={tone === "danger" ? "bad" : undefined}
              >
                {description}
              </span>
            ) : null}
          </div>
          {detail !== undefined && detail !== null ? (
            <span className="tug-quiet-line-detail" data-type-role={detailIsWords ? "aside" : "measure"}>
              {detail}
            </span>
          ) : null}
        </div>
      </div>
    );
  },
);
