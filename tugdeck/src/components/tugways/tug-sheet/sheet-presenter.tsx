/**
 * `useTugSheet` — the sheet's presenter: `showSheet(options)` presents a sheet
 * imperatively and resolves with its result, `renderSheet()` mounts it, and
 * `closeSheet` takes it down. `ShowSheetOptions` is what a call to
 * `showSheet` describes.
 *
 * Laws: [L11] controls emit actions; responders handle actions,
 *       [L19] component authoring guide.
 */

import React, {
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { isCardFolded, unfoldCardForBiddenSurface } from "@/lib/card-fold";
import { CardIdContext } from "@/lib/card-id-context";
import { refuseCardModalHold } from "@/lib/card-modal-hold-store";
import { useResponderChain } from "../responder-chain-provider";
import { TUG_ACTIONS } from "../action-vocabulary";
import {
  SHEET_SETTLED_DISMISS,
  type SheetExclusivity,
  type TugSheetFoldPresentation,
} from "./sheet-types";
import { TugSheet } from "./sheet-root";
import { TugSheetContent, type TugSheetSharedOptions } from "./sheet-content";

/* ---------------------------------------------------------------------------
 * useTugSheet — imperative hook
 * ---------------------------------------------------------------------------*/

/**
 * Options for showSheet() returned by useTugSheet(): the options it shares
 * with the live sheet ({@link TugSheetSharedOptions}, declared once on the
 * sheet's props), and the ones only a presented sheet has.
 */
export interface ShowSheetOptions extends TugSheetSharedOptions {
  /**
   * What this surface does when it arrives on a **folded** card ([B04]).
   *
   * Declared only by surfaces that arrive UNBIDDEN — a compaction beginning,
   * a picker a card raises on activation. A surface that declares nothing is
   * one the user has just named, and the card opens the fold for it ([B02]);
   * that is every sheet on the wall bar the few that say otherwise here.
   *
   * The two tiers are what an unbidden surface says about its own size, as a
   * design fact rather than a height measured at runtime:
   *
   *  - `"inhabit"` — the surface fits the Z2 row and BECOMES it. Today the one
   *    inhabitant is the compaction cover, which reads "Compacting…" with its
   *    wave in the row.
   *  - `"defer"` — the row names what is waiting and offers **Unfold**.
   *
   * Either way no panel rises and the fold stands; the row itself is drawn by
   * the surface's own caller, off the store that already holds its pending
   * state. An unbidden surface that declares neither is deferred.
   *
   * @default "defer" (for an unbidden surface; an undeclared surface is
   *          bidden and unfolds instead)
   */
  foldPresentation?: TugSheetFoldPresentation;
  /**
   * Content render function. Receives a `close` callback.
   * Call close(result?) to dismiss the sheet and resolve the promise.
   */
  content: (close: (result?: string) => void) => React.ReactNode;
  /**
   * Cascade-target responder id captured at sheet-open time.
   *
   * Per `tugplan-dev-overlay-framework.md` [D02]
   * (#sheet-cascade-rationale), modal surfaces that need a follow-up
   * chain dispatch on close (e.g., dispatching `CLOSE` to dismiss the
   * host card after a picker cancel) capture the dispatch's target
   * id at open time rather than relying on `firstResponderId` at
   * close time. First-responder state is the product of multiple
   * racing inputs (registration order, focus events, FocusScope
   * mount/unmount, unregister fallback) and is fragile after a
   * portaled modal closes — using it as the cascade dispatch target
   * is a known bug class.
   *
   * The hook stores this value on its internal state for parity with
   * the other `ShowSheetOptions` fields. It does not itself dispatch
   * with the value: per [D02], the canonical pattern is for the
   * consumer to capture the id in the same closure where they call
   * `showSheet`, then read it from that closure inside their
   * `onClosed` callback and dispatch via
   * `manager.sendToTarget(cascadeTargetId, ...)`. The value travels
   * with the rest of the options for the lifetime of the open sheet
   * (and through the exit animation, since hook state is preserved
   * until the next `showSheet()` call).
   *
   * Optional — sheets without a cascade need (most pickers, settings
   * dialogs that don't dismiss their host card) leave it undefined.
   */
  cascadeTargetId?: string;
  /**
   * Present this sheet as the cover of a **run**: Escape / ⌘. report the run's
   * refusal instead of dismissing, as {@link TugSheetContentProps.exclusive}
   * says. Here it also exempts this call from the host card's modal-hold
   * refusal — the run already holds the card ([B01]), and its cover is the
   * one panel that hold admits. The `close(result)` callback handed to
   * {@link content} is unaffected — it is how the run dismisses its own sheet.
   * See {@link SheetExclusivity}.
   */
  exclusive?: SheetExclusivity;
}

interface UseTugSheetState {
  options: ShowSheetOptions;
  resolve: (result: string | undefined) => void;
  /**
   * Monotonic id incremented per `showSheet()` call. Used as the
   * React `key` on the rendered <TugSheet> so each new call mounts a
   * fresh component instance, letting `defaultOpen` re-fire and the
   * enter animation replay cleanly.
   */
  callId: number;
}

/**
 * useTugSheet — imperative Promise-based sheet hook.
 *
 * Returns `{ showSheet, renderSheet }`:
 * - `showSheet(options)` opens a sheet and returns a Promise that resolves
 *   when the sheet is closed (via the `close` callback, Escape, or Cmd+.).
 * - `renderSheet()` must be called once in the component's JSX to render
 *   the sheet portal. Returns null when no sheet is open.
 *
 * Must be called from within a TugPane (requires TugPanePortalContext).
 *
 * ## State machine
 *
 * The hook juggles five pieces of state (`state`, `resolverRef`,
 * `callIdRef`, the mounted `<TugSheet>` instance, and the chain's
 * `observeDispatch` subscription) across four transition paths. The
 * tricky invariant is that the exit animation must play on close,
 * which requires the `<TugSheet>` to stay mounted across the
 * unmount-decision boundary. The diagram below traces each path.
 *
 * ```
 *                     ┌─────────────────┐
 *                     │      idle       │
 *                     │ state = null    │
 *                     │ resolverRef:0   │
 *                     └────────┬────────┘
 *                              │
 *               showSheet() ───┤  callIdRef++, setState({options, callId})
 *                              ▼
 *   ┌──────────────────────────────────────────────────┐
 *   │                     open                        │
 *   │  state = {options, resolve, callId}              │
 *   │  resolverRef = resolve  ← promise pending        │
 *   │  <TugSheet key={callId} defaultOpen> mounted     │
 *   │  observeDispatch subscription active             │
 *   └────────────┬─────────────────────────┬───────────┘
 *                │                         │
 *     close(r) ──┤            chain────────┤  Escape / Cmd+.
 *                │         cancelDialog    │  dispatches cancelDialog
 *                │       (from any source) │  with sender=this hook's id
 *                ▼                         ▼
 *   ┌────────────────────────┐  ┌────────────────────────┐
 *   │ resolveHook(r):        │  │ observer fires:        │
 *   │   resolver?(r); ref=0  │  │   if resolverRef≠null  │
 *   │ then dispatch          │  │   resolveHook(undef)   │
 *   │   cancelDialog         │  └───────────┬────────────┘
 *   │   (sender=hook id)     │              │
 *   └───────────┬────────────┘              │
 *               │                           │
 *               ▼                           ▼
 *   ┌──────────────────────────────────────────────────┐
 *   │               closing (exit animation)          │
 *   │  state = {…same…, callId unchanged}              │
 *   │  resolverRef = null  ← promise already resolved  │
 *   │  <TugSheet> internal open=false, animating out   │
 *   │  observer is still mounted but guarded on        │
 *   │    resolverRef === null → no-op                  │
 *   └────────────────┬─────────────────────────────────┘
 *                    │
 *      showSheet() ──┤  callIdRef++
 *                    │  setState → new callId → new key
 *                    ▼
 *                  (back to "open" with a fresh <TugSheet>;
 *                   the old one unmounts, the new one's
 *                   defaultOpen fires and enter animation plays)
 * ```
 *
 * ### Load-bearing ordering rules
 *
 * - `close(r)` **must** null `resolverRef` before dispatching
 *   `cancelDialog`. The dispatch re-enters the observer subscription,
 *   which would otherwise see the still-set resolver and call
 *   `resolveHook(undefined)` — double-resolving the promise with a
 *   wrong result.
 *
 * - The hook deliberately does **not** clear `state` on close. The
 *   old `<TugSheet>` stays mounted, animating out internally, until
 *   the next `showSheet()` call swaps it for a fresh instance via
 *   `key={callId}`. Clearing state would unmount the sheet mid-
 *   animation and skip the exit.
 *
 * - `callIdRef++` before `setState` ensures each `showSheet()` gets
 *   a unique React key, forcing remount instead of reuse. Without
 *   this, a rapid `close() → showSheet()` sequence would try to
 *   "reopen" the same instance whose `defaultOpen` has already
 *   fired once.
 *
 * ## Cascade-target pattern (modal close → follow-up chain dispatch)
 *
 * When a sheet's consumer needs to dispatch a follow-up action
 * through the responder chain — for example, the Dev picker
 * canceling and dismissing its host card — it must capture the
 * cascade dispatch's target id at sheet-open time, not at close time.
 * Per `tugplan-dev-overlay-framework.md` [D02]
 * (#sheet-cascade-rationale), `firstResponderId` at close time is
 * fragile (it settles via the unregister fallback after FocusScope
 * unmount, focusin handlers, etc.) and using
 * `manager.sendToFirstResponder(...)` from a close handler is a
 * known bug class.
 *
 * The canonical pattern subscribes to the sheet's
 * `sheetDidReturnResult` lifecycle event (per
 * `lib/sheet-lifecycle.ts`) — fires after the exit animation
 * completes and carries the close-result. The consumer's own
 * closure holds the captured cascade target id, so the dispatch is
 * robust regardless of focus settling:
 *
 * ```ts
 * const senderId = useId();
 * const presentSheet = useCallback(() => {
 *   void showSheet({
 *     title: "Open Project",
 *     content: (close) => (...),
 *     cascadeTargetId: hostStackId,         // stored on hook state
 *   });
 * }, [showSheet, hostStackId]);
 *
 * useSheetDelegate(cardId, {
 *   sheetDidReturnResult: (_id, result) => {
 *     if (result === "open") return;        // user did the thing
 *     manager?.sendToTarget(hostStackId, {  // captured in closure
 *       action: TUG_ACTIONS.CLOSE,
 *       sender: senderId,
 *       phase: "discrete",
 *     });
 *   },
 * });
 * ```
 *
 * The hook stores `cascadeTargetId` on its active state for parity
 * with the other `ShowSheetOptions` fields; `useTugSheet` itself does
 * NOT dispatch with the value. The consumer's own closure is where
 * the id lives — that's why the pattern is robust regardless of
 * focus settling. See [D02] for the rationale and (#mental-model)
 * for the broader five-subsystem architecture this pattern lives in.
 *
 * ## Example
 *
 * @example
 * ```tsx
 * function MyCardContent() {
 *   const { showSheet, renderSheet } = useTugSheet();
 *   return (
 *     <>
 *       <TugPushButton onClick={async () => {
 *         const result = await showSheet({
 *           title: "Settings",
 *           content: (close) => (
 *             <>
 *               <form>...</form>
 *               <TugSheetActions>
 *                 <TugPushButton onClick={() => close()}>Cancel</TugPushButton>
 *                 <TugPushButton onClick={() => close("save")}>Save</TugPushButton>
 *               </TugSheetActions>
 *             </>
 *           ),
 *         });
 *         if (result === "save") { ... }
 *       }}>Open Settings</TugPushButton>
 *       {renderSheet()}
 *     </>
 *   );
 * }
 * ```
 */
export function useTugSheet(): {
  showSheet: (options: ShowSheetOptions) => Promise<string | undefined>;
  closeSheet: (result?: string) => void;
  renderSheet: () => React.ReactNode;
} {
  // TugPanePortalContext is consumed downstream by TugSheetContent,
  // which returns null when the portal target isn't attached yet. A
  // dev-time "you're outside a TugPane" warning here fires on every
  // first render of a card body (TugPane populates `cardEl` via a
  // `useState` ref callback that commits one render after mount), so
  // we rely on the defensive null handling in TugSheetContent and
  // skip the warning.

  // State tracks the current active sheet's options plus a monotonically
  // increasing callId. The callId is used as the React `key` on the
  // rendered <TugSheet> so each `showSheet()` call mounts a fresh
  // component instance: defaultOpen fires on the new mount, the enter
  // animation plays, and the previous sheet's React subtree is cleanly
  // replaced (rather than re-used, which would skip defaultOpen and
  // prevent a mid-animation interrupt from re-opening cleanly).
  const [state, setState] = useState<UseTugSheetState | null>(null);
  // The same value a stable callback can read — `closeSheet` must not change
  // identity when a sheet opens ([L07]).
  const stateRef = useRef<UseTugSheetState | null>(state);
  stateRef.current = state;
  const callIdRef = useRef(0);
  const resolverRef = useRef<((result: string | undefined) => void) | null>(null);
  // The last value passed to `close(result)` on the currently active
  // sheet, captured so `options.onClosed` can receive it after the
  // exit animation completes. Reset to undefined on every new
  // `showSheet()` call; set explicitly by the `close` callback handed
  // to the consumer's content render function. Escape / Cmd+. paths
  // leave it at its reset value (undefined), matching the "no explicit
  // result" semantics of a keyboard dismissal.
  const lastResultRef = useRef<string | undefined>(undefined);
  const manager = useResponderChain();

  // The card this host stands in, held in a ref because `showSheet` is a
  // stable callback that must read the CURRENT card at call time ([L07]).
  // `null` outside a card host, where no hold can exist and nothing is refused.
  const hostCardId = useContext(CardIdContext);
  const hostCardIdRef = useRef<string | null>(hostCardId);
  hostCardIdRef.current = hostCardId;

  // Stable senderId scoped to this hook call. Passed down to the
  // TugSheetContent rendered by `renderSheet`, and used as the filter
  // key for the observeDispatch subscription below so the hook only
  // reacts to its own sheet's chain-driven dismissals.
  const senderId = useId();

  // Stable responder id the hook's <TugSheet> registers under. Held
  // here so the close callback can dispatch `cancelDialog` via
  // `sendToTarget(responderId, ...)` — a first-responder walk is
  // unsafe because the sheet may not be first responder at close time
  // (e.g., after the user focused another card and returned).
  const responderId = useId();

  // Resolve the pending promise without touching the hook's local
  // state. Used by both the explicit `close(result)` callback and the
  // observeDispatch subscription for Escape / Cmd+. dismissal. We
  // deliberately do NOT clear `state` here — that would unmount the
  // <TugSheet> immediately and interrupt its exit animation. The old
  // sheet stays mounted in the React tree, internally animating out;
  // on the next `showSheet()` call, a new callId forces a remount via
  // `key` and the stale sheet is replaced.
  const resolveHook = useCallback((result: string | undefined) => {
    resolverRef.current?.(result);
    resolverRef.current = null;
  }, []);

  // A host that goes away with a question still pending answers it as a
  // cancel, as the popover does: `undefined`, the value every non-committing
  // close yields. Without it the caller's `await showSheet(...)` waits
  // forever on a sheet that no longer exists.
  useLayoutEffect(
    () => () => {
      const resolve = resolverRef.current;
      resolverRef.current = null;
      resolve?.(undefined);
    },
    [],
  );

  // While a hook-rendered sheet is mounted, observe the chain for a
  // cancelDialog dispatch carrying this hook's senderId. This catches
  // the Escape / Cmd+. path: the sheet's own handler fires first and
  // closes internal state (triggering the exit animation), then this
  // observer runs and resolves the pending promise with undefined.
  //
  // Explicit consumer-driven closes via the `close(result)` callback
  // null `resolverRef` BEFORE dispatching cancelDialog, so the observer
  // sees `null` and skips its resolve path — the explicit close's
  // `resolveHook(result)` has already happened.
  useLayoutEffect(() => {
    if (!state || !manager) return;
    return manager.observeDispatch((event) => {
      if (event.action !== "cancel-dialog") return;
      if (event.sender !== senderId) return;
      if (resolverRef.current === null) return;
      resolveHook(undefined);
    });
  }, [state, manager, senderId, resolveHook]);

  const showSheet = useCallback((options: ShowSheetOptions): Promise<string | undefined> => {
    // A card held by a run does not take a second sheet. This host is the one
    // every sheet on the card shares, so without the check `/usage` would not
    // open OVER a compaction sheet — it would REPLACE it, and dismissing the
    // usage sheet would leave the card looking like the run had been dismissed
    // too. Resolve rather than reject: `undefined` is the value every
    // non-committing close already yields, so a caller awaiting the result
    // reads a refusal the same way it reads an Escape, and nothing hangs. The
    // holder speaks the reason ([L31]).
    //
    // An EXCLUSIVE sheet is exempt, because it is not a second sheet — it is
    // the holder's own cover, the face the run puts on the card it is holding.
    // The exemption became necessary when the hold moved off this host and
    // onto the run ([B01]): the run is held from the moment it begins, which is
    // before its cover asks to rise and remains true every later time the cover
    // is raised again, so a guard with no exemption would refuse the run the
    // one panel it is entitled to. It costs nothing, since exclusivity is
    // declared by the run that is doing the holding and by nothing else.
    if (
      options.exclusive === undefined &&
      refuseCardModalHold(hostCardIdRef.current)
    ) {
      return Promise.resolve(undefined);
    }
    // A sheet on a FOLDED card opens the fold first ([B02] of the folded-card
    // brief). A folded card shows one row and everything it raises while
    // folded comes out of that row — but a sheet is not one row, and every
    // sheet that reaches this host without declaring a folded tier is one the
    // user just asked for by name. A notice saying "unfold to see this" would
    // ask them to repeat themselves, so the card opens and the panel rises
    // from its rest line exactly as it does on an open card.
    //
    // A surface that DOES declare one is an unbidden arrival ([B03]/[B04]):
    // it is answered in the Z2 row rather than by a panel, so nothing rises
    // here and the fold stands. Resolve rather than reject, on the same terms
    // as the modal-hold refusal above — `undefined` is the value every
    // non-committing close yields, so nothing hangs.
    if (
      options.foldPresentation !== undefined &&
      isCardFolded(hostCardIdRef.current)
    ) {
      return Promise.resolve(undefined);
    }
    const unfolded = unfoldCardForBiddenSurface(hostCardIdRef.current);
    // A showSheet() while a prior sheet is still pending supersedes it.
    // Resolve the superseded promise with `undefined` (the same "no
    // explicit result" value an Escape dismissal yields) before adopting
    // the new resolver — orphaning it would leave its awaiter hung forever,
    // wedging any caller that gates on the promise (e.g. a card close
    // guard whose sheet is replaced by a conflict sheet mid-decision).
    resolverRef.current?.(undefined);
    return new Promise<string | undefined>((resolve) => {
      resolverRef.current = resolve;
      lastResultRef.current = undefined;
      callIdRef.current += 1;
      const callId = callIdRef.current;
      const raise = (): void => {
        // A later call already superseded this one while the raise waited.
        if (callIdRef.current !== callId) return;
        setState({ options, resolve, callId });
      };
      // FIRST the fold opens, and only THEN the panel is raised — one task
      // later, so the panel mounts into a card that already has its rest line
      // back. Raising it in the same task mounts it against a card mid-fold:
      // the anchor is read off a slot that has no box yet, and the panel spends
      // its life parked at the `rise` resting offset because the enter
      // animation is set up before the portal target it animates is attached.
      // Nothing is deferred on a card that was already open, which is every
      // sheet on the wall bar this one case.
      if (unfolded) setTimeout(raise, 0);
      else raise();
    });
  }, []);

  // Stand the current sheet down from OUTSIDE its content — the door the
  // consumer's own `close(result)` callback is, hoisted so the host can reach
  // it too. The fold is the caller that needs it: a folded card shows its
  // masthead and its Z2 row and nothing else ([B01]), so a sheet standing over
  // one is the same contradiction as a sheet raised on one, and the fold
  // gesture closes it on the way down beside the find bar and the shade.
  //
  // It carries `SHEET_SETTLED_DISMISS` because it IS the host's own door, the
  // same one the content's `close(result)` callback is — which is also the one
  // token an exclusive sheet accepts, and that matters now that a run's cover
  // can reach here: a hold that admits the fold ([B02]) lets the gesture past,
  // and the cover comes down through this door rather than being refused at
  // one ([L31]).
  const closeSheet = useCallback((result?: string): void => {
    // Nothing up, nothing to close. The guard is load-bearing rather than
    // tidiness: the responder id below is registered by the mounted
    // `<TugSheet>`, so a dispatch with no sheet in the tree reaches a target
    // the chain has never heard of and throws. The fold calls this every time
    // it runs, and most times there is no sheet.
    if (stateRef.current === null) return;
    lastResultRef.current = result;
    resolveHook(result);
    if (manager) {
      manager.sendToTarget(responderId, {
        action: TUG_ACTIONS.CANCEL_DIALOG,
        sender: senderId,
        value: SHEET_SETTLED_DISMISS,
        phase: "discrete",
      });
    } else {
      // No chain manager (tests, isolated previews): clear hook state
      // synchronously, which unmounts without an exit animation.
      setState(null);
    }
  }, [manager, responderId, senderId, resolveHook]);

  const renderSheet = useCallback((): React.ReactNode => {
    if (!state) return null;

    const { options, callId } = state;

    // close(result) — the callback handed to consumer content. Resolve
    // the pending promise immediately (so `await showSheet(...)` yields
    // the result the user just picked), then dispatch cancelDialog
    // through the chain. The sheet's own cancelDialog handler catches
    // it and flips internal open state false, triggering the exit
    // animation. Nulling resolverRef before the dispatch is load-
    // bearing: the observeDispatch subscription above is guarded on
    // resolverRef being non-null, so it will no-op for this dispatch
    // and not try to resolve the promise a second time.
    //
    // No-provider fallback: without a chain manager the dispatch path
    // is unavailable, so we fall back to the pre-migration behavior
    // of clearing hook state synchronously. This unmounts the sheet
    // without an exit animation — acceptable for tests and isolated
    // previews that don't mount a ResponderChainProvider.
    const close = closeSheet;

    // Surface the close-result to TugSheetContent's didReturnResult
    // emitter. `getResult` is read at the moment the sheet's
    // `mounted` flips false (post exit animation, post inert clear)
    // and the resulting `notifySheetDidReturnResult(cardId, result)`
    // event reaches subscribers via `useSheetDelegate({ sheetDidReturnResult })`.
    // Reads `lastResultRef.current` — set by `close(result)` above
    // or left at its showSheet-reset `undefined` for Escape /
    // Cmd+. dismissals.
    const getResultForContent = (): string | undefined =>
      lastResultRef.current;

    return (
      <TugSheet key={callId} defaultOpen responderId={responderId}>
        <TugSheetContent
          title={options.title}
          icon={options.icon}
          iconTone={options.iconTone}
          description={options.description}
          onOpenAutoFocus={options.onOpenAutoFocus}
          getResult={getResultForContent}
          senderId={senderId}
          presentation={options.presentation}
          size={options.size}
          resizable={options.resizable}
          bodyScroll={options.bodyScroll}
          maxHostFraction={options.maxHostFraction}
          aspectLockContent={options.aspectLockContent}
          showHeader={options.showHeader}
          showHeaderRule={options.showHeaderRule}
          exclusive={options.exclusive}
          onCommitDisposition={options.onCommitDisposition}
          bottomAnchorSelector={options.bottomAnchorSelector}
          reportNaturalHeight={options.reportNaturalHeight}
        >
          {options.content(close)}
        </TugSheetContent>
      </TugSheet>
    );
  }, [state, senderId, responderId, closeSheet]);

  return { showSheet, closeSheet, renderSheet };
}
