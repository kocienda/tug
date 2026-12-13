/**
 * The list view's focus engine: the listbox model a `focusGroup` list runs.
 *
 * A region of `TugListView`'s render function, moved here whole and called
 * where it stood. It registers the scroll container as the list's one engine
 * focusable, keeps the movement cursor (`data-key-cursor`) and projects it to
 * the DOM, answers the cursor and selection keys, shadows type-select into an
 * attached filter, and fills the late-bound refs the imperative handle reaches
 * the cursor through. Hook order is the entry's, because the call sits where
 * the region was.
 *
 * Laws:
 * - [L03] the focusable and its key-view subscriptions register in layout effects.
 * - [L06] the cursor is appearance, projected to the DOM with no re-render.
 * - [L07] every handler reads the live delegate, data source and props through refs.
 */

import React from "react";
import { CardIdContext } from "@/lib/card-id-context";
import { tugDevLogStore } from "@/lib/tug-dev-log-store/tug-dev-log-store";

import type { AttachedFilterBinding } from "../attached-filter";
import type { FocusKey } from "../focus-act";
import { ATTACHED_CURSOR_ATTRIBUTE } from "../focus-manager";
import type { KeyViewBehavior, SpatialCursorHandle } from "../focus-manager";
import type { TugListViewProps } from "../tug-list-view";
import { KEY_CURSOR_ATTRIBUTE } from "../use-focus-cursor";
import { useFocusable, useFocusManager } from "../use-focusable";
import { DEFAULT_CELL_ROLE } from "./constants";
import { keyboardIsInList } from "./helpers";
import type { MultiSelectIntent } from "../list-multi-select";
import type { TugListViewCellRole } from "./types";
import type { ListViewHandleOutputs } from "./use-handle";
import type { ListViewMeasurementInputs } from "./use-measurement";
import type { ListViewPinAndRestoreInputs } from "./use-pin-and-restore";
import type { ListViewRangeRevealOutputs } from "./use-range-reveal";
import type { ListViewWindowInputs, ListViewWindowOutputs } from "./use-window";

export interface ListViewFocusEngineInputs {
  attachedCursorIndexReadRef: ListViewHandleOutputs["attachedCursorIndexReadRef"];
  attachedCursorMoveRef: ListViewHandleOutputs["attachedCursorMoveRef"];
  attachedCursorReleaseRef: ListViewHandleOutputs["attachedCursorReleaseRef"];
  attachedFilter: TugListViewProps["attachedFilter"];
  captureKeys: TugListViewProps["captureKeys"];
  cellElementMapRef: ListViewMeasurementInputs["cellElementMapRef"];
  commitMultiSelect: (index: number, intent: MultiSelectIntent) => MultiSelectIntent | null;
  commitMultiSelectRef: React.RefObject<
    (index: number, intent: MultiSelectIntent) => MultiSelectIntent | null
  >;
  commitOnEnter: TugListViewProps["commitOnEnter"];
  dataSourceRef: React.RefObject<ListViewWindowInputs["dataSource"]>;
  delegate: TugListViewProps["delegate"];
  delegateRef: React.RefObject<TugListViewProps["delegate"]>;
  descendIntoRowRef: ListViewHandleOutputs["descendIntoRowRef"];
  engineFocusableRef: React.RefObject<((el: Element | null) => void) | null>;
  estimatedHeightForKindOnly: ListViewWindowOutputs["estimatedHeightForKindOnly"];
  focusEngineActive: boolean;
  focusGroup: TugListViewProps["focusGroup"];
  focusOrder: number;
  focusPolicy: TugListViewProps["focusPolicy"];
  heightForIndex: ListViewWindowOutputs["heightForIndex"];
  heightIndexRef: ListViewWindowInputs["heightIndexRef"];
  initialSelectedIndex: TugListViewProps["initialSelectedIndex"];
  leadingOffsetPx: () => number;
  moveCursorToRef: ListViewHandleOutputs["moveCursorToRef"];
  multiSelectRef: React.RefObject<TugListViewProps["multiSelect"]>;
  multiSelectSetStands: () => boolean;
  onCursorChangeRef: React.RefObject<TugListViewProps["onCursorChange"]>;
  pendingScrollCorrectionRef: ListViewPinAndRestoreInputs["pendingScrollCorrectionRef"];
  rectSpaceRebasePx: ListViewRangeRevealOutputs["rectSpaceRebasePx"];
  reportedCursorIdRef: React.RefObject<string | null>;
  scrollContainerRef: ListViewWindowInputs["scrollContainerRef"];
  seedSelection: boolean;
  selectedIndex: number | null;
  selectionFollowsCursor: boolean;
  selectionRequired: boolean;
  selectionRequiredRef: React.RefObject<boolean>;
  setSelectedIndex: React.Dispatch<React.SetStateAction<number | null>>;
  singleSelect: boolean;
  smartScrollRef: ListViewWindowInputs["smartScrollRef"];
}

export interface ListViewFocusEngineOutputs {
  cardId: React.ContextType<typeof CardIdContext>;
  focusEngineActiveRef: React.RefObject<boolean>;
  focusableId: string;
  manager: ReturnType<typeof useFocusManager>;
  moveCursorTo: (index: number, scroll: boolean) => void;
}

export function useListViewFocusEngine(
  inputs: ListViewFocusEngineInputs,
): ListViewFocusEngineOutputs {
  const {
    attachedCursorIndexReadRef,
    attachedCursorMoveRef,
    attachedCursorReleaseRef,
    attachedFilter,
    captureKeys,
    cellElementMapRef,
    commitMultiSelect,
    commitMultiSelectRef,
    commitOnEnter,
    dataSourceRef,
    delegate,
    delegateRef,
    descendIntoRowRef,
    engineFocusableRef,
    estimatedHeightForKindOnly,
    focusEngineActive,
    focusGroup,
    focusOrder,
    focusPolicy,
    heightForIndex,
    heightIndexRef,
    initialSelectedIndex,
    leadingOffsetPx,
    moveCursorToRef,
    multiSelectRef,
    multiSelectSetStands,
    onCursorChangeRef,
    pendingScrollCorrectionRef,
    rectSpaceRebasePx,
    reportedCursorIdRef,
    scrollContainerRef,
    seedSelection,
    selectedIndex,
    selectionFollowsCursor,
    selectionRequired,
    selectionRequiredRef,
    setSelectedIndex,
    singleSelect,
    smartScrollRef,
  } = inputs;

  // -----------------------------------------------------------------------
  // Focus engine — the listbox model
  //
  // When authored into a `focusGroup`, the list is ONE item-container stop:
  // the scroll container registers as the engine focusable (the ring lands on
  // it, never on a row), a movement cursor (`data-key-cursor`) traverses the
  // cell rows under Up/Down/Home/End/Page — scrolling each into view — Space
  // **selects** the cursor row, and Enter **descends** into a row whose content
  // holds navigable focusables (a non-trapped scope; Escape ascends) or else
  // **activates** it. The cursor is appearance-only, projected straight to the
  // DOM with no re-render ([L06]/[L22]); the committed selection is the
  // existing `selectedIndex` / `data-selected` path. Inert (no registration,
  // no cursor) for un-authored / subordinate lists.
  // -----------------------------------------------------------------------
  const manager = useFocusManager();
  const cardId = React.useContext(CardIdContext);
  const focusableId = React.useId();
  const focusEngineActiveRef = React.useRef(focusEngineActive);
  focusEngineActiveRef.current = focusEngineActive;
  // Live `selectedIndex` for the key-view-gain seed (read at subscription
  // fire time, not closure-capture time) [L07].
  const selectedIndexRef = React.useRef<number | null>(null);
  selectedIndexRef.current = selectedIndex;
  // Live single-select props for the gain-seed / movement closures ([L07]).
  const singleSelectRef = React.useRef(singleSelect);
  singleSelectRef.current = singleSelect;
  // Whether a cursor move commits the row it lands on. True for a
  // single-select list by definition, and for a `selectionRequired` list that
  // asked its selection to follow ([L07] live ref, same as the props above).
  const commitOnMoveRef = React.useRef(false);
  commitOnMoveRef.current =
    singleSelect || (selectionRequired && selectionFollowsCursor);
  const initialSelectedIndexRef = React.useRef(initialSelectedIndex);
  initialSelectedIndexRef.current = initialSelectedIndex;
  const seedSelectionRef = React.useRef(seedSelection);
  seedSelectionRef.current = seedSelection;

  // The movement cursor's data index (`-1` = unlanded). A ref, not React
  // state — moving it must not re-render ([L06]).
  const cursorIndexRef = React.useRef<number>(-1);

  // Cursorable-row helpers — the cursor lands only on *enabled* `"cell"`-
  // role rows. Headers / footers are inert dividers (skipped by role);
  // disabled cells are visible-but-unpickable (skipped by enablement). Both
  // exclusions funnel through `isCursorableRow`, so every movement path
  // (Up/Down/Home/End/Page, the key-view gain seed, single-select seeding)
  // inherits the skip without each needing its own filter.
  const roleOfRow = React.useCallback(
    (i: number): TugListViewCellRole =>
      dataSourceRef.current.roleForIndex?.(i) ?? DEFAULT_CELL_ROLE,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [],
  );
  const isRowEnabled = React.useCallback(
    (i: number): boolean => dataSourceRef.current.enabledForIndex?.(i) ?? true,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [],
  );
  const isCursorableRow = React.useCallback(
    (i: number): boolean => {
      const total = dataSourceRef.current.numberOfItems();
      return (
        i >= 0 && i < total && roleOfRow(i) === "cell" && isRowEnabled(i)
      );
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [roleOfRow, isRowEnabled],
  );
  const firstCursorableRow = React.useCallback((): number => {
    const total = dataSourceRef.current.numberOfItems();
    for (let i = 0; i < total; i += 1) if (isCursorableRow(i)) return i;
    return -1;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [isCursorableRow]);
  const lastCursorableRow = React.useCallback((): number => {
    const total = dataSourceRef.current.numberOfItems();
    for (let i = total - 1; i >= 0; i -= 1) if (isCursorableRow(i)) return i;
    return -1;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [isCursorableRow]);
  // Step from `from` toward `dir` to the next cursorable row; clamp (no wrap).
  const stepCursorableRow = React.useCallback(
    (from: number, dir: 1 | -1): number => {
      const total = dataSourceRef.current.numberOfItems();
      let i = from + dir;
      while (i >= 0 && i < total) {
        if (isCursorableRow(i)) return i;
        i += dir;
      }
      return isCursorableRow(from) ? from : -1;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [isCursorableRow],
  );
  // Resolve `target` to the nearest cursorable row, preferring `dir` then the
  // opposite — the snap a Page step lands on.
  const cursorableNear = React.useCallback(
    (target: number, dir: 1 | -1): number => {
      const total = dataSourceRef.current.numberOfItems();
      if (total === 0) return -1;
      const clamped = Math.max(0, Math.min(total - 1, target));
      if (isCursorableRow(clamped)) return clamped;
      const forward = stepCursorableRow(clamped, dir);
      if (forward >= 0) return forward;
      return stepCursorableRow(clamped, dir === 1 ? -1 : 1);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [isCursorableRow, stepCursorableRow],
  );

  // Project / clear `data-key-cursor` directly onto the rendered cell wrappers
  // ([L06]/[L22]) — mirrors `useFocusCursor`'s projection, but index-keyed off
  // `cellElementMapRef` so it composes with windowing (a cursor row scrolled
  // into view mounts, then the per-commit re-projection effect below stamps it).
  // The bar is a KEYBOARD mark: it paints only while the keyboard is IN this
  // list — holding the key view (`data-key-view-kbd`), or descended into one
  // of its rows, which the engine marks on the container as `data-key-within`.
  // Descending is going deeper into the cursor row, not leaving it, so the bar
  // stays: it is what says which row the accessory under the cursor belongs
  // to. A pointer click parks the cursor index without painting either mark —
  // otherwise a clicked list keeps a bar the kbd-loss clear can never reach
  // (it never held the key view), and a later keyboard entry into a sibling
  // list shows two bars at once.
  /**
   * Tell the consumer where the cursor is, deduped against the last answer.
   * Called from both projection paths so "the cursor is on this row" and
   * "the cursor is painted on this row" are the same statement — including
   * the `null` a list that no longer holds the keyboard must publish, which
   * is what keeps a stale cursor from answering for a list nobody is in.
   */
  const reportCursor = React.useCallback((index: number): void => {
    const id =
      index < 0 ? null : (dataSourceRef.current.idForIndex(index) ?? null);
    if (id === reportedCursorIdRef.current) return;
    reportedCursorIdRef.current = id;
    onCursorChangeRef.current?.(id);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, []);
  const projectCursor = React.useCallback((): void => {
    const target = keyboardIsInList(scrollContainerRef.current)
      ? cursorIndexRef.current
      : -1;
    for (const [i, el] of cellElementMapRef.current) {
      if (i === target) el.setAttribute(KEY_CURSOR_ATTRIBUTE, "");
      else el.removeAttribute(KEY_CURSOR_ATTRIBUTE);
    }
    reportCursor(target);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [reportCursor]);
  const clearCursorVisual = React.useCallback((): void => {
    for (const el of cellElementMapRef.current.values()) {
      el.removeAttribute(KEY_CURSOR_ATTRIBUTE);
    }
    reportCursor(-1);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [reportCursor]);

  // ---- The attached-list cursor ----
  // A second, independent highlight for the case where a text field drives
  // this list from its own caret. It has its own index (the movement cursor's
  // belongs to the keyboard, which is elsewhere), its own mark, and none of
  // the movement cursor's gating: `-1` means "no attached cursor", which is
  // the resting state and what a release returns to.
  const attachedCursorIndexRef = React.useRef(-1);
  const projectAttachedCursor = React.useCallback((): void => {
    const target = attachedCursorIndexRef.current;
    for (const [i, el] of cellElementMapRef.current) {
      if (i === target) el.setAttribute(ATTACHED_CURSOR_ATTRIBUTE, "");
      else el.removeAttribute(ATTACHED_CURSOR_ATTRIBUTE);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, []);
  const attachedCursorRelease = React.useCallback((): void => {
    if (attachedCursorIndexRef.current === -1) return;
    attachedCursorIndexRef.current = -1;
    projectAttachedCursor();
  }, [projectAttachedCursor]);

  // Bring row `index` into view, reusing the imperative handle's
  // rendered-vs-estimated two-pass logic ([D03]). `nearest` for cursor moves
  // so an already-visible row doesn't jump to the viewport top.
  const scrollIndexIntoView = React.useCallback(
    (index: number, block: ScrollLogicalPosition): void => {
      const total = dataSourceRef.current.numberOfItems();
      if (total === 0) return;
      const ss = smartScrollRef.current;
      if (ss === null) return;
      const clamped = Math.max(0, Math.min(total - 1, Math.floor(index)));
      const renderedEl = cellElementMapRef.current.get(clamped);
      if (renderedEl !== undefined) {
        ss.scrollToElement(renderedEl, { animated: false, block });
        pendingScrollCorrectionRef.current = null;
        return;
      }
      const estimatedTop =
        heightIndexRef.current.offsetForIndex(
          clamped,
          estimatedHeightForKindOnly,
        ) +
        leadingOffsetPx() +
        (rectSpaceRebasePx() ?? 0);
      ss.scrollTo({ top: estimatedTop, animated: false });
      pendingScrollCorrectionRef.current = {
        index: clamped,
        estimatedTop,
        block,
        armedTop: scrollContainerRef.current?.scrollTop ?? estimatedTop,
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [estimatedHeightForKindOnly, leadingOffsetPx, rectSpaceRebasePx],
  );

  // Move the cursor to `index`, project it, and optionally scroll it in.
  const moveCursorTo = React.useCallback(
    (index: number, scroll: boolean): void => {
      if (index < 0) return;
      cursorIndexRef.current = index;
      projectCursor();
      if (scroll) scrollIndexIntoView(index, "nearest");
    },
    [projectCursor, scrollIndexIntoView],
  );

  const attachedCursorMove = React.useCallback(
    (direction: "up" | "down"): boolean => {
      const dir = direction === "down" ? 1 : -1;
      const from = attachedCursorIndexRef.current;
      // A fresh attached cursor SEEDS rather than steps, and a ↓ seed runs
      // the same preference ladder the movement cursor's key-view seed does:
      // the surface-supplied active row (`initialSelectedIndex`), then the
      // list's own selection, then the first cursorable row. The picker is
      // why the ladder matters here too — arrowing out of a non-empty filter
      // must highlight the first MATCH, not whatever row happens to render
      // first ("New session").
      let next: number;
      if (from === -1) {
        if (dir === 1) {
          const preferred = isCursorableRow(
            initialSelectedIndexRef.current ?? -1,
          )
            ? (initialSelectedIndexRef.current as number)
            : (selectedIndexRef.current ?? -1);
          next = isCursorableRow(preferred)
            ? preferred
            : cursorableNear(0, 1);
        } else {
          next = cursorableNear(
            dataSourceRef.current.numberOfItems() - 1,
            -1,
          );
        }
      } else {
        next = stepCursorableRow(from, dir);
      }
      if (next < 0 || next === from) return false;
      attachedCursorIndexRef.current = next;
      projectAttachedCursor();
      scrollIndexIntoView(next, "nearest");
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [
      cursorableNear,
      stepCursorableRow,
      isCursorableRow,
      projectAttachedCursor,
      scrollIndexIntoView,
    ],
  );

  // The engine focusable id carried by the cursor row's first inner focusable,
  // or `null` when the row holds none — Enter descends only when present.
  const rowFirstFocusableId = React.useCallback((i: number): string | null => {
    const el = cellElementMapRef.current.get(i);
    const inner = el?.querySelector("[data-tug-focusable]") ?? null;
    return inner?.getAttribute("data-tug-focusable") ?? null;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, []);
  // Every engine focusable the row holds, in DOM order — the run the
  // horizontal arrows walk once the key view has descended into the row.
  const rowFocusableIds = React.useCallback((i: number): string[] => {
    const el = cellElementMapRef.current.get(i);
    if (el === undefined) return [];
    return Array.from(el.querySelectorAll("[data-tug-focusable]"))
      .map((n) => n.getAttribute("data-tug-focusable"))
      .filter((id): id is string => id !== null);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, []);
  const rowScopeId = React.useCallback(
    (i: number): string => `${focusableId}-row-${i}`,
    [focusableId],
  );

  // The active descend record: which row (by stable data-source id) the
  // key view is descended into, and the scope it pushed. Written by
  // `descendCursorRow`, consumed and cleared by the deletion-landing
  // reconciliation below.
  const descendedRowRef = React.useRef<{
    id: string;
    scopeId: string;
    index: number;
  } | null>(null);

  // Space / Enter-act: commit selection on the cursor row (`data-selected`)
  // and fire `delegate.listViewDidSelect`. Enter-descend: push the row's non-trapped
  // scope and land the key view on its first inner focusable.
  const selectCursorRow = React.useCallback((): void => {
    const i = cursorIndexRef.current;
    if (!isCursorableRow(i)) return;
    setSelectedIndex(i);
    delegateRef.current?.listViewDidSelect?.(i);
    scrollIndexIntoView(i, "nearest");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `setSelectedIndex` is a state setter and the refs are the entry's own `useRef`s, passed in; this array is the entry's, unchanged
  }, [isCursorableRow, scrollIndexIntoView]);

  /**
   * What SPACE does — which is not what a click does, on a multi-select list.
   *
   * Space TOGGLES the cursor row's membership and stops there. It does not
   * reach `delegate.listViewDidSelect`, which is the click's callback and means
   * "select this and open it": a list where Space and Return both act has no
   * key that names a row without also opening it, and naming rows a verb will
   * act on later is the whole purpose of a selection.
   *
   * Toggle rather than replace, because replace would leave the keyboard
   * unable to build a set at all — ⌘+arrow walks the cursor past rows without
   * disturbing the selection precisely so Space can pick up the ones the walk
   * stops on. With nothing selected the two readings coincide, which is the
   * common case and reads simply as "select this row".
   *
   * A row the consumer declines (a group header) falls through to the
   * ordinary commit path, so Space there still folds its group.
   */
  const spaceCursorRow = React.useCallback((): void => {
    const i = cursorIndexRef.current;
    if (!isCursorableRow(i)) return;
    if (commitMultiSelectRef.current(i, "toggle") !== null) {
      scrollIndexIntoView(i, "nearest");
      return;
    }
    selectCursorRow();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [isCursorableRow, scrollIndexIntoView, selectCursorRow]);
  // The attached filter ([L07] live ref): the binding is read at keystroke
  // time, so a field mounting after this list (a sheet's lead control, a
  // collapsed section's band) is reachable the moment it arrives.
  const attachedFilterRef = React.useRef<AttachedFilterBinding | undefined>(
    undefined,
  );
  attachedFilterRef.current = attachedFilter;

  // ---- Type-select: the shadowed half of the attached-list contract ----
  //
  // A printable key nothing else claimed is a request to FILTER, so it is
  // shadowed into the attached field — and the list keeps the keyboard. That
  // is the whole point of the gesture: typing is how the user finds a row,
  // so `Return` must still reach the cursored row and ↑/↓ must still move it.
  // Handing the caret to the field instead narrows correctly and then
  // strands the user behind a Tab, which is the bug this replaced.
  //
  // After the query changes the row set is different, so the cursor is
  // re-seeded onto the first match — the same preference ladder the attached
  // cursor's seed runs (`initialSelectedIndex`, else the first cursorable
  // row), which for the picker is what skips "New session" and lands on a
  // real result. The re-seed waits for the render the query causes: the rows
  // this reads do not exist yet at keystroke time.
  //
  // It re-commits even when the index did not move, and that is the whole
  // subtlety: an index is not a row. Narrowing "g" to "ga" can leave the
  // first match at index 1 while the SESSION at index 1 changes underneath
  // it, so an identity check on the number alone skips the commit and leaves
  // the surface's selection naming a row the query just hid. In the picker
  // that row is then invalidated and the selection snaps back to "New
  // session" — the cursor bar sitting on the match while `Return` opens an
  // empty session, which is exactly the bug type-select exists to prevent.
  // Re-committing the CURRENT row at the cursor is cheap and always true.
  const pendingReseedRef = React.useRef(false);
  const reseedCursorToFirstMatch = React.useCallback((): void => {
    const preferred = isCursorableRow(initialSelectedIndexRef.current ?? -1)
      ? (initialSelectedIndexRef.current as number)
      : cursorableNear(0, 1);
    if (preferred < 0) return;
    moveCursorTo(preferred, true);
    if (commitOnMoveRef.current) selectCursorRowRef.current();
  }, [isCursorableRow, cursorableNear, moveCursorTo]);
  // `selectCursorRow` is declared above but the reseed runs from an effect a
  // render later, so it reads through a ref rather than closing over the
  // identity this render happened to have ([L07]).
  const selectCursorRowRef = React.useRef(selectCursorRow);
  selectCursorRowRef.current = selectCursorRow;
  React.useEffect(() => {
    if (!pendingReseedRef.current) return;
    pendingReseedRef.current = false;
    reseedCursorToFirstMatch();
  });

  /**
   * Shadow `event` into the attached filter. Returns whether it was consumed.
   *
   * Chained LAST in the key-view behavior — after the list's own movement
   * keys and after the consumer's `delegate.listViewDidDeclineKey` — so a list's single-key
   * verbs win by construction rather than by an exclusion list here (Jots
   * keeps Space for *new jot* and Backspace for *delete jot*), and any verb a
   * list grows later is safe for free.
   */
  const shadowKeyIntoFilter = React.useCallback(
    (event: KeyboardEvent): boolean => {
      const field = attachedFilterRef.current?.field() ?? null;
      if (field === null) return false;
      if (event.metaKey || event.ctrlKey || event.altKey) return false;
      if (event.isComposing) return false;
      // Space is the list's commit, and a query cannot usefully OPEN with
      // one — but once a query exists a space is an ordinary character in it,
      // which is what lets a multi-word title be typed straight through.
      // (`Spacebar` is the legacy key name the act dispatch also honors.)
      const key = event.key === "Spacebar" ? " " : event.key;
      const printable = key.length === 1 && (key !== " " || field.hasQuery());
      if (printable) {
        field.appendChar(key);
      } else if (key === "Backspace") {
        if (!field.deleteBackward()) return false;
      } else if (key === "Escape") {
        // Escape drops the query and the list keeps the keyboard, so the
        // ladder above it (dismiss the sheet, collapse the section) is only
        // reached once there is no query left to clear — the same courtesy
        // the field extends when the caret is inside it.
        if (!field.clearQuery()) return false;
      } else {
        return false;
      }
      pendingReseedRef.current = true;
      return true;
    },
    [],
  );

  // Enter/act on the cursor row, the `commitOnEnter: "act"` path. Commits the
  // list's own selection (so `data-selected` lands before the consumer reads
  // it) then fires `delegate.listViewDidActivate` — the DISTINCT Enter callback, not
  // Space's `listViewDidSelect`. A list that opts in but supplies no `listViewDidActivate` still
  // commits its selection (the no-op fallback).
  const actCursorRow = React.useCallback((): void => {
    const i = cursorIndexRef.current;
    if (!isCursorableRow(i)) return;
    setSelectedIndex(i);
    delegateRef.current?.listViewDidActivate?.(i);
    scrollIndexIntoView(i, "nearest");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `setSelectedIndex` is a state setter and the refs are the entry's own `useRef`s, passed in; this array is the entry's, unchanged
  }, [isCursorableRow, scrollIndexIntoView]);
  /**
   * Descend into row `index` and land on its `ordinal`-th accessory, clamped
   * to what that row actually holds. The ordinal is what lets the vertical
   * arrows carry the keyboard DOWN a column of accessories — row 3's close
   * box from row 2's — instead of ejecting it back to the container on every
   * step. A row with no focusable accessory is not descendable and this is a
   * no-op.
   */
  const descendRowAt = React.useCallback(
    (index: number, ordinal: number): void => {
      if (manager === null) return;
      const ids = rowFocusableIds(index);
      if (ids.length === 0) return;
      const pick = ids[Math.min(Math.max(ordinal, 0), ids.length - 1)];
      // Record the descend by the row's STABLE data-source id (not its
      // index), so the reconciliation below can tell "this row was
      // deleted" apart from "this row scrolled out of the render
      // window" — only deletion may ascend the scope out from under
      // the user.
      descendedRowRef.current = {
        id: dataSourceRef.current.idForIndex(index),
        scopeId: rowScopeId(index),
        index,
      };
      manager.pushFocusMode(rowScopeId(index), { trapped: false });
      manager.place(null, { kind: "focusable", id: pick }, {
        modality: "keyboard",
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
    [manager, rowFocusableIds, rowScopeId],
  );
  const descendCursorRow = React.useCallback((): void => {
    const i = cursorIndexRef.current;
    if (rowFirstFocusableId(i) === null) {
      selectCursorRow();
      return;
    }
    descendRowAt(i, 0);
  }, [rowFirstFocusableId, selectCursorRow, descendRowAt]);

  // Populate the imperative `descendIntoRow` entry now that the cursor /
  // descend callbacks exist. Refreshed every render (like `cursorNavRef`
  // below) so the handle always runs the current closures. A row with no
  // inner focusable is a pure no-op — nothing to descend into.
  descendIntoRowRef.current = (index: number): void => {
    if (rowFirstFocusableId(index) === null) return;
    // Descending into a row to edit it MAKES it the selection: in
    // `selectionRequired` mode the owned selected row moves to the edited
    // row, so a create-and-open path (the header +, Space, ⌘Return chain)
    // can't leave the previous selection painting its fill while a
    // different row is open — exactly one row ever wears the picker green.
    if (selectionRequiredRef.current) setSelectedIndex(index);
    moveCursorTo(index, true);
    descendCursorRow();
  };
  moveCursorToRef.current = (index: number, reveal: boolean, select: boolean): void => {
    if (!focusEngineActiveRef.current) return;
    const landing = cursorableNear(index, -1);
    if (landing < 0) return;
    moveCursorTo(landing, reveal);
    // The owned index a click would have moved, and only where a click
    // moves it.
    if (select) setSelectedIndex(landing);
  };
  attachedCursorMoveRef.current = attachedCursorMove;
  attachedCursorIndexReadRef.current = (): number =>
    attachedCursorIndexRef.current;
  attachedCursorReleaseRef.current = attachedCursorRelease;

  // ---- Descended-row deletion landing ----
  //
  // While the key view is descended into a row scope, the row's own
  // action can delete the row (the picker's trash → confirm flow).
  // That unmounts the descended focusable and would strand the
  // keyboard on a dead scope. The reconciliation here ascends the
  // scope and lands the cursor on the nearest surviving cursorable
  // row (committing it in single-select, where selection follows the
  // cursor).
  //
  // It runs on BOTH triggers — every commit (data-source ticks
  // re-render the list) and engine mode-stack changes — and acts only
  // when the recorded row scope is the TOP mode. With a surface (the
  // confirm popover) still above the row scope it defers; the
  // mode-stack subscription re-runs it after that surface pops, so
  // the landing is the final focus writer in every pop ordering.
  const reconcileDescendedRow = React.useCallback((): void => {
    const rec = descendedRowRef.current;
    if (rec === null || manager === null) return;
    if (manager.currentFocusMode() !== rec.scopeId) {
      // Not ours on top. Fully popped (a normal Escape/Left ascend)
      // → the descend is over, drop the record. Still pushed but
      // buried (popover above) → keep it and wait for the next
      // mode-stack change.
      if (!manager.isFocusModePushed(rec.scopeId)) {
        descendedRowRef.current = null;
      }
      return;
    }
    const ds = dataSourceRef.current;
    const total = ds.numberOfItems();
    let alive = false;
    for (let i = 0; i < total; i += 1) {
      if (ds.idForIndex(i) === rec.id) {
        alive = true;
        break;
      }
    }
    if (alive) return;
    // The descended row was deleted: ascend back to the container
    // (restores key view + ring) and land the cursor on the nearest
    // surviving cursorable row. An emptied list keeps the container
    // key view with no cursor.
    descendedRowRef.current = null;
    manager.ascend();
    const landing = total > 0 ? cursorableNear(rec.index, -1) : -1;
    if (landing >= 0) {
      moveCursorTo(landing, true);
      if (commitOnMoveRef.current) selectCursorRow();
    } else {
      cursorIndexRef.current = -1;
      clearCursorVisual();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [
    manager,
    cursorableNear,
    moveCursorTo,
    selectCursorRow,
    clearCursorVisual,
  ]);
  // ---- The descend record is DERIVED from the mode stack ----
  //
  // A descend is held in two places: the engine's focus-mode stack, and
  // `descendedRowRef` — which row, by stable id, and at what index. Every
  // arrow the row scope owns reads the REF (`rowFocusableIds(rec.index)`,
  // `stepCursorableRow(rec.index, …)`), so the two disagreeing is not a
  // cosmetic drift: with the mode pushed and the ref null, ArrowLeft reads an
  // empty accessory list, computes `next < 0`, and ASCENDS out of the row,
  // while Right and the vertical pair find nothing to step from and die
  // quietly. The keyboard looks right and answers wrong.
  //
  // They come apart because `reconcileDescendedRow` decides the descend is
  // over by asking `currentFocusMode()` / `isFocusModePushed()`, and both
  // delegate to the manager's ACTIVE context. Assigning a slot hands
  // activation to the slotted card, so for as long as the rail is in the
  // background those two answer about a different card's stack entirely —
  // base mode, nothing pushed — and the record is dropped as though the user
  // had escaped out of the row. The rail's own stack still holds the scope,
  // which is exactly the state ⌘L comes back to.
  //
  // So the ref is treated as derived rather than authoritative: whenever our
  // row scope is the current mode and the record does not match it, the
  // record is rebuilt from the mode. That makes the split self-healing
  // whatever caused it — a context switch, a reload, a bag restore — instead
  // of enumerating the ways it can happen.
  //
  // The second branch is for the other direction, where the mode is gone but
  // the keyboard is sitting on one of our row's accessories. That one has to
  // replay the descend properly rather than just push a mode, because a
  // pushed mode records `restoreKeyView` — the key view AT THE MOMENT of the
  // push — and both `ascend()` and `dispatchKeyToKeyView`'s descended-scope
  // fallback (the only reason an arrow reaches this list while an accessory
  // holds the key view; it runs `top.restoreKeyView !== keyViewId` first)
  // read it. Pushing while the accessory already holds the key view points
  // both records at the accessory and the fallback stops delegating.
  const syncDescendRecordToMode = React.useCallback((): void => {
    if (manager === null) return;
    const prefix = `${focusableId}-row-`;
    const mode = manager.currentFocusMode();

    if (mode.startsWith(prefix)) {
      if (descendedRowRef.current?.scopeId === mode) return;
      const index = Number(mode.slice(prefix.length));
      if (!Number.isInteger(index)) return;
      descendedRowRef.current = {
        id: dataSourceRef.current.idForIndex(index),
        scopeId: mode,
        index,
      };
      // The cursor bar is the row's half of saying where the keyboard is, and
      // it is cleared by the same context switch. No reveal: this is
      // bookkeeping about where the keyboard already is, and a scroll is a
      // change nobody asked for.
      moveCursorTo(index, false);
      return;
    }

    if (descendedRowRef.current !== null) return;
    // Only adopt a key view that is in OUR scope. A surface rendered inside a
    // row can push its own mode and seed its own key view — a card-modal
    // inline dialog (the PermissionDialog seeding Allow). That keyboard
    // belongs to the surface, and adopting it would push a row scope OVER the
    // surface's trap, taking the top of the mode stack away from it: its
    // declared arrow plane and its Tab walk both key off the top mode, so
    // both would go dead. The list being a member of the current mode is what
    // "the keyboard is in our scope" means — true at base and true for a list
    // inside a sheet (it registered into that trap), false when a nested
    // surface owns the mode.
    if (!manager.currentModeMember(focusableId)) return;
    const keyView = manager.keyView();
    if (keyView === null) return;
    const scrollEl = scrollContainerRef.current;
    if (scrollEl === null) return;
    const el = scrollEl.querySelector<HTMLElement>(
      `[data-tug-focusable="${CSS.escape(keyView)}"]`,
    );
    if (el === null) return;
    const cell = el.closest<HTMLElement>(".tug-list-view-cell");
    const attr = cell?.getAttribute("data-tug-list-cell-index");
    if (attr === null || attr === undefined) return;
    const index = Number(attr);
    if (!Number.isInteger(index)) return;
    // The row has to be OURS. A list rendered inside another list's row
    // answers the DOM query above with its own cell and its own index.
    // `rowFocusableIds` reads this list's own cell map, so agreeing with it
    // is the ownership check.
    const ordinal = rowFocusableIds(index).indexOf(keyView);
    if (ordinal < 0) return;
    moveCursorTo(index, false);
    manager.place(null, { kind: "focusable", id: focusableId }, {
      modality: "keyboard",
    });
    descendRowAt(index, ordinal);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [manager, focusableId, rowFocusableIds, moveCursorTo, descendRowAt]);

  React.useLayoutEffect(() => {
    if (manager === null || !focusEngineActive) return;
    return manager.subscribe(() => {
      reconcileDescendedRow();
      syncDescendRecordToMode();
    });
  }, [
    manager,
    focusEngineActive,
    reconcileDescendedRow,
    syncDescendRecordToMode,
  ]);
  React.useLayoutEffect(() => {
    // Per-commit pass: a data-source tick that removed the descended
    // row re-renders the list, and this catches it. Near-zero cost
    // when nothing is descended.
    reconcileDescendedRow();
    // ...and re-derive the record from the mode in the same pass. A
    // reactivation arrives with the card's own commit, which is often before
    // any engine notification this list is subscribed to.
    syncDescendRecordToMode();
  });

  // The thin declaration the engine's act dispatch reads at Space/Enter/Escape
  // — `currentItemDescendable` is evaluated live against the cursor row.
  // `commitOnEnter: "act"` only applies to a non-single-select, authored list
  // (the multi-select item-group shape); a single-select list owns Enter as
  // passthrough (Right descends), so the opt-in is suppressed there.
  const enterActs = commitOnEnter === "act" && !singleSelect;
  // Keys the consumer reserves for its own handling (captures). While
  // the container holds the key view, the engine's act-dispatch yields these
  // to the DOM (they bubble to the consumer's own keydown) instead of
  // resolving them to select/act. The Jots list reserves Space so it can
  // mean "new jot below the cursor" (a Things-style gesture) rather than
  // the default item-container select.
  const captureKeySet = React.useMemo(
    () => (captureKeys !== undefined ? new Set(captureKeys) : null),
    [captureKeys],
  );
  // Live ref for the movement-key delegate defined below ([L07]): the
  // behavior thunk must be stable while the delegate always runs current
  // closures. Assigned every render where `handleListKey` is defined.
  const handleListKeyRef = React.useRef<(e: KeyboardEvent) => boolean>(
    () => false,
  );
  // Consumer key delegate ([L07] live ref): tried after the list's own
  // movement keys decline. See `delegate.listViewDidDeclineKey`.
  const onKeyViewKeyRef = React.useRef<
    ((e: KeyboardEvent) => boolean) | undefined
  >(undefined);
  onKeyViewKeyRef.current = delegate?.listViewDidDeclineKey;
  // Type-select delegate ([L07] live ref), tried after both of the above.
  const shadowKeyIntoFilterRef = React.useRef(shadowKeyIntoFilter);
  shadowKeyIntoFilterRef.current = shadowKeyIntoFilter;
  const behavior = React.useCallback(
    (): KeyViewBehavior => ({
      container: "item",
      commit:
        singleSelect || (selectionRequired && selectionFollowsCursor)
          ? "live"
          : "deferred",
      // Escape and Space are claimed only while the attached filter holds a
      // query (type-select) — otherwise the act dispatch resolves them
      // first and this delegate never sees them.
      //
      // **Escape**: the ladder above it (dismiss the sheet, fold the section)
      // must stay reachable the moment there is nothing left to clear, which
      // is the same courtesy the field extends when the caret is inside it.
      // **Space**: mid-query it is a character, so a multi-word title types
      // straight through; with no query it keeps its commit meaning, which is
      // why a query can never OPEN with one. A list that reserves Space for a
      // verb of its own (`captureKeys`, Jots' *new jot*) still wins — its
      // `delegate.listViewDidDeclineKey` runs ahead of the shadow.
      //
      // An empty or absent filter claims neither, so a list without one
      // behaves exactly as it always did.
      //
      // **Escape, again**: a standing multi-selection claims it too, on the
      // same terms. The ladder's rungs are all reasons to spend Escape on
      // something the user cannot see going away — leaving the keyboard mode,
      // popping a cycle — and every one of them sits ABOVE the chain's
      // `CANCEL_DIALOG` dispatch, which is the only rung a consumer can reach.
      // So a selection made with the keyboard was cleared by Escape and one
      // made with the mouse was not, for no reason the user could name. The
      // capture is the fix: while there is a set, Escape is the list's.
      captures: (k: FocusKey) =>
        (captureKeySet?.has(k.key) ?? false) ||
        (k.key === "Escape" && multiSelectSetStands()) ||
        ((k.key === "Escape" || k.key === " " || k.key === "Spacebar") &&
          (attachedFilterRef.current?.field()?.hasQuery() ?? false)),
      // A single-select list keeps select-on-arrow (the cursor IS the selection —
      // a 7.5 picker idiom, intentionally excluded from the Enter reversion):
      // `commit: "live"` moves the selection with the cursor, and a single-select
      // list never descends on ENTER (Right is its descend gesture, handled in
      // the movement-key listener), so Enter resolves to passthrough and reaches
      // the surface default. A multi/descendable list moves a cursor only; Enter
      // descends a navigable row, else (when `commitOnEnter: "act"`) acts on the
      // cursor row via `onAct`, else bubbles to the scope default.
      // `commitOnEnter: "act"` is the author saying what Enter means on THIS
      // list, so it outranks the descend default: the Jotss list opens
      // the jot on Enter, and adding a focusable accessory to its rows
      // must not quietly turn Enter into "descend onto the copy button".
      // Right still descends (the movement-key listener and the cursor
      // handle's `tryDescendRight` read the row's focusables directly), so the
      // accessory stays reachable.
      currentItemDescendable:
        !singleSelect &&
        !enterActs &&
        rowFirstFocusableId(cursorIndexRef.current) !== null,
      commitOnEnter: enterActs ? "act" : undefined,
      onSelect: spaceCursorRow,
      onAct: enterActs ? actCursorRow : selectCursorRow,
      onDescend: descendCursorRow,
      // Chained last on purpose: the list's movement keys, then the
      // consumer's verbs, then type-select. Only a key nothing else wanted
      // reaches the filter.
      onKey: (e: KeyboardEvent) =>
        handleListKeyRef.current(e) ||
        (onKeyViewKeyRef.current?.(e) ?? false) ||
        shadowKeyIntoFilterRef.current(e),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `multiSelectSetStands` reads only `multiSelectRef`, so its identity does not matter; this array is the entry's, unchanged
    [
      singleSelect,
      selectionRequired,
      selectionFollowsCursor,
      enterActs,
      captureKeySet,
      rowFirstFocusableId,
      selectCursorRow,
      spaceCursorRow,
      actCursorRow,
      descendCursorRow,
    ],
  );

  // Register the scroll container as the single item-container stop. The
  // returned ref is stamped onto the container by `setScrollContainerRef`
  // (above) via `engineFocusableRef`. `register: false` for un-authored /
  // subordinate lists leaves the container a plain native stop.
  const { focusableRef: engineFocusable } = useFocusable({
    id: focusableId,
    group: focusGroup ?? "",
    order: focusOrder,
    policy: focusPolicy,
    register: focusEngineActive,
    behavior,
  });
  engineFocusableRef.current = engineFocusable;

  // Spatial-cursor handle ([Q12]). When this list is authored into a
  // `focusGroup`, the spatial navigator drives in-group arrows through this
  // handle — roving the movement cursor over the rows — instead of moving the
  // ring off to an adjacent grid node. Without it, a list that is also a node in
  // a declared spatial order would lose its arrows to ring movement (the bug the
  // radio group avoids via `use-item-group-keyboard`). The navigator reads
  // `length` / `cursorIndex` to detect the group's edges (where Up/Down then
  // cross a seam) and calls `moveCursor` for an interior step. Both indices are
  // expressed over the *cursorable* rows so a header/footer between cells doesn't
  // skew the edge math. The handle reads its callbacks through a live ref so it
  // can register once yet always run the current closures ([L07]).
  const cursorNavRef = React.useRef({
    isCursorableRow,
    firstCursorableRow,
    lastCursorableRow,
    stepCursorableRow,
    moveCursorTo,
    selectCursorRow,
    rowFirstFocusableId,
    descendCursorRow,
  });
  cursorNavRef.current = {
    isCursorableRow,
    firstCursorableRow,
    lastCursorableRow,
    stepCursorableRow,
    moveCursorTo,
    selectCursorRow,
    rowFirstFocusableId,
    descendCursorRow,
  };
  // The spatial navigator's view of this list ([Q12]): the ring rests on
  // the list as ONE node while an in-group arrow roves the movement cursor over
  // the rows, and only an arrow off the cursor's edge crosses onward — to a
  // declared seam where the author drew one, else to the liveliness net, which
  // carries the ring into whatever the walk order puts after this list.
  // That is why the handle is unconditional: the edges are what make the list
  // traversable at all, and every engine-authored list wants them.
  //
  // Vertical axis only. A list is one column, which the resolver would
  // otherwise read as a 1-D run where ANY arrow steps the cursor — making
  // ArrowLeft mean "cursor up" on every full-width list in the app. Horizontal
  // arrows instead fall through to seam / ring / net. (ArrowRight still descends
  // into a row's accessories first: `tryDescendRight` is consulted ahead of any
  // movement.)
  const cursorHandleRef = React.useRef<SpatialCursorHandle | null>(null);
  if (cursorHandleRef.current === null) {
    cursorHandleRef.current = {
      axis: "vertical",
      length: () => {
        const total = dataSourceRef.current.numberOfItems();
        const { isCursorableRow: cursorable } = cursorNavRef.current;
        let n = 0;
        for (let i = 0; i < total; i += 1) if (cursorable(i)) n += 1;
        return n;
      },
      cursorIndex: () => {
        const cur = cursorIndexRef.current;
        if (cur < 0) return -1;
        const total = dataSourceRef.current.numberOfItems();
        const { isCursorableRow: cursorable } = cursorNavRef.current;
        let pos = -1;
        for (let i = 0; i <= cur && i < total; i += 1) if (cursorable(i)) pos += 1;
        return pos;
      },
      moveCursor: (delta) => {
        const nav = cursorNavRef.current;
        const cur = cursorIndexRef.current;
        // A list is one column, so it declares no `columns` and the resolver
        // only ever hands it a single step — the sign is all there is to read.
        const dir: 1 | -1 = delta > 0 ? 1 : -1;
        const next =
          cur < 0
            ? dir > 0
              ? nav.firstCursorableRow()
              : nav.lastCursorableRow()
            : nav.stepCursorableRow(cur, dir);
        if (next >= 0 && next !== cur) {
          nav.moveCursorTo(next, true);
          // Selection follows the cursor (the picker shape).
          if (commitOnMoveRef.current) nav.selectCursorRow();
        }
      },
      tryDescendRight: () => {
        const nav = cursorNavRef.current;
        if (nav.rowFirstFocusableId(cursorIndexRef.current) !== null) {
          nav.descendCursorRow();
          return true;
        }
        return false;
      },
    };
  }
  React.useLayoutEffect(() => {
    if (manager === null || !focusEngineActive) return;
    const ctx = manager.contextFor(cardId);
    ctx.registerCursorHandle(focusableId, cursorHandleRef.current!);
    return () => ctx.unregisterCursorHandle(focusableId);
  }, [manager, cardId, focusableId, focusEngineActive]);

  // Land / clear the cursor as the container gains or loses the keyboard key
  // view. On gain, seed the cursor on the selected row (else the first
  // cursorable row) only when unlanded — so a descend → ascend round-trip
  // preserves the cursor position. On loss, drop the visual but keep the index.
  const wasKbdRef = React.useRef(false);
  React.useLayoutEffect(() => {
    if (manager === null || !focusEngineActive) return;
    const onChange = (): void => {
      const el = scrollContainerRef.current;
      if (el === null) return;
      // "In the list" rather than "holds the key view", so a descend into a
      // row is not a loss: the cursor keeps its place AND its bar, and the
      // ascend back out is not a re-entry that re-seeds it.
      const kbd = keyboardIsInList(el);
      if (kbd && !wasKbdRef.current) {
        if (cursorIndexRef.current < 0) {
          // Seed the cursor on the active row. The surface-supplied active row
          // (`initialSelectedIndex`) wins when given — for ANY list, not just
          // single-select — so a consumer whose selection lives outside the list
          // (the question wizard, whose options carry consumer-owned selection)
          // can land the cursor on the chosen row; the list then falls back to
          // its own selection, then the first cursorable row. The seed is
          // cursor-only by default — selection follows explicit arrow movement,
          // so merely cycling the key view onto a list never commits a row (a
          // recents list must not clobber a typed path on focus). A surface whose
          // list IS the opening default (`seedSelection`, single-select only)
          // commits the seeded row so it opens with exactly one selected row (a
          // pick-first picker that enables its default action on open).
          const preferred = isCursorableRow(initialSelectedIndexRef.current ?? -1)
            ? (initialSelectedIndexRef.current as number)
            : (selectedIndexRef.current ?? -1);
          const seed = isCursorableRow(preferred) ? preferred : firstCursorableRow();
          if (seed >= 0) {
            moveCursorTo(seed, true);
            if (singleSelectRef.current && seedSelectionRef.current) {
              selectCursorRow();
            }
          }
        } else {
          projectCursor();
        }
      } else if (!kbd && wasKbdRef.current) {
        clearCursorVisual();
      }
      wasKbdRef.current = kbd;
    };
    const unsubscribe = manager.subscribe(onChange);
    onChange();
    return unsubscribe;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the refs are the entry's own `useRef`s, passed in, so the rule cannot see they are stable; this array is the entry's, unchanged
  }, [
    manager,
    focusEngineActive,
    isCursorableRow,
    firstCursorableRow,
    moveCursorTo,
    projectCursor,
    clearCursorVisual,
    selectCursorRow,
  ]);

  // Re-project the cursor every commit while the container holds the key view,
  // so a row that mounts as the cursor scrolls into view picks up
  // `data-key-cursor` on the next paint — and clear any stale bar when it
  // does not (the projection is keyboard-gated; a bar left behind by a state
  // the clear paths missed self-heals on the next commit).
  React.useLayoutEffect(() => {
    if (!focusEngineActive) return;
    const el = scrollContainerRef.current;
    if (el === null) return;
    // A data-source mutation can shift rows under the cursor so its index now
    // points at a header / footer / disabled row (e.g. opening a recent file
    // removes it, sliding the "Recent" divider under the caret). Snap the
    // cursor back onto the nearest cursorable cell before projecting, so the
    // bar never lands on an inert divider.
    const cur = cursorIndexRef.current;
    if (cur >= 0 && !isCursorableRow(cur)) {
      cursorIndexRef.current = cursorableNear(cur, -1);
    }
    if (keyboardIsInList(el) && cursorIndexRef.current >= 0) {
      projectCursor();
    } else {
      clearCursorVisual();
    }
    // The attached-list cursor rides the same per-commit re-projection, so a
    // row that windows in (or shifts index as the filter narrows) keeps its
    // highlight. Its own gate is only "is there one" — the keyboard is in the
    // field, never in this list.
    if (attachedCursorIndexRef.current >= 0) projectAttachedCursor();
  });

  // Movement keys — delivered through the engine's key-view delegation
  // channel (behavior `onKey`, Spec S04) instead of an element
  // keydown listener: in engine-routed mode keydown never enters this
  // subtree, so element delivery is structurally dead. The engine invokes
  // `onKey` when this list is the key view — and, via the descended-scope
  // fallback, when the key view is an in-row focusable of one of THIS
  // list's row scopes (the ArrowLeft-ascend case). Arrows / Home / End
  // move one row; Page moves a viewport of rows and snaps to the nearest
  // cursorable row. Space / Enter / Escape are NOT handled here — the
  // engine's act dispatch owns them. Read through a live ref so the
  // behavior thunk stays stable while always running current closures
  // ([L07], same pattern as the cursor handle).
  const handleListKey = (e: KeyboardEvent): boolean => {
    // ⌘ + a movement key is a SELECTION gesture on a multi-select list —
    // walk the cursor without disturbing the set, the discontiguous half of
    // the model whose other half is Space. Everywhere else ⌘ still means a
    // chord and the list keeps its hands off it. (⌃ always does.)
    const metaSelects =
      e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      multiSelectRef.current !== undefined &&
      (e.key === "ArrowUp" ||
        e.key === "ArrowDown" ||
        e.key === "Home" ||
        e.key === "End");
    if ((e.metaKey && !metaSelects) || e.ctrlKey) return false;
    // Escape drops the selection before anything above it on the ladder gets
    // a turn. A standing selection is the nearest thing a list has to an open
    // modal state, and the answer to "how do I take it back" must not depend
    // on how it was made — the `captures` predicate claims Escape for exactly
    // as long as there is a set to clear, so the rungs beyond it (leave the
    // keyboard mode, fold the section, dismiss the sheet) are reached the
    // moment there is not. An attached filter's query is more local still and
    // keeps its own first Escape.
    if (e.key === "Escape") {
      const ms = multiSelectRef.current;
      if (ms === undefined || !multiSelectSetStands()) return false;
      if (attachedFilterRef.current?.field()?.hasQuery() === true) {
        return false;
      }
      return ms.onClear();
    }
    const scrollEl = scrollContainerRef.current;
    if (scrollEl === null) return false;
    if (e.key.startsWith("Arrow")) {
      tugDevLogStore.debug("list-view", "onKey reached the list", {
        list: focusableId,
        key: e.key,
        mode: manager?.currentFocusMode() ?? null,
        keyView: manager?.keyView() ?? null,
        containerIsKeyView: scrollEl.hasAttribute("data-key-view-kbd"),
        descendedIndex: descendedRowRef.current?.index ?? null,
      });
    }
    // While descended into one of THIS list's row scopes (the container is no
    // longer the key view; the key view is an in-row focusable), the
    // horizontal arrows walk the row itself: Right steps to the next
    // accessory, Left to the previous, and Left off the first ASCENDS — the
    // symmetric exit to Right's descend. A row is a run of buttons laid out
    // left to right, so the arrow that entered it is the arrow that walks it;
    // Tab walks the same run (the row scope is the walk's bound), and either
    // plane reaches every accessory. The spatial navigator provably yields
    // these arrows in a row scope (no declared order, no cursor handle), so
    // this delegate is their owner. Gated on the TOP mode being one of our row
    // scopes: with a popover or other surface above it, the arrows belong to
    // that surface, not the list.
    const inRowScope =
      manager !== null &&
      !scrollEl.hasAttribute("data-key-view-kbd") &&
      manager.currentFocusMode().startsWith(`${focusableId}-row-`);
    if (
      inRowScope &&
      manager !== null &&
      !e.altKey &&
      !e.shiftKey &&
      (e.key === "ArrowLeft" || e.key === "ArrowRight")
    ) {
      const ids = rowFocusableIds(descendedRowRef.current?.index ?? -1);
      const at = ids.indexOf(manager.keyView() ?? "");
      const next = at + (e.key === "ArrowRight" ? 1 : -1);
      if (next < 0) {
        manager.ascend();
      } else if (at >= 0 && next < ids.length) {
        manager.place(null, { kind: "focusable", id: ids[next] }, {
          modality: "keyboard",
        });
      }
      // Off the last accessory the key view stays where it is: there is
      // nothing further right in the row, and the list's own cursor is not
      // what Right means from inside a row.
      return true;
    }
    // The vertical arrows while descended: step to the SAME accessory in the
    // adjacent row. A row is a position in a list, not a room the keyboard
    // gets shut into — running down a column of close boxes is the gesture a
    // user reaches for, and dead-ending an arrow here is what makes the app
    // beep at someone who did nothing wrong. The key is swallowed either way:
    // at the list's edge nothing moves, quietly. Rows are ragged (one may
    // hold two accessories where its neighbour holds one), so the ordinal
    // clamps rather than refusing the move.
    if (
      inRowScope &&
      manager !== null &&
      !e.altKey &&
      !e.shiftKey &&
      (e.key === "ArrowDown" || e.key === "ArrowUp")
    ) {
      const from = descendedRowRef.current?.index ?? -1;
      const ordinal = rowFocusableIds(from).indexOf(manager.keyView() ?? "");
      const next =
        from < 0 ? -1 : stepCursorableRow(from, e.key === "ArrowDown" ? 1 : -1);
      if (next >= 0 && next !== from) {
        // Ascend first so the outgoing row's scope is popped, then move the
        // cursor (which reveals the landing row) and descend afresh. A row
        // that turns out to hold no accessory — or one still outside the
        // render window — leaves the keyboard on the container with the
        // cursor moved, which is the graceful half-step, never a dead end.
        manager.ascend();
        descendedRowRef.current = null;
        moveCursorTo(next, true);
        if (commitOnMoveRef.current) selectCursorRow();
        descendRowAt(next, Math.max(ordinal, 0));
      }
      return true;
    }
    // Home / End / Page from inside a row are LIST gestures — jump to the
    // top, the bottom, a screenful on — so they ascend out of the row and
    // then mean what they mean on the list. Refusing them because the
    // keyboard happens to be on an accessory is the row-as-jail behavior
    // again.
    const listJumpFromRow =
      inRowScope &&
      manager !== null &&
      (e.key === "Home" ||
        e.key === "End" ||
        e.key === "PageUp" ||
        e.key === "PageDown");
    if (listJumpFromRow && manager !== null) {
      manager.ascend();
      descendedRowRef.current = null;
    }
    // Move the cursor only while the container itself holds the keyboard key
    // view. After Enter descends onto an inner focusable the container is no
    // longer the key view — arrows then belong to the descended component,
    // not the list cursor. (The ascend just above has handed it back, which
    // the projection may not have written yet.)
    if (!listJumpFromRow && !scrollEl.hasAttribute("data-key-view-kbd")) {
      return false;
    }
    const total = dataSourceRef.current.numberOfItems();
    if (total === 0) return false;
    const cur = cursorIndexRef.current;
    // Tree-style descend (the disclosure model): Right enters a row whose
    // content has navigable focusables, mirroring Enter — in BOTH selection
    // models. A single-select row stays a pick on Enter (never descends —
    // Return falls through to the surface default); Right is its one way
    // in to a focusable accessory. Ascend is Escape or Left. Other rows
    // ignore Right (no horizontal movement in a vertical list).
    if (e.key === "ArrowRight" && rowFirstFocusableId(cur) !== null) {
      descendCursorRow();
      return true;
    }
    const pageStep = (): number =>
      Math.max(
        1,
        Math.floor(
          (scrollEl.clientHeight || 0) /
            Math.max(1, heightForIndex(Math.max(0, cur))),
        ) - 1,
      );
    // Container-cursor arrows now reach the list through its spatial cursor
    // handle instead, which the navigator consumes before this delegate ever
    // runs — and whose edges hand on to the liveliness net rather than
    // clamping here. The arrow cases below stay as the delegate's backstop for
    // any path that bypasses the spatial plane; Home / End / Page have no
    // spatial counterpart and are only ever served here.
    // A modifier-arrow with NOTHING selected picks up the row it starts on
    // before it goes anywhere. Without this the origin row is the one row a
    // ⇧-walk can never reach: extension names where the cursor LANDS, so a
    // ⇧↓ from an empty selection would select the row below and silently
    // leave behind the row the user was looking at when they pressed it.
    //
    // Gated on the MOVEMENT key, not on the modifier being down: a bare ⇧
    // keydown is `shiftKey: true` and would otherwise select the cursor row
    // just for resting a finger on the key, with no gesture behind it.
    const seedsMovement =
      e.key === "ArrowUp" ||
      e.key === "ArrowDown" ||
      e.key === "Home" ||
      e.key === "End";
    const seedsSelection =
      seedsMovement &&
      (e.shiftKey || metaSelects) &&
      multiSelectRef.current !== undefined &&
      multiSelectRef.current.selectedIds.size === 0 &&
      isCursorableRow(cur);
    if (seedsSelection) {
      commitMultiSelect(cur, "pick");
      // ⇧ spends the whole press on the seed and the cursor stays put: a
      // press that seeded AND moved would select two rows at once, which is
      // never what the first ⇧↓ of a walk means. ⌘ does move — it extends
      // nothing, so the seeded row is still the only one selected when it
      // lands somewhere else.
      if (e.shiftKey) return true;
    }

    let next = -1;
    switch (e.key) {
      case "ArrowDown":
        next = cur < 0 ? firstCursorableRow() : stepCursorableRow(cur, 1);
        break;
      case "ArrowUp":
        next = cur < 0 ? lastCursorableRow() : stepCursorableRow(cur, -1);
        break;
      case "Home":
        next = firstCursorableRow();
        break;
      case "End":
        next = lastCursorableRow();
        break;
      case "PageDown":
        next = cursorableNear((cur < 0 ? firstCursorableRow() : cur) + pageStep(), 1);
        break;
      case "PageUp":
        next = cursorableNear((cur < 0 ? lastCursorableRow() : cur) - pageStep(), -1);
        break;
      default:
        return false;
    }
    if (next >= 0 && next !== cur) {
      moveCursorTo(next, true);
      // Selection follows the cursor — commit the landed row so there is no
      // separate Space step (the picker shape).
      if (commitOnMoveRef.current) selectCursorRow();
    } else if (next >= 0) scrollIndexIntoView(next, "nearest");
    // ⇧ + a movement key EXTENDS the multi-selection to the row the cursor
    // landed on. `focus-language.md`: a bare arrow never selects; a
    // modifier-extended arrow is a selection gesture.
    //
    // This rides the backstop and only the backstop. Bare arrows are taken by
    // the spatial cursor handle before the delegate ever runs, but both the
    // navigator and the liveliness net bail on `shiftKey`, so a ⇧-arrow
    // arrives here and nowhere else. Home / End have no spatial counterpart
    // and are always served here. Page keys move the cursor without
    // extending: a screenful is a scroll gesture, not a range the user
    // picked out.
    //
    // ⌘ deliberately does NOT extend. It walks the cursor over a selection it
    // leaves standing, so the user can step past rows they do not want and
    // pick up the ones they do with Space — which is the gesture ⇧ cannot
    // make, and the reason both modifiers are here.
    if (
      e.shiftKey &&
      next >= 0 &&
      multiSelectRef.current !== undefined &&
      e.key !== "PageUp" &&
      e.key !== "PageDown"
    ) {
      commitMultiSelect(next, "extend");
    }
    return true;
  };
  handleListKeyRef.current = handleListKey;

  return { cardId, focusEngineActiveRef, focusableId, manager, moveCursorTo };
}
