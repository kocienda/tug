/**
 * cycle-arc-split — where the divider in the shade's open arc stands, and
 * the card's memory of it.
 *
 * On the Session card's cycle shade an open arc lays its steps at the leading
 * edge and a panel of links and verbs at the trailing edge, behind a divider
 * the user can drag. Where the divider stands is the panel's share of the
 * opening's width, a fraction, so the line keeps its proportion when the
 * card changes width. One fraction serves every arc the card's shade opens:
 * it is a preference about the card, not about any arc.
 *
 * It is kept in tugbank beside the shade's height, in the shade-height
 * domain, under a key of its own per card. It is written once when a drag is
 * let go, or per key press, and never at mount. A card that was never
 * dragged has no entry, and the panel is as wide as its contents, up to 45%.
 * A double press on the divider takes the entry away again.
 *
 * Pure in its arithmetic; the reads and writes go through the tugbank
 * client. [L02]: the stored share enters React through
 * `useSyncExternalStore` over {@link subscribeCycleArcSplit} and
 * {@link readCycleArcSplit}.
 *
 * @module components/tugways/cycle-surface/cycle-arc-split
 */

import { SHADE_HEIGHT_DOMAIN, subscribeShadeHeightDomain } from "@/components/tugways/shade-height";
import { deleteDefault } from "@/settings-api";
import { getTugbankClient } from "@/lib/tugbank-singleton";

/** How far one arrow-key press moves the divider, as a share of the width. */
export const CYCLE_ARC_SPLIT_STEP = 0.05;

/** The narrowest the steps may be made, in CSS px. `cycle-arc-line.css` holds the same. */
export const CYCLE_ARC_SPLIT_MIN_MAIN_PX = 240;

/** The narrowest the panel may be made, in CSS px. `cycle-arc-line.css` holds the same. */
export const CYCLE_ARC_SPLIT_MIN_PANEL_PX = 160;

/** The bounds a share is held to when the width is not known. */
const FLOOR = 0.1;
const CEILING = 0.9;

/** The key a card's divider is kept under, in the shade-height domain. */
export function cycleArcSplitKey(cardId: string): string {
  return `cycle-arc-split:${cardId}`;
}

/**
 * Hold a panel share so that, at `widthPx`, neither column is narrower than
 * its minimum. Where the width cannot hold both minimums the panel's wins,
 * since the layout stacks below its threshold before that can happen.
 */
export function clampCycleArcSplit(share: number, widthPx: number): number {
  const finite = Number.isFinite(share) ? share : FLOOR;
  if (!(widthPx > 0)) return Math.min(CEILING, Math.max(FLOOR, finite));
  const least = Math.min(CEILING, CYCLE_ARC_SPLIT_MIN_PANEL_PX / widthPx);
  const most = Math.max(least, Math.min(CEILING, 1 - CYCLE_ARC_SPLIT_MIN_MAIN_PX / widthPx));
  return Math.min(most, Math.max(least, finite));
}

/**
 * The share a key press moves the divider to, or null for a key that does
 * not move it. Left moves the divider toward the steps, so the panel grows.
 */
export function cycleArcSplitKeyStep(key: string, share: number, widthPx: number): number | null {
  if (key === "ArrowLeft") return clampCycleArcSplit(share + CYCLE_ARC_SPLIT_STEP, widthPx);
  if (key === "ArrowRight") return clampCycleArcSplit(share - CYCLE_ARC_SPLIT_STEP, widthPx);
  return null;
}

/** The panel's share for a pointer at `clientX` over an opening from `left` to `right`. */
export function cycleArcSplitAt(clientX: number, left: number, right: number): number {
  const width = right - left;
  return clampCycleArcSplit((right - clientX) / width, width);
}

/** Read a card's stored share, or null when it has none. */
export function readCycleArcSplit(key: string): number | null {
  const client = getTugbankClient();
  if (client === null) return null;
  const raw = client.getValue(SHADE_HEIGHT_DOMAIN, key);
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0 || raw >= 1) return null;
  return raw;
}

/** Subscribe to changes in the domain the share is kept in. */
export const subscribeCycleArcSplit = subscribeShadeHeightDomain;

/** Keep a card's share: the local cache first, then the store. */
export function writeCycleArcSplit(key: string, share: number): void {
  const client = getTugbankClient();
  if (client === null) return;
  client.put(SHADE_HEIGHT_DOMAIN, key, { kind: "json", value: share }, "cycle-arc-split");
}

/** Forget a card's share, so its panel is as wide as its contents again. */
export function clearCycleArcSplit(key: string): void {
  getTugbankClient()?.deleteLocalValue(SHADE_HEIGHT_DOMAIN, key);
  void deleteDefault(SHADE_HEIGHT_DOMAIN, key);
}
