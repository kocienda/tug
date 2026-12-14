/**
 * The arc fold's one row.
 *
 * Every line the Changes shade's arc fold draws — a document, a conflict path,
 * a rung, a changed file's directory, a round's subject — is this row. It was
 * three sections' worth of lookalikes before, each with its own type scale and
 * its own spacing, which is how a directory row came to set its subordinate
 * fact larger than the path it qualified. One row means one height and one
 * size, and neither can drift back ([B01]).
 *
 * The composition is the commit receipt's own: `TugListRow` in
 * `variant="flush" density="compact" mono`, which the primitive resolves to a
 * 1px block padding over the monospace content column. A 2ch leading cell
 * holds a glyph or an ordinal, so the content column starts where a
 * `TugStatusMark` would put it.
 *
 * The row is **presentational**, exactly as `TugListRow` is, save for one
 * gesture it owns: a row that folds what follows it passes `fold`, and the
 * row draws a `TugFoldHeader` stretched over itself — a real button, the
 * row's first stop in the Tab order, named by `fold.label` — with the
 * trailing cluster's own controls lifted above it so they keep their
 * presses. A row that opens something passes `press`, and draws a
 * `TugPressable` stretched over itself the same way, named by `press.label`.
 * A row that is some other gesture's target says `hit` to earn the pointer
 * and the hover wash, and carries its gesture on `wrapperProps`.
 *
 * Laws: [L02] every value arrives as a prop from the caller's store read, and
 * nothing here subscribes; [L06] tone and hover paint through `data-*` and
 * CSS, never React state; [L19] the row pairs with
 * `session-changes-arc-fold.css`, which it imports; [L20] the one token it
 * sets — `--tugx-list-row-flush-hover-bg` — is one `TugListRow` declares for
 * its consumers, not a reach into a composed component's private family.
 *
 * @module components/tugways/cards/session-changes/session-changes-arc-fold-row
 */

import "./session-changes-arc-fold.css";

import React from "react";

import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import {
  TugListRow,
  type TugListRowInset,
} from "@/components/tugways/tug-list-row";
import { TugPressable } from "@/components/tugways/tug-pressable";

/** The tone arms `ArcFoldCell` paints, matching the fold's two readings. */
export type ArcFoldCellTone = "muted" | "danger";

export interface ArcFoldCellProps {
  /** A glyph or an ordinal. Empty is a legitimate cell — it holds the column. */
  children?: React.ReactNode;
  /** Muted for a structural glyph, danger for a conflict. */
  tone?: ArcFoldCellTone | undefined;
}

/**
 * The 2ch leading cell — `TugStatusMark`'s own box, holding a glyph or an
 * ordinal so the content column starts where a status mark would start it.
 */
export function ArcFoldCell({ children, tone }: ArcFoldCellProps): React.ReactElement {
  return (
    <span className="arc-fold-cell" data-slot="arc-fold-cell" data-tone={tone}>
      {children}
    </span>
  );
}

/**
 * The row wrapper's own props. `data-*` attributes are spelled out because a
 * plain `ComponentPropsWithoutRef<"div">` accepts none in an object literal,
 * and every fold row carries at least a `data-slot`.
 */
export type ArcFoldRowWrapperProps = React.ComponentPropsWithoutRef<"div"> & {
  [key: `data-${string}`]: string | undefined;
};

/** The fold a row opens and closes, drawn as the row's own press. */
export interface ArcFoldRowFold {
  /** Whether the fold below the row is open. */
  expanded: boolean;
  /** The press's accessible name — what a press does, given the fold's state. */
  label: string;
  /** Open or close the fold. */
  onToggle: () => void;
}

/** The press a row is, drawn as the row's own button. */
export interface ArcFoldRowPress {
  /** The press's accessible name — what pressing the row does. */
  label: string;
  /** What pressing the row does. */
  onPress: () => void;
}

export interface ArcFoldRowProps {
  /** The leading cell — an {@link ArcFoldCell}, or nothing. */
  leading?: React.ReactNode;
  /** The trailing cluster — facts, a pop-out, a fold cue. */
  trailing?: React.ReactNode;
  /** The content column: a path, prose, a run of both. */
  children: React.ReactNode;
  /**
   * The row's inline inset. `"none"` stands a run of rows on the edge of the
   * title above them, with no row padding and no indicator gutter.
   */
  inset?: TugListRowInset | undefined;
  /**
   * True when the whole row is a gesture's target — an open, a fold. It earns
   * the pointer and the hover wash; the gesture itself is the caller's, and
   * rides `wrapperProps`.
   */
  hit?: boolean | undefined;
  /**
   * Props for the row's own wrapper — `role`, `tabIndex`, `onClick`,
   * `onKeyDown`, `data-slot`, `aria-label`. `TugListRow` is presentational and
   * owns no activation, so a pressable row carries its own here.
   */
  wrapperProps?: ArcFoldRowWrapperProps | undefined;
  /**
   * The fold this row opens and closes. The row draws the press itself and
   * earns the pointer and the hover wash with it.
   */
  fold?: ArcFoldRowFold | undefined;
  /**
   * The press this row is — an open. The row draws a `TugPressable` over
   * itself, its first stop in the Tab order, and earns the pointer and the
   * hover wash with it.
   */
  press?: ArcFoldRowPress | undefined;
}

/**
 * One row of the arc fold. See the module docblock for why there is only one.
 */
export function ArcFoldRow({
  leading,
  trailing,
  children,
  inset,
  hit = false,
  wrapperProps,
  fold,
  press,
}: ArcFoldRowProps): React.ReactElement {
  const { className: wrapperClassName, ...rest } = wrapperProps ?? {};
  const classes = ["arc-fold-row"];
  const pressed = fold !== undefined || press !== undefined;
  if (hit || pressed) classes.push("arc-fold-row-hit");
  if (pressed) classes.push("arc-fold-row-pressed");
  if (wrapperClassName !== undefined) classes.push(wrapperClassName);
  return (
    <div className={classes.join(" ")} {...rest}>
      <TugListRow
        variant="flush"
        density="compact"
        mono
        // Every fold row stands as tall as the tallest thing one can carry, a
        // 2xs button, so a row with a pop-out and one without stand level.
        minHeight="control"
        inset={inset}
        // A row that is a gesture's target raises the visible wash the
        // receipt's file rows raise.
        hover={hit ? "raised" : "graze"}
        leading={leading}
        trailing={
          trailing !== undefined ? (
            <span className="arc-fold-trailing">{trailing}</span>
          ) : undefined
        }
      >
        <span className="arc-fold-line">
          {fold !== undefined ? (
            <TugFoldHeader
              className="arc-fold-press"
              data-slot="arc-fold-press"
              open={fold.expanded}
              aria-label={fold.label}
              chevron="none"
              onOpenChange={fold.onToggle}
            />
          ) : null}
          {press !== undefined ? (
            <TugPressable
              className="arc-fold-press"
              data-slot="arc-fold-press"
              aria-label={press.label}
              onClick={press.onPress}
            />
          ) : null}
          {children}
        </span>
      </TugListRow>
    </div>
  );
}
