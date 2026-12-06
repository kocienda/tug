/**
 * cycle-shade-pages — the cycle shade's pages, and the card's memory of the
 * one it last showed.
 *
 * What stands between the shade's pinned head and its pinned foot is a page,
 * and a page is data: a name and the panels it shows, in order. The panels
 * are the shade's parts:
 *
 * - `map`: the cycle's tiles and seals, at compact or full scale.
 * - `line`: the arc in hand, as its number, title and track.
 * - `steps`: what the arc opens to first, its steps or the host's live body,
 *   with the notes the arc owes, which travel with the steps because they are
 *   what the steps wait on.
 * - `links`: what the arc is made of, the arc, its session and its brief.
 *
 * The head (the cycle's name and its verbs) and the foot (the arc in hand's
 * verbs) are not panels: they stand on every page. Steps and links show only
 * while the arc in hand is open, as they always have; a page may also hold its
 * line back until then, which is how the Map page opens an arc under the map
 * with one press and closes it with a second.
 *
 * Four pages ship: Overview (the compact map alone), Work (the arc in hand,
 * with no map), Map (the full-scale map, with the arc a press opens under it)
 * and Everything (all four panels, the shade as it was before pages). Which
 * arc is in hand, and whether it is open, belongs to the shade and not to a
 * page, so paging keeps the user's place.
 *
 * Each card remembers the page its shade last showed, in tugbank beside the
 * shade's height, under a key of its own; a card that has none shows Work.
 *
 * Which pages are offered, and in what order, is one setting for the whole
 * deck, kept beside them and set on the Layout card: each page shown or
 * hidden, in an order of the user's. At least one page is always shown. A
 * card whose kept page is hidden shows the first page shown, and keeps its
 * page for when it is shown again.
 * [L02]: the stored page enters React through `useSyncExternalStore` over
 * {@link subscribeCycleShadePage} and {@link readCycleShadePage}, and the
 * setting through the same subscription and {@link readCycleShadePagesRaw}.
 *
 * @module components/tugways/cycle-surface/cycle-shade-pages
 */

import { SHADE_HEIGHT_DOMAIN, subscribeShadeHeightDomain } from "@/components/tugways/shade-height";
import { getTugbankClient } from "@/lib/tugbank-singleton";

/** One part of the shade's middle. */
export type CycleShadePanel = "map" | "line" | "steps" | "links";

/** A page's name, which is what the card keeps. */
export type CycleShadePageName = "overview" | "work" | "map" | "everything";

/** One page of the shade. */
export interface CycleShadePage {
  name: CycleShadePageName;
  /** What the page is called where the user picks it. */
  label: string;
  /** The panels it shows, in the order the shade draws them. */
  panels: readonly CycleShadePanel[];
  /** The map's scale, where the page shows the map. */
  mapSize: "compact" | "full";
  /** Whether the arc's line waits until the arc in hand is open. */
  lineWhenOpen: boolean;
}

/** The four pages, in the order they are offered. */
export const CYCLE_SHADE_PAGES: readonly CycleShadePage[] = [
  { name: "overview", label: "Overview", panels: ["map"], mapSize: "compact", lineWhenOpen: false },
  { name: "work", label: "Work", panels: ["line", "steps", "links"], mapSize: "compact", lineWhenOpen: false },
  { name: "map", label: "Map", panels: ["map", "line", "steps"], mapSize: "full", lineWhenOpen: true },
  {
    name: "everything",
    label: "Everything",
    panels: ["map", "line", "steps", "links"],
    mapSize: "compact",
    lineWhenOpen: false,
  },
];

/** The page a card's shade shows when it has kept none. */
export const CYCLE_SHADE_DEFAULT_PAGE: CycleShadePageName = "work";

/** A page by its name. */
export function cycleShadePage(name: CycleShadePageName): CycleShadePage {
  return CYCLE_SHADE_PAGES.find((p) => p.name === name)!;
}

/** A stored value as a page's name, or null for anything that is not one. */
export function cycleShadePageName(raw: unknown): CycleShadePageName | null {
  return CYCLE_SHADE_PAGES.some((p) => p.name === raw) ? (raw as CycleShadePageName) : null;
}

/** Which panels a page draws now, one flag each. */
export interface CycleShadeShows {
  map: boolean;
  line: boolean;
  steps: boolean;
  links: boolean;
}

/**
 * What a page draws, given whether the arc in hand is open. Steps and links
 * stand in the arc's opening, so they show only while it is open, which the
 * line's own openness already says; a page that holds its line back shows it
 * only while the arc is open.
 */
export function cycleShadeShows(page: CycleShadePage, open: boolean): CycleShadeShows {
  const has = (panel: CycleShadePanel): boolean => page.panels.includes(panel);
  return {
    map: has("map"),
    line: has("line") && (open || !page.lineWhenOpen),
    steps: has("steps"),
    links: has("links"),
  };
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

// ---------------------------------------------------------------------------
// Which pages are offered, and in what order
// ---------------------------------------------------------------------------

/** The deck's one setting: every page, in the order offered, and which are hidden. */
export interface CycleShadePageSetting {
  /** Every page once, in the order offered. */
  order: readonly CycleShadePageName[];
  /** The pages not offered. Never every page. */
  hidden: readonly CycleShadePageName[];
}

/** Every page, in the order they ship, and none hidden. */
export const CYCLE_SHADE_PAGE_SETTING_DEFAULT: CycleShadePageSetting = {
  order: CYCLE_SHADE_PAGES.map((p) => p.name),
  hidden: [],
};

/** The key the setting is kept under, in the shade-height domain. */
export const CYCLE_SHADE_PAGES_KEY = "cycle-shade-pages";

/**
 * The setting from its stored words: the page names in order, comma-parted,
 * a hidden one marked with a leading `-` (`work,overview,-map,everything`).
 * A name that is not a page, or one given twice, is passed over; a page the
 * words leave out joins at the end, shown; and words that would hide every
 * page hide none.
 */
export function parseCycleShadePageSetting(raw: unknown): CycleShadePageSetting {
  if (typeof raw !== "string") return CYCLE_SHADE_PAGE_SETTING_DEFAULT;
  const order: CycleShadePageName[] = [];
  const hidden: CycleShadePageName[] = [];
  for (const word of raw.split(",")) {
    const trimmed = word.trim();
    const off = trimmed.startsWith("-");
    const name = cycleShadePageName(off ? trimmed.slice(1) : trimmed);
    if (name === null || order.includes(name)) continue;
    order.push(name);
    if (off) hidden.push(name);
  }
  for (const page of CYCLE_SHADE_PAGES) if (!order.includes(page.name)) order.push(page.name);
  return { order, hidden: hidden.length === order.length ? [] : hidden };
}

/** The setting as its stored words. */
export function formatCycleShadePageSetting(setting: CycleShadePageSetting): string {
  return setting.order.map((name) => (setting.hidden.includes(name) ? `-${name}` : name)).join(",");
}

/** The pages offered, in order. Never empty. */
export function cycleShadeShownPages(setting: CycleShadePageSetting): readonly CycleShadePage[] {
  return setting.order.filter((name) => !setting.hidden.includes(name)).map(cycleShadePage);
}

/** The page shown for `name`: itself when it is offered, the first page offered when not. */
export function cycleShadeOfferedPage(name: CycleShadePageName, shown: readonly CycleShadePage[]): CycleShadePageName {
  return shown.some((p) => p.name === name) ? name : (shown[0]?.name ?? name);
}

/** Show or hide a page. Hiding the last page shown changes nothing. */
export function cycleShadeSettingShow(
  setting: CycleShadePageSetting,
  name: CycleShadePageName,
  show: boolean,
): CycleShadePageSetting {
  const hidden = setting.hidden.filter((n) => n !== name);
  if (!show) {
    if (hidden.length + 1 >= setting.order.length) return setting;
    hidden.push(name);
  }
  return { order: setting.order, hidden: setting.order.filter((n) => hidden.includes(n)) };
}

/** Move a page `by` places in the order, stopping at either end. */
export function cycleShadeSettingMove(
  setting: CycleShadePageSetting,
  name: CycleShadePageName,
  by: number,
): CycleShadePageSetting {
  const from = setting.order.indexOf(name);
  if (from < 0) return setting;
  const to = Math.max(0, Math.min(setting.order.length - 1, from + by));
  if (to === from) return setting;
  const order = setting.order.filter((n) => n !== name);
  order.splice(to, 0, name);
  return { order, hidden: setting.hidden };
}

/** Read the setting's stored words, or null when the deck has kept none. */
export function readCycleShadePagesRaw(): string | null {
  const raw = getTugbankClient()?.getValue(SHADE_HEIGHT_DOMAIN, CYCLE_SHADE_PAGES_KEY);
  return typeof raw === "string" ? raw : null;
}

/** Keep the setting: the local cache first, then the store. */
export function writeCycleShadePageSetting(setting: CycleShadePageSetting): void {
  getTugbankClient()?.put(
    SHADE_HEIGHT_DOMAIN,
    CYCLE_SHADE_PAGES_KEY,
    { kind: "string", value: formatCycleShadePageSetting(setting) },
    "cycle-shade-pages",
  );
}
