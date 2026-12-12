/**
 * UpdateTug — the app-modal update wizard, and a sibling of ConfigureTug.
 *
 * One wizard, four steps: Check, Download, Stop work in flight, Install and
 * relaunch ([B02]) — and a fifth, Update Claude Code, between Download and
 * Stop work, for an offered version that needs a newer Claude Code than this
 * Mac has. It borrows TugAlert's app-modal chrome the same way
 * ConfigureTug does (a Radix AlertDialog portalled into the canvas overlay,
 * `tug-alert-overlay` / `tug-alert-content` at z-index 99990/99991, which
 * actually blocks the deck) and hangs a `TugStepRow` checklist in it. The two
 * are siblings and are never merged ([B01]):
 * setup can be *required* and blocks until it is done, and an update is always
 * optional and always pausable — which is the whole of why ConfigureTug's
 * request store needs an `onDemand` flag and this one does not.
 *
 * # Two doors, and both only raise it
 *
 * `revealCount` rides the update snapshot, bumped by the Tug-menu item and by
 * Sparkle's own `showUpdateInFocus`, and it crosses as a monotonic count rather
 * than a callback so a deck reload that replays the same snapshot re-reads a
 * number this component has already acted on ([B06]). `update-tug-request-store`
 * is the other, and it is deck-local: the pill's click answers nothing across
 * the bridge, so it needs no action and no snapshot field ([B01]).
 *
 * Neither door *decides* anything. Raising the wizard is not a step of the
 * update, and a scheduled check that finds something raises nothing at all — it
 * lights the pill and waits ([B03]).
 *
 * # The zoom, and why it is only the pill's door
 *
 * A wizard raised by the pill's click grows out of the pill: the click stashes
 * the pill's rect, the layout effect below claims it, measures this panel as
 * the destination, and runs a run of zoom rectangles between the two
 * (`chrome/zoom-rects.ts`). Closing does the reverse — `close` stashes this
 * panel's rect on the way out and whichever pill mounts claims it.
 *
 * The claim is what keeps [B04]: the two doors above stash nothing, so a wizard
 * raised by the Tug menu or by Sparkle finds the slot empty and opens exactly
 * as it always did. Nothing had to be added to the snapshot or to the request
 * store to tell the doors apart — the departing side's rect is the signal, and
 * a stash nobody claims is swept a tick later.
 *
 * Radix is untouched throughout ([B07], [L14]). The entrance gains a delay
 * under `data-zoom`; the run on close reads a rect measured before the open
 * flag clears and needs nothing from the departing layer.
 *
 * The exit is the overlays' shared one (`overlay-motion.ts`, the
 * overlay-exits brief's [B05]): Radix stays open through it and closes when it
 * settles, or at its deadline, so the closed state still names no animation
 * and the hang [F03] recorded cannot come back. A close the pill will zoom
 * home — an update still live, and a run that would plant — skips the fade:
 * the panel goes at once and the rectangles carry it. Every other close (the
 * flow ending in `idle`, reduced motion) fades.
 *
 * # Closing is pause, not dismissal
 *
 * The Close button and Escape take the wizard off the screen and do nothing
 * else: Sparkle is answered nothing, no held closure is consumed, no host state
 * moves, and a download that was running keeps running. Reopening lands on
 * whatever stage the flow has reached in the meantime, because the wizard holds
 * no flow state of its own — it is a reading of the host's snapshot ([B04]).
 *
 * The two stages that end the flow are the exception, and they are an exception
 * about Sparkle rather than about the wizard: `upToDate` and `error` are notices
 * Sparkle will not finish its session without an acknowledgement for, so the
 * button on those stages says Done / Dismiss and posts one. Escape does exactly
 * what the button does, on every stage, so there is never a way out that leaves
 * the host waiting on a reply the user thinks they sent.
 *
 * # Stopping work is a step, not a consequence
 *
 * The user ends their own work ([B03]). Looking at the update, checking for one
 * and downloading one end no turns, so nothing is gated on the way in — unlike
 * ConfigureTug, whose steps re-run the install and can't share the app with
 * live work. What ends turns is the relaunch, and the press that ends them is
 * a row of its own: *Stop work in flight* stands between Download and Install,
 * reads the deck through `liveTurnsStore`, and holds the install row pending
 * until it is done ([B04]).
 *
 * Derived, so it latches nothing. A user who stops their turns in the cards
 * themselves sees the row settle with nothing pressed here, and a turn started
 * after a Stop Work press takes the install button away again. The install is
 * never offered while a turn exists, which is how it can never be the thing
 * that ended one.
 *
 * The rows themselves are {@link deriveUpdateRows}, in the module beside this
 * one: a function of the host's snapshot and the deck's, so the crossings can
 * be checked without mounting a modal ([B07]).
 *
 * # The offered version's Claude Code floor
 *
 * A Tug release states the oldest Claude Code it runs against, and the host
 * reads that off the appcast item into the snapshot. When this Mac is under
 * it, the wizard says so and carries the Claude Code update as a row ahead of
 * the two that end work and replace the app. The install row stays pending
 * until the floor is met, so the answer to "no" is the Tug that is running
 * now, still running. Closing at that row is the ordinary close: nothing is
 * installed, and a Claude Code that did update is one the running Tug already
 * accepts. With no floor stated, or the floor already met, none of this draws.
 *
 * The version is re-read whenever the wizard is raised on such an offer:
 * Claude Code updates itself, so the reading taken at launch can be days old,
 * and a row asking for an update that already happened would be wrong.
 *
 * # [L33], and why an app-modal is allowed to wait here at all
 *
 * The law's second clause is that no app-wide modal may depend on anything
 * outside the deck, and every wait in this wizard depends on Sparkle, the host
 * and the network. It complies the way ConfigureTug complies: by bounding every
 * wait, naming the terminal state, and letting go of the app when it cannot make
 * its claim ([B04]). {@link WAIT_DEADLINE_MS} is that bound. A wait that passes
 * its deadline with nothing having moved becomes a named failed step with Retry
 * on it, and Close is on the panel at every moment of the flow — so the
 * reviewer's test ("if the thing you are waiting on never answers, what does the
 * user see, and what can they do?") answers *a failed row, and Close or Retry*.
 *
 * The granularity clause is what makes this different from the restore gate the
 * long form rejected a softened modal for: that gate staged one card's wait over
 * every card. An app update is not one card's wait — there is no narrower thing
 * that is waiting — so app-wide is its granularity.
 *
 * # The notes, and why the link leaves the app
 *
 * The offered version's notes stand between the header and the rows, in a
 * region whose height is fixed by `update-tug.css` so a long note scrolls there
 * and cannot push a row or the Close button off the panel. No notes means no
 * region: an absent changelog never blocks an update.
 *
 * *All release notes* goes to GitHub rather than to the Release Notes help
 * card, for two reasons. The installed bundle holds notes only up to its own
 * version, so the card cannot show what someone skipping versions is about to
 * receive, and this wizard is app-modal, so a card would open beneath it.
 *
 * # Laws
 *
 * [L02] — the host's snapshot enters through `useUpdateState`, and the request
 * nonce and the open flag through `useUpdateTugRequest` / `useUpdateTugOpen`;
 * the deck's live-turn count through `useLiveTurns`; the installed Claude Code
 * and its download through `useClaudeVersion` and `useAuth`; all of them are
 * `useSyncExternalStore`.
 * [L06] — download progress is written onto its own span from a direct store
 * subscription and never renders. See `ProgressDetail` in
 * `update-tug-rows.tsx`.
 * [L06] — the notes are `TugMarkdownBlock`'s own DOM write, and hold no state here.
 * [L19] — `.tsx`/`.css` pair, `data-slot`.
 * [L20] — the notes region tunes the markdown block through its wrapper only.
 * [L33] — every wait is bounded; see above.
 *
 * @module components/chrome/update-tug
 */

import "../tugways/tug-alert.css";
import "./update-tug.css";

import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { ArrowDownToLine, CircleCheck, TriangleAlert } from "lucide-react";
import {
  type ReactElement,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import { useCanvasOverlay } from "@/lib/use-canvas-overlay";
import { appModalStore, usePublishAppModalOpen } from "@/lib/app-modal-store";
import { useAuth } from "@/lib/auth-store";
import { claudeVersionStore, useClaudeVersion } from "@/lib/claude-version-store";
import { getConnection } from "@/lib/connection-singleton";
import { useGateDeck } from "@/lib/gate-deck";
import { useLiveTurns } from "@/lib/live-turns-store";
import { openUrlInOS } from "@/lib/os-open";
import {
  claimZoomRect,
  runZoomRects,
  stashZoomRect,
  ZOOM_SURFACE_FADE_MS,
  zoomRunsCanPlant,
} from "./zoom-rects";
import { isUpdateLive } from "./update-pill";
import { useOverlayExit } from "../tugways/overlay-motion";
import {
  postUpdateAction,
  updateStore,
  useUpdateState,
  type UpdateAction,
  type UpdateRenderSnapshot,
  type UpdateStage,
} from "@/lib/update-store";
import {
  setUpdateTugOpen,
  useUpdateTugOpen,
  useUpdateTugRequest,
} from "@/lib/update-tug-request-store";
import { TugLink } from "../tugways/tug-link";
import { TugMarkdownBlock } from "../tugways/tug-markdown-block";
import { TugPushButton } from "../tugways/tug-push-button";
import { TugStepRow } from "../tugways/tug-step-row";
import { DialogCancelResponder } from "./dialog-cancel-responder";
import {
  deriveUpdateRows,
  isOfferedStage,
  offeredNotes,
  rowForStage,
  STOP_WORK,
  UPDATE_CLAUDE,
  isBelowOfferedFloor,
  type ClaudeCodeReading,
  type RowKey,
} from "./update-tug-rows";

/** Every version's notes, for a reader who skipped some of them. */
const ALL_RELEASE_NOTES_URL = "https://github.com/kocienda/tug/releases";

/**
 * How long each waiting stage may sit with nothing moving before it is called
 * stalled ([L33]).
 *
 * These are horizons, not Sparkle's own timeouts — Sparkle has those and they
 * are better than these at deciding a download has failed. What these bound is
 * the *modal*: the case where Sparkle says nothing at all, which no timeout of
 * its own can report because reporting is the thing that stopped. A stage
 * missing from this table is one that is not waiting on anything.
 *
 * The clock is generous, and deliberately: a slow network moving a percent a
 * minute is working, and a wizard that called it failed would be wrong far more
 * often than it was right. `downloading` resets its clock on every *byte* that
 * arrives, so its deadline measures silence rather than duration — a link so
 * slow that two minutes buy less than a percent is still a link that is
 * working, and the horizon is for the case where nothing arrives at all.
 *
 * `paused` is deliberately absent, and that is [B12]: a transfer the user
 * stopped is not a wait. Asking "is this taking too long?" about something
 * that is taking as long as the user asked it to would be the wizard second-
 * guessing a decision it was told about.
 */
const WAIT_DEADLINE_MS: Partial<Record<UpdateStage, number>> = {
  checking: 60_000,
  downloading: 120_000,
  extracting: 120_000,
  installing: 180_000,
};

/**
 * The row a terminal stage settles on ([B08]).
 *
 * `upToDate` and `error` are states of whichever row was waiting rather than
 * notices of their own, and the snapshot does not say which row that was — it
 * carries the stage the flow is in now, and the one it came from is gone. So the
 * last non-terminal row is remembered here.
 *
 * Written during render rather than from an effect on purpose: the value is
 * needed by the same render that sees the terminal stage, and an effect would
 * paint one frame with the wrong row highlighted. It is a pure function of the
 * stages this component has already rendered, so re-running the render body with
 * the same stage writes the same value.
 */
function useWaitingRow(stage: UpdateStage): RowKey {
  const remembered = useRef<RowKey>("check");
  const row = rowForStage(stage);
  if (row !== null) remembered.current = row;
  return remembered.current;
}

/**
 * Whether this wizard has seen the installed Claude Code below the floor of
 * the version now on offer.
 *
 * Remembered per offer — the version and the floor it states — so the row it
 * keeps standing belongs to the update the user is looking at, and a different
 * offer, or no offer, starts clean. Written during render for the reason
 * {@link useWaitingRow} is: the render that sees the floor met is the one that
 * needs to know it was not.
 */
function useWasBelowFloor(
  state: UpdateRenderSnapshot,
  installed: string | null,
): boolean {
  const seen = useRef<string | null>(null);
  const offer =
    isOfferedStage(state.stage) && state.claudeCodeFloor !== null
      ? `${state.version}:${state.claudeCodeFloor}`
      : null;
  if (offer === null) seen.current = null;
  else if (isBelowOfferedFloor(state, installed)) seen.current = offer;
  return offer !== null && seen.current === offer;
}

/**
 * The reading the horizon re-arms on — bytes and percent together, as one
 * string, so that "has anything moved?" is one comparison.
 */
function moved(snapshot: { percent: number | null; receivedBytes: number }): string {
  return `${snapshot.receivedBytes}:${snapshot.percent ?? -1}`;
}

/**
 * Whether the current wait has passed its horizon with nothing having moved.
 *
 * The clock is armed per stage and re-armed on every byte or percent that
 * changes, which is why it subscribes to the store directly rather than
 * depending on a rendered value: both are elided from the render snapshot
 * ([L06]), so a download that is making progress would otherwise look exactly
 * like one that had stopped.
 *
 * Bytes rather than percent alone ([B12]): on a 90 MB archive over a slow
 * link, a whole percent is nearly a megabyte, and a transfer moving 100 KB a
 * minute would trip a two-minute horizon while working perfectly. The percent
 * stays in the reading because extraction reports one and no bytes.
 *
 * `rearm` is the Retry button's nonce — a retry that posts an action the host
 * does not move on must still put the clock back, or the failed row would come
 * straight back without the wait having been given another chance.
 */
function useStalled(stage: UpdateStage, rearm: number): boolean {
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    setStalled(false);
    const deadline = WAIT_DEADLINE_MS[stage];
    if (deadline === undefined) return;
    let timer = 0;
    const arm = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setStalled(true), deadline);
    };
    arm();
    let last = moved(updateStore.getSnapshot());
    const unsubscribe = updateStore.subscribe(() => {
      const now = moved(updateStore.getSnapshot());
      if (now === last) return;
      last = now;
      arm();
    });
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [stage, rearm]);
  return stalled;
}

/** The panel's title, which tracks the stage the way the menu item's does. */
function title(state: UpdateRenderSnapshot): string {
  switch (state.stage) {
    case "idle":
    case "checking":
      return "Check for Updates";
    case "upToDate":
      return "Tug Is Up to Date";
    case "error":
      return "Update Failed";
    default:
      return state.version === ""
        ? "Update Tug"
        : `Update to Tug ${state.version}`;
  }
}

function StageIcon({ stage }: { stage: UpdateStage }): ReactElement {
  switch (stage) {
    case "upToDate":
      return <CircleCheck />;
    case "error":
      return <TriangleAlert />;
    default:
      return <ArrowDownToLine />;
  }
}

/**
 * The panel's one bottom button.
 *
 * Close is pause and posts nothing. The two terminal stages are the exception,
 * and about Sparkle rather than about the wizard: it holds a notice open until
 * it is acknowledged, so those stages send one.
 */
function closeAction(stage: UpdateStage): { label: string; action: UpdateAction | null } {
  switch (stage) {
    case "upToDate":
      return { label: "Done", action: "dismiss" };
    case "error":
      return { label: "Dismiss", action: "dismiss" };
    default:
      return { label: "Close", action: null };
  }
}

export function UpdateTug(): ReactElement {
  const state = useUpdateState();
  const overlayRoot = useCanvasOverlay();
  const requestNonce = useUpdateTugRequest();
  const deck = useGateDeck();
  // The deck's half of the rows ([B05]) — how many cards have a turn in
  // flight, and their titles, republished whenever that answer moves.
  const liveTurns = useLiveTurns();
  // Claude Code's half: what is installed, and any update of it in flight.
  const claudeVersion = useClaudeVersion();
  const auth = useAuth();
  // Open/closed lives in the request store rather than here, because the pill
  // reads it: it shows only while an update is live and this wizard is closed
  // ([B02]), and the two have no parent between them. This component is still
  // the only writer.
  const open = useUpdateTugOpen();
  // Freeze the deck's card count while the wizard is up ([B01]). Radix traps
  // the web view's focus and pointer; the menu bar is AppKit's and is not
  // trapped, so the fact has to cross to the host for ⌘N to go dark.
  usePublishAppModalOpen("update-tug", open);
  const [retryNonce, setRetryNonce] = useState(0);
  // The panel, for the two measurements the zoom needs: its rect on the way
  // out, and its rect as the destination on the way in.
  const contentRef = useRef<HTMLDivElement | null>(null);
  // The scrim, for the shared exit's fade.
  const scrimRef = useRef<HTMLDivElement | null>(null);
  const { shown, shortenNextExit } = useOverlayExit({
    open,
    panelRef: contentRef,
    scrimRef,
  });
  // True only while a Stop Work press is still inside its bounded wait. The
  // row cannot derive this from the count: a press whose sessions have not
  // acknowledged yet leaves the count exactly where it was.
  const [interrupting, setInterrupting] = useState(false);

  const waitingRow = useWaitingRow(state.stage);
  const stalled = useStalled(state.stage, retryNonce);
  const wasBelowFloor = useWasBelowFloor(state, claudeVersion.installed);

  // Re-read the installed Claude Code when the wizard is raised on an offer
  // that states a floor. See the header.
  const floorOffered =
    isOfferedStage(state.stage) && state.claudeCodeFloor !== null;
  useEffect(() => {
    if (!open || !floorOffered) return;
    getConnection()?.sendControlFrame("check_claude_version");
  }, [open, floorOffered]);

  // The host's door. A count rather than a callback, so the replay that follows
  // a deck reload re-reads a number this ref has already seen and nothing
  // happens; a number it has not seen is a raise, acted on exactly once ([B06]).
  //
  // Both doors consume their signal and then drop it while a sibling app-modal
  // holds the app ([B04]): the ref advances, so nothing is queued behind the
  // other wizard, and the pill stays lit and Check for Updates… stays enabled
  // so the door is still there when the setup wizard closes. Stacking the two
  // is what Spec S02 forbids, and raising the second over the first is how it
  // would happen.
  const revealed = useRef(state.revealCount);
  useEffect(() => {
    if (revealed.current === state.revealCount) return;
    revealed.current = state.revealCount;
    if (appModalStore.isOpenExcept("update-tug")) return;
    setUpdateTugOpen(true);
  }, [state.revealCount]);

  // The deck's door — the pill ([B01]). Same shape, and the initial value is
  // read rather than zeroed so a wizard mounted after a click does not open on
  // a request that was answered before it existed.
  const requested = useRef(requestNonce);
  useEffect(() => {
    if (requested.current === requestNonce) return;
    requested.current = requestNonce;
    if (appModalStore.isOpenExcept("update-tug")) return;
    setUpdateTugOpen(true);
  }, [requestNonce]);

  // Nothing to be open about. `idle` is the host saying the flow is over — the
  // user dismissed it, or it finished — and a panel left standing on it would be
  // a wizard about no update.
  //
  // Except when the flow is on its way *through* `idle` rather than ending in
  // it. Retry and Check Now are both answered by acknowledging the old notice,
  // publishing `dismissed` — an `idle` snapshot the deck really does receive —
  // and only then starting the check that lands on `checking`. Read literally,
  // the rule above closes the wizard in answer to the one press that asked for
  // the opposite: the user presses Retry on a failed update and the whole
  // surface vanishes, with no pill for `checking` to bring it back.
  //
  // So a press that expects a new check suppresses exactly one `idle`, and the
  // first stage that is not `idle` clears the expectation. Nothing else is
  // needed as a floor: a check that never starts leaves the wizard standing on
  // its Check row with Check Now on it, which is the state the user can act
  // from.
  const expectingCheck = useRef(false);
  useEffect(() => {
    if (state.stage !== "idle") {
      expectingCheck.current = false;
      return;
    }
    if (expectingCheck.current) {
      expectingCheck.current = false;
      return;
    }
    setUpdateTugOpen(false);
  }, [state.stage]);

  // The open flag as the ref callback below can read it. Written during render,
  // for the reason `useWaitingRow` above is: the callback fires inside the very
  // commit this render produces, and an effect would set it one commit late.
  const openNow = useRef(open);
  openNow.current = open;

  // The zoom in, from wherever the departing side left its rect to this panel.
  //
  // A **ref callback**, not a layout effect keyed on the open flag, and the
  // difference is load-bearing: Radix's Presence does not mount the content in
  // the commit that flips the flag, so an effect keyed on `open` runs with
  // nothing to measure and silently does nothing. The callback fires in the
  // commit that attaches the node, which is both the earliest moment the panel
  // can be measured and — the reason [B06] wants it — before first paint, so
  // `data-zoom` is on the element before its entrance has a frame to run in.
  //
  // The open guard is the other half of that, and it is not defensive: Radix
  // detaches and re-attaches the content node on the CLOSING commit too, so an
  // unguarded callback claims the rect `close` has just stashed and runs the
  // whole zoom home from the panel to the panel — a run of rectangles the size
  // of the wizard, standing still. The pill is the one that claims on a close.
  //
  // A run happens only when a stash was claimed, which is what keeps [B04]: a
  // wizard raised by the Tug menu or by Sparkle finds the slot empty and opens
  // exactly as it does today. And a run that declines to plant — reduced motion,
  // or a zero timing scale — leaves `data-zoom` off, so the CSS delay keyed on
  // it never applies and the panel is up on the first frame ([B09]).
  const attachContent = useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node;
    if (node === null) return;
    if (!openNow.current) return;
    const from = claimZoomRect();
    if (from === null) return;
    // Hold, measure, then run, and the order is the difference between the
    // last rectangle landing on the panel's edge and landing 4% inside it.
    // Both the panel's ordinary entrance and its zoomed one open at
    // `scale(0.96)`, and a box read while that keyframe is in effect is a box
    // 4% small. The hold is no animation at all, so the read is of the panel
    // at its real size; then the zoomed entrance goes on, and the mark comes
    // off again if the run turns out not to plant ([B09]).
    node.dataset.zoom = "hold";
    const box = node.getBoundingClientRect();
    node.dataset.zoom = "run";
    const planted = runZoomRects(from, {
      top: box.top,
      left: box.left,
      width: box.width,
      height: box.height,
    });
    if (!planted) delete node.dataset.zoom;
  }, []);

  const close = useCallback(() => {
    const stage = updateStore.getSnapshot().stage;
    const { action } = closeAction(stage);
    if (action !== null) postUpdateAction(action);
    // Measure before the flag clears, because clearing it is what unmounts the
    // panel ([B03]). Every close stashes; whether anything comes of it is the
    // pill's to decide, since only a pill that actually mounts claims the rect
    // and an unclaimed stash is swept a tick later ([B05]).
    if (contentRef.current !== null) stashZoomRect(contentRef.current);
    // A close into a live update is one the pill zooms home: the panel fades
    // over the run's first two-fifths, going as the rectangles leave it.
    if (isUpdateLive(stage) && zoomRunsCanPlant()) shortenNextExit(ZOOM_SURFACE_FADE_MS);
    setUpdateTugOpen(false);
  }, [shortenNextExit]);

  // Escape and ⌘. — `cancelDialog`, answered by the panel's
  // `DialogCancelResponder` (#173): the same act as the bottom button, on
  // every stage. Gated on the open flag, so a press during the exit fade does
  // not post a terminal stage's `dismiss` a second time.
  const handleCancel = useCallback(() => {
    if (openNow.current) close();
  }, [close]);

  const act = useCallback((action: UpdateAction) => {
    // Retry re-arms the horizon as well as posting: a host that does not move on
    // the action would otherwise hand back the failed row immediately, and the
    // user would have been given a button rather than another chance.
    if (action === "retry") setRetryNonce((n) => n + 1);
    // Both of these ask the host for a new check, and the host's route to one
    // passes through `idle`. See the effect above.
    // Resume is a third: nothing was kept, so it is a fresh check that lands
    // back on the same update.
    if (action === "retry" || action === "check" || action === "resume") {
      expectingCheck.current = true;
    }
    postUpdateAction(action);
  }, []);

  /**
   * The Stop Work press ([B03]). It asks the deck to end the turns and waits
   * for them, which is the quit pipeline's own bounded interrupt rather than a
   * second copy of it ([B06]) — one implementation of "interrupt and wait,
   * bounded", and the settle test is the lifecycle owner's own ([L28]).
   *
   * Nothing is latched on the way out. The row goes back to reading the deck
   * the moment the wait ends, whatever the wait achieved: sessions that never
   * acknowledged leave the row active with the same button on it, which is the
   * honest answer and the one the user can act on again.
   *
   * No confirm. The press *is* the confirmation — it does one thing, it says
   * which sessions it will do it to in the row's own detail line, and a dialog
   * asking whether the user meant the button they just pressed to stop work is
   * asking them to press stop twice.
   */
  const stopWork = useCallback(() => {
    setInterrupting(true);
    void deck.interruptLiveSessions().finally(() => setInterrupting(false));
  }, [deck]);

  // The Update press on the Claude Code row: the same request Configure Tug's
  // row sends. tugcast re-probes the version afterwards, and that reading —
  // rather than anything remembered here — is what settles the row.
  const updateClaude = useCallback(() => {
    claudeVersionStore.setUpdating(true);
    getConnection()?.sendControlFrame("update_claude");
  }, []);

  const transferring = auth.installing || auth.verifyingInstall;
  const claudeCode: ClaudeCodeReading = {
    installed: claudeVersion.installed,
    latest: claudeVersion.latest,
    updating: claudeVersion.updating,
    updateError: claudeVersion.updateError,
    transferring,
    counting:
      auth.installing && !auth.downloadFallback && !auth.downloadComplete,
    wasBelowFloor,
  };
  const model = deriveUpdateRows(
    state,
    liveTurns,
    waitingRow,
    stalled,
    interrupting,
    claudeCode,
  );
  const exit = closeAction(state.stage);
  const notes = offeredNotes(state);

  return (
    <AlertDialog.Root open={shown}>
      <AlertDialog.Portal container={overlayRoot}>
        <AlertDialog.Overlay ref={scrimRef} className="tug-alert-overlay" />
        <AlertDialog.Content
          ref={attachContent}
          className="tug-alert-content update-tug"
          data-slot="update-tug"
          data-testid="update-tug"
          data-stage={state.stage}
          aria-describedby={undefined}
          onEscapeKeyDown={(e) => {
            // Escape is the same act as the bottom button, on every stage — so
            // there is no way out that leaves Sparkle waiting on a reply the
            // user believes they sent. The keyboard's Escape arrives as
            // `cancelDialog`, through the responder below; this is the path for
            // one the chain did not take.
            e.preventDefault();
            handleCancel();
          }}
        >
          <DialogCancelResponder onCancel={handleCancel}>
          {/* In-jail key sink ([P13]): AlertDialog.Content's FocusScope is
              always trapped, so the engine's park must land inside it or every
              park while the wizard is up is answered by a Radix refocus. */}
          <div
            data-tug-key-sink=""
            tabIndex={-1}
            className="tug-key-sink"
            aria-label="Keyboard"
          />
          <div className="tug-alert-body" data-icon-tone={state.stage === "error" ? "danger" : "action"}>
            <div className="tug-alert-icon" aria-hidden="true">
              <StageIcon stage={state.stage} />
            </div>
            <div className="tug-alert-text">
              <AlertDialog.Title className="tug-alert-title">
                {title(state)}
              </AlertDialog.Title>
            </div>
          </div>

          {notes !== null ? (
            <div className="update-tug-notes" data-testid="update-tug-notes">
              {/* Keyed on the text: the block's static mode is mount-once, and
                  linked notes arrive after the wizard is already up. */}
              <TugMarkdownBlock key={notes} initialText={notes} />
            </div>
          ) : null}

          <ol className="update-tug-steps">
            {model.map((row) => (
              <TugStepRow
                key={row.key}
                className="update-tug-step"
                stepKey={row.key}
                status={row.status}
                label={row.label}
                detail={row.detail}
                body={row.body}
                edge={row.edge}
                action={
                  row.cta ? (
                    <TugPushButton
                      size="sm"
                      emphasis={row.status === "error" ? "outlined" : "filled"}
                      role={row.status === "error" ? "danger" : "action"}
                      // A busy row's CTA is dead unless it is the one that
                      // ends the thing that is busy — the press that stops a
                      // download has to work while the download is running,
                      // which is the whole of when it exists.
                      disabled={
                        row.status === "busy" &&
                        row.cta.action !== "cancel" &&
                        row.cta.action !== "pause" &&
                        row.cta.action !== STOP_WORK
                      }
                      data-testid={`update-tug-action-${row.cta.action}`}
                      onClick={() => {
                        if (!row.cta) return;
                        if (row.cta.action === STOP_WORK) stopWork();
                        else if (row.cta.action === UPDATE_CLAUDE) updateClaude();
                        else act(row.cta.action);
                      }}
                    >
                      {row.cta.label}
                    </TugPushButton>
                  ) : row.status === "done" ? (
                    <CircleCheck className="update-tug-step-check" size={28} aria-hidden="true" />
                  ) : null
                }
              />
            ))}
          </ol>

          <div className="tug-alert-actions">
            {isOfferedStage(state.stage) ? (
              <TugLink
                className="update-tug-all-notes"
                data-testid="update-tug-all-notes"
                href={ALL_RELEASE_NOTES_URL}
                external
                onClick={(e) => {
                  e.preventDefault();
                  openUrlInOS(ALL_RELEASE_NOTES_URL);
                }}
              >
                All release notes
              </TugLink>
            ) : null}
            <TugPushButton
              size="sm"
              emphasis="primary"
              role="action"
              data-testid="update-tug-close"
              onClick={close}
            >
              {exit.label}
            </TugPushButton>
          </div>
          </DialogCancelResponder>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
