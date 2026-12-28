/**
 * keep-reading — holds what the user is reading where it is while more
 * arrives around it.
 *
 * A turn that ends on a running arc lands in more places than the foot of its
 * conversation. The recap above quotes it, and may grow a line or a picture,
 * and another mark open further down the card is pushed along. So the thing at
 * the top of the scroller is noted before such a change is drawn, and
 * afterwards the scroller is moved by however far that thing went. WebKit has
 * no scroll anchoring to do it.
 *
 * The map takes an opened mark's new height from a `ResizeObserver`, before
 * the frame is painted. This looks again from an observer of the same element
 * made later, which the browser calls after that one, so the change and its
 * correction are painted together.
 *
 * Laws: [L06] a scroll write is appearance, DOM only; [L27] the observer ends
 *       with its one look, or with its owner.
 *
 * @module components/arcs/keep-reading
 */

import React from "react";

import { readingOrder } from "@/components/arcs/reading-order";
import { layoutRectOf } from "@/lib/page-zoom-store";

/** What can be told to have stayed put. */
const READABLE =
  '[data-passage], [data-mark], [data-slot="tug-transcript-entry"], [data-slot="arc-recap-block"], [data-slot="cycles-card-mark-rows"], [data-slot="work-conversation-picture"]';

interface ReadingPlace {
  scroller: HTMLElement;
  /** What was at the top of the scroller, best first, and how far down it stood. */
  at: readonly { el: HTMLElement; top: number }[];
}

export interface KeepReadingProps {
  /** What is drawn within. A change from one to another is what the reading is kept through. */
  of: unknown;
  /** Something within the scroller, and within the opened mark the change is drawn in. */
  within: React.RefObject<HTMLElement | null>;
  children: React.ReactNode;
}

export class KeepReading extends React.Component<KeepReadingProps> {
  private look: ResizeObserver | null = null;

  override getSnapshotBeforeUpdate(was: KeepReadingProps): ReadingPlace | null {
    const { of, within } = this.props;
    // What is drawn for the first time is scrolled to, not read already.
    return was.of !== undefined && of !== undefined && was.of !== of && within.current !== null ? placeOf(within.current) : null;
  }

  override componentDidUpdate(_props: KeepReadingProps, _state: unknown, place: ReadingPlace | null): void {
    const frame = this.props.within.current?.closest('[data-slot="cycle-map-under-frame"]');
    if (place === null || frame == null) return;
    this.look?.disconnect();
    const look = new ResizeObserver(() => {
      look.disconnect();
      putBack(place);
    });
    this.look = look;
    look.observe(frame);
  }

  override componentWillUnmount(): void {
    this.look?.disconnect();
  }

  override render(): React.ReactNode {
    return this.props.children;
  }
}

function placeOf(el: HTMLElement): ReadingPlace | null {
  let scroller = el.parentElement;
  while (scroller !== null && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
  if (scroller === null) return null;
  const edge = layoutRectOf(scroller).top;
  const all = [...scroller.querySelectorAll<HTMLElement>(READABLE)];
  const boxes = all.map((one) => layoutRectOf(one));
  return { scroller, at: readingOrder(boxes, edge).map((i) => ({ el: all[i], top: boxes[i].top - edge })) };
}

function putBack({ scroller, at }: ReadingPlace): void {
  const kept = at.find(({ el }) => el.isConnected);
  if (kept === undefined) return;
  const moved = layoutRectOf(kept.el).top - layoutRectOf(scroller).top - kept.top;
  if (Math.abs(moved) >= 0.5) scroller.scrollTop += moved;
}
