/**
 * useRailFit — a rail card fitted to what a press on one of its accordion
 * sections opened, in one motion.
 *
 * The card names the accordion item a press toggled; in the frame that press
 * is drawn, the hook reads the height the card's scroller will hold once every
 * section in motion has finished (`railFitPending` over Radix's measured
 * content heights), the room the shell published (`railRoomOf`), and sends one
 * height. The shell pays it from the card below first and then above
 * (`applyRailAsk`); a run of fast presses ends in one move, because each press
 * replaces the frame's pending read and the last one asks. The rules are pure,
 * in `lib/rail-fit-press`.
 *
 * A press is set up, moved once, and landed. When the fit moves the card's
 * frame (`railFitMoves`), the frame is the motion and the section does not
 * animate its height. The section is held at its start — still closed when it
 * opens, still open when it closes — until the host has taken its picture of
 * the card for the crossing and says `begin` (`lib/body-crossing-signal`);
 * then it is set at its end under that picture, the card names the section as
 * where the picture splits (`CROSSING_SPLIT_AFTER_ATTR`), and the host's move
 * carries everything below the section on the moving edge, revealing an
 * opening section or covering a closing one. A scroll the fit needs is set in
 * the same instant, under the picture, so the press ends in no second
 * movement. The chevron turns at the press. A press that changes several
 * sections at once draws them at once instead, since the picture splits at
 * one row (`railFitHolds`).
 *
 * A part that opens by a motion of its own, an arc under its tile on a cycle's
 * map, is held, set at its end and split at in the same way, through what it
 * says of itself (`lib/rail-flux`).
 *
 * When the frame does not move — no room to grow, or the card already stands
 * at the height — the section's own animation is the one motion, and a
 * needed scroll runs beside it.
 *
 * Any rail card can use it: its host is three functions — the scroller, the
 * room, and how to ask. With no room (the card alone on its rail, or loose)
 * it asks nothing and only scrolls.
 *
 * The hand wins: when the shell no longer holds the card's ask (a sash drag,
 * Resize Sidebars to Fit, a change of members) the hook forgets the chrome it
 * read and fits from the new rest on the next press.
 *
 * Laws: [L06] every write is a DOM scroll, an animation's clock, an attribute
 *       or a shell ask, never React state; [L07] the host is read through a
 *       ref, so the port is stable; [L27] the pending frame, the hold and its
 *       guard are released on unmount.
 *
 * @module components/arcs/use-rail-fit
 */

import { useLayoutEffect, useMemo, useRef } from "react";

import { onBodyCrossing } from "@/lib/body-crossing-signal";
import { SOLVE_GUARD_MS } from "@/lib/card-plan";
import { CROSSING_SPLIT_AFTER_ATTR, CROSSING_SPLIT_BEFORE_ATTR, CROSSING_SPLIT_FROM_ATTR, noteSplitFrom } from "@/lib/crossing-band";
import { layoutPxOf } from "@/lib/page-zoom-store";
import { railFluxesIn, railFluxOf, type RailFlux } from "@/lib/rail-flux";
import {
  railFitAsk,
  railFitHeight,
  railFitHolds,
  railFitMoves,
  railFitPending,
  railFitScroll,
  type SectionInFlux,
} from "@/lib/rail-fit-press";

/** A rail member's room, as the shell publishes it (`CardDeck.railRoomOf`). */
export interface RailFitRoom {
  /** The member's height at rest: the stored division, no asks. */
  rest: number;
  /** The most it could stand at with every neighbour at its floor. */
  room: number;
  /** Its height now, asks applied. */
  now: number;
  /** Whether an ask of its own stands. */
  asked: boolean;
}

/** What a card gives the hook. Every number is in layout px. */
export interface RailFitHost {
  /** The card's one scroller. */
  scroller(): HTMLElement | null;
  /** The room the shell published; null when there is nothing to ask. */
  room(): RailFitRoom | null;
  /** Ask the shell for a member height, or drop the ask with null. */
  ask(height: number | null): void;
}

/** What the card calls. Stable for the life of the hook. */
export interface RailFitPort {
  /**
   * A press toggled `item` (a `TugAccordionItem`): fit the card to it in the
   * press's frame. A press that opens a section not yet drawn (a tile that
   * opens its arc's line) names it by a function, read in that frame; where
   * that finds nothing, the fit reads from `instead`, which the press changed
   * nothing of but its height.
   */
  press(item: HTMLElement | null | (() => HTMLElement | null), instead?: HTMLElement | null): void;
  /** Drop the card's ask and forget its chrome: the rail's division stands. */
  drop(): void;
}

const CONTENT = ".tug-accordion-content";
const ITEM = ".tug-accordion-item";
const CHEVRON = ".tug-accordion-chevron";

/**
 * How long a held section waits for the host's `begin` before it is set at
 * its end anyway: past the host's own guard on the picture and the solve, so
 * a crossing that never comes — no host, a plan declined — leaves nothing held.
 */
const HOLD_GUARD_MS = SOLVE_GUARD_MS + 150;

/** Where `scroller`'s content ends: everything it holds, its end padding included. */
function contentEnd(scroller: HTMLElement): number {
  const last = scroller.lastElementChild;
  const base = Number.parseFloat(getComputedStyle(scroller).paddingBlockEnd) || 0;
  if (last === null) return base;
  return layoutPxOf(last.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top) + scroller.scrollTop + base;
}

/** Whether a section's content is mid-animation. */
function inFlux(content: HTMLElement): boolean {
  return typeof content.getAnimations === "function" && content.getAnimations().length > 0;
}

/**
 * One section's travel: where it stands this frame and where it is going.
 * Radix measures an open section's own height into
 * `--radix-collapsible-content-height`, which the accordion's
 * `--radix-accordion-content-height` only refers to (`var(…)`), so the
 * number is read from the collapsible's, or from the accordion's as the
 * browser resolves it; a closing section goes to 0.
 */
function sectionOf(content: HTMLElement): SectionInFlux {
  const now = content.getBoundingClientRect().height;
  const open = content.getAttribute("data-state") === "open";
  const own = Number.parseFloat(content.style.getPropertyValue("--radix-collapsible-content-height"));
  const measured = Number.isFinite(own)
    ? own
    : Number.parseFloat(getComputedStyle(content).getPropertyValue("--radix-accordion-content-height"));
  const target = open ? (Number.isFinite(measured) ? measured : now) : 0;
  return { now: layoutPxOf(now), target: layoutPxOf(target) };
}

/**
 * Whether a closed section's content still stands in the layout: one whose
 * collapse was set at its end under a crossing's cover stays mounted at its
 * own height until Radix hears the animation end and unmounts it.
 */
function closingStill(content: HTMLElement): boolean {
  return content.getAttribute("data-state") === "closed" && content.getBoundingClientRect().height > 0;
}

/**
 * Every outermost section content in motion under `root`, a closed one still
 * standing included: a section moving inside one that is also moving is
 * already counted in the outer one's measured height.
 */
function contentsInFlux(root: HTMLElement): HTMLElement[] {
  const moving = [...root.querySelectorAll<HTMLElement>(CONTENT)].filter((c) => inFlux(c) || closingStill(c));
  return moving.filter((c) => !moving.some((outer) => outer !== c && outer.contains(c)));
}

/**
 * The height held over the scroller's top above `item`: the sticky headers of
 * the sections that contain it.
 */
function stickyInset(item: HTMLElement, scroller: HTMLElement): number {
  let inset = 0;
  let at = item.parentElement?.closest<HTMLElement>(ITEM) ?? null;
  while (at !== null && scroller.contains(at)) {
    if (at.parentElement?.hasAttribute("data-sticky-headers") === true) {
      const header = at.querySelector<HTMLElement>(":scope > .tug-accordion-header");
      inset += header?.offsetHeight ?? 0;
    }
    at = at.parentElement?.closest<HTMLElement>(ITEM) ?? null;
  }
  return inset;
}

/** Every animation under `scroller`: the sections', their chevrons', and anything else running there. */
function animationsUnder(scroller: HTMLElement): Animation[] {
  return typeof scroller.getAnimations === "function" ? scroller.getAnimations({ subtree: true }) : [];
}

/** Whether `animation` runs on an element matching `selector`. */
function animates(animation: Animation, selector: string): boolean {
  const target = (animation.effect as KeyframeEffect | null)?.target ?? null;
  return target instanceof HTMLElement && target.matches(selector);
}

/**
 * A section held at its start for the crossing's cover: animations paused at
 * their first frame — a section's own — or, undone at the let-go, a section
 * the press drew new clamped to no height, or a picture of a section the
 * press removed, standing where it stood.
 */
interface Hold {
  readonly animations: Animation[];
  /** What a clamp or a picture undoes when the hold is let go. */
  readonly undo: (() => void) | null;
  readonly scroller: HTMLElement;
  /** Where the scroller goes when the hold is let go, or null to stay. */
  readonly scrollTo: number | null;
  readonly guard: number;
}

/** What a press's fit reads, before anything is written. */
interface Fit {
  readonly scroller: HTMLElement;
  /** The member height to ask for, null to drop the ask, undefined for no room. */
  readonly ask: number | null | undefined;
  /** Whether the ask moves the card's frame. */
  readonly moves: boolean;
  /** Where the scroller should end up. */
  readonly to: number;
  /** The outermost section contents the press set in motion. */
  readonly contents: HTMLElement[];
  /** The parts with a motion of their own that have not reached their ends. */
  readonly fluxes: readonly { el: HTMLElement; flux: RailFlux }[];
}

/** The parts under `root` still opening or closing, but for any inside a section that is: that one's height counts them. */
function fluxesUnder(root: HTMLElement, contents: readonly HTMLElement[]): { el: HTMLElement; flux: RailFlux }[] {
  return railFluxesIn(root).filter(({ el }) => !contents.some((content) => content.contains(el)));
}

/** Read the fit for a press on `item`, against the room the shell published. */
function readFit(
  item: HTMLElement,
  host: RailFitHost,
  chromeRef: { current: number | null },
  askedRef: { current: boolean },
): Fit | null {
  if (!item.isConnected) return null;
  const scroller = host.scroller();
  if (scroller === null || !scroller.contains(item)) return null;
  const contents = contentsInFlux(scroller);
  const fluxes = fluxesUnder(scroller, contents);
  const content = Math.ceil(
    contentEnd(scroller) + railFitPending([...contents.map(sectionOf), ...fluxes.map(({ flux }) => flux.span())]),
  );
  const room = host.room();
  let height: number;
  let ask: number | null | undefined;
  let moves = false;
  if (room === null) {
    height = scroller.clientHeight;
  } else {
    // The hand moved the rail since this card last asked: fit from its rest.
    if (!room.asked && askedRef.current) {
      askedRef.current = false;
      chromeRef.current = null;
    }
    // The chrome is read from rest, never mid-move, and kept while the ask stands.
    if (chromeRef.current === null) chromeRef.current = Math.max(0, room.now - scroller.clientHeight);
    const chrome = chromeRef.current;
    height = railFitHeight(content, Math.max(room.rest, room.room) - chrome);
    ask = railFitAsk(height, chrome, room.rest);
    moves = railFitMoves(room.now, ask ?? room.rest);
  }
  // What the press opened: the item, at the height it will stand at.
  const ownContents = contentsInFlux(item);
  const own = [...ownContents.map(sectionOf), ...fluxesUnder(item, ownContents).map(({ flux }) => flux.span())];
  const at = layoutPxOf(item.getBoundingClientRect().top - scroller.getBoundingClientRect().top) + scroller.scrollTop;
  const bottom = at + layoutPxOf(item.getBoundingClientRect().height) + railFitPending(own);
  const top = at - (railFluxOf(item)?.lead() ?? 0);
  const to = railFitScroll({
    at: scroller.scrollTop,
    content,
    height,
    top,
    bottom,
    inset: stickyInset(item, scroller),
  });
  return { scroller, ask, moves, to, contents, fluxes };
}

/** Set a hold's section at its end, and the scroll with it. */
function letGo(hold: Hold): void {
  window.clearTimeout(hold.guard);
  for (const animation of hold.animations) animation.finish();
  hold.undo?.();
  if (hold.scrollTo !== null) hold.scroller.scrollTop = hold.scrollTo;
}

/** Tell the part set at its end that the card has landed. */
function landFlux(ref: { current: RailFlux | null }): void {
  const flux = ref.current;
  ref.current = null;
  flux?.land();
}

/** Take the split's mark off `el`, whichever row it names. */
function unmarkSplit(el: HTMLElement | null): void {
  el?.removeAttribute(CROSSING_SPLIT_AFTER_ATTR);
  el?.removeAttribute(CROSSING_SPLIT_BEFORE_ATTR);
  el?.removeAttribute(CROSSING_SPLIT_FROM_ATTR);
}

/** A section the press names, as it stood before the press was drawn. */
interface Before {
  readonly item: HTMLElement;
  /** A copy taken before the press is drawn, should the press remove it. */
  readonly copy: HTMLElement;
  readonly parent: HTMLElement;
  readonly next: Element | null;
}

/**
 * Hold a section the press drew new — mounted open, with no animation of its
 * own — at no height, as it stood before the press: a clamp, not a motion,
 * since the host's move is the motion and the section only stands still under
 * it. Returns what undoes the clamp, restoring what the item had inline.
 */
function holdNew(item: HTMLElement): () => void {
  const { height, overflow } = item.style;
  item.style.height = "0px";
  item.style.overflow = "hidden";
  return () => {
    item.style.height = height;
    item.style.overflow = overflow;
  };
}

/** Fit a rail card to its accordion presses. Returns a stable port. */
export function useRailFit(host: RailFitHost): RailFitPort {
  const hostRef = useRef(host);
  const chromeRef = useRef<number | null>(null);
  const askedRef = useRef(false);
  const itemRef = useRef<{ item: HTMLElement | (() => HTMLElement | null); instead: HTMLElement | null } | null>(null);
  // The part set at its end under the cover, told once the card has landed.
  const fluxRef = useRef<RailFlux | null>(null);
  const frameRef = useRef<number | null>(null);
  const holdRef = useRef<Hold | null>(null);
  // The item the picture splits at, kept marked from the hold to the land.
  const splitRef = useRef<HTMLElement | null>(null);
  // The section the press named, as it stood before the press was drawn.
  const beforeRef = useRef<Before | null>(null);
  useLayoutEffect(() => {
    hostRef.current = host;
  });
  const port = useMemo<RailFitPort>(() => {
    const unmark = (): void => {
      unmarkSplit(splitRef.current);
      splitRef.current = null;
      landFlux(fluxRef);
    };
    // The split's row, and where its edge stands in the picture the cover is
    // about to take: the section is held at its start by now, so this is the
    // edge the cover's tail is cut at and travels from.
    const mark = (el: HTMLElement, attr: string, scroller: HTMLElement): void => {
      el.setAttribute(attr, "");
      splitRef.current = el;
      const rect = el.getBoundingClientRect();
      noteSplitFrom(el, attr === CROSSING_SPLIT_BEFORE_ATTR ? rect.top : rect.bottom, scroller.getBoundingClientRect());
    };
    const release = (): void => {
      const hold = holdRef.current;
      holdRef.current = null;
      if (hold !== null) letGo(hold);
    };
    return {
      press: (item, instead = null) => {
        if (item === null) return;
        itemRef.current = { item, instead };
        // The press is not drawn yet: a section it names is copied as it
        // stands, so a press that removes it can still show it to the cover.
        const parent = typeof item === "function" ? null : item.parentElement;
        beforeRef.current =
          typeof item === "function" || parent === null || !item.isConnected || !item.matches(ITEM)
            ? null
            : { item, copy: item.cloneNode(true) as HTMLElement, parent, next: item.nextElementSibling };
        // One read per frame: a later press in the same frame takes the
        // earlier one's place, so a run of presses ends in one ask.
        if (frameRef.current !== null) return;
        frameRef.current = requestAnimationFrame(() => {
          frameRef.current = null;
          // A press during a hold lands the hold first: its section takes
          // its end at once, and this press fits from there.
          release();
          unmark();
          const pressed = itemRef.current;
          const named = pressed?.item ?? null;
          const drawn = typeof named === "function" ? named() : null;
          const before = beforeRef.current;
          beforeRef.current = null;
          // A section the press removed: the fit reads from the row that
          // stood below it, or the section that held it.
          const removed = before !== null && !before.item.isConnected && before.parent.isConnected ? before : null;
          const next = removed?.next?.parentElement === removed?.parent ? (removed?.next as HTMLElement | null) : null;
          const subject =
            removed !== null
              ? next ?? removed.parent.closest<HTMLElement>(ITEM) ?? removed.parent
              : typeof named === "function"
                ? (drawn ?? pressed?.instead ?? null)
                : named;
          if (subject === null) return;
          const fit = readFit(subject, hostRef.current, chromeRef, askedRef);
          if (fit === null) return;
          const scrolls = Math.abs(fit.to - fit.scroller.scrollTop) > 0.5;
          if (fit.moves) {
            const animations = animationsUnder(fit.scroller);
            const sections = animations.filter((a) => animates(a, CONTENT));
            // The chevron is not in the picture's motion: it turns at the
            // press, so the picture and the page agree on it at the land.
            for (const a of animations) if (animates(a, CHEVRON)) a.finish();
            const hold = (animationsHeld: Animation[], undo: (() => void) | null): void => {
              holdRef.current = {
                animations: animationsHeld,
                undo,
                scroller: fit.scroller,
                scrollTo: scrolls ? fit.to : null,
                guard: window.setTimeout(() => {
                  release();
                  unmark();
                }, HOLD_GUARD_MS),
              };
            };
            const moving = fit.contents.length + fit.fluxes.length;
            const held = fit.contents.length === 1 ? fit.contents[0].closest<HTMLElement>(ITEM) : null;
            const part = fit.fluxes[0];
            const drawnNew = drawn !== null && removed === null && moving === 0 && railFluxOf(drawn) === null;
            if (railFitHolds(fit.moves, moving) && part !== undefined) {
              part.flux.hold();
              mark(part.el, CROSSING_SPLIT_AFTER_ATTR, fit.scroller);
              fluxRef.current = part.flux;
              hold([], () => part.flux.finish());
            } else if (railFitHolds(fit.moves, moving) && held !== null) {
              for (const a of sections) {
                a.pause();
                a.currentTime = 0;
              }
              mark(held, CROSSING_SPLIT_AFTER_ATTR, fit.scroller);
              hold(sections, null);
            } else if (drawnNew) {
              const undo = holdNew(subject);
              mark(subject, CROSSING_SPLIT_AFTER_ATTR, fit.scroller);
              hold([], undo);
            } else if (removed !== null && moving === 0) {
              // The removed section stands again, a picture the page does not
              // own, until the cover is up; then it goes, under the cover.
              const ghost = removed.copy;
              ghost.setAttribute("aria-hidden", "true");
              ghost.inert = true;
              removed.parent.insertBefore(ghost, next);
              if (next !== null) mark(next, CROSSING_SPLIT_BEFORE_ATTR, fit.scroller);
              hold([], () => ghost.remove());
            } else {
              // Several sections, or none animating: drawn at their end now,
              // under the frame that follows.
              for (const a of sections) a.finish();
              for (const { flux } of fit.fluxes) {
                flux.finish();
                flux.land();
              }
              if (scrolls) fit.scroller.scrollTop = fit.to;
            }
          } else if (scrolls) {
            fit.scroller.scrollTo({ top: fit.to, behavior: "smooth" });
          }
          if (fit.ask !== undefined) {
            askedRef.current = fit.ask !== null;
            hostRef.current.ask(fit.ask);
          }
        });
      },
      drop: () => {
        release();
        unmark();
        chromeRef.current = null;
        askedRef.current = false;
        hostRef.current.ask(null);
      },
    };
  }, []);
  // The host's crossing: `begin` comes once its picture of the card stands,
  // and the held section takes its end under it; the land ends the split.
  useLayoutEffect(
    () =>
      onBodyCrossing((phase) => {
        if (phase === "begin") {
          const hold = holdRef.current;
          holdRef.current = null;
          if (hold !== null) letGo(hold);
          return;
        }
        if (holdRef.current === null) {
          unmarkSplit(splitRef.current);
          splitRef.current = null;
          landFlux(fluxRef);
        }
      }),
    [],
  );
  useLayoutEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      const hold = holdRef.current;
      holdRef.current = null;
      if (hold !== null) window.clearTimeout(hold.guard);
      unmarkSplit(splitRef.current);
      splitRef.current = null;
    },
    [],
  );
  return port;
}
