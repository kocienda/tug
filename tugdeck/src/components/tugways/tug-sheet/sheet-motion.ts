/**
 * The sheet's motion: the enter/exit keyframes for each presentation, the
 * `settle` exit's timing, the shade scrim's exit, and the presented mark and
 * shade translucency the enter and exit effects in `TugSheetContent` apply.
 *
 * Laws: [L06] appearance via CSS and DOM — every value here is applied by the
 * animator or as a DOM attribute, never through React state.
 */

import { readSettleMs } from "@/lib/layout-imposer";
import { getTugTiming } from "@/lib/scale-timing";
import { STILL_CROSSING_ATTR } from "@/lib/fold-crossing";
import {
  OVERLAY_RISE,
  OVERLAY_ROLL_PX,
  OVERLAY_SCALE_FADE,
  type OverlayMotion,
} from "@/components/tugways/overlay-motion";
import type { TugSheetPresentation } from "./sheet-types";

/** Enter/exit keyframe pair for one presentation style. */
type SheetPresentationMotion = OverlayMotion;

/**
 * Keyframes per presentation style. The first enter frame (and last
 * exit frame) must match the resting state declared in `tug-sheet.css`
 * for the same `data-tug-sheet-presentation` value, so the panel does
 * not jump when the JS animation takes over from the CSS resting state.
 *
 * Under reduced motion TugAnimator strips the spatial properties and
 * substitutes a short opacity fade; the CSS resting states are reset to
 * the presented geometry in that mode (see `tug-sheet.css`).
 */
/**
 * The roll distance shared by the `shade` and `rise` presentations — a short
 * fixed nudge (px, so a tall surface rolls the same light distance as a short
 * one) in place of a full-height `translateY(±100%)` sweep.
 *
 * The overlays' one roll distance (`overlay-motion.ts`), so a sheet
 * and an alert resting on the same rest line rise the same way.
 */
const SHEET_ROLL_PX = OVERLAY_ROLL_PX;

/**
 * How far the `settle` exit lowers the panel, in px.
 *
 * Longer than the roll because it is going somewhere: the roll is a nudge that
 * gets out of the way, and this is a panel handing its run to the row below it
 * ([B05]). Fixed rather than measured to the row, for the reason the roll is
 * fixed — the distance a panel travels should not depend on how tall it is —
 * and because the panel is bottom-anchored on the modal rest line, which puts
 * the Z2 row directly under its bottom edge: the travel that reads as "into
 * the row" is a short one from a panel that is already resting on it.
 */
const SHEET_SETTLE_DROP_PX = 48;

/**
 * Where the `settle` handoff splits the imposer's crossing, as a fraction of
 * it ([B06]). The Z2 row's arrival waits out this much of the window and
 * fades up over the rest (`session-card-telemetry-renderers.css`); the cover's
 * exit holds for the same portion and lowers over the rest, so the two faces
 * are on screen together through the closing part. One number, read by the
 * panel, its scrim, and — as a literal the stylesheet cannot import — the
 * row's own keyframe delay; change one and change the other.
 */
const SETTLE_HANDOFF_SPLIT = 0.55;

/**
 * The `settle` exit's timing, on the crossing's own clock when one is running.
 *
 * The cover is closed from the run's derivation, which reacts to the card's
 * fold in a React commit that lands partway INTO the crossing, not at its
 * first frame. An exit that started its full settle duration from there held
 * through the rest of the crossing and lowered after the land — the panel
 * still standing when the edge arrived and the row already up beneath it.
 * So the exit is measured against the pane frame's own height animation,
 * the one number the crossing tweens: it lasts what is left of that
 * animation, and its hold ends where the crossing's split falls. With no
 * crossing running the settle duration and the split stand as they are.
 *
 * `durationMs` is UNSCALED, the form the animator scales by `--tug-timing`
 * once; `holdMs` is wall time.
 */
export function settleExitTiming(
  contentEl: HTMLElement,
): { durationMs: number; split: number; holdMs: number } {
  const timing = getTugTiming();
  const settleMs = readSettleMs(contentEl);
  const frame = contentEl.closest<HTMLElement>(".tug-pane");
  if (frame !== null && frame.hasAttribute(STILL_CROSSING_ATTR)) {
    for (const animation of frame.getAnimations()) {
      const effect = animation.effect;
      if (!(effect instanceof KeyframeEffect) || effect.target !== frame) continue;
      if (!effect.getKeyframes().some((k) => "height" in k)) continue;
      const computed = effect.getComputedTiming();
      const total = Number(computed.endTime);
      const elapsed = computed.localTime;
      if (typeof elapsed !== "number" || !(total > 0)) continue;
      const remaining = Math.max(total - elapsed, 1);
      const holdMs = Math.max(SETTLE_HANDOFF_SPLIT * total - elapsed, 0);
      return {
        durationMs: remaining / timing,
        split: Math.min(holdMs / remaining, 1),
        holdMs,
      };
    }
  }
  return {
    durationMs: settleMs,
    split: SETTLE_HANDOFF_SPLIT,
    holdMs: settleMs * timing * SETTLE_HANDOFF_SPLIT,
  };
}

export const SHEET_PRESENTATION_MOTION: Record<TugSheetPresentation, SheetPresentationMotion> = {
  // Empty both ways. Nothing reads these — the enter and exit effects return
  // before they resolve a motion for `none` — and they are here because the
  // record is total over the union and a tier with no entry would be a second
  // spelling of "no motion" for the type to have to carry.
  none: { enter: [], exit: [] },
  top: {
    enter: [{ transform: "translateY(-100%)" }, { transform: "translateY(0)" }],
    exit: [{ transform: "translateY(0)" }, { transform: "translateY(-100%)" }],
  },
  bottom: {
    enter: [{ transform: "translateY(100%)" }, { transform: "translateY(0)" }],
    exit: [{ transform: "translateY(0)" }, { transform: "translateY(100%)" }],
  },
  // The shade's roll + fade, carried over to panel geometry. The fade is what
  // makes so short a move read as an entrance rather than a twitch — the roll
  // alone would pop. Opacity targets 1 here (a panel is opaque), where the
  // shade's targets its own `--tugx-shade-alpha`.
  // The two shapes every overlay draws from, alerts included.
  rise: OVERLAY_RISE,
  "scale-fade": OVERLAY_SCALE_FADE,
  // The rise's entrance and a longer, slower descent out of it ([B05]). The
  // two halves are deliberately asymmetric: the panel arrives the way every
  // other bottom-anchored panel arrives, and leaves by going DOWN into the row
  // that is about to carry what it was showing. Its exit runs on the imposer's
  // settle duration rather than the sheet's moderate one (see the exit effect),
  // which is what puts the panel, the folding card's edge and the row's own
  // arrival on one clock.
  settle: {
    enter: [
      { transform: `translateY(${SHEET_ROLL_PX}px)`, opacity: 0 },
      { transform: "translateY(0)", opacity: 1 },
    ],
    exit: [
      { transform: "translateY(0)", opacity: 1 },
      { transform: `translateY(${SHEET_SETTLE_DROP_PX}px)`, opacity: 0 },
    ],
  },
  // The shade rolls a short, fixed distance rather than sweeping the full sheet
  // height — a light nudge, not a heavy drop. Transform only: the shade carries
  // its own `--tugx-shade-alpha` translucency, which an opacity keyframe would
  // clobber. `SHADE_BOTTOM_MOTION` mirrors this for the bottom anchor; the
  // paired scrim fade (below) carries the dimming.
  shade: {
    enter: [
      { transform: `translateY(-${SHEET_ROLL_PX}px)` },
      { transform: "translateY(0)" },
    ],
    exit: [
      { transform: "translateY(0)" },
      { transform: `translateY(-${SHEET_ROLL_PX}px)` },
    ],
  },
};

/**
 * Motion for a bottom-anchored shade (`shadeAnchor="bottom"`) — the mirror of
 * the `shade` entry above: the panel rolls up from just below its resting spot
 * and settles back down on dismiss. Kept beside {@link SHEET_PRESENTATION_MOTION}
 * so the enter/exit resolver picks it when the shade is bottom-anchored.
 */
export const SHADE_BOTTOM_MOTION: SheetPresentationMotion = {
  enter: [
    { transform: `translateY(${SHEET_ROLL_PX}px)` },
    { transform: "translateY(0)" },
  ],
  exit: [
    { transform: "translateY(0)" },
    { transform: `translateY(${SHEET_ROLL_PX}px)` },
  ],
};

/**
 * Scrim dimming timing. The scrim fades in with the shade's roll, and on
 * dismiss fades a beat *sooner* than the roll finishes — so from the user's eye
 * the dimming is already gone the instant the panel lands, never a hard cut at
 * the end. `ease-out` drops it fast, and the shorter exit clears it early.
 */
export const SHADE_SCRIM_EXIT_MS = 150;

/**
 * The mark that says a panel is PRESENTED — a state it is in, rather than the
 * residue of an animation that happened to finish.
 *
 * Every presentation's CSS resting state is an "off" position, and until this
 * existed the only thing that ever took a panel out of one was the enter
 * animation committing its final values inline. `commitStyles()` throws when
 * the target is not being rendered, which a `display: none` workspace layer
 * makes routine, and the animator swallows that and cancels — leaving the
 * panel at `opacity: 0` with its scrim up and nothing to ever put it back.
 *
 * So the component asserts the state when the entrance resolves, either way,
 * and `tug-sheet.css` declares what it looks like. ([B04].)
 */
const SHEET_PRESENTED_ATTRIBUTE = "data-tug-sheet-presented";

/** Assert the presented state on an element that has one. */
export function markPresented(el: Element | null): void {
  el?.setAttribute(SHEET_PRESENTED_ATTRIBUTE, "");
}

/** Take it back off — the panel is leaving, and its resting state is the exit's target. */
export function clearPresented(el: Element | null): void {
  el?.removeAttribute(SHEET_PRESENTED_ATTRIBUTE);
}

/**
 * The shade's resting translucency (`--tugx-shade-alpha`), read live so the fade
 * targets that alpha rather than full opacity — preserving the transcript
 * read-through the shade is designed for. Falls back to 1 if the token is
 * absent.
 */
export function readShadeAlpha(el: Element): number {
  const raw = getComputedStyle(el).getPropertyValue("--tugx-shade-alpha").trim();
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : 1;
}

/**
 * Merge an opacity fade into the shade's roll keyframes so the panel fades
 * between transparent and its resting alpha AS it rolls — the roll on its own is
 * a short nudge that reads as a pop; the fade is what makes it dismiss smoothly
 * in step with the scrim.
 */
export function withShadeOpacity(frames: Keyframe[], from: number, to: number): Keyframe[] {
  return [
    { ...frames[0], opacity: from },
    { ...frames[1], opacity: to },
  ];
}
