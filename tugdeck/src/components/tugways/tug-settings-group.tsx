/**
 * TugSettingsGroup — one bordered group of settings, its legend painted on the
 * border line, and the rows that go inside it.
 *
 * The Settings card's sections and the cards' own option sheets lay their
 * controls out in these: a bordered {@link TugBox} filling its column, the
 * legend taken out of flow and set on the top border, a generous inset that
 * clears the overhanging legend, and a left-packed column of controls. That
 * shape is the box's own `group` variant, which this selects. The group's
 * one setting of its own is `layout`: `"inline"` lays its controls along one
 * wrapping line instead of down a column.
 *
 * The rows a group holds are this module's too, so no settings panel lays
 * one out by hand:
 *
 * - {@link TugSettingsStack} — the column of groups a panel is made of.
 * - {@link TugSettingsRow} — a captioned row: a caption wired to its
 *   control, the control, and an optional description, inline or stacked.
 * - {@link TugSettingsGrid} — rows whose captions share one column, so the
 *   controls line up.
 * - {@link TugSettingsSwitches} — a run of switches: wrapping, in
 *   columns, or one per line.
 *
 * Laws: [L06] appearance through CSS and data attributes; [L19] `.tsx`/`.css`
 * pair, `data-slot`, `forwardRef`, `cn()`, `...rest` onto the root; [L20]
 * composes `TugBox` and `TugLabel` and scopes no tokens of its own.
 *
 * @module components/tugways/tug-settings-group
 */

import "./tug-settings-group.css";

import React, { useId } from "react";

import { cn } from "@/lib/utils";
import { TugBox, type TugBoxProps } from "./tug-box";
import { TugLabel } from "./tug-label";
import type { TugSize } from "./tug-vocabulary";

/** Props for {@link TugSettingsGroup}: a box's, less the two the shape fixes. */
export interface TugSettingsGroupProps
  extends Omit<TugBoxProps, "variant" | "labelPosition"> {
  /** The group's name, painted on its top border. */
  label: string;
  /**
   * How the group lays out its controls: `"stacked"` (default) down a
   * left-packed column, `"inline"` along one line that wraps when the
   * group is too narrow to hold it.
   * @selector [data-layout="inline"]
   */
  layout?: "stacked" | "inline";
  /** `data-slot` on the root; defaults to `"tug-settings-group"`. */
  "data-slot"?: string;
}

/** A bordered settings group with its legend on the border. */
export const TugSettingsGroup = React.forwardRef<HTMLFieldSetElement, TugSettingsGroupProps>(
  function TugSettingsGroup(
    { "data-slot": dataSlot = "tug-settings-group", layout = "stacked", className, children, ...rest },
    ref,
  ) {
    return (
      <TugBox
        ref={ref}
        variant="group"
        data-slot={dataSlot}
        className={cn("tug-settings-group", className)}
        {...rest}
        data-layout={layout}
      >
        {children}
      </TugBox>
    );
  },
);

/** Props for {@link TugSettingsStack}. */
export interface TugSettingsStackProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * Leave room above the first group for its legend, which overhangs its
   * border. A panel that starts its card's content sets it; a stack nested
   * in one that already did leaves it off.
   * @selector [data-legend-room]
   */
  legendRoom?: boolean;
}

/** The column of groups a settings panel is made of. */
export const TugSettingsStack = React.forwardRef<HTMLDivElement, TugSettingsStackProps>(
  function TugSettingsStack({ legendRoom = false, className, children, ...rest }, ref) {
    return (
      <div
        ref={ref}
        data-slot="tug-settings-stack"
        className={cn("tug-settings-stack", className)}
        {...rest}
        data-legend-room={legendRoom ? "" : undefined}
      >
        {children}
      </div>
    );
  },
);

/** Props for {@link TugSettingsRow}. */
export interface TugSettingsRowProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  /** The caption naming the control. A row without one holds its control and description alone. */
  label?: React.ReactNode;
  /** The caption's id, for a caller that names it elsewhere; minted when absent. */
  captionId?: string;
  /** A second caption line under the first, close enough to read as one name. */
  subcaption?: React.ReactNode;
  /** The second line's id, so a control can name both lines. */
  subcaptionId?: string;
  /** A sentence under the control saying what the setting does. */
  description?: React.ReactNode;
  /**
   * `"inline"` (default) sets the caption beside its control; `"stacked"`
   * sets it above, as a heading over what it names.
   * @selector [data-layout="inline"] | [data-layout="stacked"]
   */
  layout?: "inline" | "stacked";
  /**
   * The caption's size: `"sm"` (default) for a settings panel, `"md"` for a
   * card whose rows are its main surface.
   * @selector [data-size="sm"] | [data-size="md"]
   */
  size?: Extract<TugSize, "sm" | "md">;
  /**
   * The control. A function receives the caption's id, which is how the
   * control is labelled by the caption it sits beside.
   */
  children?: React.ReactNode | ((captionId: string) => React.ReactNode);
}

/** A captioned setting row: caption, control, and an optional description. */
export const TugSettingsRow = React.forwardRef<HTMLDivElement, TugSettingsRowProps>(
  function TugSettingsRow(
    {
      label,
      captionId: captionIdProp,
      subcaption,
      subcaptionId,
      description,
      layout = "inline",
      size = "sm",
      className,
      children,
      ...rest
    },
    ref,
  ) {
    const mintedId = useId();
    const captionId = captionIdProp ?? mintedId;
    const captionVolume = size === "md" ? "proposal" : layout === "stacked" ? "strong" : "normal";
    return (
      <div
        ref={ref}
        data-slot="tug-settings-row"
        className={cn("tug-settings-row", className)}
        {...rest}
        data-layout={layout}
        data-size={size}
      >
        {label !== undefined ? (
          <TugLabel
            id={captionId}
            size={size}
            volume={captionVolume}
            className="tug-settings-row-caption"
          >
            {label}
          </TugLabel>
        ) : null}
        {typeof children === "function" ? children(captionId) : children}
        {subcaption !== undefined ? (
          <TugLabel
            id={subcaptionId}
            size={size}
            volume={captionVolume}
            className="tug-settings-row-caption tug-settings-row-subcaption"
          >
            {subcaption}
          </TugLabel>
        ) : null}
        {description !== undefined ? (
          <TugLabel size="sm" volume="calm" className="tug-settings-row-description">
            {description}
          </TugLabel>
        ) : null}
      </div>
    );
  },
);

/** Props for {@link TugSettingsGrid}. */
export interface TugSettingsGridProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * Where the grid sits in its group: `"start"` (default) packed to the
   * leading edge, `"center"` centred.
   * @selector [data-justify="center"]
   */
  justify?: "start" | "center";
  /**
   * The control column takes the rest of the width, for a control that
   * spans it (a slider's track).
   * @selector [data-fill]
   */
  fill?: boolean;
  /**
   * Which side of the caption column the captions sit on.
   * @selector [data-caption-align="end"]
   */
  captionAlign?: "start" | "end";
  /** The rows' caption size, which sets the space between caption and control. */
  size?: Extract<TugSize, "sm" | "md">;
}

/** Captioned rows whose captions share one column. Holds {@link TugSettingsRow}s. */
export const TugSettingsGrid = React.forwardRef<HTMLDivElement, TugSettingsGridProps>(
  function TugSettingsGrid(
    { justify = "start", fill = false, captionAlign = "start", size = "sm", className, children, ...rest },
    ref,
  ) {
    return (
      <div
        ref={ref}
        data-slot="tug-settings-grid"
        className={cn("tug-settings-grid", className)}
        {...rest}
        data-justify={justify}
        data-fill={fill ? "" : undefined}
        data-caption-align={captionAlign}
        data-size={size}
      >
        {children}
      </div>
    );
  },
);

/** Props for {@link TugSettingsSwitches}. */
export interface TugSettingsSwitchesProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * `"wrap"` (default) runs the switches along a line that wraps, each at
   * its label's width. `"columns"` gives them equal shares of the group:
   * up to three on one line, and four or more in three columns.
   * `"stacked"` gives each switch a line of its own.
   * @selector [data-layout="wrap"] | [data-layout="columns"] | [data-layout="stacked"]
   */
  layout?: "wrap" | "columns" | "stacked";
}

/** A run of switches inside a settings group. */
export const TugSettingsSwitches = React.forwardRef<HTMLDivElement, TugSettingsSwitchesProps>(
  function TugSettingsSwitches({ layout = "wrap", className, children, ...rest }, ref) {
    return (
      <div
        ref={ref}
        data-slot="tug-settings-switches"
        className={cn("tug-settings-switches", className)}
        {...rest}
        data-layout={layout}
      >
        {children}
      </div>
    );
  },
);
