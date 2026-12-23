/**
 * figure-width — how wide a card has to be to hold its widest figure.
 *
 * In bullseye a Session card is as wide as its figures need and no wider
 * ([D131]). Only the card's own page can say what they need, so the page works
 * it out here and the shell sizes the card by it (`card.figureWidth`).
 *
 * **What is measured is what the stylesheet gives room to**: a figure of an
 * entry's own (`session-card.css`, the rule that offers `--tugx-figure-room`),
 * each by the width it carries. The answer is a card width that depends on
 * neither the card's width now nor the column its text is held to, so it is
 * the same before bullseye, on the way in, and there.
 *
 * **It is remembered.** The transcript unmounts what is far off screen, so the
 * widest figure met so far stands until the transcript gets shorter: a card in
 * bullseye may grow as a figure arrives or is scrolled to, and never shrinks
 * because one was scrolled away.
 *
 * **It is read only when a figure says so**: when one is drawn, when an image
 * loads, and when the transcript's zoom moves. Nothing watches the scroll or
 * the text.
 *
 * Laws: [L22] the figures are read off the DOM they are drawn in; [L27] every
 * listener goes with the surface that asked.
 *
 * @module lib/figure-width
 */

import { CHART_ANNOTATED_EVENT } from "@/lib/chart/chart-figure-data";
import { FIGURE_NATURAL_WIDTH_PROPERTY } from "@/lib/chart/render-chart";
import { IMAGE_FIGURE_ATTR, imageFigureNaturalWidth } from "@/lib/markdown/enhance-img";
import { pageZoomStore } from "@/lib/page-zoom-store";

/** `tug.css`'s scrollbar lane, which a widened figure keeps clear of on both sides. */
const LANE_PX = 12;

/** What a figure's frame, and a Bash block's charts region round it, add to the picture. */
const FRAME_BORDER_PX = 2;
const BASH_REGION_PX = 24;

/** The view's whole-point rounding, so that a figure given its width is not a pixel short of it. */
const ROUNDING_PX = 1;

/** How long figures that arrive together are waited for. */
export const GATHER_MS = 60;

const BASH_BLOCK = '[data-slot="bash-tool-block"]';

/** The figures `session-card.css` offers the card's room to. */
const FIGURES = [
  ".session-card-transcript-code-body > .tugx-md-block > .tugx-chart",
  `.session-card-transcript-code-body > .tugx-md-block > p[${IMAGE_FIGURE_ATTR}]`,
  `${BASH_BLOCK}:not(.tool-block-chrome .tool-block-chrome)`,
].join(", ");

/** Where an entry stands in its card, as it is laid out now. */
export interface EntryPlace {
  /** The card's outer width, in layout px. */
  readonly card: number;
  /** The entry's body column, in layout px. */
  readonly body: number;
  /** From the entry's leading edge to its body column, in layout px. */
  readonly gutter: number;
  /** The width over the text column on each side, in layout px: `--tug-bullseye-slack`. */
  readonly slack: number;
  /** The transcript's own zoom. */
  readonly zoom: number;
}

/**
 * The card width, in layout px, at which a figure `figure` transcript px wide
 * has all of its width. What the card keeps beside its body column is the same
 * at every width; the figure may cross the gutter and stays clear of the lane.
 */
export function cardWidthFor(figure: number, place: EntryPlace): number {
  const beside = place.card - 2 * place.slack - place.body;
  return Math.ceil(beside + place.zoom * (figure + LANE_PX) - place.gutter + ROUNDING_PX);
}

/** The width `el` asks for with its frame, in transcript px, or 0 when it has said nothing. */
function askedWidth(el: HTMLElement, framePad: number): number {
  if (el.hasAttribute(IMAGE_FIGURE_ATTR)) return imageFigureNaturalWidth(el);
  const natural = Number.parseFloat(el.style.getPropertyValue(FIGURE_NATURAL_WIDTH_PROPERTY)) || 0;
  if (natural === 0) return 0;
  return natural + 2 * framePad + FRAME_BORDER_PX + (el.matches(BASH_BLOCK) ? BASH_REGION_PX : 0);
}

/** The widest figure mounted in `root`, and an element of its size's entry to measure by. */
function widestFigure(root: HTMLElement): { width: number; in: HTMLElement } | null {
  let widest: { width: number; in: HTMLElement } | null = null;
  const framePad = Number.parseFloat(getComputedStyle(root).getPropertyValue("--tug-space-md")) || 0;
  for (const el of root.querySelectorAll<HTMLElement>(FIGURES)) {
    const width = askedWidth(el, framePad);
    if (width > (widest?.width ?? 0)) widest = { width, in: el };
  }
  return widest;
}

const zoomOf = (root: HTMLElement): number => Number.parseFloat(getComputedStyle(root).zoom) || 1;

/** Where the entry holding `el` stands, or null when it is not laid out in a card's page. */
function placeOf(el: HTMLElement, zoom: number): EntryPlace | null {
  const body = el.closest<HTMLElement>(".tug-transcript-entry__body-column");
  const gutter = body?.previousElementSibling;
  const frame = document.querySelector<HTMLElement>(".body-chrome-frame");
  if (body === null || gutter === null || gutter === undefined || frame === null) return null;
  const page = pageZoomStore.getFactor();
  const at = body.getBoundingClientRect();
  if (at.width === 0) return null;
  return {
    card: frame.getBoundingClientRect().width / page,
    body: at.width / page,
    gutter: (at.left - gutter.getBoundingClientRect().left) / page,
    slack: Number.parseFloat(document.documentElement.style.getPropertyValue("--tug-bullseye-slack")) || 0,
    zoom,
  };
}

export interface FigureWidthWatch {
  /** The transcript lost entries: what is mounted now is all that is known of. */
  forget(): void;
  release(): void;
}

/** Tell `say` the card width `root`'s figures need, or null with none, whenever it changes. */
export function watchFigureWidth(root: HTMLElement, say: (width: number | null) => void): FigureWidthWatch {
  let widest = 0;
  let place: EntryPlace | null = null;
  let said: number | null = null;
  /** A figure is waiting for its card to be laid out. */
  let unplaced = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const tell = (width: number | null): void => {
    if (width === said) return;
    said = width;
    say(width);
  };
  const read = (): void => {
    timer = null;
    const mounted = widestFigure(root);
    const zoom = zoomOf(root);
    const rezoomed = place !== null && place.zoom !== zoom;
    if (mounted !== null && (mounted.width > widest || rezoomed || place === null)) {
      const stands = placeOf(mounted.in, zoom);
      unplaced = stands === null;
      if (stands === null) return;
      place = stands;
      widest = Math.max(widest, mounted.width);
    }
    if (place === null || widest === 0) tell(null);
    // With every figure scrolled away there is no entry to measure a new zoom
    // by; the next one to mount says it.
    else if (place.zoom === zoom) tell(cardWidthFor(widest, place));
  };
  const soon = (): void => {
    timer ??= setTimeout(read, GATHER_MS);
  };
  const onLoad = (event: Event): void => {
    if (event.target instanceof HTMLImageElement) soon();
  };
  const onResize = (): void => {
    if (unplaced) soon();
  };
  const onStyle = (): void => {
    if (place !== null && zoomOf(root) !== place.zoom) soon();
  };

  root.addEventListener(CHART_ANNOTATED_EVENT, soon);
  // A load does not bubble; the capture passes here on its way down.
  root.addEventListener("load", onLoad, true);
  window.addEventListener("resize", onResize);
  // The transcript's zoom is a property on this very element.
  const styled = new MutationObserver(onStyle);
  styled.observe(root, { attributes: true, attributeFilter: ["style"] });
  soon();

  return {
    forget: () => {
      widest = 0;
      place = null;
      soon();
    },
    release: () => {
      if (timer !== null) clearTimeout(timer);
      root.removeEventListener(CHART_ANNOTATED_EVENT, soon);
      root.removeEventListener("load", onLoad, true);
      window.removeEventListener("resize", onResize);
      styled.disconnect();
      tell(null);
    },
  };
}

// ---- The page's one card ----

let current: number | null = null;
const listeners = new Set<(width: number | null) => void>();

/** Say what this page's card needs: its transcript is the one caller. */
export function noteFigureWidth(width: number | null): void {
  current = width;
  for (const listener of [...listeners]) listener(width);
}

/** Hear what this page's card needs, now and whenever it changes. Returns the unsubscribe. */
export function onFigureWidth(listener: (width: number | null) => void): () => void {
  listeners.add(listener);
  if (current !== null) listener(current);
  return () => {
    listeners.delete(listener);
  };
}
