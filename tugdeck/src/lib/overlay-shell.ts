/**
 * The shell's half of the overlay page.
 *
 * Where the host makes body views it also keeps an overlay above every card
 * ([B07]), and the shell asks for it at boot ({@link requestOverlay}). What the
 * overlay shows for the shell crosses from here: the restore gate's fold, the
 * host's update state and the live-turn count it is read beside, and the
 * surfaces anchored to cards at rest (`lib/overlay-surfaces.ts`). What the
 * overlay asks of the shell is answered here: an update action for the host,
 * the setup wizard's first session, and the modals it has up, which the
 * shell's menu reads. An alert the shell raises is asked of the overlay
 * ({@link overlayShowAlert}), and so is the naming modal's workspace name
 * (`workspace-name-request.ts`), and the Tug menu's Configure Tug… opens the
 * wizard there. Open Quickly is drawn there too ([B08]): the shell's open
 * state crosses, and its close and the file it chose come back.
 *
 * None of it carries a card's geometry while the card moves.
 *
 * @module lib/overlay-shell
 */

import type React from "react";
import type { CardDeck } from "../card-deck";
import {
  overlayAlert,
  overlayAppModal,
  overlayBulletin,
  overlayCloseFigureBullseye,
  overlayCloseOpenQuickly,
  overlayFigureBullseye,
  overlayLiveTurns,
  overlayNetworkPath,
  overlayOpenConfigure,
  overlayOpenFile,
  overlayOpenFirstSession,
  overlayOpenPreview,
  overlayOpenQuickly,
  overlayRevealSettings,
  overlayPreview,
  overlayPreviewAnswer,
  overlayPreviewAnswered,
  overlayPreviewLocate,
  overlayPreviewLocated,
  overlayPreviewBytes,
  overlayPreviewBytesAsk,
  overlayPreviewBytesGiven,
  overlayPreviewBytesWanted,
  overlayUpdatePreview,
  overlayRestoreGate,
  overlayShowFigureBullseye,
  overlayUpdateAction,
  overlayUpdateState,
  overlayWorkspaceName,
  overlayWorkspaceNameAnswer,
} from "../bus/declarations/overlay";
import { pageBus } from "../bus/page-bus";
import { postToHost } from "../host/channel";
import { overlayCreateToHost } from "../host/declarations/overlay";
import { appModalStore } from "./app-modal-store";
import { setBulletinRelay } from "./bulletin-relay";
import { getAppLifecycle } from "./app-lifecycle";
import { hostCapabilitiesStore } from "./body-handoff";
import { setConfigureTugOnDemandSink } from "./configure-tug-request-store";
import { closeFigureBullseye, getFigureBullseye, showFigureBullseye, subscribeFigureBullseye } from "./figure-bullseye-store";
import { liveTurnsStore } from "./live-turns-store";
import { networkPathStore } from "./network-path-store";
import { openFileInCard } from "./open-file-in-card";
import {
  closeOpenQuickly,
  getOpenQuicklyOpen,
  getOpenQuicklySeq,
  subscribeOpenQuickly,
  subscribeOpenQuicklyRequests,
} from "./open-quickly-store";
import { OVERLAY_CARD_ID } from "./overlay-card";
import { restoreGateStore } from "./restore-gate-store";
import { openFirstSession } from "./shell-gate-deck";
import { dispatchCommand } from "../command-dispatch";
import { tugDevLogStore } from "./tug-dev-log-store/tug-dev-log-store";
import { postUpdateAction, updateStore, type UpdateAction } from "./update-store";
import { bodyCardsStore } from "./body-cards-store";
import { isTugMotionEnabled, getTugTiming } from "./scale-timing";
import {
  answerPreview,
  answerPreviewBytes,
  answerPreviewLocate,
  askPreviewBytes,
  deliverPreviewOutcome,
  getPreviewBytes,
  getPreviewRequest,
  openPreview,
  setPreviewBytes,
  setPreviewBytesAsker,
  setPreviewDestinationFromCard,
  setPreviewLocator,
  subscribePreviewBytes,
  subscribePreviewOutcomes,
  subscribePreviewRequest,
  updatePreview,
} from "./preview-request";
import { answerWorkspaceName, getWorkspaceNameRequest, subscribeWorkspaceNameRequest } from "./workspace-name-request";
import { zoomSourceInWindow } from "./workspace-name-zoom";

/** Whether the host keeps an overlay page above the cards: it does wherever it makes body views. */
export function hostKeepsOverlay(): boolean {
  return hostCapabilitiesStore.get().bodyViews;
}

/** The options an alert takes, as `useTugConfirm`'s `ask(…, "alert")` takes them. */
export interface RelayedAlertOptions {
  title?: string;
  message?: string | React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string | null;
  confirm?: { role?: "accent" | "action" | "agent" | "data" | "danger" | "option" };
  /** An icon element crosses as its Lucide name; `null` crosses as none. */
  icon?: React.ReactNode;
  /** Takes the question back: the overlay's alert closes and this resolves false. */
  signal?: AbortSignal;
}

/**
 * Show an alert in the overlay and resolve whether it was confirmed. The
 * wait is on the person at the alert's buttons, so it arms no deadline
 * ([L33]); an overlay that has not said hello yet is held for, and a reload
 * of it asks again (`redeliver`). A message that is not text cannot cross,
 * so it is refused, never shown half.
 */
/**
 * The name an alert icon crosses the page bus as: the Lucide component's
 * display name (`TriangleAlert`), or `""` for no icon. An element that is
 * not a named Lucide icon crosses as none, since nothing else can be drawn on
 * the far side.
 */
function iconWireName(icon: React.ReactNode): string {
  if (icon === null || typeof icon !== "object" || !("type" in icon)) return "";
  const type = icon.type as { displayName?: string };
  return typeof type === "object" || typeof type === "function" ? (type.displayName ?? "") : "";
}

export function overlayShowAlert(options: RelayedAlertOptions = {}): Promise<boolean> {
  const { message } = options;
  if (message !== undefined && typeof message !== "string") {
    tugDevLogStore.warn("overlay", "an alert whose message is not text cannot be shown in the overlay");
    return Promise.resolve(false);
  }
  const { signal } = options;
  if (signal?.aborted) return Promise.resolve(false);
  const pending = overlayAlert.ask(
    {
      title: options.title,
      message,
      confirmLabel: options.confirmLabel,
      cancelLabel: options.cancelLabel,
      confirm: options.confirm === undefined ? undefined : { role: options.confirm.role },
      icon: options.icon === undefined ? undefined : iconWireName(options.icon),
    },
    { card: OVERLAY_CARD_ID, horizon: { person: "the alert's buttons" } },
  );
  const answer = pending.then((result) => result.ok && result.value.confirmed);
  if (signal === undefined) return answer;
  const withdraw = (): void => overlayAlert.withdraw(pending.requestId);
  signal.addEventListener("abort", withdraw, { once: true });
  return answer.finally(() => signal.removeEventListener("abort", withdraw));
}

/**
 * Ask for the overlay, publish what it shows, and answer what it asks.
 * Returns the release ([L27]). A no-op where the host keeps no overlay.
 */
export function installOverlayShell(deck: CardDeck): () => void {
  if (!hostKeepsOverlay()) return () => {};
  const releases: Array<() => void> = [];

  // What the overlay shows for the shell.
  const relay = (subscribe: (l: () => void) => () => void, publish: () => void): void => {
    releases.push(subscribe(publish));
    publish();
  };
  relay(restoreGateStore.subscribe, () => overlayRestoreGate.set(restoreGateStore.getSnapshot()));
  // Every update snapshot, in order: the wizard reads its transitions
  // (`overlay.updateState`). The standing one goes again at each hello of
  // the overlay, a page that loaded after the host spoke.
  const sendUpdate = (): void => overlayUpdateState.dispatch(updateStore.getSnapshot(), { card: OVERLAY_CARD_ID });
  releases.push(updateStore.subscribe(sendUpdate));
  releases.push(
    pageBus().onAttach((cardId) => {
      if (cardId === OVERLAY_CARD_ID) sendUpdate();
    }),
  );
  relay(liveTurnsStore.subscribe, () => {
    const { titles } = liveTurnsStore.getSnapshot();
    overlayLiveTurns.set({ count: titles.length, titles: [...titles] });
  });
  relay(networkPathStore.subscribe, () => overlayNetworkPath.set({ ...networkPathStore.getSnapshot() }));

  // What the overlay asks of the shell.
  releases.push(overlayUpdateAction.handle(({ action }) => postUpdateAction(action as UpdateAction)));
  releases.push(overlayOpenFirstSession.handle(({ projectDir }) => openFirstSession(deck, projectDir)));
  releases.push(overlayRevealSettings.handle(({ section }) => dispatchCommand("reveal-settings", { section })));
  // The overlay's modals are the app's: the menu reads them here.
  relay(overlayAppModal.subscribe, () => appModalStore.mirror(overlayAppModal.getFor(OVERLAY_CARD_ID)));

  // The deck's bulletins are shown in the overlay's stack: the cards stand
  // over this page, so one drawn here is covered by any card beneath it.
  setBulletinRelay((relayed) =>
    overlayBulletin.dispatch(
      {
        tone: relayed.tone,
        message: relayed.message,
        id: relayed.id,
        description: relayed.description,
        duration: relayed.duration,
        sticky: relayed.sticky,
        okLabel: relayed.okLabel,
      },
      { card: OVERLAY_CARD_ID },
    ),
  );
  releases.push(() => setBulletinRelay(null));

  // Configure Tug, asked for here, opens in the overlay.
  setConfigureTugOnDemandSink((group) =>
    overlayOpenConfigure.dispatch({ group }, { card: OVERLAY_CARD_ID }),
  );
  releases.push(() => setConfigureTugOnDemandSink(null));

  // Open Quickly, drawn in the overlay: opened here, closed from either side.
  // The app going inactive closes it, as it closed the shell's own — a
  // launcher left up behind a switched-away app strands it over whatever the
  // user comes back to — and the overlay page hears nothing of the app's
  // lifecycle.
  // Every open request is sent, a re-raise of one the shell still holds open
  // included, and a close counts only for the open it closed.
  const publishOpenQuickly = (): void => overlayOpenQuickly.set({ open: getOpenQuicklyOpen(), seq: getOpenQuicklySeq() });
  relay(subscribeOpenQuickly, publishOpenQuickly);
  releases.push(subscribeOpenQuicklyRequests(publishOpenQuickly));
  releases.push(
    overlayCloseOpenQuickly.handle(({ seq }, from) => {
      if (from.cardId === OVERLAY_CARD_ID && seq === getOpenQuicklySeq()) closeOpenQuickly();
    }),
    overlayOpenFile.handle(({ path, line }, from) => {
      if (from.cardId === OVERLAY_CARD_ID) openFileInCard(deck, path, line ?? undefined);
    }),
  );
  const lifecycle = getAppLifecycle();
  if (lifecycle !== null) releases.push(lifecycle.observeApplicationWillResignActive(() => closeOpenQuickly()));

  // The naming modal, drawn in the overlay: the question is the shell's, and
  // its answer — from the overlay alone — comes back to the asker.
  relay(subscribeWorkspaceNameRequest, () => overlayWorkspaceName.set({ ...getWorkspaceNameRequest() }));
  releases.push(
    overlayWorkspaceNameAnswer.handle(({ seq, name }, from) => {
      if (from.cardId === OVERLAY_CARD_ID) answerWorkspaceName(seq, name);
    }),
  );

  return () => {
    for (const release of releases.splice(0)) release();
  };
}

/**
 * The shell's half of a bullseyed figure (`figure-bullseye-store.ts`): a
 * show asked from any page is made here, and where the host keeps an overlay
 * the figure is relayed there and its close comes back. Installed whether or
 * not there is an overlay, since a show asked in the shell's own page lands
 * here too, and the shell then draws the figure itself. Returns the release
 * ([L27]).
 */
export function installFigureBullseyeShell(): () => void {
  const releases: Array<() => void> = [];
  releases.push(overlayShowFigureBullseye.handle((figure) => showFigureBullseye(figure)));
  if (hostKeepsOverlay()) {
    const publish = (): void => {
      const { figure, seq } = getFigureBullseye();
      overlayFigureBullseye.set({ figure: figure === null ? null : { ...figure }, seq });
    };
    releases.push(subscribeFigureBullseye(publish));
    publish();
    releases.push(
      overlayCloseFigureBullseye.handle(({ seq }, from) => {
        if (from.cardId === OVERLAY_CARD_ID) closeFigureBullseye(seq);
      }),
    );
  }
  return () => {
    for (const release of releases.splice(0)) release();
  };
}

/**
 * The shell's half of the app-wide preview (`preview-request.ts`): a card's
 * ask is made the open question here, with the clicked thumbnail converted
 * to window points; where the host keeps an overlay the question is relayed
 * there and its answer comes back; and each question's outcome goes on to
 * the card that asked — over the bus to a body, in this page to a card the
 * shell draws. A close asks that card where the thumbnail of the item on
 * show stands, so the zoom can run back to it, and hands the card the deck's
 * activation again, so the keyboard goes back to where the preview was
 * raised. Installed whether or not there is an overlay, since the shell then
 * draws the preview itself. Returns the release ([L27]).
 */
export function installPreviewShell(deck: CardDeck): () => void {
  const releases: Array<() => void> = [];
  // A close's zoom back: the card is asked where its thumbnail stands, unless
  // no run would plant, when the close goes ahead with the fade alone.
  setPreviewLocator((question, index) => {
    const cardId = question.cardId;
    if (cardId === null || !isTugMotionEnabled() || getTugTiming() === 0) return false;
    if (bodyCardsStore.has(cardId)) overlayPreviewLocate.dispatch({ token: question.token, index }, { card: cardId });
    else answerPreviewLocate(question.token, index);
    return true;
  });
  releases.push(() => setPreviewLocator(null));
  releases.push(
    overlayPreviewLocated.handle(({ token, rect }, from) => {
      if (from.role === "body") setPreviewDestinationFromCard(from.cardId, token, rect);
    }),
  );
  // A pasted image's bytes are asked of its card when the item comes up, and
  // a card's changed list is taken from the card that asked, and no other.
  setPreviewBytesAsker((question, atomId) => {
    const cardId = question.cardId;
    if (cardId !== null && bodyCardsStore.has(cardId)) overlayPreviewBytesAsk.dispatch({ token: question.token, atomId }, { card: cardId });
    else answerPreviewBytes(question.token, atomId);
  });
  releases.push(() => setPreviewBytesAsker(null));
  const fromAsker = (from: { role: string; cardId: string | null }): boolean =>
    from.role === "body" && from.cardId !== null && getPreviewRequest().cardId === from.cardId;
  releases.push(
    overlayPreviewBytesGiven.handle(({ token, atomId, dataUrl }, from) => {
      if (fromAsker(from)) setPreviewBytes(token, atomId, dataUrl);
    }),
  );
  releases.push(
    overlayUpdatePreview.handle(({ token, items }, from) => {
      if (fromAsker(from)) updatePreview(token, items);
    }),
  );
  releases.push(
    overlayOpenPreview.handle((ask, from) => {
      const cardId = from.role === "body" && from.cardId !== null ? from.cardId : ask.cardId;
      openPreview({
        cardId,
        token: ask.token,
        items: ask.items,
        startIndex: ask.startIndex,
        canRemove: ask.canRemove,
        from: ask.from === null ? null : zoomSourceInWindow({ cardId, rect: ask.from }),
      });
    }),
  );
  releases.push(
    subscribePreviewOutcomes((question, outcome) => {
      if (question.cardId === null) return;
      // The card that raised the preview has the keyboard back when it closes.
      if (outcome.kind !== "superseded" && question.cardId.length > 0) deck.activateCard(question.cardId);
      if (bodyCardsStore.has(question.cardId)) {
        overlayPreviewAnswered.dispatch(
          { token: question.token, kind: outcome.kind, index: outcome.kind === "superseded" ? null : outcome.index },
          { card: question.cardId },
        );
      } else {
        deliverPreviewOutcome(question.token, outcome);
      }
    }),
  );
  if (hostKeepsOverlay()) {
    const publish = (): void => {
      const question = getPreviewRequest();
      overlayPreview.set({ ...question, items: [...question.items] });
    };
    releases.push(subscribePreviewRequest(publish));
    publish();
    const publishBytes = (): void => {
      const bytes = getPreviewBytes();
      overlayPreviewBytes.set({ seq: bytes.seq, entries: bytes.entries.map((entry) => ({ ...entry })) });
    };
    releases.push(subscribePreviewBytes(publishBytes));
    publishBytes();
    releases.push(
      overlayPreviewBytesWanted.handle(({ seq, atomId }, from) => {
        if (from.cardId === OVERLAY_CARD_ID) askPreviewBytes(seq, atomId);
      }),
    );
    releases.push(
      overlayPreviewAnswer.handle(({ seq, kind, index }, from) => {
        if (from.cardId === OVERLAY_CARD_ID) answerPreview(seq, { kind, index });
      }),
    );
  }
  return () => {
    for (const release of releases.splice(0)) release();
  };
}

/**
 * Ask the host for the overlay's view. Sent at the very top of the shell's
 * boot, before the deck exists, so the overlay's page loads beside the
 * shell's rather than after it: a restore gate raised at the first restore
 * has its page up. Idempotent on the host; a no-op where it keeps none.
 */
export function requestOverlay(): void {
  if (hostKeepsOverlay()) postToHost(overlayCreateToHost, {});
}
