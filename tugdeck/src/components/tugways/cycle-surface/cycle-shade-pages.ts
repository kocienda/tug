/**
 * cycle-shade-pages — the cycle shade's two pages, and the card's memory of
 * the one it last showed.
 *
 * What stands between the shade's pinned head and its pinned foot is a page,
 * and each page is one thing at full size:
 *
 * - **Cycle**: the map alone, at full scale, with the shade's whole height.
 * - **Arc**: the arc in hand, as its line, its steps (or the host's live
 *   body) with the notes it owes, and its links, with no map.
 *
 * A page is data: a name, the word the switch wears for it, and the panels
 * it shows. The head (the cycle's name, the switch between the pages, and
 * the cycle's verbs) and the foot (the arc in hand's verbs) are not panels: they
 * stand on both pages. Which arc is in hand, and whether it is open, belongs
 * to the shade and not to a page, so turning the page keeps the user's place.
 *
 * Each card remembers the page its shade last showed, in tugbank beside the
 * shade's height, under a key of its own; a card that has kept none, or kept
 * a word that names no page, shows Arc.
 * [L02]: the stored page enters React through `useSyncExternalStore` over
 * {@link subscribeCycleShadePage} and {@link readCycleShadePage}.
 *
 * @module components/tugways/cycle-surface/cycle-shade-pages
 */

import { SHADE_HEIGHT_DOMAIN, subscribeShadeHeightDomain } from "@/components/tugways/shade-height";
import { getTugbankClient } from "@/lib/tugbank-singleton";

/** One part of the shade's middle. */
export type CycleShadePanel = "map" | "line" | "steps" | "links";

/** A page's name, which is what the card keeps. */
export type CycleShadePageName = "cycle" | "arc";

/** One page of the shade. */
export interface CycleShadePage {
  name: CycleShadePageName;
  /** What the page is called on the switch. */
  label: string;
  /** The panels it shows, in the order the shade draws them. */
  panels: readonly CycleShadePanel[];
}

/** The two pages, in the order the switch offers them. */
export const CYCLE_SHADE_PAGES: readonly CycleShadePage[] = [
  { name: "cycle", label: "Cycle", panels: ["map"] },
  { name: "arc", label: "Arc", panels: ["line", "steps", "links"] },
];

/** The page a card's shade shows when it has kept none. */
export const CYCLE_SHADE_DEFAULT_PAGE: CycleShadePageName = "arc";

/** A page by its name. */
export function cycleShadePage(name: CycleShadePageName): CycleShadePage {
  return CYCLE_SHADE_PAGES.find((p) => p.name === name)!;
}

/** A stored value as a page's name, or null for anything that is not one. */
export function cycleShadePageName(raw: unknown): CycleShadePageName | null {
  return CYCLE_SHADE_PAGES.some((p) => p.name === raw) ? (raw as CycleShadePageName) : null;
}

/** Which panels a page draws, one flag each. */
export interface CycleShadeShows {
  map: boolean;
  line: boolean;
  steps: boolean;
  links: boolean;
}

/**
 * What a page draws. Steps and links stand in the arc's opening, so on a
 * page that shows them they are drawn only while the arc in hand is open,
 * which the line's own openness already says.
 */
export function cycleShadeShows(page: CycleShadePage): CycleShadeShows {
  const has = (panel: CycleShadePanel): boolean => page.panels.includes(panel);
  return { map: has("map"), line: has("line"), steps: has("steps"), links: has("links") };
}

/** The key a card's page is kept under, in the shade-height domain. */
export function cycleShadePageKey(cardId: string): string {
  return `cycle-shade-page:${cardId}`;
}

/** Read a card's kept page, or null when it has none. */
export function readCycleShadePage(key: string): CycleShadePageName | null {
  return cycleShadePageName(getTugbankClient()?.getValue(SHADE_HEIGHT_DOMAIN, key));
}

/** Subscribe to changes in the domain the page is kept in. */
export const subscribeCycleShadePage = subscribeShadeHeightDomain;

/** Keep a card's page: the local cache first, then the store. */
export function writeCycleShadePage(key: string, name: CycleShadePageName): void {
  getTugbankClient()?.put(SHADE_HEIGHT_DOMAIN, key, { kind: "string", value: name }, "cycle-shade-page");
}
