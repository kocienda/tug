/**
 * The list view's test-surface probe: the registry the test surface reads
 * through, and the extent-floor helpers the commit bracket shares with it.
 */

import { SmartScroll } from "@/lib/smart-scroll";
import { tugDevLogStore } from "@/lib/tug-dev-log-store/tug-dev-log-store";
import { deckTrace } from "@/deck-trace";
import {
  DISPLACEMENT_EPSILON_PX,
  type CommitGeometryRecord,
  type ConservationEvent,
  type LedgerAudit,
} from "./constants";
import type { TugListRevealOutcome } from "./types";

/**
 * Out-of-tree control handles for a list view, keyed by its scroll
 * container.
 *
 * Same problem the `SmartScroll` registry solves, one level up: the
 * test surface can resolve a scroll element by its
 * `data-tug-scroll-key` selector, but the list view's own state lives
 * in refs inside a closure with no route in. The `Scroller` façade the
 * component publishes is a React context value, reachable only by
 * descendants.
 */
export interface ListViewProbe {
  /** Arm the one-shot clamp simulation — see `forceCommitClamp`. */
  forceCommitClamp(): void;
  /** Displacements recorded since mount. */
  displacementCount(): number;
  /** Eviction conservation records since mount, oldest first. */
  conservationEvents(): ConservationEvent[];
  /** Ledger-vs-live audit of every currently mounted cell. */
  auditLedger(): LedgerAudit;
  /** Per-commit geometry, most recent last, capped. */
  geometryRing(): CommitGeometryRecord[];
  /** The extent floor's current height and the trailing pad below it. */
  extentFloor(): { height: number; inset: number };
  /**
   * Drive `revealRange` against the row's own rect and resolve with the
   * outcome. (SURFACE_VERSION 2.22.0)
   *
   * The reveal machine has no product caller until the transcript host
   * adopts it, and it is the kind of machine that has to be exercised
   * before it is trusted. This is the door: the probe registry, not the
   * imperative handle, for the reason the registry's own docstring gives
   * — nothing in the app drives these.
   */
  revealRow(index: number): Promise<TugListRevealOutcome>;
}

export const listViewProbeRegistry = new Map<Element, ListViewProbe>();

/**
 * The scroller's block-end pseudo-padding in pixels — the one piece of
 * scrollable extent that lies BELOW the bottom spacer and still counts
 * as content.
 *
 * The block-axis breathing room is a pair of pseudo-elements rather than
 * container padding, so sticky descendants pin flush to the scrollport
 * (see the `::before` / `::after` rules). That puts `::after` after every
 * real child in flow, which is why the last element edge the commit
 * bracket can reach through a ref falls short of the true extent by
 * exactly this much.
 *
 * Returns 0 for a scroller with no pad, and for any reading that is not
 * a finite positive length — the pad is an addition to a measured edge,
 * and guessing one is strictly worse than adding nothing.
 */
export function trailingPadOf(el: HTMLElement): number {
  const raw = window.getComputedStyle(el, "::after").height;
  const px = Number.parseFloat(raw);
  return Number.isFinite(px) && px > 0 ? px : 0;
}

/**
 * Set the extent floor to `extent − 1` from the scroller's settled
 * geometry, and return `scrollTop` as it stands afterwards — the post-
 * commit bracket's floor write, and the one the list view owes and pays
 * once when a still crossing lifts off its pane frame. The why of the
 * floor is at its call in the bracket; this is the arithmetic and the
 * declared rebase, in one place so the two callers cannot drift.
 */
export function settleExtentFloor(args: {
  el: HTMLElement;
  floorEl: HTMLElement;
  floorState: { height: number; inset: number };
  bottom: HTMLElement | null;
  ss: SmartScroll;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  /** The bottom edge and trailing pad, when a measure half already read them. */
  measured?: { bottomEdge: number | null; inset: number };
}): number {
  const { el, floorEl, floorState, bottom, ss, scrollHeight, clientHeight } = args;
  let scrollTop = args.scrollTop;
  const bottomEdge =
    args.measured !== undefined
      ? args.measured.bottomEdge
      : bottom === null
        ? null
        : bottom.offsetTop + bottom.offsetHeight;
  floorState.inset = args.measured?.inset ?? trailingPadOf(el);
  const extent =
    bottomEdge === null ? scrollHeight : bottomEdge + floorState.inset;
  const nextFloor = Math.max(0, Math.round(extent) - 1);
  if (nextFloor > floorState.height) {
    floorState.height = nextFloor;
    floorEl.style.height = `${nextFloor}px`;
  } else if (nextFloor < floorState.height) {
    const fromFloor = floorState.height;
    floorState.height = nextFloor;
    floorEl.style.height = `${nextFloor}px`;
    // Flush now so the clamp (if any) happens here, inside the
    // declared write, instead of at whatever read forces
    // layout next.
    void el.scrollHeight;
    const topAfter = el.scrollTop;
    const clamped =
      Math.abs(topAfter - scrollTop) > DISPLACEMENT_EPSILON_PX;
    if (clamped) {
      ss.noteExternalWrite();
      scrollTop = topAfter;
    }
    deckTrace.record({
      kind: "extent-rebase",
      from: fromFloor,
      to: nextFloor,
      scrollTop: topAfter,
      clientHeight,
      clamped,
      following: ss.isFollowingBottom,
    });
    tugDevLogStore.debug("list-view", "extent-rebase", {
      from: fromFloor,
      to: nextFloor,
      scrollTop: topAfter,
      clientHeight,
      clamped,
    });
  }
  return scrollTop;
}
/**
 * The probe handle for the list view whose scroll container is `el`,
 * or `null` when `el` is not one.
 *
 * The test surface's route to the displacement bracket. Deliberately
 * not part of the `TugListViewHandle` imperative API: nothing in the
 * app drives these, and putting a clamp simulator on the public handle
 * would invite it.
 */
export function listViewProbeForScroller(el: Element | null): ListViewProbe | null {
  if (el === null) return null;
  return listViewProbeRegistry.get(el) ?? null;
}
