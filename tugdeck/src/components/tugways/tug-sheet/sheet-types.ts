/**
 * The sheet's exported vocabulary: the presentation and fold tiers, the
 * width scale, the header icon's tone, and what an exclusive sheet declares.
 *
 * Types only, plus the one dismissal token the sheet's content and its
 * presenter share. `tug-sheet.tsx` re-exports the public names; nothing
 * outside the sheet imports this module directly.
 */

import type React from "react";
import type { TugSize, TugTone } from "../tug-vocabulary";

/** The native attributes a sheet's panel element takes from its caller. */
export type TugSheetPanelElementProps = Omit<
  React.HTMLAttributes<HTMLDivElement>,
  "title" | "children" | "id" | "role" | "onKeyDown" | "onMouseDown"
>;

/* ---------------------------------------------------------------------------
 * Presentation styles
 * ---------------------------------------------------------------------------*/

/**
 * Visual entrance/exit style for a TugSheet. Every style lands in the
 * *identical* fully-presented geometry (position, size, centering) —
 * the difference is purely the animated transition into and out of that
 * resting state [L06]. UX is the same across all three; this is a UI
 * affordance only.
 *
 *   - `"top"`        Window-shade drop from the title bar. The panel
 *                    slides down into place and slides back up on
 *                    dismiss. The original window-shade style.
 *   - `"bottom"`     Mirror of `"top"` from the opposite edge: the
 *                    panel slides up into place from below and slides
 *                    back down on dismiss.
 *   - `"rise"`       The shade's motion in panel geometry: the panel rolls a
 *                    short FIXED distance ({@link SHEET_ROLL_PX}) up into
 *                    place while fading in, and back down while fading out.
 *                    Unlike `"bottom"`, the distance does not scale with the
 *                    panel — a tall sheet moves exactly as few pixels as a
 *                    short one, so the entrance reads as a settle rather than
 *                    a sweep. For sheets anchored near their trigger (the Z4B
 *                    pickers above Z2), where a full-height slide is more
 *                    movement than the moment deserves.
 *   - `"scale-fade"` The panel fades in while scaling up from slightly
 *                    smaller, and fades out while scaling back down.
 *                    No directional slide. The default.
 *   - `"settle"`     The `"rise"` entrance with a LOWERING exit ([B05] of the
 *                    compaction-fold-door brief): the panel rolls up into
 *                    place as `"rise"` does, and on dismiss translates DOWN
 *                    toward the card's Z2 row ({@link SHEET_SETTLE_DROP_PX})
 *                    while fading, on the IMPOSER's clock rather than the
 *                    sheet's — `--tugx-imposer-settle-duration` times
 *                    `--tug-timing`, which is the clock the card's own fold
 *                    tweens on. For a panel whose dismissal is a HANDOFF
 *                    rather than an ending: the compaction cover standing
 *                    down into the folded card's row, where the panel, the
 *                    card's sweeping edge and the row's arriving occupant all
 *                    have to land on one line at one moment. A presentation
 *                    whose two halves differ because its two halves are
 *                    different events — it rises when the card opens and
 *                    settles when the card folds.
 *   - `"shade"`      NOT just a transition — a distinct panel geometry:
 *                    full slot width, top-anchored, rendered IN
 *                    PLACE (no pane-frame portal) inside a positioned
 *                    wrapper the consumer provides, with a bottom grabber
 *                    that drags the height fraction (persisted via
 *                    tugbank under `componentStatePreservationKey`). Modal scope covers the
 *                    consumer's `modalScopeSelector` element only — the
 *                    deliberate carve-out that keeps the prompt entry
 *                    live beneath the shade's bottom edge. Enters and
 *                    exits with the `top` window-shade motion.
 *
 * The resting (pre-enter / post-exit) state for each style is declared
 * in `tug-sheet.css` keyed on `data-tug-sheet-presentation` so the
 * panel is correctly positioned before the JS enter animation runs —
 * no first-paint flash. The keyframes in `sheet-motion.ts` must stay in
 * sync with those resting states.
 */
export type TugSheetPresentation =
  | "top"
  | "bottom"
  | "rise"
  | "scale-fade"
  | "settle"
  | "shade"
  // No entrance and no exit: the panel's resting state IS its presented
  // geometry, and it appears and goes with whatever is carrying it.
  //
  // For a surface that is not an arrival of its own. A picker that IS the card
  // it stands in has nothing to slide in over — the card's own arrival is the
  // motion, and a second slide on top of it is the beat the user reads as the
  // surface being late. The same on the way out: the card departs and
  // takes the panel with it, so an exit animation here would be a panel
  // animating inside a frame that is itself fading.
  //
  // The tier is a declaration about the surface rather than a tuning knob, for
  // the reason every other tier is: whether a surface arrives on its own is a
  // design fact about what it is, not a number anybody should be adjusting.
  | "none";

/**
 * What a surface does when it arrives on a **folded** card ([B04] of the
 * folded-card brief) — the two tiers an unbidden arrival can declare.
 *
 * A folded card shows its masthead and its Z2 row and nothing else, so a
 * surface arriving there has one row to work with. Whether it fits in that row
 * is a design fact about the surface, stated here, rather than a height read
 * off it at runtime: `"inhabit"` for one that BECOMES the row, `"defer"` for
 * one the row can only name and offer **Unfold** for.
 *
 * The tier is only consulted for a surface that declares it, which is what
 * makes it the unbidden marker too. See {@link ShowSheetOptions.foldPresentation}.
 */
export type TugSheetFoldPresentation = "inhabit" | "defer";

/**
 * Resting width of the sheet panel, on the same `sm`/`md`/`lg`/`xl` scale as
 * `TugPushButton` / `TugBadge`.
 *
 * Three of the four tiers are pegged to the content-width presets a card can
 * wear (`CONTENT_WIDTH_*_PX` in `lib/layout-imposer.ts`): each is the widest
 * panel that still nests, with a proportional gutter, on the card it is named
 * for. So a tier is a width the sheet actually gets rather than one that
 * always clamps.
 *
 *   - `sm` (510)  The decision width — confirmations, alerts, short forms.
 *                 Nests on every preset, including slim.
 *   - `md` (580)  Fits a slim (675) card. Single-column forms, short lists.
 *   - `lg` (680)  Fits a comfy (800) card. Lists whose rows carry trailing
 *                 controls, two-column panels.
 *   - `xl` (1040) Fits a wide (1230) card. Tabbed reference panels and the
 *                 document column for diffs.
 *
 * The numbers are PAINTED widths — the panel is `border-box`, so a tier is the
 * panel's outer edge-to-edge measure, not its content column.
 *
 * Each is fixed but guarded by a proportional `max-width` so a card narrower
 * than the chosen tier shrinks the panel rather than pressing it against the
 * card's edges. Declared in `tug-sheet.css` keyed on `data-size`.
 */
export type TugSheetSize = Extract<TugSize, "sm" | "md" | "lg" | "xl">;

/**
 * Color role for a sheet header icon. `"muted"` (the default) paints the
 * neutral icon color TugAlert uses; the others tint the icon with the matching
 * tone color — `"agent"` is the violet the Z4B agent chips carry, so the
 * permission/model/effort picker sheets read as agent surfaces.
 */
export type TugSheetIconTone = Extract<TugTone, "muted" | "agent" | "accent" | "active" | "caution" | "danger" | "data" | "success">;

/* ---------------------------------------------------------------------------
 * Exclusivity
 * ---------------------------------------------------------------------------*/

/**
 * What a sheet declares when it covers a **run** rather than a decision.
 *
 * An ordinary sheet is dismissible from every direction, and that is right: a
 * picker the user opened costs nothing to abandon, another `showSheet` may
 * supersede it, and closing the card takes it with everything else. A run — a
 * `/compact` that will go on for minutes whether or not anything is watching —
 * wants the opposite. While it stands there are exactly two honest ways
 * forward, the run settling and the user canceling it, and every other door is
 * a way to lose sight of work that is still going.
 *
 * This declares the sheet a run's COVER; it does not take the card's modal
 * hold. The RUN takes that, for the run's own length, which is the span that
 * actually needs it ([B01]) — a cover comes down when the card folds and goes
 * back up when it opens, and modality that came and went with a panel would
 * leave a folded run holding nothing. What this flag buys is the sheet's own
 * two keyboard exits: Escape and ⌘. report {@link onRefused} instead of
 * closing the panel, and so does a stray `CANCEL_DIALOG` from anywhere but the
 * content's `close(result)`. Every other door — a later `showSheet` on this
 * host, the pane's close routes, ⌘W — finds the run's hold and reports the same
 * refusal through it, because the holder is one object and speaks once ([L31]).
 *
 * The one door a hold may admit is the fold, which a run with a folded face
 * names on the hold itself; see `CardModalHold.admitsFold` ([B02]).
 */
export interface SheetExclusivity {
  /** Why the card is refusing, in the holder's own wording. */
  reason: string;
  /**
   * Speak the refusal. Called with no argument for every door pressed while
   * the sheet stands, so the answer comes from the run rather than from
   * whichever piece of chrome was touched ([L31]).
   */
  onRefused: () => void;
}

/**
 * The `ActionEvent.value` a `CANCEL_DIALOG` must carry to dismiss an exclusive
 * sheet. The hook's own `close(result)` callback carries it; Escape, ⌘., and a
 * content-side `useTugSheetClose()` do not, which is what tells the sheet's
 * responder handler a dismissal from the run apart from one from the user.
 * Private to the sheet's own modules on purpose — `tug-sheet.tsx` does not
 * re-export it, because the only legitimate dismissal is the one the sheet's
 * content was handed.
 */
export const SHEET_SETTLED_DISMISS = "tug-sheet:settled";
