/**
 * use-scroll-thumb.ts — the scrollbar a list draws itself (`scrollbar="drawn"`).
 *
 * The list hides WebKit's bar and keeps its lane as padding, and this hook
 * paints a thumb in a rail pinned over that lane, then owns every press on it:
 * a drag on the thumb, a press on the track that pages (and repeats while
 * held), and an Option-press that jumps the thumb to the pointer.
 *
 * **Why the list draws it.** WebKit maps a native thumb drag without the
 * transform View › Zoom puts on the deck root, so under a zoom the thumb ran
 * the zoom factor × the pointer and slipped out from under it, by more the
 * longer the transcript (0.79× at 80 %). The pointer arrives in viewport px;
 * the rail's own rect over its layout height is the scale between the two, and
 * it covers the deck's transform and any CSS `zoom` between the root and the
 * list alike.
 *
 * **A drag is absolute, not incremental.** Each move stands the thumb at its
 * offset when the press began plus the pointer's travel, and asks the geometry
 * as it is now which `scrollTop` draws it there. So a content height that moves
 * mid-drag (a stale-height drain, a streaming reply) moves the content, never
 * the thumb from under the pointer.
 *
 * **Appearance is DOM writes** ([L06]): the rail's height, the thumb's length
 * and offset, and `data-idle` / `data-dragging`, coalesced to one write a frame
 * from the scroll event and the size observers. Nothing re-renders.
 *
 * **Attribution.** The rail sits inside the scroller, so a press reaches the
 * list's SmartScroll as a pointerdown and the scrolls it causes are the user's
 * gesture ([D93]). Nothing here stops propagation: SmartScroll's pointerup
 * listener is on the document.
 *
 * @module components/tugways/tug-list-view/use-scroll-thumb
 */

import React from "react";

import {
  TRACK_REPEAT_DELAY_MS,
  TRACK_REPEAT_INTERVAL_MS,
  clampThumbTop,
  pageStep,
  scrollThumbGeometry,
  scrollTopForThumbTop,
  trackPressDirection,
  type ScrollThumbGeometry,
} from "./list-view-scroll-thumb";

interface Drag {
  pointerId: number;
  /** Viewport px per layout px, read off the rail at the press. */
  scale: number;
  /** The rail's top, viewport px, at the press. */
  railTop: number;
  startY: number;
  startTop: number;
  /** The thumb's offset the last move asked for. */
  top: number;
}

interface TrackPress {
  pointerId: number;
  scale: number;
  railTop: number;
  direction: -1 | 1;
  /** The pointer, track-local layout px. */
  y: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export function useScrollThumb(
  enabled: boolean,
  scrollerRef: React.RefObject<HTMLElement | null>,
  railRef: React.RefObject<HTMLDivElement | null>,
  thumbRef: React.RefObject<HTMLDivElement | null>,
): void {
  React.useLayoutEffect(() => {
    if (!enabled) return;
    const scroller = scrollerRef.current;
    const rail = railRef.current;
    const thumb = thumbRef.current;
    if (scroller === null || rail === null || thumb === null) return;

    let geometry: ScrollThumbGeometry = scrollThumbGeometry(0, 0, 0);
    let drag: Drag | null = null;
    let press: TrackPress | null = null;
    let frame = 0;

    const read = (): ScrollThumbGeometry =>
      scrollThumbGeometry(scroller.clientHeight, scroller.scrollHeight, scroller.scrollTop);

    const write = (): void => {
      rail.style.height = `${geometry.track}px`;
      rail.toggleAttribute("data-idle", !geometry.active);
      thumb.style.height = `${geometry.length}px`;
      // A drag draws the thumb where the pointer put it, not where the
      // rounded `scrollTop` reads back, so it never shivers under the hand.
      const top = drag !== null ? clampThumbTop(drag.top, geometry) : geometry.top;
      thumb.style.transform = `translateY(${top}px)`;
    };

    const paint = (): void => {
      frame = 0;
      geometry = read();
      write();
    };
    const schedule = (): void => {
      if (frame === 0) frame = requestAnimationFrame(paint);
    };

    // `scrollHeight` is the sum of the scroller's children, so observing
    // them (and the scroller, for its own height) sees every change to it.
    const sizes = new ResizeObserver(schedule);
    const observeAll = (): void => {
      sizes.disconnect();
      sizes.observe(scroller);
      for (const child of Array.from(scroller.children)) sizes.observe(child);
    };
    observeAll();
    const children = new MutationObserver(() => {
      observeAll();
      schedule();
    });
    children.observe(scroller, { childList: true });
    scroller.addEventListener("scroll", schedule, { passive: true });
    paint();

    // Viewport px per layout px: the rail's drawn height over its own.
    const scaleOf = (): number => {
      const drawn = rail.getBoundingClientRect().height;
      return rail.offsetHeight > 0 && drawn > 0 ? drawn / rail.offsetHeight : 1;
    };

    const moveTo = (top: number): void => {
      geometry = read();
      scroller.scrollTop = scrollTopForThumbTop(top, geometry);
    };

    const stopPress = (): void => {
      if (press === null) return;
      if (press.timer !== null) clearTimeout(press.timer);
      press = null;
    };
    const pageOnce = (): boolean => {
      if (press === null) return false;
      geometry = read();
      if (trackPressDirection(press.y, geometry) !== press.direction) return false;
      const target = scroller.scrollTop + press.direction * pageStep(geometry.track);
      scroller.scrollTop = Math.max(0, Math.min(geometry.maxScroll, target));
      return true;
    };
    const repeat = (): void => {
      if (press === null) return;
      press.timer = null;
      if (pageOnce()) press.timer = setTimeout(repeat, TRACK_REPEAT_INTERVAL_MS);
    };

    const endDrag = (): void => {
      if (drag === null) return;
      drag = null;
      rail.removeAttribute("data-dragging");
      schedule();
    };

    const onPointerDown = (e: PointerEvent): void => {
      if (e.button !== 0 || !geometry.active) return;
      // No selection, no focus move: the bar is chrome, not content.
      e.preventDefault();
      geometry = read();
      const scale = scaleOf();
      const railTop = rail.getBoundingClientRect().top;
      const y = (e.clientY - railTop) / scale;
      const direction = trackPressDirection(y, geometry);
      rail.setPointerCapture(e.pointerId);
      if (direction === 0 || e.altKey) {
        // On the thumb, or an Option-press that jumps the thumb's middle to
        // the pointer and drags from there.
        const startTop =
          direction === 0 ? geometry.top : clampThumbTop(y - geometry.length / 2, geometry);
        drag = { pointerId: e.pointerId, scale, railTop, startY: e.clientY, startTop, top: startTop };
        rail.setAttribute("data-dragging", "");
        if (direction !== 0) moveTo(startTop);
        write();
        return;
      }
      press = { pointerId: e.pointerId, scale, railTop, direction, y, timer: null };
      pageOnce();
      press.timer = setTimeout(repeat, TRACK_REPEAT_DELAY_MS);
    };

    const onPointerMove = (e: PointerEvent): void => {
      if (drag !== null && e.pointerId === drag.pointerId) {
        drag.top = drag.startTop + (e.clientY - drag.startY) / drag.scale;
        moveTo(drag.top);
        write();
        return;
      }
      if (press !== null && e.pointerId === press.pointerId) {
        press.y = (e.clientY - press.railTop) / press.scale;
      }
    };

    const onPointerEnd = (e: PointerEvent): void => {
      if (drag !== null && e.pointerId === drag.pointerId) endDrag();
      if (press !== null && e.pointerId === press.pointerId) stopPress();
    };

    const onMouseDown = (e: MouseEvent): void => {
      if (e.button === 0) e.preventDefault();
    };

    rail.addEventListener("pointerdown", onPointerDown);
    rail.addEventListener("pointermove", onPointerMove);
    rail.addEventListener("pointerup", onPointerEnd);
    rail.addEventListener("pointercancel", onPointerEnd);
    rail.addEventListener("lostpointercapture", onPointerEnd);
    rail.addEventListener("mousedown", onMouseDown);

    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      stopPress();
      drag = null;
      sizes.disconnect();
      children.disconnect();
      scroller.removeEventListener("scroll", schedule);
      rail.removeEventListener("pointerdown", onPointerDown);
      rail.removeEventListener("pointermove", onPointerMove);
      rail.removeEventListener("pointerup", onPointerEnd);
      rail.removeEventListener("pointercancel", onPointerEnd);
      rail.removeEventListener("lostpointercapture", onPointerEnd);
      rail.removeEventListener("mousedown", onMouseDown);
    };
  }, [enabled, scrollerRef, railRef, thumbRef]);
}
