/**
 * `SessionShareView` — the Session card's Share shade content.
 *
 * Share mode is a shade, like Changes and History: it rises from the bottom of
 * the card's view slot, resting on the Z2 status bar, and pushes the
 * transcript up by its own height, while the composer and Z2 stay where they
 * are. Unlike them it is modeless — the transcript above it stays live,
 * because that is where the turns are selected. The shade itself
 * (`TugSheetContent entrance="shade" shadeModeless`) is mounted by the
 * Session card around this view; this is what sits inside it.
 *
 * The shade is one step. The turns are chosen in the transcript, never in
 * the shade: every entry — a prompt, an answer, a shell exchange — carries a
 * check labelled Share at the right of its header for as long as the mode is
 * on (`share-turn-mark.tsx`), a click toggles that entry alone and a
 * shift-click extends from the anchor. The shade says so, and holds what is
 * done with the choice:
 *
 *  - **The header** is the modal header convention every sheet and alert
 *    wears (`styles/tugx-header.css`, the one-line case: the Share icon and
 *    the title).
 *  - **The call to action**, on the title's left edge and a size above a
 *    header's description, because it is the one thing a first-time user has
 *    to read: with nothing checked, "Check the turns you want to share in the
 *    transcript above, or select all turns."; with something checked, what
 *    is shared ({@link shareSelectionLine}) and "Check more above, select all
 *    turns, or clear all turns." The two actions are words of the sentence,
 *    link presses ({@link TugPressable} `variant="link"`), never buttons
 *    beside it. A quieter line under it says what a shift-click does.
 *  - **The form**: Include (an answer's final response only, or the whole
 *    answer with its tool calls as summaries or in full) over Format, each
 *    label right-aligned against its choices in one label column, so the
 *    two choice groups start on one left edge.
 *  - **The bottom row** ({@link ShareActionRow}): Done at its left, and at
 *    its right Action — Preview…, Copy, Save…, Share… — beside the action
 *    button, which wears the chosen action's name and performs it, the
 *    default, enabled once an entry is checked.
 *
 * `/share`, the File menu and the masthead open the shade with nothing
 * checked; Share from Here… checks that entry and every later one; a turn's
 * own SHARE button checks that entry. A send that completes leaves the mode;
 * Preview… and a cancelled save do not (`session-card.tsx`,
 * `share-actions.ts`).
 *
 * The shade holds the keyboard while it is up, as a sheet does: Tab walks the
 * shade's controls in reading order (one focus group, {@link ORDER}). The key
 * view starts on Include, and Return presses the action button from any
 * control that is not itself a button.
 *
 * The choices and the menu report through the chain; the view owns no state
 * of its own and applies each report to the card's store ([L11]). It reads
 * the store with `useSyncExternalStore` ([L02]).
 *
 * Laws: [L02] store snapshot via `useSyncExternalStore`; [L03] responder
 * registration in a layout effect (`useResponder`); [L06] the enabled look is
 * the buttons' own, the form's layout is CSS; [L07] handlers read live; [L11]
 * controls emit actions, this view responds; [L19] component authoring guide;
 * [L20] the header is the sheet's own classes, not a re-drawing.
 *
 * @module components/tugways/cards/session-share-view
 */

import "./session-share-view.css";

import React, { useCallback, useContext, useId, useLayoutEffect, useMemo, useRef } from "react";
import { Share } from "lucide-react";

import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugSheetHeader } from "@/components/tugways/tug-sheet-header";
import { useFocusManager } from "@/components/tugways/use-focusable";
import { TugSegmentedControl, type TugSegmentedControlItem } from "@/components/tugways/tug-segmented-control";
import { SHARE_ACTION_LABELS, ShareActionRow } from "./share-parts";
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

const TOOL_MODE_ITEMS: TugSegmentedControlItem[] = [
  { value: "response", label: "Response only" },
  { value: "summaries", label: "Summaries" },
  { value: "full", label: "Full" },
];

const FORMAT_ITEMS: TugSegmentedControlItem[] = [
  { value: "pdf", label: "PDF" },
  { value: "png", label: "Image" },
  { value: "markdown", label: "Markdown" },
  { value: "rtf", label: "Rich Text" },
];

/**
 * The shade's controls in Tab order: reading order, top to bottom. Clear all
 * turns is in the sentence only while something is checked, and Tab skips
 * its seat when it is not.
 */
const ORDER = {
  selectAll: 0,
  clearAll: 1,
  tools: 2,
  format: 3,
  done: 4,
  action: 5,
  go: 6,
} as const;

/** The shade's actions, in menu order. */
export const SHARE_ACTIONS: ReadonlyArray<ShareAction> = ["preview", "copy", "save", "share"];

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

export interface SessionShareViewProps {
  store: ShareTurnsStore;
  /** The card's transcript, which the call to action names the selection from. */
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
  // One focus group for the shade: Tab walks it in `ORDER`. The key view
  // starts on Include as the shade rises, so the action button wears the
  // default ring and Return performs it.
  const focusGroup = useId();
  const focusManager = useFocusManager();
  const cardId = useContext(CardIdContext);
  useLayoutEffect(() => {
    if (focusManager === null) return;
    focusManager.place(cardId, { kind: "focus-key", focusKey: `${focusGroup}:${ORDER.tools}` }, { modality: "keyboard" });
  }, [focusManager, cardId, focusGroup]);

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

  const selectAll = (
    <TugPressable
      variant="link"
      className="session-share-view__link"
      onClick={onMarkAll}
      focusGroup={focusGroup}
      focusOrder={ORDER.selectAll}
      data-testid="session-share-mark-all"
    >
      select all turns
    </TugPressable>
  );

  return (
    <ResponderScope>
      <div
        ref={responderRef as (el: HTMLDivElement | null) => void}
        className="session-share-view"
        data-slot="session-share-view"
        data-testid="session-share-view"
        data-rendering={snapshot.rendering ? "true" : undefined}
        role="group"
        aria-label="Share turns"
      >
        {/* The modal header convention, one-line case: the sheet's own
            classes, so the title is the type every sheet and alert wears. */}
        <TugSheetHeader className="session-share-view__header" icon={<Share />} iconTone="active" title="Share Turns" />
        {/* The call to action, on the title's left edge: where the turns are
            chosen, or what is chosen, with select all and clear all as words
            of the sentence. */}
        <div className="session-share-view__cta" data-testid="session-share-instruction">
          {count === 0 ? (
            <p className="session-share-view__cta-line">
              Check the turns you want to share in the transcript above, or {selectAll}.
            </p>
          ) : (
            <p className="session-share-view__cta-line">
              Sharing{" "}
              <strong className="session-share-view__selection" data-testid="session-share-selection">
                {selectionLine}
              </strong>
              . Check more above, {selectAll}, or{" "}
              <TugPressable
                variant="link"
                className="session-share-view__link"
                onClick={() => store.clearMarks()}
                focusGroup={focusGroup}
                focusOrder={ORDER.clearAll}
                data-testid="session-share-clear"
              >
                clear all turns
              </TugPressable>
              .
            </p>
          )}
          <p className="session-share-view__cta-hint">
            Shift-click a check to take every turn between it and the last one you clicked.
          </p>
        </div>
        {/* Include over Format, each label against its choices. */}
        <div className="session-share-view__form" data-testid="session-share-form">
          <span className="share-parts__label session-share-view__label">Include</span>
          <span className="share-parts__control">
            <TugSegmentedControl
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
          <span className="share-parts__label session-share-view__label">Format</span>
          <span className="share-parts__control">
            <TugSegmentedControl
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
          isDefault
          className="session-share-view__actions"
        />
      </div>
    </ResponderScope>
  );
}
