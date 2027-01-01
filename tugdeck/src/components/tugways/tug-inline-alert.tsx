/**
 * TugInlineAlert — the alert *look* without the modality.
 *
 * TugAlert is app-modal: it portals over a scrim, traps focus, and blocks the
 * app until the user responds. Some surfaces want the same calm, human-centric
 * layout — a leading icon, a bold title, an explanatory message, a quieter
 * description line, and an optional trailing action row — for a notice that lives
 * *inline* in the normal document flow, alongside other form content, with no
 * overlay and nothing to dismiss. The session picker's "couldn't resume the
 * previous session" banner is the first such case.
 *
 * This component owns only the presentation: the icon + title + message block
 * (drawn from the shared `tugx-header` scale, so it reads as the same family as
 * TugAlert / TugSheet headers) and a bottom-right `trailing` row. It has no
 * responder-chain, focus-trap, or promise machinery — a caller who wants
 * buttons composes real `TugPushButton`s into `trailing` and wires their own
 * focus / roles / handlers, exactly as they would in ordinary form markup.
 *
 * Laws: [L06] appearance via CSS,
 *       [L19] component authoring guide,
 *       [L20] token sovereignty (composes TugPushButton at the call site).
 *
 * @see ./tug-alert.tsx for the modal sibling.
 */

import "./tug-inline-alert.css";
import type { TugTone } from "./tug-vocabulary";

import React from "react";
import { TriangleAlert } from "lucide-react";
import { sizedIcon } from "./internal/sized-icon";
import { cn } from "@/lib/utils";

/** Icon tint domains — mirror the sheet/alert `data-icon-tone` family. */
export type TugInlineAlertTone = Extract<TugTone, "muted" | "agent" | "accent" | "action" | "caution" | "danger">;

/** TugInlineAlert props. */
export interface TugInlineAlertProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children" | "title" | "role"> {
  /** Bold leading line (required). */
  title: string;
  /** Explanatory body under the title. Omit for a title-only alert. */
  message?: string | React.ReactNode;
  /**
   * A secondary line under the message, smaller and quieter than it: the
   * path a failure is about, the raw error behind a friendly sentence, a
   * hint. It breaks anywhere, so a long path never widens the alert.
   */
  description?: React.ReactNode;
  /**
   * Leading icon element (`<TriangleAlert />`); the alert sizes it to its
   * slot. Pass `null` to suppress the icon.
   * @default <TriangleAlert />
   */
  icon?: React.ReactNode;
  /**
   * Domain that warms the container border (caution / danger / accent). The
   * icon itself always reads muted — urgency rides the border and the action
   * buttons, not the icon, mirroring TugAlert's grey-icon / colored-button
   * convention.
   * @default "muted"
   */
  tone?: TugInlineAlertTone;
  /**
   * Trailing action row content — typically one or more `TugPushButton`s.
   * Rendered bottom-right under the text. Omit for a message-only alert.
   */
  trailing?: React.ReactNode;
  /**
   * ARIA live-region politeness. `"status"` (polite) is the default; pass
   * `"alert"` (assertive) for errors that should interrupt a screen reader.
   * @default "status"
   */
  live?: "status" | "alert";
  /**
   * Accent the notice: a heavy leading bar in the tone's border colour, the
   * icon tinted in the tone and centred on the lines beside it at the
   * one-line size, and the title and message held close as one statement.
   * For a notice that is a stop rather than a reply — louder than the calm
   * default. Without a `tone` the bar takes the muted border.
   * @selector [data-accent="true"]
   * @default false
   */
  accent?: boolean;
  /**
   * Set the words by the transcript's type roles, for an alert that stands in
   * one: the title a `name`, the message a `line`, the description an `aside`,
   * at the depth it stands in (`tuglaws/transcript-type.md`).
   * @default false
   */
  typeByRole?: boolean;
}

/**
 * TugInlineAlert — a non-modal, inline alert-styled notice. Composes the shared
 * modal-header layout; the caller supplies action buttons via `trailing`.
 */
export const TugInlineAlert = React.forwardRef<HTMLDivElement, TugInlineAlertProps>(function TugInlineAlert(
  { title, message, description, icon = <TriangleAlert />, tone = "muted", trailing, live = "status", accent = false, typeByRole = false, className, ...rest },
  ref,
) {
  const role = (name: string): string | undefined => (typeByRole ? name : undefined);
  return (
    <div
      ref={ref}
      data-slot="tug-inline-alert"
      className={cn("tug-inline-alert", className)}
      {...rest}
      role={live === "alert" ? "alert" : "status"}
      data-tone={tone}
      data-accent={accent ? "true" : undefined}
    >
      <div
        className="tug-inline-alert-body"
        data-has-message={message || description ? "true" : undefined}
      >
        {icon && (
          <div className="tug-inline-alert-icon" aria-hidden="true">
            {sizedIcon(icon, "100%")}
          </div>
        )}
        <div className="tug-inline-alert-text">
          <div className="tug-inline-alert-title" data-type-role={role("name")}>{title}</div>
          {message && (
            <div className="tug-inline-alert-message" data-type-role={role("line")}>{message}</div>
          )}
          {description && (
            <div className="tug-inline-alert-description" data-type-role={role("aside")}>{description}</div>
          )}
        </div>
      </div>
      {trailing && <div className="tug-inline-alert-actions">{trailing}</div>}
    </div>
  );
});
