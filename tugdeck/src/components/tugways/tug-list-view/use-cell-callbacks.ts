/**
 * The list view's per-row callbacks: what a row wrapper does when it mounts,
 * is pressed, clicked, double-clicked or keyed.
 *
 * A region of `TugListView`'s render function, moved here whole and called
 * where it stood. It holds the per-index cache that keeps each row's callbacks
 * identity-stable across renders, and the deferred-selection refs a claimed
 * pointerdown hands to its click. Selection commits at pointerdown under the
 * multi-select contract; the engine half promotes the list to the keyboard key
 * view. Hook order is the entry's, because the call sits where the region was.
 *
 * Laws:
 * - [L07] every cached closure reads the live delegate, data source and flags through refs.
 * - [L23] a pointer press re-places the key view without scrolling it.
 */

import React from "react";
import { afterGesture } from "@/lib/gesture-scope";
import { currentGesture, targetRefusesFocus } from "@/gesture-interpreter";

import { multiSelectIntentFor, type MultiSelectIntent } from "../list-multi-select";
import { DEFAULT_CELL_ROLE } from "./constants";
import type { TugListCellCallbacks } from "./row-wrapper";
import type {
  ListViewFocusEngineInputs,
  ListViewFocusEngineOutputs,
} from "./use-focus-engine";
import type { ListViewMeasurementInputs } from "./use-measurement";

export interface ListViewCellCallbacksInputs {
  activateOnDoubleClickRef: React.RefObject<boolean>;
  cardId: ListViewFocusEngineOutputs["cardId"];
  cellElementMapRef: ListViewMeasurementInputs["cellElementMapRef"];
  commitMultiSelect: ListViewFocusEngineInputs["commitMultiSelect"];
  dataSourceRef: ListViewFocusEngineInputs["dataSourceRef"];
  delegateRef: ListViewFocusEngineInputs["delegateRef"];
  focusEngineActiveRef: ListViewFocusEngineOutputs["focusEngineActiveRef"];
  focusableId: string;
  manager: ListViewFocusEngineOutputs["manager"];
  moveCursorTo: ListViewFocusEngineOutputs["moveCursorTo"];
  observerRef: ListViewMeasurementInputs["observerRef"];
  selectionRequiredRef: ListViewFocusEngineInputs["selectionRequiredRef"];
  setSelectedIndex: ListViewFocusEngineInputs["setSelectedIndex"];
}

export interface ListViewCellCallbacksOutputs {
  getCellCallbacks: (index: number) => TugListCellCallbacks;
}

export function useListViewCellCallbacks(
  inputs: ListViewCellCallbacksInputs,
): ListViewCellCallbacksOutputs {
  const {
    activateOnDoubleClickRef,
    cardId,
    cellElementMapRef,
    commitMultiSelect,
    dataSourceRef,
    delegateRef,
    focusEngineActiveRef,
    focusableId,
    manager,
    moveCursorTo,
    observerRef,
    selectionRequiredRef,
    setSelectedIndex,
  } = inputs;
  const cellCallbacksRef = React.useRef<Map<number, TugListCellCallbacks>>(
    new Map(),
  );

  // A pointerdown a finer gesture affordance claimed (`defaultPrevented` —
  // a rail row arming its carry). Selection does not commit on that press,
  // because the press may be about to become a drag; it commits on the
  // CLICK instead, which only arrives if the gesture stayed a click. A drag
  // swallows its own trailing click, so it selects nothing.
  const deferredSelectIndexRef = React.useRef<number | null>(null);
  // The intent that deferred press carried. Classified at pointerdown, where
  // the gesture record is live, and replayed on the click — by then the
  // gesture is over and the modifiers are gone, so a click that re-asked
  // would read every deferred ⌘-click as a plain pick.
  const deferredSelectIntentRef = React.useRef<MultiSelectIntent>("pick");

  function getCellCallbacks(index: number): TugListCellCallbacks {
    const registry = cellCallbacksRef.current;
    const cached = registry.get(index);
    if (cached !== undefined) return cached;
    const refCb = (el: HTMLDivElement | null): void => {
      if (el !== null) {
        cellElementMapRef.current.set(index, el);
        observerRef.current?.observe(el);
      } else {
        const old = cellElementMapRef.current.get(index);
        if (old !== undefined) {
          observerRef.current?.unobserve(old);
          cellElementMapRef.current.delete(index);
        }
      }
    };
    // A cell is inertly clickable (role/enablement) — the gate shared by the
    // pointerdown promotion and the click selection.
    const cellIsPickable = (): boolean => {
      const role =
        dataSourceRef.current.roleForIndex?.(index) ?? DEFAULT_CELL_ROLE;
      if (role !== "cell") return false;
      // Disabled cells are visible-but-unpickable: a click must not promote
      // them to selection nor park the cursor on them. Re-read from the live
      // data source so an enabled→disabled tick between mount and click is
      // honored.
      return dataSourceRef.current.enabledForIndex?.(index) !== false;
    };
    // The clicked cell holds an OPEN in-row editor — a contenteditable (CM's
    // `.cm-content`), `input`, or `textarea` anywhere in its subtree. A
    // pointer gesture anywhere in such a cell (the text, the well padding, the
    // scroller below the last line, the card header) belongs to the editor,
    // not to row selection: promoting the container would ascend the row's
    // descend scope, blur the editor, and close it. Read from the cell
    // (`currentTarget`) rather than the exact target so a click on the well
    // chrome — not just on the text — keeps the editor open, and rather than
    // the async descend state so the guard is reliable the instant the editor
    // mounts, before its scope has settled.
    const cellHasOpenEditor = (
      e: { currentTarget: EventTarget | null },
    ): boolean =>
      e.currentTarget instanceof Element &&
      e.currentTarget.querySelector('[contenteditable="true"], input, textarea') !==
        null;
    // The gesture landed on an in-row ACTION rather than on the row — a
    // close box, a trash button, any `data-tug-focus="refuse"` control. Such
    // a control acts on the row it names, which is not the same as picking
    // that row: a close box that first selects fronts the very card it is
    // about to close, stealing activation from whatever the user was working
    // in and leaving it nowhere to go. `stopPropagation` on the control's
    // CLICK cannot prevent this — selection commits at pointerdown, which has
    // already bubbled by then — so the row's own handlers ask the question.
    const targetIsRowAction = (e: { target: EventTarget | null }): boolean =>
      targetRefusesFocus(e.target);
    const pointerDownCb = (e: React.PointerEvent<HTMLDivElement>): void => {
      if (e.button !== 0) return;
      if (!cellIsPickable()) return;
      if (targetIsRowAction(e)) return;
      // A pointerdown anywhere in the open editor's cell stays with the
      // editor: the editor's own focusable (found by the capture-phase pointer
      // placement) keeps the caret, so the click lands as expected.
      if (cellHasOpenEditor(e)) return;
      // Selection commits HERE, not on click (focus-language.md § Drag and
      // the keyboard): mousedown on a row selects it and a drag then carries
      // what it selected, as `NSTableView` does. Click-gated selection is
      // unreachable from any gesture that becomes a drag (a drag fires no
      // click) and from a first-click-activates gesture (the activation
      // mousedown `preventDefault` eats the click).
      //
      // A `defaultPrevented` pointerdown belongs to a finer gesture
      // affordance that claimed the pointer before it bubbled here — a rail
      // row arming its own reorder carry — and cannot be read as a
      // row-selection gesture YET, because it does not know which it is: a
      // carry must reorder without selecting (for a session row, `listViewDidSelect`
      // fronts the bound card mid-drag), while a press that never travels
      // is an ordinary click and must select as one. So the selection is
      // deferred to the click rather than dropped, and the drag's swallowed
      // click is what makes a real carry select nothing.
      //
      // Selection is list state and commits whether or not the focus engine
      // is running; only the cursor / key-view half below is engine state.
      // A body page classifies no gesture, so there the event is the record.
      const intent = multiSelectIntentFor(currentGesture() ?? e);
      if (!e.defaultPrevented) {
        deferredSelectIndexRef.current = null;
        // A modifier gesture is a selection edit and stops there: no
        // `listViewDidSelect` (which fronts the card), no owned-index move. A PLAIN
        // click is both halves — it moves the selection onto this row and
        // fronts it — so it falls through to `listViewDidSelect` as well.
        const committed = commitMultiSelect(index, intent);
        if (committed === null || committed === "pick") {
          delegateRef.current?.listViewDidSelect?.(index);
          // The owned index is the row's `data-selected` look, which the
          // gesture's first frame does not need: it lands with the rest of
          // the gesture's React updates, after that frame has painted.
          if (selectionRequiredRef.current || focusEngineActiveRef.current) {
            afterGesture(() => setSelectedIndex(index));
          }
        }
      } else {
        deferredSelectIndexRef.current = index;
        deferredSelectIntentRef.current = intent;
      }
      if (!focusEngineActiveRef.current) return;
      // The gesture's own placement decision governs the engine half. The
      // list does not re-derive it: the interpreter is what knows this
      // gesture is a cross-card activation click (which realizes the card's
      // recorded destination rather than the clicked row) or landed on a
      // surface that declared its chrome placement-suppressing. Selection
      // above is list state and commits either way.
      if (currentGesture()?.placement === "suppressed") return;
      // Promote the keyboard-navigable listbox to the KEYBOARD key view on
      // POINTERDOWN — the same event dispatch as the capture-phase pointer
      // placement (`responder-chain-provider`), which parks the container as
      // a *pointer* key view (ring off) and clears the cursor visual. Doing
      // the keyboard re-place here coalesces the two synchronous key-view
      // writes into one paint, so the ring never blinks off-then-on when a
      // click re-lands in an already-focused list. Cursor FIRST, then place:
      // the key-view-GAIN projection paints `data-key-cursor` from
      // `cursorIndexRef`, so seeding the index first lands the bar on the
      // clicked row rather than re-projecting the pre-click position.
      //
      // `preventScroll` because a POINTER gesture already has its target
      // under the pointer ([L23]): the press is where the user is looking,
      // and nothing wants revealing. Without it the re-place reveals the key
      // view ELEMENT — this list's container, which carries the engine
      // focusable — and a container taller than its scrollport aligns to the
      // port's leading edge, so every press on an overflowing list scrolled
      // it to the top and the second press of a double-click landed on
      // whichever row the scroll had carried under the pointer.
      moveCursorTo(index, false);
      if (manager !== null && cardId !== null) {
        manager.place(
          cardId,
          { kind: "focusable", id: focusableId },
          { modality: "keyboard", preventScroll: true },
        );
      }
    };
    // The click path is the fallback for clicks with no pointer gesture
    // behind them — a focusable child inside a cell activated by Space fires
    // a synthetic click that bubbles to this wrapper (the `keyDownCb`
    // double-fire guard below documents consumers relying on it). Every real
    // pointer click already committed its selection at pointerdown, so
    // `detail === 0` (no click count — the keyboard-synthesized shape) is
    // what distinguishes the two and keeps a consumer's `listViewDidSelect` from
    // firing twice for one pointer gesture.
    const clickCb = (e: React.MouseEvent<HTMLDivElement>): void => {
      // A pointer click whose pointerdown was claimed (and therefore did not
      // select) is this row's selection arriving late — the gesture turned
      // out to be a click after all. One-shot.
      const deferred = deferredSelectIndexRef.current === index;
      if (deferred) deferredSelectIndexRef.current = null;
      if (e.detail !== 0 && !deferred) return;
      if (!cellIsPickable()) return;
      // A click in the open editor's cell is the editor's, not a re-selection
      // of the container's row (mirrors the pointerdown guard).
      if (cellHasOpenEditor(e)) return;
      // Space on a descended-onto close box synthesizes a click that bubbles
      // here; it is still the action's gesture, not the row's.
      if (targetIsRowAction(e)) return;
      // A deferred press replays the intent it was classified with; a
      // keyboard-synthesized click carries no gesture and reads as a pick.
      const intent = deferred ? deferredSelectIntentRef.current : "pick";
      const committed = commitMultiSelect(index, intent);
      if (committed !== null && committed !== "pick") return;
      delegateRef.current?.listViewDidSelect?.(index);
      // `selectionRequired` mode — the list view owns the selected index; a
      // cell activation moves it. `delegate.listViewDidSelect` above still fires, so
      // consumers that want both keep both. (The keyboard key-view promotion
      // + movement cursor ride the pointerdown handler above.)
      if (selectionRequiredRef.current || focusEngineActiveRef.current) {
        afterGesture(() => setSelectedIndex(index));
      }
    };
    // Keyboard activation per [Q06] — cell wrappers are
    // `tabIndex={0}` and `role="listitem"` (see render below), so
    // a focused cell receives keydowns directly. Enter and Space
    // fire `delegate.listViewDidSelect(index)` and stop propagation so
    // SmartScroll's keydown handler does not also see Space (which
    // it interprets as a scroll key).
    //
    // The `event.target === event.currentTarget` guard prevents
    // double-fire when a cell renderer holds a focusable child.
    // A button inside a cell, focused, then activated by Space:
    // the browser fires a synthetic click on the button which
    // bubbles up to the wrapper's `onClick` (which already routes
    // to `listViewDidSelect`). Without the guard, the keydown ALSO fires
    // before the synthetic click, and the consumer sees two
    // selections per activation.
    //
    // The role gate runs BEFORE `preventDefault`/`stopPropagation`:
    // a header/footer with a programmatically-focused descendant
    // that received Enter should not have its event suppressed by
    // the list view; the descendant's own handler (if any) gets
    // the unmodified event.
    const keyDownCb = (e: React.KeyboardEvent<HTMLDivElement>): void => {
      if (e.target !== e.currentTarget) return;
      if (e.key !== "Enter" && e.key !== " ") return;
      const role =
        dataSourceRef.current.roleForIndex?.(index) ?? DEFAULT_CELL_ROLE;
      if (role !== "cell") return;
      // Disabled cells swallow neither the key nor the activation: a
      // Space/Enter on one is a no-op (the row is unpickable). Leave the
      // event unmodified so any focused descendant's own handler still
      // sees it (mirrors the header/footer role gate).
      if (dataSourceRef.current.enabledForIndex?.(index) === false) return;
      e.preventDefault();
      e.stopPropagation();
      delegateRef.current?.listViewDidSelect?.(index);
      if (selectionRequiredRef.current) setSelectedIndex(index);
    };
    // Double-click activates the row (the Things model's OPEN gesture), the
    // pointer equivalent of Enter — routed to `listViewDidActivate`, distinct from the
    // first click's `listViewDidSelect`. Opt-in via `activateOnDoubleClick`; role- and
    // enablement-gated exactly like the single click.
    const dblClickCb = (): void => {
      if (!activateOnDoubleClickRef.current) return;
      const role =
        dataSourceRef.current.roleForIndex?.(index) ?? DEFAULT_CELL_ROLE;
      if (role !== "cell") return;
      if (dataSourceRef.current.enabledForIndex?.(index) === false) return;
      delegateRef.current?.listViewDidActivate?.(index);
    };
    const callbacks: TugListCellCallbacks = {
      ref: refCb,
      pointerDown: pointerDownCb,
      click: clickCb,
      doubleClick: dblClickCb,
      keyDown: keyDownCb,
    };
    registry.set(index, callbacks);
    return callbacks;
  }

  return { getCellCallbacks };
}
