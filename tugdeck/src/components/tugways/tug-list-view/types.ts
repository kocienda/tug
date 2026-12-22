/**
 * The list view's public types: the data source, the delegate, the cell
 * renderer contract, the imperative handle and the prop value types.
 */

import type React from "react";
import type { TugPresentation, TugSizing } from "../tug-vocabulary";
import type { TugListViewHeadingBand, TugListViewStripeParity } from "./list-view-striping";

// ---------------------------------------------------------------------------
// Row roles — structural classification of an item in the list
// ---------------------------------------------------------------------------

/**
 * Structural role of a row.
 *
 * - `"cell"` (default) — an interactive list item. Focusable
 *   (`tabIndex={0}`); click and Space/Enter dispatch
 *   `delegate.listViewDidSelect(index)`.
 * - `"header"` / `"footer"` — an inert section divider. The cell
 *   wrapper renders `data-list-cell-role="header"` (or `"footer"`),
 *   `tabIndex={-1}`, and ignores wrapper-level click / Space / Enter
 *   for the purposes of `delegate.listViewDidSelect`. Cell renderers may still
 *   attach their own `onClick` handlers if a header/footer needs to
 *   trigger an action — the primitive's gating is wrapper-level only.
 *
 * Headers and footers participate in windowing, ResizeObserver
 * measurement, and visibility lifecycle (`listViewWillDisplay` /
 * `listViewDidEndDisplaying`) identically to ordinary cells. The role only
 * affects focusability and the `listViewDidSelect` dispatch contract.
 */
export type TugListViewCellRole = "cell" | "header" | "footer";

// ---------------------------------------------------------------------------
// Data source — what consumers implement
// ---------------------------------------------------------------------------

/**
 * The contract a `TugListView` consumer fulfills to enumerate items and
 * notify the list view of changes. Modeled on `UITableViewDataSource`
 * with two adaptations for the web: index-keyed rather than
 * `IndexPath`-keyed (single-section v1, [D02]), and a `getVersion`
 * shape for `useSyncExternalStore` consumption ([L02]).
 *
 * @see [TugListViewDelegate] for optional behavioral hooks.
 */
export interface TugListViewDataSource {
  /**
   * Total item count. The list view re-windows whenever this value
   * changes (a tick from `subscribe` is the trigger).
   */
  numberOfItems(): number;

  /**
   * Stable identity for the item at `index`. Used as the React key for
   * the cell wrapper.
   *
   * **Contract — item-stable, not slot-stable.** When the data source
   * mutates (insert, remove, reorder), the same logical item retains
   * the same id at its new index. React's reconciler uses this to match
   * cells across data-source updates so a cell at position 5 that
   * becomes position 7 (because two items were inserted before it)
   * keeps its component instance and its DOM. Returning slot-positional
   * ids (`"row-0"`, `"row-1"`) defeats reconciliation and is incorrect.
   */
  idForIndex(index: number): string;

  /**
   * Optional. A row id that survives a relaunch, for persisting measured
   * heights under `<componentStatePreservationKey>-heights`; `null` for a row whose height is not
   * to be persisted. Distinct from {@link idForIndex}, which need only be
   * stable for the life of one mount: a React key minted afresh on each
   * replay is a correct key and a useless persistence id.
   */
  persistentIdForIndex?(index: number): string | null;

  /**
   * Cell-renderer kind for the item at `index`. Drives renderer
   * dispatch via `cellRenderers[kind]` (and, in a future
   * imperative-pool implementation, reuse-pool routing).
   *
   * **Kind changes are a remount in disguise** ([L26]). When
   * `kindForIndex` returns a different value across renders for the
   * same `id`, the list view picks a different lambda from the
   * `cellRenderers` map. Even if both lambdas wrap the same inner
   * component, React sees two distinct component types for the same
   * React key and unmounts the wrapper subtree — collapsing scroll
   * geometry, tearing down effects, breaking streaming subscriptions.
   * If a data source has one logical row whose appearance evolves
   * over time, prefer a single kind whose renderer branches on the
   * row payload rather than two kinds with two renderers. (See the
   * assistant row in `SessionTranscriptDataSource` for the canonical
   * example.)
   */
  kindForIndex(index: number): string;

  /**
   * Structural role of the item at `index`. See `TugListViewCellRole`
   * for the role contract. Optional — when omitted, every index is
   * treated as `"cell"`, preserving the v1 single-role flat-list
   * shape. Implementing this method is purely additive: existing
   * consumers and tests are unaffected.
   *
   * Role may change across data-source updates (e.g. a header that
   * collapses into a regular cell when its section is empty). The
   * list view re-reads `roleForIndex` on every render, so a tick that
   * promotes a cell to a header or vice versa updates the wrapper's
   * focusability and `listViewDidSelect`-gating on the next commit.
   *
   * Click and keydown handlers also re-read `roleForIndex` at call
   * time (via the live data source reference), so a role transition
   * between render and click is reflected — a cell that has just
   * become a header will not fire `listViewDidSelect` even if the click
   * handler closure was created when the role was `"cell"`.
   */
  roleForIndex?(index: number): TugListViewCellRole;

  /**
   * Whether the `"cell"`-role row at `index` is *enabled* — pickable.
   * Optional; when omitted (or returning `true`), every cell is
   * enabled, preserving the v1 all-pickable shape. Implementing it is
   * purely additive.
   *
   * A disabled cell is still rendered and still occupies its slot in
   * the windowing math — it is NOT hidden. What it loses is
   * *engagement*: the movement cursor skips over it (Up/Down/Home/End/
   * Page and the key-view gain seed all land on the nearest *enabled*
   * cell instead), it is not a native Tab stop (`tabIndex={-1}`), and a
   * click or Space/Enter on it does not fire `delegate.listViewDidSelect` nor
   * move the list's owned selection. The wrapper carries
   * `data-disabled="true"` and `aria-disabled="true"` so CSS and
   * assistive tech can reflect the state. The session picker's
   * "Live in another card" / "In use in a terminal" rows are the
   * canonical consumers — visible for context, but unpickable.
   *
   * Only consulted for `"cell"`-role rows; headers / footers are
   * already inert via {@link roleForIndex} regardless. Re-read on
   * every render and at click / keydown time (via the live data source
   * reference), mirroring `roleForIndex`, so an enabled→disabled
   * transition between render and activation is honored.
   */
  enabledForIndex?(index: number): boolean;

  /**
   * Whether the row at `index` carries live motion that must keep running
   * — an in-flight progress indicator. Optional; when omitted every row
   * is `false`. Only meaningful under `offscreenSkip`: a live row's
   * wrapper carries `data-cv-live` and is exempt from
   * `content-visibility: auto`, because a subtree the engine may skip
   * does not run its animations, whatever `will-change` asked for. The
   * tail cell is exempt by position already; this exempts a live row
   * that something else has been appended after (a queued send, a shell
   * row run after submit). Re-read on every render.
   */
  liveForIndex?(index: number): boolean;

  /**
   * Subscribe to data-source changes. Listener fires on every change
   * that should re-window. Returns an unsubscribe callback.
   */
  subscribe(listener: () => void): () => void;

  /**
   * Stable version token. The list view's `useSyncExternalStore` uses
   * this to detect updates.
   *
   * **Contract — `Object.is` equality.** React's `useSyncExternalStore`
   * compares snapshots with `Object.is`. Returning `===`-identical
   * values means "no update"; any change in identity means "re-render."
   * Acceptable shapes:
   *  - a monotonically incrementing version number,
   *  - an object reference that the data source replaces on each change
   *    (e.g. the underlying store's snapshot reference),
   *  - a string token whose identity is stable.
   *
   * NOT acceptable: a string concatenation re-built on each call —
   * `Object.is` is reference-based, so two equal-content strings minted
   * fresh per call compare unequal and force re-renders every tick.
   */
  getVersion(): unknown;

  /**
   * Optional per-row version, so a tick re-renders only the rows it
   * changed. Return a token that is `Object.is`-identical across ticks
   * for as long as row `index`'s content is unchanged, and a new one
   * when it changes — the same contract as {@link getVersion}, one row
   * wide. The list's row wrapper is memoized against it, so a publish
   * that adds one row reconciles one row instead of every row in the
   * window.
   *
   * Omit it and every row takes the list's own version as its row
   * version, which re-renders every rendered row on every tick — the
   * correct, unoptimized behaviour for a source that cannot say which
   * rows moved.
   */
  rowVersion?(index: number): unknown;

  /**
   * Optional turn-aware anchor depth, for data sources whose content is
   * windowed in **turns** (the transcript). Given the flat row index of the
   * topmost visible row, return its distance from the end measured in turns
   * — the count of turns from the anchored turn (inclusive) down to the
   * newest loaded turn. The list view persists this in the saved anchor bag
   * so a cold resume can both size the replay window and re-find the anchored
   * turn in a single turn quantity.
   *
   * Return `undefined` when the row does not map to a committed turn (an
   * in-flight or ghost row), or when the source has no turn concept. The list
   * view then falls back to the row-depth path ({@link anchorDepthFromEnd}),
   * which suits genuinely rowful, non-windowed lists.
   */
  turnDepthFromEnd?(rowIndex: number): number | undefined;

  /**
   * Optional inverse of {@link turnDepthFromEnd}: given a saved turn depth,
   * return the flat row index of that turn's **first** row in the
   * freshly-loaded window, or `null` when the window has not yet paged in
   * enough turns to include it (the anchored turn is older than everything
   * loaded). The list view waits — leaving the restore target unresolved —
   * until a later commit pages the turn in, then relocates exactly.
   */
  rowIndexForTurnDepthFromEnd?(turnDepth: number): number | null;
}

// ---------------------------------------------------------------------------
// Delegate — what consumers optionally implement
// ---------------------------------------------------------------------------

/**
 * Optional behavioral hooks a consumer may implement on top of the data
 * source. All members are optional; omitted methods fall back to
 * sensible defaults built into the list view. Modeled on
 * `UITableViewDelegate`.
 */
export interface TugListViewDelegate {
  /**
   * Estimated height (in CSS pixels) for unmeasured cells of this
   * kind. Used by the height index to compute spacer geometry before a
   * cell has been measured by `ResizeObserver`. Default: 60.
   */
  listViewEstimatedHeightForKind?(kind: string): number;

  /**
   * Which band this row takes under `rowStriping`, when the row's own index
   * parity is not the answer.
   *
   * The default — `index % 2` — is right for a flat list and wrong for a
   * sectioned one: a section whose predecessor held an odd number of rows
   * starts on the opposite foot from the one above it, so the banding reads
   * as continuous stripes running under the headings rather than as each
   * section counting from its own top. A consumer that groups its items
   * knows where those sections start and answers here; `"none"` takes no
   * band at all, which is what a heading row wants.
   *
   * Ignored entirely when the list is not striped.
   */
  listViewStripeParityForIndex?(index: number): TugListViewStripeParity;

  /**
   * Whether the row at an index heads the rows under it, and at which level:
   * `"heading"` or `"section-heading"` draws the list's heading band, and
   * `null` (or no answer) leaves the row a row. A heading takes no stripe
   * band. Ignored entirely when the list is not striped.
   */
  listViewHeadingBandForIndex?(index: number): TugListViewHeadingBand | null;

  /**
   * Fires when a cell becomes part of the rendered window. Useful for
   * attaching cell-scoped resources (a streaming subscription, a fetch,
   * a focus seed) on first display.
   */
  listViewWillDisplay?(index: number): void;

  /**
   * Fires when a cell leaves the rendered window. Useful for tearing
   * down the resources `listViewWillDisplay` attached.
   */
  listViewDidEndDisplaying?(index: number): void;

  /**
   * Fires when the user selects a cell (click / Space, and Enter unless
   * {@link TugListViewProps.commitOnEnter} is `"act"`). Selection ownership
   * lives with the consumer by default — the list view stores no selected-index
   * state. The exception is opt-in `selectionRequired` mode (see
   * `TugListViewProps`), where the list view owns a never-null selected index
   * and mirrors it out through `onSelectionChange`; `listViewDidSelect` still fires
   * alongside on every selection.
   */
  listViewDidSelect?(index: number): void;

  /**
   * Fires on the **Enter/act** of the cursor row, when the list opts into
   * {@link TugListViewProps.commitOnEnter} `"act"`. The act-on-Enter path that
   * is DISTINCT from {@link listViewDidSelect} (click / Space): a container whose Space
   * (e.g. a toggle) and Enter (e.g. commit-and-advance) are different actions
   * routes them to separate callbacks. The list still commits its own selection
   * (`data-selected`) on the cursor row before invoking this. Omit it (or omit
   * `commitOnEnter`) and Enter falls back to the bubble-to-default rule.
   */
  listViewDidActivate?(index: number): void;

  /**
   * Child-driven ready callback ([L04], [D78]). Fired once after the
   * list has mounted a batch and its `ResizeObserver` has delivered the
   * cells' measured heights — i.e. the batch's layout has settled. The
   * consumer that raised `batchLoading` for a restore/load-previous
   * batch uses this edge to release it (and, e.g., drop the load
   * affordance), so the freeze spans exactly the load *and* its settle.
   * Re-armed on each `batchLoading` rising edge, so a later load-previous
   * batch fires it again.
   */
  listViewDidSettleBatch?(): void;

  /**
   * Offered a key the list declined, on the engine's key-view channel (the
   * keyboard is engine state). Invoked while this list holds the key view,
   * AFTER the list's own movement keys decline the event — the delegated
   * replacement for a bubble-phase container `onKeyDown` around the list,
   * which never fires in engine-routed mode (keydown lands on the key
   * sink, not in this subtree). Return `true` = handled (the engine
   * consumes the event). Pair with {@link TugListViewProps.captureKeys} for
   * keys the act dispatch would otherwise resolve first (e.g. reserve Space
   * so a section-verb delegate sees it instead of the item-container select).
   */
  listViewDidDeclineKey?(event: KeyboardEvent): boolean;
}

// ---------------------------------------------------------------------------
// Cell renderer — what consumers register per kind
// ---------------------------------------------------------------------------

/**
 * Props passed to a cell renderer. The `dataSource` is the active data
 * source (typed by `DS` if the consumer narrows); renderers query it
 * for the content they need rather than receiving it as a prop. This
 * mirrors UIKit's `cellForRowAtIndexPath` shape, where the cell is
 * given the index path and queries the data source for the row.
 *
 * The generic `DS` defaults to the base `TugListViewDataSource`. A
 * consumer with a typed adapter (e.g. `SessionTranscriptDataSource`)
 * narrows `DS` so its cell renderers can call adapter-specific methods
 * such as `rowAt(index)` without casting.
 */
export interface TugListViewCellProps<
  DS extends TugListViewDataSource = TugListViewDataSource,
> {
  index: number;
  id: string;
  kind: string;
  /** The active data source. Cell renderers query it for content. */
  dataSource: DS;
  /**
   * `true` when this row is selected — the `selectionRequired`-owned
   * selected row, or a member of a {@link TugListViewProps.multiSelect}
   * set. The list view computes it and passes it alongside the wrapper's
   * `data-selected` attribute, so a cell renderer can forward selection
   * into a presentational child (e.g. `TugListRow`'s `selected` prop)
   * without re-deriving it.
   *
   * Always `false` when the list holds no selection of either kind — the
   * consumer owns it then (typically through its own context, read inside
   * the cell renderer).
   */
  selected: boolean;
}

/**
 * The component shape a consumer registers under a kind in
 * `TugListViewProps.cellRenderers`. A `React.ComponentType` (rather
 * than a render function) so cell internals can use hooks naturally —
 * a streaming cell can call `useLayoutEffect` to attach a store
 * observer per [L22].
 */
export type TugListViewCellRenderer<
  DS extends TugListViewDataSource = TugListViewDataSource,
> = React.ComponentType<TugListViewCellProps<DS>>;

// ---------------------------------------------------------------------------
// Imperative handle — exposed via forwardRef
// ---------------------------------------------------------------------------

/**
 * How a `revealRange` ended. Exactly one is reported, exactly once.
 *
 * `landed` — the thing is inside the band (or the scroller ran out of
 * content and it is at least visible). `failed` — the budget or the
 * deadline ran out with it still out of band. `superseded` — a newer
 * reveal started. `cancelled` — the user moved the scroller, or the list
 * went away.
 */
export type TugListRevealOutcome =
  | "landed"
  | "failed"
  | "superseded"
  | "cancelled";

/**
 * What a `revealRange` caller supplies. The list view owns the scrolling
 * and the settling; the caller owns the one thing the list cannot know —
 * where inside the row the thing actually is.
 */
export interface TugListRevealRequest {
  /**
   * Viewport rect of the thing to reveal, or `null` when it cannot be
   * measured yet (the row is mounted but a fold has not opened, an
   * embedded editor has not scrolled). A `null` read is a wait, not a
   * failure: the next resize or `pokeReveal` asks again.
   */
  getRect: () => DOMRect | null;
  /**
   * Pixels of pinned chrome at the top of the scrollport, read live —
   * the transcript's pinned entry header, which overlaps the scrollport
   * and would otherwise cover a "revealed" row. Default 0.
   */
  getBandInsetTop?: () => number;
  /** Fired each time the target row is (or becomes) mounted, before `getRect`. */
  onRowMounted?: () => void;
  /** Fired exactly once, with the outcome and what it cost. */
  onSettle: (
    outcome: TugListRevealOutcome,
    detail: { reason: string | null; ms: number; writes: number },
  ) => void;
  /** Follow-bottom disengage attribution. Default `"reveal-range"`. */
  source?: string;
}

/**
 * Imperative API the list view exposes to its parent via `forwardRef`.
 * v1 surface is deliberately small ([D03]): scroll-into-view and
 * direct DOM access for the rendered window. Animations, batched
 * inserts/removes, and selection-state mutators are deferred follow-
 * ons.
 */
export interface TugListViewHandle {
  /**
   * Scroll the row at `index` into view.
   *
   * Implementation contract (lands in Step 6, gated by [D03]):
   * - If the row is already mounted, delegates to
   *   `SmartScroll.scrollToElement`.
   * - If not, computes the target offset from the height index and
   *   uses `SmartScroll.scrollTo({ top: estimatedOffset })` to jump
   *   first; the row mounts on the next windowing pass; on the next
   *   `ResizeObserver` flush, the offset is recomputed against the
   *   measured height and corrected if it has drifted by more than a
   *   small threshold (~4px).
   *
   * Out-of-range indices clamp to first / last rather than throwing,
   * matching `UITableView`'s tolerance for stale index paths during
   * update transitions. `NaN` is a no-op.
   */
  scrollToIndex(
    index: number,
    options?: {
      block?: ScrollLogicalPosition;
      animated?: boolean;
    },
  ): void;

  /**
   * Put something INSIDE the row at `index` on screen, and say whether
   * it worked.
   *
   * `scrollToIndex` places a row and is finished; this places a rect the
   * caller measures — a find match, a range inside an embedded editor —
   * and stays live until that rect is in the band or it gives up. There
   * is exactly one live reveal per list at a time, and starting a second
   * settles the first `superseded`. The reveal advances on the events
   * that can change the answer — the target row mounting, the cell
   * re-measuring, an explicit `pokeReveal` — rather than on a frame
   * budget, so a far jump across evicted rows waits for the mount
   * instead of expiring before it.
   *
   * It stands down when the user takes the scroller: a reveal is an
   * answer to a gesture, and the user moving the page is a newer gesture
   * than the one that asked (`tuglaws/scroll-intent.md`).
   *
   * Out-of-range indices clamp to first / last, as `scrollToIndex` does.
   * An empty list settles `failed("empty")`.
   */
  revealRange(index: number, request: TugListRevealRequest): void;

  /**
   * Tell the live reveal that something `getRect` depends on changed —
   * a fold opened, an embedded editor scrolled to its own match. The
   * list view cannot observe the caller's geometry, so this is how the
   * caller says "ask again". No-op with no live reveal.
   */
  pokeReveal(): void;

  /**
   * End the live reveal `cancelled`. For a caller that knows its reveal
   * has been overtaken by something the list view cannot see — the query
   * changed, the bar closed. No-op with no live reveal.
   */
  cancelReveal(reason: string): void;

  /**
   * The DOM element for the rendered row at `index`, or `null` if the
   * row is not currently in the rendered window. Consumers that need
   * to address an unrendered row should call `scrollToIndex` first to
   * bring it into view.
   */
  getElementForIndex(index: number): HTMLElement | null;

  /**
   * Scroll to the bottom of real content and engage follow-bottom, so
   * subsequent content growth stays pinned. The deliberate inverse of
   * a user scroll-up (which disengages follow-bottom): consumers call
   * this for a "jump to latest" gesture — e.g. a session-card submitting
   * a new prompt while the transcript is scrolled up. Delegates to
   * `SmartScroll.scrollToBottom`, which excludes the `inert` tail
   * spacer so the scroll lands at the bottom of *content*, not the
   * spacer. No-op before the scroll instance exists.
   *
   * Also arms the post-commit pin so the bottom is re-asserted once
   * React commits any pending state changes that grow `scrollHeight`
   * after this synchronous call (the canonical case: a user submit
   * dispatches into a store inside the same event handler, then calls
   * this method; `scrollHeight` is the pre-commit value at the
   * moment of the clamp, so without the post-commit re-pin the new
   * row can land below the viewport). The post-commit pin reads the
   * live `scrollHeight` after commit and slams to the new bottom,
   * making the "jump to latest" reliable regardless of dispatch
   * order between this method and the store growth.
   */
  scrollToBottom(options?: { animated?: boolean }): void;

  /**
   * Scroll to the very top of content (Home). Disengages follow-bottom
   * (the scroller is leaving the live edge), then lands `scrollTop` at
   * 0. The inverse of `scrollToBottom`. No-op before the scroll instance
   * exists.
   */
  scrollToTop(): void;

  /**
   * Break auto-follow-bottom on behalf of a named `source` (deck-trace
   * attribution tag). For programmatic reveals that must own the scroll
   * position against streaming growth — e.g. a find reveal — where
   * `scrollToIndex` alone leaves follow-bottom engaged and the next
   * content-growth pin would slam the view back to the live edge.
   * No-op before the scroll instance exists.
   */
  disengageFollowBottom(source: string): void;

  /**
   * Step the scroller one entry (one transcript turn-half) up or down,
   * pinning the target entry's top flush to the viewport top — the same
   * motion PageUp / PageDown perform inside the scroll container, but
   * callable from anywhere. A consumer binds this to a key that should
   * drive turn navigation regardless of where focus sits within its
   * surface (e.g. the Session card binds Opt-Cmd-Up / Opt-Cmd-Down at the
   * card root). Requires `inline` rendering (every entry mounted); a
   * no-op if the scroll instance or a target entry element is absent.
   */
  pageByEntry(direction: "up" | "down"): void;

  /**
   * Move the movement cursor to the row at `index` and **descend** into its
   * first inner focusable — the imperative twin of the Enter/ArrowRight
   * descend gesture, for a consumer whose row content becomes descendable
   * only *after* an activation mounts it (an in-place row editor: the row is
   * a plain display row until Enter opens its editor, which mounts on the
   * next commit). The consumer calls this from the layout effect that reacts
   * to the editor mounting, so the row's `[data-tug-focusable]` exists by the
   * time the descend runs.
   *
   * No-op when the list is not engine-authored, when `index` is out of range,
   * or when the row carries no inner focusable (nothing to descend into).
   * Requires `inline` rendering in practice, so the target row is mounted.
   */
  descendIntoRow(index: number): void;

  /**
   * Park the movement cursor on the nearest cursorable row to `index`
   * (preferring `index` itself, then earlier rows, then later ones) and
   * scroll it into view — for a consumer whose action removed the cursor
   * row out from under the keyboard (a Delete verb): the cursor lands on a
   * surviving neighbor instead of vanishing. The bar paints only while the
   * container holds the keyboard key view (the standard cursor gating).
   * No-op when the list is not engine-authored or the list is empty.
   *
   * `reveal: false` parks the cursor where it lands without scrolling — for a
   * consumer that has already put the scroller where it belongs and is only
   * telling the list which row the keyboard is on (a Workspaces card adopting
   * the deck's one cursor as it comes on screen).
   *
   * `select: true` moves the list's own selection onto the landed row too, as
   * a click there would — for a consumer whose cursor is shared with other
   * lists, so a selection this list was left holding cannot go on painting a
   * row that is no longer where the keyboard is.
   */
  moveCursorTo(index: number, options?: { reveal?: boolean; select?: boolean }): void;

  /**
   * Step the **attached-list cursor** one row, for a text field that has
   * declared this list as its attached list (Spec S02). The caret stays
   * in the field; only this list's highlight moves.
   *
   * Distinct from the movement cursor in both gating and mark: it paints
   * `data-attached-cursor` (see {@link ATTACHED_CURSOR_ATTRIBUTE}) regardless
   * of whether the keyboard is in this list — it never is — and regardless of
   * KBF mode. Skips non-cursorable rows and does not wrap: an arrow at the end
   * of a list is a no-op, so the key can fall back to the caret.
   *
   * The first call seeds rather than moving — ↓ lands on the surface-supplied
   * active row (`initialSelectedIndex`), else the list's own selection, else
   * the first cursorable row — so ↓ into a fresh list highlights the row a
   * commit would act on instead of the second row. Returns whether the
   * highlight moved.
   */
  attachedCursorMove(direction: "up" | "down"): boolean;

  /**
   * The row index the attached-list cursor is on, or `-1` when it has none.
   * A field's commit gesture reads it to know what its Return means ([Q01]).
   */
  attachedCursorIndex(): number;

  /**
   * Drop the attached-list cursor and its mark — the field's caret has left,
   * or the list has taken the keyboard itself. Idempotent.
   */
  attachedCursorRelease(): void;
}

/**
 * The contiguous slice of rows currently mounted in the DOM — the windowed
 * range plus overscan — reported by {@link TugListViewProps.onRenderedRangeChange}.
 *
 * `firstIndex`/`lastIndex` are **inclusive** data-source indices; both are `-1`
 * when nothing is rendered (empty list). `itemCount` is the data source's size
 * at the moment of notification, so `firstIndex === 0 && lastIndex ===
 * itemCount - 1` means the whole list is mounted.
 */
export interface TugListRenderedRange {
  firstIndex: number;
  lastIndex: number;
  itemCount: number;
}

/** How a list sizes itself on the block axis — see `TugSizing`. */
export type TugListViewSizing = TugSizing;

/**
 * Who draws the list's scrollbar. `native` is WebKit's own bar; `drawn` is a
 * bar the list draws in the same lane and drags itself, so the thumb stays
 * under the pointer under View › Zoom, whose transform WebKit's drag ignores.
 */
export type TugListViewScrollbar = "native" | "drawn";

/**
 * The list's own border. `"muted"` is the quiet edge of a box of options in a
 * sheet; `"field"` is a form field's edge, for a list that stands beside a
 * text field and should read as one of its family.
 */
export type TugListViewFrame = "none" | "muted" | "field";

/**
 * The room the list keeps around and between its rows. `"none"` runs the rows
 * flush to the list's edges: their own padding is the only inset.
 */
export type TugListViewInset = "default" | "none";

/**
 * The room the list keeps past its last row when a row is scrolled into view.
 * `"none"` keeps none: for a list that stands at its content inside an
 * ancestor that scrolls it, where the room would only pad the ancestor.
 */
export type TugListViewScrollPaddingEnd = "default" | "none";

/** How a list presents itself — see `TugPresentation`. */
export type TugListViewPresentation = Extract<TugPresentation, "default" | "rail">;

