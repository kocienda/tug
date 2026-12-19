/**
 * EmblemPickerHost — the page's one emblem picker, where Change Emblem… put it.
 *
 * Every surface that draws an emblem offers Change Emblem… in its menu
 * ([B05]), and each opens the same picker through `emblem-picker-store`. This
 * host draws it, in the page whose menu asked for it: the shell, or a card's
 * body. It stands where the pointer last went down or asked for a menu, which
 * is where that menu stood, kept inside the overlay it is drawn in and, in a
 * card's body page, inside the pane: the page is the card's view, apron and
 * all, and the apron past a window edge is not on screen. A press outside it
 * or Escape closes it; a pick leaves it open for another try.
 *
 * Laws: [L02] the picker enters through `useSyncExternalStore`; [L03] the
 * listeners are registered in a layout effect, before the first press they
 * serve.
 *
 * @module components/chrome/emblem-picker-host
 */

import React, { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { TugEmblemPicker } from "@/components/tugways/tug-emblem-picker";
import { emblemPickerStore } from "@/lib/emblem-picker-store";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { useCanvasOverlay } from "@/lib/use-canvas-overlay";

/** The picker's size before it is laid out; once it is, its own is read. */
const PICKER_WIDTH = 312;
const PICKER_HEIGHT = 380;
const NO_INSET = { top: 0, left: 0, bottom: 0, right: 0 };
/** The room it keeps from the edge it is kept inside. */
const EDGE_MARGIN = 8;

/** What draws an owner's emblem: a callsign's mark, a cycle's disc. */
const EMBLEM_MARK = ".tug-callsign-mark, .cycle-rail-emblem";

/**
 * The emblem mark the press at `target` belongs to: the one mark inside the
 * nearest ancestor that holds any, or null when that ancestor holds several
 * (the press was on a list, not a row) or none does.
 */
export function emblemMarkFor(target: Element | null): Element | null {
  for (let el = target; el !== null; el = el.parentElement) {
    if (el.matches(EMBLEM_MARK)) return el;
    const marks = el.querySelectorAll(EMBLEM_MARK);
    if (marks.length === 1) return marks[0];
    if (marks.length > 1) return null;
  }
  return null;
}

/**
 * Where the picker stands in an overlay of `width` × `height` laid at
 * `left`, `top` and drawn at `scale`, for a press at `x`, `y` in client px:
 * just below the press, kept inside — and inside `inset`, the room the
 * overlay's edges give up (a body page's apron around its pane), in the
 * overlay's own px — with a margin from that edge.
 */
export function emblemPickerPlace(
  x: number,
  y: number,
  overlay: { left: number; top: number; width: number; height: number; scale: number },
  inset: { top: number; left: number; bottom: number; right: number } = NO_INSET,
  size: { width: number; height: number } = { width: PICKER_WIDTH, height: PICKER_HEIGHT },
): { left: number; top: number } {
  const scale = overlay.scale > 0 ? overlay.scale : 1;
  const left = (x - overlay.left) / scale;
  const top = (y - overlay.top) / scale + 4;
  return {
    left: Math.max(inset.left + EDGE_MARGIN, Math.min(left, overlay.width - inset.right - EDGE_MARGIN - size.width)),
    top: Math.max(inset.top + EDGE_MARGIN, Math.min(top, overlay.height - inset.bottom - EDGE_MARGIN - size.height)),
  };
}

/**
 * The pane's insets within this page, layout px, as the body chrome frame
 * writes them on `:root`; zero in the shell, which writes none.
 */
function paneInsets(): { top: number; left: number; bottom: number; right: number } {
  const style = getComputedStyle(document.documentElement);
  const read = (side: string): number => {
    const value = parseFloat(style.getPropertyValue(`--tug-card-inset-${side}`));
    return Number.isFinite(value) && value > 0 ? value : 0;
  };
  return { top: read("top"), left: read("left"), bottom: read("bottom"), right: read("right") };
}

export function EmblemPickerHost(): React.ReactElement | null {
  const open = useSyncExternalStore(emblemPickerStore.subscribe, emblemPickerStore.getOpen);
  const used = useSyncExternalStore(emblemPickerStore.subscribe, emblemPickerStore.getUsed);
  const overlay = useCanvasOverlay();
  const boxRef = useRef<HTMLDivElement | null>(null);

  // Where the next picker stands: under the pressed thing's emblem, or at the
  // last press or menu request. A press inside a menu is choosing its item,
  // and moves neither.
  useLayoutEffect(() => {
    const note = (e: MouseEvent): void => {
      const target = e.target instanceof Element ? e.target : null;
      if (boxRef.current?.contains(target) === true) return;
      if (target?.closest('[role="menu"]') != null) return;
      emblemPickerStore.notePoint(e.clientX, e.clientY, emblemMarkFor(target));
    };
    window.addEventListener("contextmenu", note, true);
    window.addEventListener("pointerdown", note, true);
    return () => {
      window.removeEventListener("contextmenu", note, true);
      window.removeEventListener("pointerdown", note, true);
    };
  }, []);

  // A press outside it or Escape closes it.
  const isOpen = open !== null;
  useLayoutEffect(() => {
    if (!isOpen) return;
    const press = (e: PointerEvent): void => {
      if (boxRef.current?.contains(e.target as Node) === true) return;
      emblemPickerStore.close();
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key === "Escape") emblemPickerStore.close();
    };
    window.addEventListener("pointerdown", press, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", press, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [isOpen]);

  // Where it stands for a size: before layout, the nominal one; after, its own.
  const placeFor = (size?: { width: number; height: number }): { left: number; top: number } | null => {
    if (open === null) return null;
    const r = overlay.getBoundingClientRect();
    return emblemPickerPlace(open.x, open.y, {
      left: r.left,
      top: r.top,
      width: overlay.offsetWidth,
      height: overlay.offsetHeight,
      scale: overlay.offsetWidth > 0 ? r.width / overlay.offsetWidth : 1,
    }, paneInsets(), size);
  };

  // Once laid out, kept inside by the size it really is ([L06]: the DOM).
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (box === null) return;
    const place = placeFor({ width: box.offsetWidth, height: box.offsetHeight });
    if (place === null) return;
    box.style.left = `${place.left}px`;
    box.style.top = `${place.top}px`;
  });

  const place = placeFor();
  if (open === null || place === null) return null;
  const { owner } = open;
  return createPortal(
    <div
      ref={boxRef}
      className="emblem-picker-host"
      data-slot="emblem-picker-host"
      data-owner={owner.kind === "cycle" ? `cycle:${owner.cycle}` : `line:${owner.lineId}`}
      style={{ position: "absolute", zIndex: 1000, left: place.left, top: place.top }}
    >
      <TugEmblemPicker
        title={`${owner.label}’s emblem`}
        emblem={owner.emblem}
        tint={owner.tint}
        used={used}
        worn={open.worn}
        onPick={(emblem, tint) => emblemPickerStore.pick(emblem, tint)}
      />
    </div>,
    overlay,
  );
}
