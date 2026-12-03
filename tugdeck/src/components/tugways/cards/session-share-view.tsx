/**
 * `SessionShareView` — the Session card's Share shade content.
 *
 * Share mode is a shade, like Changes and History: it rises from the bottom of
 * the card's view slot, resting on the Z2 status bar, and pushes the
 * transcript up by its own height, while the composer and Z2 stay where they
 * are. Unlike them it is modeless — the transcript above it stays live,
 * because that is where the turns are selected. The shade itself
 * (`TugSheetContent presentation="shade" shadeModeless`) is mounted by the
 * Session card around this view; this is what sits inside it.
 *
 * The shade works in two steps, each made of the share family's own rows,
 * each in the modal header convention every sheet and alert wears
 * (`styles/tugx-header.css`, the two-line case: the Share icon, the title,
 * and a description):
 *
 *  - **Step 1, pick turns.** Every entry — a prompt, an answer, a shell
 *    exchange — shows a check at the right of its header, after its address;
 *    a click toggles that entry alone and a shift-click extends from the
 *    anchor. The title row carries the count, Select All and Clear All at its
 *    right, flush right so they hold still as the count changes; the
 *    instruction is the description. The bottom row has Done at its left and
 *    Next at its right, the default, enabled once a turn is selected.
 *  - **Step 2, format and send.** The checks are hidden. The title row
 *    carries Change Turns, which goes back to step 1 with the selection
 *    kept; the description names the selection. Then the form: Include (an
 *    answer's final response only, or the whole answer with its tool calls
 *    as summaries or in full) and Format on one line, Include's label in the
 *    header icon's column, stacked when the line does not fit
 *    ({@link useShareFormFit}). Then the bottom row ({@link ShareActionRow}):
 *    Done at its left, and at its right Action — Preview…, Copy, Save…,
 *    Share… — beside the action button, which wears the chosen action's name
 *    and performs it, the default.
 *
 * Both steps stand in one grid cell, so the shade is as tall as the taller
 * and stepping never moves the transcript; the step not showing is hidden
 * and inert, and only the showing step's button wears the default ring.
 * `/share`, the File menu, the masthead and Share from Here… open step 1; a
 * turn's own SHARE button opens step 2 with that entry selected. A send that
 * completes leaves the mode; Preview… and a cancelled save do not
 * (`session-card.tsx`, `share-actions.ts`).
 *
 * The shade holds the keyboard while it is up, as a sheet does: Tab walks the
 * showing step's controls in reading order (one focus group, {@link ORDER};
 * the hidden step's are inert and skipped). In step 2 the key view starts on
 * Include and Return presses the action button from any control that is not
 * itself a button; in step 1 it starts on Next when entries are already
 * selected, and on Select All when none are.
 *
 * The choices and the menu report through the chain; the view owns no state
 * of its own and applies each report to the card's store ([L11]). It reads
 * the store with `useSyncExternalStore` ([L02]).
 *
 * Laws: [L02] store snapshot via `useSyncExternalStore`; [L03] responder
 * registration in a layout effect (`useResponder`); [L06] the enabled look is
 * the buttons' own; [L07] handlers read live; [L11] controls emit actions,
 * this view responds; [L19] component authoring guide; [L20] the header is
 * the sheet's own classes, not a re-drawing.
 *
 * @module components/tugways/cards/session-share-view
 */

import "./session-share-view.css";

import React, { useCallback, useContext, useId, useLayoutEffect, useMemo, useRef } from "react";
import { Share } from "lucide-react";

import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useFocusManager } from "@/components/tugways/use-focusable";
import { TugChoiceGroup, type TugChoiceItem } from "@/components/tugways/tug-choice-group";
import { SHARE_ACTION_LABELS, ShareActionRow, StableLabel } from "./share-parts";
import { useResponder } from "@/components/tugways/use-responder";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import type { ActionEvent } from "@/components/tugways/responder-chain";
import { CardIdContext } from "@/lib/card-id-context";
import type { CodeSessionStore } from "@/lib/code-session-store";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import type { ShareAction, ShareTurnsStore } from "@/lib/share-turns-store";
import type { ShareAnchor } from "@/lib/os-share";
import {
  shareEntryAddresses,
  shareSelectionLine,
  type ShareFormat,
  type ShareToolMode,
} from "@/lib/share-turns";

const TOOL_MODE_ITEMS: TugChoiceItem[] = [
  { value: "response", label: "Response only" },
  { value: "summaries", label: "Summaries" },
  { value: "full", label: "Full" },
];

const FORMAT_ITEMS: TugChoiceItem[] = [
  { value: "pdf", label: "PDF" },
  { value: "png", label: "Image" },
  { value: "markdown", label: "Markdown" },
  { value: "rtf", label: "Rich Text" },
];

/**
 * The shade's controls in Tab order: reading order, top to bottom, step 1's
 * then step 2's. One focus group holds both; the step not showing is inert,
 * so Tab walks only the one in view.
 */
const ORDER = {
  selectAll: 0,
  clearAll: 1,
  pickDone: 2,
  next: 3,
  changeTurns: 4,
  tools: 5,
  format: 6,
  done: 7,
  action: 8,
  go: 9,
} as const;

/** The shade's actions, in menu order. */
export const SHARE_ACTIONS: ReadonlyArray<ShareAction> = ["preview", "copy", "save", "share"];

/** The action names, which Next's label is as wide as: it takes the action button's seat. */
const ACTION_LABELS = SHARE_ACTIONS.map((action) => SHARE_ACTION_LABELS[action]);

function isToolMode(value: string): value is ShareToolMode {
  return value === "response" || value === "summaries" || value === "full";
}

function isFormat(value: string): value is ShareFormat {
  return value === "markdown" || value === "rtf" || value === "pdf" || value === "png";
}

function isAction(value: string): value is ShareAction {
  return (SHARE_ACTIONS as ReadonlyArray<string>).includes(value);
}

/** The name the action button and the menu's trigger wear for `action`. */
export function shareActionLabel(action: ShareAction): string {
  return SHARE_ACTION_LABELS[action];
}

/**
 * Lay the share form's Include and Format on one line when they fit and stack
 * them when they do not, by writing `data-layout="line"` or `"stack"` on the
 * form ([L06]: a DOM attribute, never React state). The line's width is read
 * while it is laid out as a line — its `scrollWidth`, which overflows when it
 * does not fit — and remembered, so a stacked form goes back to a line only
 * once the form is that wide again and never flips back and forth.
 */
export function useShareFormFit(formRef: React.RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const form = formRef.current;
    if (form === null) return;
    let lineWidth = 0;
    const fit = (): void => {
      // A shade not laid out (closed, or not yet risen) measures nothing.
      if (form.clientWidth === 0) return;
      if (form.dataset.layout !== "stack") {
        lineWidth = form.scrollWidth;
        if (lineWidth > form.clientWidth + 0.5) form.dataset.layout = "stack";
      } else if (lineWidth > 0 && form.clientWidth >= lineWidth) {
        form.dataset.layout = "line";
        // Re-read on the line itself, in case its parts changed width.
        if (form.scrollWidth > form.clientWidth + 0.5) form.dataset.layout = "stack";
      }
    };
    form.dataset.layout = "line";
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(form);
    return () => observer.disconnect();
  }, [formRef]);
}

/** "1 turn selected", "3 turns selected", or "No turns selected". */
export function shareCountLabel(count: number): string {
  if (count === 0) return "No turns selected";
  return count === 1 ? "1 turn selected" : `${count} turns selected`;
}

export interface SessionShareViewProps {
  store: ShareTurnsStore;
  /** The card's transcript, which step 2 names the selection from. */
  codeSessionStore: CodeSessionStore;
  onPreview: () => void;
  onCopy: () => void;
  onSave: () => void;
  /**
   * Share… — handed a reader of the action button's rect in this page's
   * viewport, read when the picker is about to show (after any preview), for
   * its anchor.
   */
  onShare: (anchor: () => ShareAnchor | null) => void;
  /** Leave share mode — Done and Escape. */
  onDone: () => void;
  /** Select every entry — the card knows which those are. */
  onMarkAll: () => void;
}

export function SessionShareView({
  store,
  codeSessionStore,
  onPreview,
  onCopy,
  onSave,
  onShare,
  onDone,
  onMarkAll,
}: SessionShareViewProps): React.ReactElement {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const count = snapshot.selected.size;
  const canAct = count > 0 && !snapshot.rendering;
  const picking = snapshot.step === "pick";
  // The two parts of the session the selection line reads, each selected
  // rather than the whole snapshot, so a streaming turn's other changes do
  // not redraw the shade.
  const transcript = useSyncExternalStore(
    codeSessionStore.subscribe,
    () => codeSessionStore.getSnapshot().transcript,
  );
  const replayWindow = useSyncExternalStore(
    codeSessionStore.subscribe,
    () => codeSessionStore.getSnapshot().replayWindow,
  );
  const selectionLine = useMemo(
    () => shareSelectionLine(shareEntryAddresses(transcript, { replayWindow }, snapshot.selected)),
    [transcript, replayWindow, snapshot.selected],
  );

  const toolSenderId = useId();
  const formatSenderId = useId();
  const actionSenderId = useId();
  const viewResponderId = useId();
  // One focus group for the shade: Tab walks it in `ORDER`. The key view is
  // placed as each step shows, since the control it rested on has just gone
  // inert. Step 2's starts on Include, so the action button wears the
  // default ring and Return performs it. Step 1 holds only buttons, and a
  // button holding the key view is Return's own, so the key view starts on
  // Next when entries are already selected — Return goes forward — and on
  // Select All when none are. Read when the step changes, never as the count
  // does ([L07]).
  const focusGroup = useId();
  const focusManager = useFocusManager();
  const cardId = useContext(CardIdContext);
  useLayoutEffect(() => {
    if (focusManager === null) return;
    const selected = store.getSnapshot().selected.size > 0;
    const order = !picking ? ORDER.tools : selected ? ORDER.next : ORDER.selectAll;
    focusManager.place(cardId, { kind: "focus-key", focusKey: `${focusGroup}:${order}` }, { modality: "keyboard" });
  }, [focusManager, cardId, focusGroup, picking, store]);

  const { ResponderScope, responderRef } = useResponder({
    id: viewResponderId,
    actions: {
      [TUG_ACTIONS.SELECT_VALUE]: (event: ActionEvent) => {
        const value = event.value;
        if (typeof value !== "string") return;
        if (event.sender === toolSenderId && isToolMode(value)) store.setToolMode(value);
        else if (event.sender === formatSenderId && isFormat(value)) store.setFormat(value);
        else if (event.sender === actionSenderId && isAction(value)) store.setAction(value);
      },
    },
  });

  // The action button performs whatever the Action menu names, read live at
  // the press ([L07]). Share… anchors the system picker at this button.
  const goButtonRef = useRef<HTMLButtonElement | null>(null);
  const formRef = useRef<HTMLDivElement | null>(null);
  useShareFormFit(formRef);
  const go = useCallback(() => {
    switch (store.getSnapshot().action) {
      case "preview":
        onPreview();
        return;
      case "copy":
        onCopy();
        return;
      case "save":
        onSave();
        return;
      case "share":
        onShare(() => {
          const rect = goButtonRef.current?.getBoundingClientRect();
          return rect === undefined ? null : { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
        });
        return;
    }
  }, [store, onPreview, onCopy, onSave, onShare]);

  return (
    <ResponderScope>
      <div
        ref={responderRef as (el: HTMLDivElement | null) => void}
        className="session-share-view"
        data-slot="session-share-view"
        data-testid="session-share-view"
        data-step={snapshot.step}
        data-rendering={snapshot.rendering ? "true" : undefined}
        role="group"
        aria-label="Share turns"
      >
        {/* Step 1: pick the turns. */}
        <div
          className="session-share-view__step"
          data-share-step="pick"
          data-showing={picking ? "true" : "false"}
          inert={!picking}
        >
          {/* The modal header convention, two-line case: the sheet's own
              classes, so the shade's title and instruction are the type every
              sheet and alert already wears. The title row is tall enough for
              the buttons: the count, Select All and Clear All at its right,
              the buttons flush right and the count growing leftward from
              them, so nothing moves as the count changes. */}
          <div
            className="session-share-view__header tug-sheet-header"
            data-has-description="true"
            data-icon-tone="active"
          >
            <div className="tug-sheet-icon" aria-hidden="true">
              <Share />
            </div>
            <div className="tug-sheet-heading">
              <div className="session-share-view__title-row">
                <div className="tug-sheet-title">Share Turns</div>
                <div className="session-share-view__marks" data-testid="session-share-marks">
                  <span className="session-share-view__count" data-testid="session-share-count">
                    {shareCountLabel(count)}
                  </span>
                  <TugPushButton
                    size="sm"
                    emphasis="outlined"
                    role="action"
                    onClick={onMarkAll}
                    focusGroup={focusGroup}
                    focusOrder={ORDER.selectAll}
                    data-testid="session-share-mark-all"
                  >
                    Select All
                  </TugPushButton>
                  <TugPushButton
                    size="sm"
                    emphasis="outlined"
                    role="action"
                    disabled={count === 0}
                    onClick={() => store.clearMarks()}
                    focusGroup={focusGroup}
                    focusOrder={ORDER.clearAll}
                    data-testid="session-share-clear"
                  >
                    Clear All
                  </TugPushButton>
                </div>
              </div>
              <p className="tug-sheet-description" data-testid="session-share-instruction">
                Check the box at the right of each turn you want to share. Shift-click a box to select
                every turn between it and the last one you clicked, or use the buttons above to
                select turns.
              </p>
            </div>
          </div>
          {/* Done at the left; Next in the action button's seat, as wide. */}
          <div className="share-parts__actions tug-sheet-actions">
            <TugPushButton
              size="sm"
              emphasis="outlined"
              role="action"
              onClick={onDone}
              focusGroup={focusGroup}
              focusOrder={ORDER.pickDone}
              data-testid="session-share-done"
            >
              Done
            </TugPushButton>
            <span className="share-parts__go">
              <TugPushButton
                size="sm"
                emphasis="primary"
                role="action"
                disabled={count === 0}
                onClick={() => store.setStep("send")}
                focusGroup={focusGroup}
                focusOrder={ORDER.next}
                data-testid="session-share-next"
                persistentDefaultRing={picking}
              >
                <StableLabel label="Next" labels={ACTION_LABELS} />
              </TugPushButton>
            </span>
          </div>
        </div>
        {/* Step 2: format and send. */}
        <div
          className="session-share-view__step"
          data-share-step="send"
          data-showing={picking ? "false" : "true"}
          inert={picking}
        >
          <div
            className="session-share-view__header tug-sheet-header"
            data-has-description="true"
            data-icon-tone="active"
          >
            <div className="tug-sheet-icon" aria-hidden="true">
              <Share />
            </div>
            <div className="tug-sheet-heading">
              <div className="session-share-view__title-row">
                <div className="tug-sheet-title">Share Turns</div>
                <div className="session-share-view__marks">
                  <TugPushButton
                    size="sm"
                    emphasis="outlined"
                    role="action"
                    onClick={() => store.setStep("pick")}
                    focusGroup={focusGroup}
                    focusOrder={ORDER.changeTurns}
                    data-testid="session-share-change-turns"
                  >
                    Change Turns
                  </TugPushButton>
                </div>
              </div>
              <p className="tug-sheet-description" data-testid="session-share-selection">
                {selectionLine}
              </p>
            </div>
          </div>
          {/* Include and Format on one line when they fit, stacked when not;
              Include's label in the icon column either way. */}
          <div className="session-share-view__form" ref={formRef} data-testid="session-share-form">
            <span className="share-parts__label session-share-view__label--lead">Include</span>
            <span className="share-parts__control">
              <TugChoiceGroup
                items={TOOL_MODE_ITEMS}
                value={snapshot.toolMode}
                senderId={toolSenderId}
                size="sm"
                commit="live"
                focusGroup={focusGroup}
                focusOrder={ORDER.tools}
                aria-label="Include"
                data-testid="session-share-tool-mode"
              />
            </span>
            <span className="share-parts__label session-share-view__label--format">Format</span>
            <span className="share-parts__control session-share-view__control--format">
              <TugChoiceGroup
                items={FORMAT_ITEMS}
                value={snapshot.format}
                senderId={formatSenderId}
                size="sm"
                commit="live"
                focusGroup={focusGroup}
                focusOrder={ORDER.format}
                aria-label="Format"
                data-testid="session-share-format"
              />
            </span>
          </div>
          {/* The bottom row: Done at the left; Action and its button together
              at the right. */}
          <ShareActionRow
            actions={SHARE_ACTIONS}
            action={snapshot.action}
            actionSenderId={actionSenderId}
            canAct={canAct}
            rendering={snapshot.rendering}
            onDone={onDone}
            onGo={go}
            goRef={goButtonRef}
            focusGroup={focusGroup}
            focusOrder={ORDER}
            testId="session-share"
            isDefault={!picking}
          />
        </div>
      </div>
    </ResponderScope>
  );
}
