/**
 * The React root of a card's body page: the deck's provider stack around one
 * card, drawn whole — its pane's chrome and its `CardHost` — by
 * `BodyChromeFrame`.
 *
 * The stack is `DeckManager`'s root render without the members only a deck
 * has — the canvas, the banner, the bulletins, the app-wide gates — with the
 * page's card deck standing in as the deck. `CardHost` finds its content, root and
 * frame elements by its `hostStackId` in the pane registries rather than by
 * props, so this root renders the frame / root / content trio a pane would
 * and registers each under the body's pane id before the host reads them
 * ([L03]), unregistering on teardown ([L27]). Rendered once, at mount ([L01]).
 *
 * @module body/body-root
 */

import React, { useCallback, useLayoutEffect, useRef, useState } from "react";
import { getRegistration } from "../card-registry";
import { useCardFoldFocus } from "../components/chrome/card-fold-glyph";
import { composeProviders } from "../lib/compose-providers";
import { useSyncExternalStore } from "../lib/gesture-scope";
import { TugThemeProvider } from "../contexts/theme-provider";
import { TugTooltipProvider } from "../components/tugways/tug-tooltip";
import { ErrorBoundary } from "../components/chrome/error-boundary";
import { ResponderChainProvider } from "../components/tugways/responder-chain-provider";
import { TugAlertProvider } from "../components/tugways/tug-alert";
import { CardDeckContext, DeckViewContext } from "../card-deck-context";
import type { DeckView } from "../card-deck";
import { CardLifecycleContext } from "../lib/card-lifecycle";
import { AppLifecycleContext, type AppLifecycle } from "../lib/app-lifecycle";
import { SheetLifecycleContext, type SheetLifecycle } from "../lib/sheet-lifecycle";
import { BannerLifecycleContext, type BannerLifecycle } from "../lib/banner-lifecycle";
import { SpaceLayerShownContext } from "../components/chrome/space-layer";
import { CanvasOverlayRoot } from "../components/chrome/canvas-overlay-root";
import { EmblemPickerHost } from "../components/chrome/emblem-picker-host";
import { isEmblemTarget } from "../lib/emblem-owner";
import { openEmblemPicker } from "../lib/emblem-picker-store";
import { useResponder } from "../components/tugways/use-responder";
import type { ActionEvent } from "../components/tugways/responder-chain";
import { TUG_ACTIONS } from "../components/tugways/action-vocabulary";
import * as paneContentRegistry from "../components/chrome/pane-content-registry";
import * as paneFrameRegistry from "../components/chrome/pane-frame-registry";
import * as paneRootRegistry from "../components/chrome/pane-root-registry";
import { RAIL_TREATMENT, RAIL_TREATMENT_ATTRIBUTE } from "../lib/layout-imposer";
import { bodyPaneId, type BodyCardDeck } from "./body-card-deck";
import { refuseCardModalHold } from "../lib/card-modal-hold-store";
import { getCardCloseGuard } from "../lib/card-close-guard";
import { paneChrome, paneCloseCard, paneSelectTab } from "../bus/declarations/pane";
import { askClosePane } from "./body-chrome";
import type { CardTitleBarHandle } from "../components/chrome/card-title-bar";
import { BodyChromeFrame } from "./body-chrome-frame";
import { UsageContext } from "../lib/usage-context";
import { isDictionaryLookupRequest, lookUpInDictionary } from "../lib/dictionary-lookup";
import { copySelectionAsPlainText } from "../lib/copy-as-plain-text";
import type { UsageStore } from "../lib/usage-store";

export interface BodyRootProps {
  deck: BodyCardDeck;
  /** The deck an arrangement card lists (`createDeckView`), or null for any other card. */
  view: DeckView | null;
  componentId: string;
  appLifecycle: AppLifecycle;
  sheetLifecycle: SheetLifecycle;
  bannerLifecycle: BannerLifecycle;
  /** This page's `/usage` store, which the Session card's sheet reads. */
  usageStore: UsageStore;
}

/**
 * The frame / root / content trio a pane renders, registered under the body's
 * pane id, and the `card`-kind responder a pane is. The chain finds a page's
 * key card by walking up from its first responder to a `card` node — in the
 * shell that is the card's pane — so without one here a key-card command
 * (Focus Prompt, Find, the turn items) would find no card in the body at all.
 * The card's own responders register beneath it, and its frame carries the
 * node's `data-responder-id` so the content scan finds them in the DOM.
 */
function BodyPane({
  deck,
  cardId,
  componentId,
}: {
  deck: BodyCardDeck;
  cardId: string;
  componentId: string;
}): React.ReactElement {
  const paneId = bodyPaneId(cardId);
  const [frameEl, setFrameEl] = useState<HTMLDivElement | null>(null);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const [contentEl, setContentEl] = useState<HTMLDivElement | null>(null);
  // The card draws its pane's chrome here, from the pane's facts the shell
  // publishes to it ([L02]), and the title bar's imperative handle is what its
  // close and reveal verbs drive, as the shell's pane's is.
  const chrome = useSyncExternalStore(paneChrome.subscribe, paneChrome.getSnapshot);
  const titleBarRef = useRef<CardTitleBarHandle>(null);
  // The pane currency a card's content can send its pane: `ADD_TAB` and
  // `CLOSE_TAB` are not commands, so the unhandled-target hook would not
  // forward them; answered here as the shell's pane answers them. A
  // `CLOSE_TAB` for this card — the unbound Session card's picker Cancel
  // sends one — meets the card's modal hold first and its own close guard
  // next, as the shell's tab × does, and then asks the shell to close it.
  const actions = React.useMemo(
    () => ({
      [TUG_ACTIONS.ADD_TAB]: (event: ActionEvent) => {
        if (typeof event.value !== "string") return;
        deck.addCardToPane(paneId, event.value);
      },
      [TUG_ACTIONS.CLOSE_TAB]: (event: ActionEvent) => {
        if (typeof event.value !== "string") return;
        // A sibling's tab: the shell closes it, through its holds and guard.
        if (event.value !== cardId) {
          paneCloseCard.dispatch({ cardId: event.value });
          return;
        }
        if (refuseCardModalHold(cardId)) return;
        const guard = getCardCloseGuard(cardId);
        if (guard === null) {
          deck.removeCard(paneId, cardId);
          return;
        }
        void guard.run().then((answer) => {
          if (answer === "close") deck.removeCard(paneId, cardId);
        });
      },
      // The chrome's verbs: a tab pressed, and the closes and the reveal that
      // run through the title bar's own confirm and picker, as the shell's
      // pane answers them.
      [TUG_ACTIONS.SELECT_TAB]: (event: ActionEvent) => {
        if (typeof event.value === "string" && event.value !== cardId) paneSelectTab.dispatch({ cardId: event.value });
      },
      // Whether a close asks, and what, is the shell's rule over the whole
      // pane (`closeAsksOf`), carried in `pane.chrome`.
      [TUG_ACTIONS.CLOSE]: (_event: ActionEvent) => {
        const chrome = paneChrome.getSnapshot();
        if (chrome === null || chrome.tabs.length <= 1) {
          titleBarRef.current?.requestClose();
          return;
        }
        const ask = chrome.close.card;
        titleBarRef.current?.requestCloseWith({
          needsConfirm: ask.confirm,
          message: ask.message,
          confirmLabel: ask.label,
          onConfirm: () => deck.removeCard(paneId, cardId),
        });
      },
      [TUG_ACTIONS.CLOSE_ALL]: (_event: ActionEvent) => {
        const ask = paneChrome.getSnapshot()?.close.all;
        if (ask === undefined) return;
        titleBarRef.current?.requestCloseWith({
          needsConfirm: ask.confirm,
          message: ask.message,
          confirmLabel: ask.label,
          onConfirm: askClosePane,
          guardScope: "pane",
        });
      },
      [TUG_ACTIONS.CLOSE_PANE]: (_event: ActionEvent) => {
        titleBarRef.current?.requestClose();
      },
      [TUG_ACTIONS.REVEAL_STACK]: (_event: ActionEvent) => {
        titleBarRef.current?.revealStack();
      },
      // Look Up in Dictionary, from any text surface's context menu in this
      // card. The shell answers it at the deck's root, which this page does
      // not have, and it is not a command either, so unanswered it would walk
      // off this root and go nowhere. It is posted from here and never handed
      // to the shell: its anchor was measured in this page's viewport, and the
      // host puts the panel up on the view that posted it.
      [TUG_ACTIONS.LOOK_UP_IN_DICTIONARY]: (event: ActionEvent) => {
        if (!isDictionaryLookupRequest(event.value)) return;
        lookUpInDictionary(event.value);
      },
      // Copy as Plain Text reads the live document selection, which in a
      // body card is THIS page's: the shell answers the action at the deck's
      // root over its own selection, so handed there it copied nothing. Like
      // Look Up, it is answered here and never forwarded. ⌥⇧⌘C reaches this
      // too — the shell routes the key-card command to this body's chain.
      [TUG_ACTIONS.COPY_ALTERNATE]: (_event: ActionEvent) => {
        copySelectionAsPlainText();
      },
      // Change Emblem…, from any menu in this card: the picker is this
      // page's, drawn where the menu stood, as the shell's root answers it.
      [TUG_ACTIONS.CHANGE_EMBLEM]: (event: ActionEvent) => {
        if (isEmblemTarget(event.value)) openEmblemPicker(event.value);
      },
    }),
    [deck, paneId, cardId],
  );
  const { ResponderScope, responderRef } = useResponder({ id: paneId, kind: "card", actions });
  // The shell's rule for a focused pane (`pane-focus-controller.ts`): it is
  // the deck's active pane. A page draws the look its card is seen with, and
  // it is seen only while its card is its pane's active one, so the look is
  // its pane's, whichever tab is active (`card.context`'s `paneFocused`):
  // its own workspace's focused pane — the first responder's while the
  // workspace is shown, the one it was left on while it is parked. A hidden
  // tab sibling has then drawn the look a tab switch shows, and the switch,
  // the host trading which sibling is opaque, never shows the arriving card
  // dim for a frame before the shell's word reaches it (`at0746`); the look
  // holds through a park, and a switch back shows it lit from the first
  // frame. Written as an attribute the recede's layers key on ([L02], [L06]).
  const focused = useSyncExternalStore(deck.subscribe, deck.getFocusedLook);
  useLayoutEffect(() => {
    for (const el of [frameEl, rootEl]) {
      if (el !== null) el.dataset.focused = focused ? "true" : "false";
    }
  }, [frameEl, rootEl, focused]);
  // The fold the shell's pane stands under, on this page's frame as the
  // shell's pane writes it on its own (`tug-pane.tsx`): the generic folded
  // form (`holdFoldedBody`) watches the frame's `data-folded` to land
  // `data-card-fold` and `inert` on the card host ([L06]). The crossing the
  // shell relays is mirrored on the frame before the context reaches the
  // deck (`body-main.ts`), so the fold's end is heard here as there.
  //
  // The keyboard across a fold is this page's too: the card draws the fold
  // glyph here, so `useCardFoldFocus` runs here whole — the fold onto the
  // glyph and the unfold back to the card's content, which only this page
  // can reach — and the shell's stands down. It runs after the write below,
  // so the unfold's placement queues behind the fold observer's microtask
  // that lifts the host's `inert`, as in the shell.
  const folded = useSyncExternalStore(deck.subscribe, () => deck.getContext().folded === true);
  useLayoutEffect(() => {
    if (frameEl === null) return;
    if (folded) frameEl.setAttribute("data-folded", "true");
    else frameEl.removeAttribute("data-folded");
  }, [frameEl, folded]);
  const readFirstResponderCardId = useCallback(() => deck.getContext().firstResponderCardId, [deck]);
  useCardFoldFocus(
    cardId,
    componentId,
    folded,
    getRegistration(componentId)?.ownsFoldedForm !== true,
    readFirstResponderCardId,
  );
  // A pinned rail paints the rail's own surface: the shell's treatment rule
  // keys on the deck's treatment and the pane's pinned side, and this page's
  // `body` is where its surface token resolves, so both are written here
  // ([L06]). The treatment is the shell's constant; the side is the shell's
  // word in the card's context.
  const railSide = useSyncExternalStore(deck.subscribe, deck.getRailSide);
  useLayoutEffect(() => {
    document.documentElement.setAttribute(RAIL_TREATMENT_ATTRIBUTE, RAIL_TREATMENT);
    if (railSide === null) delete document.body.dataset.bodyRailSide;
    else document.body.dataset.bodyRailSide = railSide;
  }, [railSide]);
  const setFrame = useCallback(
    (el: HTMLDivElement | null) => {
      setFrameEl(el);
      responderRef(el);
    },
    [responderRef],
  );

  useLayoutEffect(() => {
    if (frameEl === null) return;
    paneFrameRegistry.register(paneId, frameEl);
    return () => paneFrameRegistry.unregister(paneId);
  }, [paneId, frameEl]);
  useLayoutEffect(() => {
    if (rootEl === null) return;
    paneRootRegistry.register(paneId, rootEl);
    return () => paneRootRegistry.unregister(paneId);
  }, [paneId, rootEl]);
  useLayoutEffect(() => {
    if (contentEl === null) return;
    paneContentRegistry.register(paneId, contentEl);
    return () => paneContentRegistry.unregister(paneId);
  }, [paneId, contentEl]);

  return (
    <BodyChromeFrame
      deck={deck}
      cardId={cardId}
      componentId={componentId}
      paneId={paneId}
      chrome={chrome}
      folded={folded}
      focused={focused}
      frameEl={frameEl}
      rootEl={rootEl}
      setFrame={setFrame}
      setRootEl={setRootEl}
      setContentEl={setContentEl}
      titleBarRef={titleBarRef}
      ResponderScope={ResponderScope}
    />
  );
}

export function renderBodyRoot(props: BodyRootProps): React.ReactElement {
  const { deck, view, componentId } = props;
  return composeProviders(
    [
      [TugThemeProvider, null],
      [TugTooltipProvider, null],
      [ErrorBoundary, null],
      [ResponderChainProvider, null],
      [CardDeckContext.Provider, { value: deck }],
      [DeckViewContext.Provider, { value: view }],
      [UsageContext.Provider, { value: props.usageStore }],
      [CardLifecycleContext.Provider, { value: deck.cardLifecycle }],
      [AppLifecycleContext.Provider, { value: props.appLifecycle }],
      [SheetLifecycleContext.Provider, { value: props.sheetLifecycle }],
      [BannerLifecycleContext.Provider, { value: props.bannerLifecycle }],
      [TugAlertProvider, null],
      [SpaceLayerShownContext.Provider, { value: deck.layerShownSource }],
    ],
    React.createElement(
      React.Fragment,
      null,
      React.createElement(BodyPane, { deck, cardId: deck.cardId, componentId }),
      React.createElement(CanvasOverlayRoot, {}),
      React.createElement(EmblemPickerHost, {}),
    ),
  );
}
