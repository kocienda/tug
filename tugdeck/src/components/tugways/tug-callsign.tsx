/**
 * TugCallsign — a session's graphical callsign: its phase dot, its emblem,
 * and its lane number while it runs an arc.
 *
 * What it draws comes from a resolved {@link Callsign} (`@/lib/callsign`):
 *
 * - **A lane:** the dot, the emblem and the bold lane number, in a 1.5px
 *   stadium of the lane's hue: the capsule's or the compact form's own edge,
 *   and in an atom the host pill's. A cycle with no emblem yet draws the bare
 *   number there.
 * - **No lane:** the bare emblem, with no stadium — a loose session.
 * - **Neither:** the dot alone.
 *
 * Three forms:
 *
 * - `capsule` (default): the dot in the left end and the mark after it, in a
 *   stadium outline of its own, 28px tall in a row and 32px in a masthead.
 *   With a lane the capsule's own edge is the lane's band.
 * - `atom`: the dot, a 5.5px gap, then the mark, laid inside a host's pill,
 *   the session atom. It draws no stadium, with a lane or without: the pill
 *   has the one border, round the dot, the mark and the name after them, and
 *   the pill gives that border the lane's hue.
 * - `compact`: one stadium in the lane's hue, 20 or 26px tall, holding the
 *   emblem and the number, and a `label` after them when one is given; a
 *   labelled one starts its emblem at `--tugx-callsign-lead`, not centred. It
 *   draws no dot: what the owner is doing stands as a `badge`, an opaque disc
 *   on the stadium's end. The stadium stands on a ground of its own
 *   (`--tugx-callsign-ground`), so a wire under it never shows through. A
 *   `standing` of waiting, dropped or stub mutes its ink and its edge,
 *   and `selected` washes it in its hue. A cycle map's tile is this form.
 *
 * The dot is the host's to pass, as `dot`: liveness is a subscription of its
 * own (`TugSessionPhaseDot`), and this component subscribes to nothing. The
 * capsule gives the dot a 16px box; an atom's is its register's, 8px in a line
 * of text and 12px alone.
 *
 * Every form takes a `tint`: a series hue 1 to 8 that colours the emblem
 * alone, or null for the ink. The stadium keeps its lane's hue.
 *
 * Presentational and not pressable. A host that presses wraps it.
 *
 * Laws: [L06] form, size, hue, tint, standing and selection are `data-*`,
 *       never React state; [L16] pairings declared; [L19] component
 *       authoring guide; [L20] owns `--tugx-callsign-*`.
 *
 * @module components/tugways/tug-callsign
 */

import "./tug-callsign.css";

import React from "react";

import type { Callsign } from "@/lib/callsign";
import { emblemTint } from "@/lib/emblems";
import { cn } from "@/lib/utils";

/** {@link TugCallsign}'s three forms. */
export type TugCallsignForm = "capsule" | "atom" | "compact";

/** The heights, in px: the capsule's 28 and 32, the compact form's 20, 26 and 28. */
export type TugCallsignSize = 20 | 26 | 28 | 32;

/** How a compact callsign's owner stands, when it is not simply under way. */
export type TugCallsignStanding = "waiting" | "dropped" | "stub";

export interface TugCallsignProps extends React.ComponentPropsWithoutRef<"span"> {
  /** What to draw: the emblem, and the lane while the session runs an arc. */
  callsign: Callsign;
  /**
   * @selector [data-form="capsule"] | [data-form="atom"] | [data-form="compact"]
   * @default "capsule"
   */
  form?: TugCallsignForm;
  /**
   * The height: 28 or 32 for the capsule, 20, 26 or 28 for the compact form.
   * The atom is as tall as its mark, inside its host's pill. A compact 28 is a cycle map's tile, a
   * circle when it holds the number alone.
   * @selector [data-size="20"] | [data-size="26"] | [data-size="28"] | [data-size="32"]
   * @default 28 for the capsule, 20 for the compact form
   */
  size?: TugCallsignSize;
  /** The session's phase dot, drawn in the leading end. The compact form draws none. */
  dot?: React.ReactNode;
  /**
   * The emblem's tint: a series hue 1 to 8, or null for the ink. Colours the
   * emblem alone. Absent, the callsign's own tint, the one its owner wears.
   * @selector [data-tint="1"] … [data-tint="8"]
   * @default callsign.tint
   */
  tint?: number | null;
  /** The compact form's badge, on the stadium's end: what its owner is doing. */
  badge?: React.ReactNode;
  /**
   * The compact form's label, after the number.
   * @selector [data-labelled]
   */
  label?: React.ReactNode;
  /**
   * The compact form's standing: waiting, dropped or stub mute its ink
   * and its edge.
   * @selector [data-standing="waiting"] | [data-standing="dropped"] | [data-standing="stub"]
   */
  standing?: TugCallsignStanding;
  /**
   * The compact form washed in its own hue, as a chosen tile is.
   * @selector [data-selected]
   * @default false
   */
  selected?: boolean;
  /**
   * The compact form is the face of a button: it washes lightly in its hue
   * while the pointer is on the button and more strongly while it is pressed.
   * @selector [data-pressable]
   * @default false
   */
  pressable?: boolean;
  /**
   * Draw the compact form's hover wash with no pointer on it: a copy shown
   * because its original is hovered.
   * @selector [data-wash]
   * @default false
   */
  wash?: boolean;
  /** The callsign's `data-slot`. Defaults to `"tug-callsign"`. */
  "data-slot"?: string;
}

/** The words a callsign is read as: the emblem's name, then the lane number. */
export function callsignWords(callsign: Callsign): string {
  const words = [callsign.emblem?.name, callsign.lane?.n].filter((w) => w !== undefined);
  return words.join(" ");
}

export const TugCallsign = React.forwardRef<HTMLSpanElement, TugCallsignProps>(function TugCallsign(
  {
    callsign,
    form = "capsule",
    size,
    dot,
    tint,
    badge,
    label,
    standing,
    selected = false,
    pressable = false,
    wash = false,
    "data-slot": dataSlot = "tug-callsign",
    className,
    ...rest
  },
  ref,
) {
  const { emblem, lane } = callsign;
  const Icon = emblem?.icon;
  const words = callsignWords(callsign);
  const hasMark = emblem !== null || lane !== null;
  const compact = form === "compact";
  // A label is read as text, so a labelled callsign is not one image.
  const asImage = words.length > 0 && !(compact && label !== undefined);
  return (
    <span
      ref={ref}
      data-slot={dataSlot}
      className={cn("tug-callsign", className)}
      {...rest}
      role={asImage ? "img" : undefined}
      aria-label={asImage ? words : undefined}
      data-form={form}
      data-size={form === "atom" ? undefined : formHeight(form, size)}
      data-hue={lane?.hue}
      data-tint={emblemTint(tint === undefined ? callsign.tint : tint) ?? undefined}
      data-standing={compact ? standing : undefined}
      data-selected={compact && selected ? "" : undefined}
      data-pressable={compact && pressable ? "" : undefined}
      data-wash={compact && wash ? "" : undefined}
      data-labelled={compact && label !== undefined ? "" : undefined}
      data-dotted={dot !== undefined && !compact ? "" : undefined}
    >
      {dot !== undefined && !compact ? <span className="tug-callsign-dot">{dot}</span> : null}
      {hasMark ? (
        <span className="tug-callsign-mark" aria-hidden={asImage ? "true" : undefined}>
          {Icon !== undefined ? (
            <span className="tug-callsign-emblem">
              <Icon size="1em" strokeWidth={2} aria-hidden="true" />
            </span>
          ) : null}
          {lane !== null ? <span className="tug-callsign-number">{lane.n}</span> : null}
        </span>
      ) : null}
      {compact && label !== undefined ? <span className="tug-callsign-label">{label}</span> : null}
      {compact && badge !== undefined ? (
        <span className="tug-callsign-badge" aria-hidden="true">
          {badge}
        </span>
      ) : null}
    </span>
  );
});

/** The height a form draws at: the capsule's 28 or 32, the compact form's 20, 26 or 28. */
function formHeight(form: "capsule" | "compact", size: TugCallsignSize | undefined): TugCallsignSize {
  if (form === "compact") return size === 26 || size === 28 ? size : 20;
  return size === 32 ? 32 : 28;
}
