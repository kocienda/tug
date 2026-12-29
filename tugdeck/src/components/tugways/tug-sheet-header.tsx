/**
 * TugSheetHeader — a sheet's header: an optional tone-coloured icon left of
 * the title and an optional description, over a rule.
 *
 * `TugSheetPanel` draws every sheet's header with it, and a scaffold or a
 * shade that draws its own title renders it through the scaffold's `header`
 * slot or directly, rather than retyping the header's classes. With
 * `trailing`, the title and the trailing node share a title row, which wraps
 * the trailing node under the title when the two do not fit side by side.
 *
 * There is no close button: a sheet dismisses through its Cancel or Done, or
 * Escape. The look is `tug-sheet.css`'s header rules; the large step is this
 * component's own.
 *
 * Laws: [L06] appearance via CSS and DOM,
 *       [L19] component authoring guide (`data-slot`, the rest spread),
 *       [L20] token sovereignty (the icon tone is the header's own token)
 *
 * @module components/tugways/tug-sheet-header
 */

import "./tug-sheet.css";
import "./tug-sheet-header.css";

import React from "react";

import { cn } from "@/lib/utils";
import { sizedIcon } from "./internal/sized-icon";
import type { TugSheetIconTone } from "./tug-sheet";
import type { TugSize } from "./tug-vocabulary";

/**
 * The header's type: `md` is the scale every sheet shares, `lg` a step up for
 * a panel that is all headers, where the shared size reads small.
 */
export type TugSheetHeaderSize = Extract<TugSize, "md" | "lg">;

/** TugSheetHeader props. */
export interface TugSheetHeaderProps
  extends Omit<React.ComponentPropsWithoutRef<"div">, "title"> {
  title: React.ReactNode;
  /**
   * The size of the title and the description. The icon keeps its box.
   * @selector [data-size="lg"]
   * @default "md"
   */
  size?: TugSheetHeaderSize;
  /** Left of the title, sized to the header's icon box. */
  icon?: React.ReactNode;
  /** @default "muted" */
  iconTone?: TugSheetIconTone;
  /** Under the title. */
  description?: React.ReactNode;
  /** Beside the title, in a title row (the share view's buttons). */
  trailing?: React.ReactNode;
  /**
   * Draw the rule under the header. Defaults to `true`. The shared
   * modal-header convention draws no rule, so today both values look the
   * same; `false` only writes `data-show-rule="false"`.
   */
  showRule?: boolean;
  /** Element id for the title heading (a dialog's `aria-labelledby`). */
  titleId?: string;
  /** Element id for the description (a dialog's `aria-describedby`). */
  descriptionId?: string;
}

export const TugSheetHeader = React.forwardRef<HTMLDivElement, TugSheetHeaderProps>(
  function TugSheetHeader(
    {
      title,
      size = "md",
      icon,
      iconTone = "muted",
      description,
      trailing,
      showRule = true,
      titleId,
      descriptionId,
      className,
      ...rest
    },
    ref,
  ) {
    const heading = <h2 id={titleId} className="tug-sheet-title">{title}</h2>;
    return (
      <div
        ref={ref}
        className={cn("tug-sheet-header", className)}
        data-slot="tug-sheet-header"
        {...rest}
        data-size={size === "lg" ? size : undefined}
        data-show-rule={showRule ? undefined : "false"}
        data-icon-tone={icon ? iconTone : undefined}
        data-has-description={description ? "true" : undefined}
      >
        {icon && (
          <div className="tug-sheet-icon" aria-hidden="true">
            {/* The icon box owns the size (one-line vs two-line header, see
                tugx-header.css); the svg fills it. */}
            {sizedIcon(icon, "100%")}
          </div>
        )}
        <div className="tug-sheet-heading">
          {trailing !== undefined && trailing !== null ? (
            <div className="tug-sheet-title-row">
              {heading}
              {trailing}
            </div>
          ) : (
            heading
          )}
          {description && (
            <p id={descriptionId} className="tug-sheet-description">
              {description}
            </p>
          )}
        </div>
      </div>
    );
  },
);
