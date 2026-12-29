/**
 * crossing-band.ts — the band a folding card's bottom edge carries.
 *
 * A whole card's fold is shown by the host as a snapshot of the open card,
 * clipped by the closing edge, over the page already laid out folded. Left at
 * that, the folded form's bottom band — the Session card's Z2 strip — only
 * appears when the snapshot comes off at the land, a snap. So the page names
 * the band and the host carries it: the band holds its open place in the
 * snapshot until the closing edge reaches it, then rides the edge as the live
 * page's own strip, and the land changes nothing.
 *
 * Two readings make that possible, both in CSS px:
 *
 *   - the band's distance from the viewport's bottom in the OPEN form, taken
 *     when the card goes into its fold and still lays out open
 *     ({@link noteCrossingBandRest}); a distance from the bottom, because the
 *     column above the band absorbs any change of the page's height;
 *   - the band's top and height in the FOLDED form, taken when the crossing
 *     is solved ({@link readCrossingBand}).
 *
 * Both are DOM, never React state ([L06]).
 *
 * A whole card whose box changes height outside a fold hangs its picture
 * from two edges instead ({@link readCrossingAnchor}): the head — the
 * masthead — from the top, and everything below the split from the bottom,
 * so the composer and band ride the moving edge from the first frame. Where
 * the split falls is the card's own fact: a transcript following its bottom
 * hangs from the scroller's top ([`data-still-anchor="bottom"`] on the card
 * root, the same mark the shell's own hold reads); any other — a scrolled-up
 * transcript, an editor — keeps its rows at the top and hangs from the
 * bottom everything below its scroller, which the live page bottom-hangs
 * too: the composer and band, or an editor's status bar.
 *
 * Content centered in its box — an image fitted to the card — has neither
 * edge to hang from: held at the top it stands where the old box centered
 * it while the page beyond the cover shows where the new one does, two
 * pictures meeting at the cover's edge. Its scroller says so
 * ([`data-crossing-scroller="center"`]), and the picture hangs from three
 * places: the head from the top, the bottom chrome from the moving edge,
 * and the live page's scroller centered between them, on its own ground.
 *
 * A folded face (`chrome/card-folded-face.tsx`) is a form of its own, not a
 * slit of the open one, so left at that it would snap in at a fold's land and
 * stand over the open card for the length of an unfold. It rides the moving
 * edge both ways instead. On a fold it is the band, resting at the open
 * form's bottom edge, so the live face closes over the card from the first
 * frame ({@link readCrossingBand}). On an unfold the picture splits at the
 * face's top: the masthead stands, the open card shows under it at once, and
 * the face's picture leaves by the opening edge ({@link readCrossingAnchor}).
 *
 * @module lib/crossing-band
 */

import { STILL_ANCHOR_ATTR } from "./fold-crossing";
import { CARD_FOLD_ATTR } from "./folded-body";

/** Marks the element that rides a folding card's bottom edge. */
export const CROSSING_BAND_ATTR = "data-crossing-band";

/** Marks the element that absorbs a card's height: the scroller between its head and its bottom band. */
export const CROSSING_SCROLLER_ATTR = "data-crossing-scroller";

/** {@link CROSSING_SCROLLER_ATTR}'s value for a scroller whose content is centered in its box. */
export const CROSSING_SCROLLER_CENTER = "center";

/**
 * Marks the one section inside the scroller whose change a card drew under
 * the crossing's cover: the picture splits at its bottom instead of the
 * scroller's, so the head is everything down to the section and the rest of
 * the scroller rides the moving edge with the bottom chrome. A card sets it
 * only while it holds a section for its crossing (`useRailFit`).
 */
export const CROSSING_SPLIT_AFTER_ATTR = "data-crossing-split-after";

/**
 * Marks the row a removed section stood above, when it was held under the
 * crossing's cover: the picture splits at this row's top, where the section
 * ended in the picture.
 */
export const CROSSING_SPLIT_BEFORE_ATTR = "data-crossing-split-before";

/**
 * On the row that names the split, where that edge stood in the picture: its
 * distance from the viewport's bottom in the form the cover was taken of, in
 * CSS px. A card writes it as it holds the section ({@link noteSplitFrom}).
 * The cover's tail is then the rows below that edge, and it travels from
 * where it stood to where the solved page draws them, whatever the blank
 * room under the content in either form; without it the tail is the rows a
 * fixed distance from the bottom, which only holds when that room is the same
 * in both.
 */
export const CROSSING_SPLIT_FROM_ATTR = "data-crossing-split-from";

/**
 * Note on `row` where the split's edge stands in the picture the cover is
 * about to take: `edge` in the viewport's CSS px, kept only when it falls
 * inside `box`, the scroller's box as it stands.
 */
export function noteSplitFrom(row: HTMLElement, edge: number, box: { readonly top: number; readonly bottom: number }): void {
  if (!(edge > box.top && edge < box.bottom)) {
    row.removeAttribute(CROSSING_SPLIT_FROM_ATTR);
    return;
  }
  row.setAttribute(CROSSING_SPLIT_FROM_ATTR, String(Math.round((window.innerHeight - edge) * 100) / 100));
}

/**
 * Where a held section's bottom splits the picture, in the page's CSS px, or
 * null when it cannot: the scroller must show everything it holds in the
 * solved form, so what lies below the section is the same distance from the
 * bottom in both forms, and the bottom must fall inside the scroller's box.
 */
export function splitAfterTop(
  sectionBottom: number,
  box: { readonly top: number; readonly bottom: number },
  showsEverything: boolean,
): number | null {
  if (!showsEverything) return null;
  return sectionBottom > box.top && sectionBottom < box.bottom ? sectionBottom : null;
}

/**
 * Marks chrome inside the scroller that pins to its top while its entry
 * scrolls past (`position: sticky`). A snapshot cannot carry a pin: its
 * pinned row is pixels that ride away with the rest, where the live page
 * keeps the pin at the scroller's top. So a pin that is stuck is counted as
 * part of the head, and the split falls below it.
 */
export const CROSSING_PIN_ATTR = "data-crossing-pin";

/** The band's distance from the viewport's bottom in the open form, CSS px. */
export const CROSSING_BAND_REST_ATTR = "data-crossing-band-rest";

/** Marks the slot a card's folded face stands in. */
export const CROSSING_FACE_ATTR = "data-crossing-face";

/**
 * On the face's slot, from a crossing's begin to its solve: the face's top in
 * the folded form, as a distance from the viewport's bottom, CSS px.
 */
export const CROSSING_FACE_FROM_ATTR = "data-crossing-face-from";

/**
 * The slot under `root` of a face that is drawn, or null. Read from the marks
 * its stylesheet shows it by, never from its box: this is asked as every
 * card's crossing begins, where a forced layout would hold the host up.
 */
function shownFace(root: ParentNode): HTMLElement | null {
  const slot = root.querySelector<HTMLElement>(`[${CROSSING_FACE_ATTR}]`);
  if (slot === null || slot.firstChild === null) return null;
  return slot.parentElement?.getAttribute(CARD_FOLD_ATTR) === "settled" ? slot : null;
}

/**
 * Note where the face under `root` stands, as a crossing begins. Read there
 * and not at the unfold itself, because the host has given the page its open
 * size by the time the card hears that it is unfolded. A card with no face up
 * drops any note an earlier crossing left untaken.
 */
export function noteCrossingFace(root: ParentNode): void {
  const slot = shownFace(root);
  if (slot === null) {
    takeCrossingFace(root);
    return;
  }
  const from = window.innerHeight - slot.getBoundingClientRect().top;
  slot.setAttribute(CROSSING_FACE_FROM_ATTR, String(Math.round(from * 100) / 100));
}

/** Take the unfold's note, which is one crossing's: a later one must not find it. */
function takeCrossingFace(root: ParentNode): number | null {
  const slot = root.querySelector<HTMLElement>(`[${CROSSING_FACE_FROM_ATTR}]`);
  if (slot === null) return null;
  const from = Number(slot.getAttribute(CROSSING_FACE_FROM_ATTR));
  slot.removeAttribute(CROSSING_FACE_FROM_ATTR);
  return from > 0 ? from : null;
}

/** The band as the host needs it to carry it, CSS px. */
export interface CrossingBand {
  /** Its top's distance from the viewport's bottom in the open form. */
  readonly restFromBottom: number;
  /** Its top in the folded form, from the viewport's top. */
  readonly top: number;
  /** Its height. */
  readonly height: number;
  /** The viewport's height in the folded form: the host's scale from CSS px. */
  readonly viewport: number;
}

/**
 * Note where `band` stands in the open form, as the card goes into its fold:
 * one read of the layout the fold's own commit lays out.
 */
export function noteCrossingBandRest(band: HTMLElement): void {
  const rest = window.innerHeight - band.getBoundingClientRect().top;
  band.setAttribute(CROSSING_BAND_REST_ATTR, String(Math.round(rest * 100) / 100));
}

/** Forget the open form's reading: the card is unfolding, or open. */
export function clearCrossingBandRest(band: HTMLElement): void {
  band.removeAttribute(CROSSING_BAND_REST_ATTR);
}

/**
 * The band under `root` in the folded form, or null when there is none, or
 * no open reading to carry it from. A folded face is a band whose open place
 * is the bottom edge: as far from the bottom there as in the folded form.
 */
export function readCrossingBand(root: ParentNode): CrossingBand | null {
  const face = shownFace(root);
  if (face !== null) {
    const { top, height } = face.getBoundingClientRect();
    const viewport = window.innerHeight;
    return viewport > top ? { restFromBottom: viewport - top, top, height, viewport } : null;
  }
  const band = root.querySelector<HTMLElement>(`[${CROSSING_BAND_ATTR}]`);
  const rest = Number(band?.getAttribute(CROSSING_BAND_REST_ATTR) ?? Number.NaN);
  if (band == null || !Number.isFinite(rest)) return null;
  const rect = band.getBoundingClientRect();
  const viewport = window.innerHeight;
  if (!(viewport > 0)) return null;
  return { restFromBottom: rest, top: rect.top, height: rect.height, viewport };
}

/**
 * How a whole card's picture hangs while its box changes height outside a
 * fold, CSS px in the form the page is solved at.
 */
export interface CrossingAnchor {
  /**
   * The row the picture splits at: above it hangs from the top, below it from
   * the bottom. For content that follows, the scroller's top — or the bottom
   * of the pin stuck there, which hangs with the head.
   */
  readonly splitTop: number;
  /** The split is the scroller's top, the content following the bottom; else the scroller's bottom. */
  readonly follows: boolean;
  readonly viewport: number;
  /** Set when the scroller's content is centered in its box; else null. */
  readonly center: CrossingCenter | null;
  /**
   * Where a held section's split stood in the picture, as a distance from
   * the viewport's bottom in that form ({@link CROSSING_SPLIT_FROM_ATTR});
   * absent when the split is not a held section's, or the card noted none.
   */
  readonly splitFrom?: number;
}

/** A centered scroller, which rides the box's center between the head and the split. */
export interface CrossingCenter {
  /** The scroller's top: the head above it hangs from the top. */
  readonly top: number;
  /** The scroller's own background as sRGB bytes, shown where the page does not reach; null when it paints none. */
  readonly ground: number[] | null;
}

/**
 * Where the picture under `root` splits, or null when the card names no
 * scroller. `groundOf` reads a centered scroller's background as sRGB bytes.
 * A card leaving a folded face splits at that face's top, whatever it names:
 * the picture is of the face, and its rows end at the opening edge.
 */
export function readCrossingAnchor(
  root: ParentNode,
  groundOf: (el: HTMLElement) => number[] | null = () => null,
): CrossingAnchor | null {
  const viewport = window.innerHeight;
  const face = takeCrossingFace(root);
  if (face !== null) return { splitTop: viewport, follows: false, viewport, center: null, splitFrom: face };
  const scroller = root.querySelector<HTMLElement>(`[${CROSSING_SCROLLER_ATTR}]`);
  if (scroller == null || !(viewport > 0)) return null;
  if (scroller.getAttribute(CROSSING_SCROLLER_ATTR) === CROSSING_SCROLLER_CENTER) {
    const rect = scroller.getBoundingClientRect();
    return { splitTop: rect.bottom, follows: false, viewport, center: { top: rect.top, ground: groundOf(scroller) } };
  }
  const follows = scroller.closest(`[${STILL_ANCHOR_ATTR}="bottom"]`) !== null;
  if (!follows) {
    const box = scroller.getBoundingClientRect();
    const held = scroller.querySelector<HTMLElement>(`[${CROSSING_SPLIT_AFTER_ATTR}]`);
    const below = held === null ? scroller.querySelector<HTMLElement>(`[${CROSSING_SPLIT_BEFORE_ATTR}]`) : null;
    const edge = held?.getBoundingClientRect().bottom ?? below?.getBoundingClientRect().top ?? null;
    const after = edge === null ? null : splitAfterTop(edge, box, scroller.scrollHeight <= scroller.clientHeight + 1);
    if (after === null) return { splitTop: box.bottom, follows, viewport, center: null };
    const from = Number((held ?? below)?.getAttribute(CROSSING_SPLIT_FROM_ATTR) ?? Number.NaN);
    return Number.isFinite(from) && from > 0 && from < viewport
      ? { splitTop: after, follows, viewport, center: null, splitFrom: from }
      : { splitTop: after, follows, viewport, center: null };
  }
  const top = scroller.getBoundingClientRect().top;
  let splitTop = top;
  // A pin is stuck when it sits at the scroller's top rather than at its
  // entry's — or, telescoped, at the bottom of the pin above it: read from
  // where it stands, in document order, not from a flag a scroll event stamps.
  for (const pin of scroller.querySelectorAll<HTMLElement>(`[${CROSSING_PIN_ATTR}]`)) {
    const rect = pin.getBoundingClientRect();
    if (rect.top <= splitTop + 2 && rect.bottom > splitTop + 2) splitTop = rect.bottom;
  }
  return { splitTop, follows, viewport, center: null };
}
