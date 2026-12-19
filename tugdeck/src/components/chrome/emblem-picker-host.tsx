/**
 * EmblemPickerHost — the page's one emblem picker, where Change Emblem… put it.
 *
 * Every surface that draws an emblem offers Change Emblem… in its menu
 * ([B05]), and each opens the same picker through `emblem-picker-store`. This
 * host draws it, in the page whose menu asked for it: the shell, or a card's
 * body. It stands where the pointer last went down or asked for a menu, which
 * is where that menu stood, kept inside the overlay it is drawn in. A press
 * outside it or Escape closes it; a pick leaves it open for another try.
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

/** The picker's size, for keeping it inside the overlay. */
const PICKER_WIDTH = 312;
const PICKER_HEIGHT = 380;

/**
 * Where the picker stands in an overlay of `width` × `height` laid at
 * `left`, `top` and drawn at `scale`, for a press at `x`, `y` in client px:
 * just below the press, kept inside.
 */
export function emblemPickerPlace(
  x: number,
  y: number,
  overlay: { left: number; top: number; width: number; height: number; scale: number },
): { left: number; top: number } {
  const scale = overlay.scale > 0 ? overlay.scale : 1;
  const left = (x - overlay.left) / scale;
  const top = (y - overlay.top) / scale + 4;
  return {
    left: Math.max(0, Math.min(left, overlay.width - PICKER_WIDTH)),
    top: Math.max(0, Math.min(top, overlay.height - PICKER_HEIGHT)),
  };
}

export function EmblemPickerHost(): React.ReactElement | null {
  const open = useSyncExternalStore(emblemPickerStore.subscribe, emblemPickerStore.getOpen);
  const used = useSyncExternalStore(emblemPickerStore.subscribe, emblemPickerStore.getUsed);
  const overlay = useCanvasOverlay();
  const boxRef = useRef<HTMLDivElement | null>(null);

  // Where the next picker stands: the last press or menu request.
  useLayoutEffect(() => {
    const note = (e: MouseEvent): void => {
      if (boxRef.current?.contains(e.target as Node) === true) return;
      emblemPickerStore.notePoint(e.clientX, e.clientY);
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

  if (open === null) return null;
  const r = overlay.getBoundingClientRect();
  const place = emblemPickerPlace(open.x, open.y, {
    left: r.left,
    top: r.top,
    width: overlay.offsetWidth,
    height: overlay.offsetHeight,
    scale: overlay.offsetWidth > 0 ? r.width / overlay.offsetWidth : 1,
  });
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
