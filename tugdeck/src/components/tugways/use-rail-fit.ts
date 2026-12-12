/**
 * useRailFit — a rail card fitted to what a press on one of its accordion
 * sections opened, in one move.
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
 * A fit that moves only the card's bottom edge is sent in that frame, and the
 * shell plays it on the section's own duration and easing, so the two move as
 * one. A fit that would move the pressed header — the card's top edge moving
 * (`railFitMovesTop`), or the card scrolling — waits the beat: the sections
 * the press toggled finish, read off their own animations, and the card fits
 * once from where they ended.
 *
 * Any rail card can use it: its host is three functions — the scroller, the
 * room, and how to ask. With no room (the card alone on its rail, or loose)
 * it asks nothing and only scrolls.
 *
 * The hand wins: when the shell no longer holds the card's ask (a sash drag,
 * Resize Sidebars to Fit, a change of members) the hook forgets the chrome it
 * read and fits from the new rest on the next press.
 *
 * Laws: [L06] every write is a DOM scroll or a shell ask, never React state;
 *       [L07] the host is read through a ref, so the port is stable; [L27] the
 *       pending frame is released on unmount.
 *
 * @module components/tugways/use-rail-fit
 */

import { useLayoutEffect, useMemo, useRef } from "react";

import { layoutPxOf } from "@/lib/page-zoom-store";
import {
  railFitAsk,
  railFitHeight,
  railFitMovesTop,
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
  /** The most it can stand at with its top edge where it rests. */
  below: number;
  /** Whether it is the rail's last member, whose every ask moves its top. */
  last: boolean;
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
   * opens its arc's line) names it by a function, read in that frame.
   */
  press(item: HTMLElement | null | (() => HTMLElement | null)): void;
  /** Drop the card's ask and forget its chrome: the rail's division stands. */
  drop(): void;
}

const CONTENT = ".tug-accordion-content";
const ITEM = ".tug-accordion-item";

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
 * Every outermost section in motion under `root`: a section moving inside one
 * that is also moving is already counted in the outer one's measured height.
 */
function sectionsInFlux(root: HTMLElement): SectionInFlux[] {
  const moving = [...root.querySelectorAll<HTMLElement>(CONTENT)].filter(inFlux);
  return moving
    .filter((c) => !moving.some((outer) => outer !== c && outer.contains(c)))
    .map(sectionOf);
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

/**
 * Every section animation under `scroller` still running, for a fit that
 * waits on the sections it toggled.
 */
function sectionAnimations(scroller: HTMLElement): Animation[] {
  const out: Animation[] = [];
  for (const content of scroller.querySelectorAll<HTMLElement>(CONTENT)) {
    if (typeof content.getAnimations === "function") out.push(...content.getAnimations());
  }
  return out;
}

/**
 * Fit the card to `item`, against the room the shell published.
 *
 * A fit that moves only the card's bottom edge goes now, in the press's
 * frame: the shell carries a rail ask on the accordion's own duration and
 * easing, so the frame and the section move as one. A fit that would move
 * the pressed header — the card's top edge moving, or the card scrolling —
 * waits the beat: unless `now` is set it sends nothing and answers `true`,
 * and the caller fits again once the sections have finished.
 */
function settle(
  item: HTMLElement,
  host: RailFitHost,
  chromeRef: { current: number | null },
  askedRef: { current: boolean },
  now: boolean,
): boolean {
  if (!item.isConnected) return false;
  const scroller = host.scroller();
  if (scroller === null || !scroller.contains(item)) return false;
  const content = Math.ceil(contentEnd(scroller) + railFitPending(sectionsInFlux(scroller)));
  const room = host.room();
  let height: number;
  let ask: number | null | undefined;
  let movesTop = false;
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
    movesTop = railFitMovesTop(room.now, ask ?? room.rest, room);
  }
  // What the press opened: the item, at the height it will stand at.
  const own = sectionsInFlux(item);
  const top = layoutPxOf(item.getBoundingClientRect().top - scroller.getBoundingClientRect().top) + scroller.scrollTop;
  const bottom = top + layoutPxOf(item.getBoundingClientRect().height) + railFitPending(own);
  const to = railFitScroll({
    at: scroller.scrollTop,
    content,
    height,
    top,
    bottom,
    inset: stickyInset(item, scroller),
  });
  const scrolls = Math.abs(to - scroller.scrollTop) > 0.5;
  if (!now && (movesTop || scrolls)) return true;
  if (ask !== undefined) {
    askedRef.current = ask !== null;
    host.ask(ask);
  }
  if (scrolls) scroller.scrollTo({ top: to, behavior: "smooth" });
  return false;
}

/** Fit a rail card to its accordion presses. Returns a stable port. */
export function useRailFit(host: RailFitHost): RailFitPort {
  const hostRef = useRef(host);
  const chromeRef = useRef<number | null>(null);
  const askedRef = useRef(false);
  const itemRef = useRef<HTMLElement | (() => HTMLElement | null) | null>(null);
  const frameRef = useRef<number | null>(null);
  // Which press a fit that waits belongs to: a later press, a drop or the
  // unmount moves it on, and the wait then sends nothing.
  const pressRef = useRef(0);
  useLayoutEffect(() => {
    hostRef.current = host;
  });
  const port = useMemo<RailFitPort>(
    () => ({
      press: (item) => {
        if (item === null) return;
        itemRef.current = item;
        pressRef.current += 1;
        // One read per frame: a later press in the same frame takes the
        // earlier one's place, so a run of presses ends in one ask.
        if (frameRef.current !== null) return;
        frameRef.current = requestAnimationFrame(() => {
          frameRef.current = null;
          const named = itemRef.current;
          const subject = typeof named === "function" ? named() : named;
          if (subject === null) return;
          if (!settle(subject, hostRef.current, chromeRef, askedRef, false)) return;
          // The beat: the sections the press toggled finish first, and the
          // card fits once, from where they ended. Read off the animations
          // themselves, so the wait is the section's own duration.
          const press = pressRef.current;
          const scroller = hostRef.current.scroller();
          const running = scroller === null ? [] : sectionAnimations(scroller);
          void Promise.allSettled(running.map((a) => a.finished)).then(() => {
            if (pressRef.current !== press) return;
            frameRef.current = requestAnimationFrame(() => {
              frameRef.current = null;
              if (pressRef.current !== press) return;
              settle(subject, hostRef.current, chromeRef, askedRef, true);
            });
          });
        });
      },
      drop: () => {
        pressRef.current += 1;
        chromeRef.current = null;
        askedRef.current = false;
        hostRef.current.ask(null);
      },
    }),
    [],
  );
  useLayoutEffect(
    () => () => {
      pressRef.current += 1;
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    },
    [],
  );
  return port;
}
