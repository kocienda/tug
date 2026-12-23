/**
 * rail-flux — a part of a rail card that opens and closes by its own motion,
 * offered to the card's fit.
 *
 * `useRailFit` fits a card to its accordion sections by reading their
 * animations. A part that is not an accordion section, such as an arc opened
 * on a cycle's map, says the same things of itself here: how tall it stands
 * and will stand, how to hold it where it is until the host has taken its
 * picture of the card, and how to set it at its end. The element wears
 * {@link RAIL_FLUX_ATTR}, which is how the fit finds it, and its bottom edge
 * moves by exactly what it moves everything below it.
 *
 * Laws: [L06] every answer is a DOM read or write, never React state; [L27]
 *       a registration is released by the function it returns.
 *
 * @module lib/rail-flux
 */

import type { SectionInFlux } from "@/lib/rail-fit-press";

/** On an element that has said how it opens and closes ({@link registerRailFlux}). */
export const RAIL_FLUX_ATTR = "data-rail-flux";

/** What an element that opens by its own motion answers. Every number is in layout px. */
export interface RailFlux {
  /** The height it stands at, and the one it is going to. */
  span(): SectionInFlux;
  /** How far above its own top the thing that opened it starts, which comes into view with it. */
  lead(): number;
  /** Stand still where it is, its motion called off. */
  hold(): void;
  /** Stand at its end at once. A closed one stays mounted, at no height, until {@link land}. */
  finish(): void;
  /** The card has landed: a closed one may go. */
  land(): void;
}

const fluxes = new WeakMap<Element, RailFlux>();

/** Offer `el` to its card's fit. Returns the release. */
export function registerRailFlux(el: Element, flux: RailFlux): () => void {
  fluxes.set(el, flux);
  el.setAttribute(RAIL_FLUX_ATTR, "");
  return () => {
    if (fluxes.get(el) === flux) fluxes.delete(el);
  };
}

/** What `el` answers, or null when it opens by no motion of its own. */
export function railFluxOf(el: Element): RailFlux | null {
  return fluxes.get(el) ?? null;
}

/** Every part under `root`, or `root` itself, that has not reached its end. */
export function railFluxesIn(root: Element): { el: HTMLElement; flux: RailFlux }[] {
  const els = [...root.querySelectorAll<HTMLElement>(`[${RAIL_FLUX_ATTR}]`)];
  if (root instanceof HTMLElement && root.hasAttribute(RAIL_FLUX_ATTR)) els.push(root);
  return els.flatMap((el) => {
    const flux = railFluxOf(el);
    if (flux === null) return [];
    const { now, target } = flux.span();
    return Math.abs(target - now) > 0.5 ? [{ el, flux }] : [];
  });
}
