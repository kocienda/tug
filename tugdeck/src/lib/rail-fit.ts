/**
 * rail-fit.ts — *Resize Sidebars to Fit*, the rail's one remaining algorithm.
 *
 * A rail is always divided and its sashes are the hand's ([B01], [B03]);
 * nothing moves them but a drag and this verb. The verb runs once when the
 * user invokes it, writes its answer as shares — the hand's from then on —
 * and nothing re-runs it: not a resize, not a content change, not a
 * membership change, not a relaunch ([B07]).
 *
 * Two things live here, in the order the verb needs them: what a card's
 * NATURAL is, read from the DOM at the moment of the verb, and how the run is
 * divided once the naturals are in hand.
 */

import { OVERVIEW_CARD_ID } from "@/lib/overview-card-id";
import { layoutPxOf } from "@/lib/page-zoom-store";
import { bodyFactsStore } from "@/lib/body-facts-store";
import {
  allocatePlaceHeights,
  applyRailAsk,
  placeSharesFromHeights,
  type PlaceMember,
} from "@/lib/layout-imposer";

/**
 * Overview's natural, as a fraction of the run it stands in ([B10]).
 *
 * Overview is a stream: its rendered height is a function of the height it is
 * given, so it has no content height to read. It stands at three quarters of
 * the run — a fraction rather than a pixel constant, so the number means the
 * same thing on every display, and a fraction rather than the whole run, so
 * the rail's other cards keep their naturals beside it.
 */
export const OVERVIEW_RUN_FRACTION = 0.75;

/** What the arithmetic needs to know about one member of a rail. */
export interface FitMember {
  /** The member's hard floor, px — `getStackSizePolicy(…).min.height`. */
  readonly floor: number;
  /** The height the member's content asks for, px. */
  readonly natural: number;
  /**
   * The member gives its room up first when the naturals do not fit — true of
   * Overview, a stream whose natural is a fraction of the run rather than a
   * measurement ([B10]). It reads at any height, where a list card short of its
   * natural hides rows behind a scroller.
   */
  readonly yields?: boolean;
}

/** The tolerance the proportions are shared out at. */
const FIT_EPSILON = 1e-9;

/**
 * The heights *Resize Sidebars to Fit* stands `members` at in `run`, seams
 * included — [B08]'s one formula in two regimes, both of which fill the run
 * exactly.
 *
 * WHEN THE NATURALS FIT, every member takes its natural plus a share of the
 * slack in proportion to that natural, so a card with more content gets more
 * of the room left over rather than the same slice as a card with two rows.
 *
 * WHEN THEY DO NOT, every member takes its floor plus a share of what remains
 * above the floors, in proportion to how far its natural stood above its own
 * floor — so the cards shrink together and none is squeezed under the floor
 * its policy declares.
 *
 * A YIELDING member comes down first. Its natural is a wish, not a content
 * height, so before anyone else is shrunk it gives up the overage, down to its
 * own floor; only what is still over after that is shared out as above. So a
 * rail of Arcs, Jots and Overview stands both lists at their naturals and
 * hands Overview the remainder, rather than leaving every card a little short.
 *
 * A natural below the member's own floor is read as the floor: the floor is
 * what the member can actually stand at, and reading anything smaller would
 * hand a member a share of the room it cannot use.
 *
 * The heights sum to the run less its seams, which is what
 * `sharedHeightsOf` divides and what `placeSharesFromHeights` inverts — so
 * the verb's answer converts to shares and allocates straight back out
 * ([P10]), exactly as a drag's does.
 */
export function fitHeights(
  members: readonly FitMember[],
  run: number,
  seam: number,
): number[] {
  const n = members.length;
  if (n === 0) return [];
  const gap = Number.isFinite(seam) && seam > 0 ? seam : 0;
  const divisible = run - (n - 1) * gap;
  const floors = members.map((member) =>
    Number.isFinite(member.floor) && member.floor > 0 ? member.floor : 0,
  );
  const wants = members.map((member, i) =>
    Number.isFinite(member.natural) ? Math.max(member.natural, floors[i]) : floors[i],
  );
  if (!Number.isFinite(divisible) || divisible <= 0) return floors;

  // The yielding members give up the overage first, in proportion to the room
  // each holds above its own floor.
  const over = wants.reduce((sum, want) => sum + want, 0) - divisible;
  const yieldable = members.reduce(
    (sum, member, i) => sum + (member.yields === true ? wants[i] - floors[i] : 0),
    0,
  );
  if (over > 0 && yieldable > FIT_EPSILON) {
    const given = Math.min(over, yieldable);
    for (let i = 0; i < n; i += 1) {
      if (members[i].yields !== true) continue;
      wants[i] -= (given * (wants[i] - floors[i])) / yieldable;
    }
  }

  const wanted = wants.reduce((sum, want) => sum + want, 0);
  if (wanted <= divisible) {
    // The naturals fit: hand the slack out in proportion to them.
    const slack = divisible - wanted;
    if (wanted <= FIT_EPSILON) return wants.map(() => divisible / n);
    return wants.map((want) => want + (slack * want) / wanted);
  }

  // They do not: everyone to their floor, and what is left over goes out in
  // proportion to the room each one was asking for above its own floor.
  const floored = floors.reduce((sum, floor) => sum + floor, 0);
  const pool = divisible - floored;
  if (pool <= FIT_EPSILON) {
    // The floors alone do not fit. The place stands as a strip ([B06]) and
    // there is no division for the verb to write; the floors are what the
    // allocator itself answers here.
    return floors;
  }
  const asks = wants.map((want, i) => want - floors[i]);
  const asked = asks.reduce((sum, ask) => sum + ask, 0);
  if (asked <= FIT_EPSILON) return floors.map((floor) => floor + pool / n);
  return floors.map((floor, i) => floor + (pool * asks[i]) / asked);
}

/**
 * The shares that stand member `index` of a rail at `natural` and leave every
 * other member as it stood — *Resize to Fit* for one card, where
 * {@link fitHeights} is the whole rail's.
 *
 * The one card's height is answered exactly as a passing rail ask is
 * (`applyRailAsk`): the room comes out of the neighbours' slack, the members
 * below first and nearest first, and what the card gives up goes to the member
 * below it. No neighbour is refit — each stands where the division put it, less
 * or plus only what the card took or gave. The heights then invert to shares
 * through `placeSharesFromHeights`, the path a sash's release takes, so the
 * answer is the hand's division from then on and allocates straight back out.
 *
 * Empty when there is no division to write: fewer than two members, an
 * overflowing rail, or an index out of range.
 */
export function fitOneMemberShares(
  members: readonly PlaceMember[],
  index: number,
  natural: number,
  run: number,
  seam: number,
): Record<string, number> {
  if (members.length < 2 || index < 0 || index >= members.length) return {};
  const rest = allocatePlaceHeights(members, run, seam);
  if (rest.standing !== "shared") return {};
  const floor = members[index]?.floor ?? 0;
  const fitted = applyRailAsk(rest, members, index, Math.max(natural, floor));
  return placeSharesFromHeights(members, fitted.heights, run, seam);
}

/**
 * The height `componentId`'s card would stand at to show what it holds, read
 * from the DOM at the moment of the verb, or `null` when the card is not on a
 * rail to be read.
 *
 * The card's content element carries `data-card-content` — the one trace the
 * measured-height arc leaves ([B09]) — and its border-box height is what the
 * card has to show, a function of rail width and card data alone. What the
 * PANE needs on top of that is measured rather than assumed: the chrome above
 * and around the scroller is the difference between the pane's own box and
 * the scroller's client height, so a card whose title bar grows an accessory
 * row is read correctly without a constant here knowing about it.
 *
 * Overview is the exception and takes {@link OVERVIEW_RUN_FRACTION} of the
 * run ([B10]), because a stream has no content height to read.
 */
export function railNaturalOf(
  componentId: string,
  run: number,
  bodyContent: (cardId: string) => CardContentReading | null = bodyContentOf,
): number | null {
  if (componentId === OVERVIEW_CARD_ID) return run * OVERVIEW_RUN_FRACTION;
  if (typeof document === "undefined") return null;
  const pane = document.querySelector(
    `.tug-pane[data-rail-member="${CSS.escape(componentId)}"]`,
  );
  if (pane === null) return null;
  // Rects are viewport px and the scroller's client height is layout px; the
  // rects come back to layout px so the three meet in one space. Not
  // `offsetHeight`: it rounds, and the fractions are what the fit compares.
  const paneHeight = layoutPxOf(pane.getBoundingClientRect().height);
  if (!(paneHeight > 0)) return null;
  // A card drawn in its own body has its content in that page, not this
  // one: the reading is what its body last published, and the chrome is the
  // pane's height above what the body's scroller shows.
  const placeholder = pane.querySelector<HTMLElement>("[data-body-placeholder][data-card-id]");
  const reading =
    pane.querySelector("[data-card-content]") === null && placeholder?.dataset.cardId !== undefined
      ? bodyContent(placeholder.dataset.cardId)
      : readCardContent(pane, paneHeight);
  if (reading === null) return null;
  const chrome = Math.max(0, paneHeight - reading.shown);
  return reading.content + chrome;
}

/**
 * A card's content height and the height its scroller shows of it, layout
 * px — what {@link railNaturalOf} needs of the page holding the card.
 */
export interface CardContentReading {
  readonly content: number;
  readonly shown: number;
}

/**
 * Read the card content under `root` ([B09]'s `data-card-content`), or null
 * when there is none. `whole` is what the card shows when nothing above the
 * content scrolls: the pane's height in the shell, the page's in a body.
 */
export function readCardContent(root: ParentNode, whole: number): CardContentReading | null {
  const content = root.querySelector("[data-card-content]");
  if (content === null) return null;
  const contentHeight = layoutPxOf(content.getBoundingClientRect().height);
  if (!(contentHeight >= 0)) return null;
  const scroller = scrollerAbove(content, root);
  return { content: contentHeight, shown: scroller === null ? whole : scroller.clientHeight };
}

/**
 * This page's card content reading — what a body publishes (`card.content`)
 * so the shell's {@link railNaturalOf} can read a card it does not hold — or
 * null when the page holds no card content. The whole of a body's page is
 * its card's content box.
 */
export function readPageContent(): CardContentReading | null {
  if (typeof document === "undefined") return null;
  return readCardContent(document, layoutPxOf(window.innerHeight));
}

/** What `cardId`'s body last published of its content (`card.content`), or null. */
function bodyContentOf(cardId: string): CardContentReading | null {
  return bodyFactsStore.contentOf(cardId);
}

/**
 * The scrolling ancestor of `content` inside `pane`, or `null` when there is
 * none — the element whose client height is what the card actually shows, and
 * therefore what the chrome is measured against.
 */
function scrollerAbove(content: Element, pane: ParentNode): Element | null {
  let node = content.parentElement;
  while (node !== null && node !== pane) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
    node = node.parentElement;
  }
  return null;
}
