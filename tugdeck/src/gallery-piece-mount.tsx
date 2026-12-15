/**
 * Mounting one Component Gallery piece outside the deck: the providers a
 * piece needs, and the frame it stands in.
 *
 * A piece is handed in whole — what it renders, and the size its card
 * prefers — so this module never reads the card registry and never loads
 * the gallery's registrations. That is what lets a bundle carry one piece
 * without carrying every other. `gallery-mount.tsx` builds a piece from a
 * registration for the standalone gallery and the live plate's sample page;
 * the showcase export builds one from a single gallery module.
 *
 * **What a piece is mounted under.** The providers a body page sets up
 * around a card (`body/body-root.tsx`), cut to the ones whose hooks refuse
 * to run without them, each holding the honest empty a page with no card
 * has:
 *
 * - `TugThemeProvider`, `TugTooltipProvider`, `ResponderChainProvider` and
 *   `TugAlertProvider` — real, as in the app.
 * - `CardDeckContext` — a **stub**. `useCardDeck` throws without a deck, and
 *   one page (the alert's) reads it. The stub answers `subscribe` and an
 *   empty `getSnapshot`; any other member it is asked for is recorded in the
 *   readings and throws, naming itself, so a page that needs more of the
 *   deck fails where the reading can see it.
 * - A card responder around the piece, as `BodyPane` registers one, so an
 *   action a control sends has a card to reach. It is also the page's key
 *   card, so a text surface keeps the focus a click gives it.
 * - The canvas overlay root, which popups portal into.
 *
 * Every other card context — the card, app, sheet and banner lifecycles,
 * usage, state preservation, the deck view — is nullable, and its readers
 * already take the null a page with no card gives them. The connection
 * singleton is never set, so the pages that would read a live connection
 * (the prompt entry's and the text editor's completion providers) take the
 * fallback they take before one resolves.
 *
 * @module gallery-piece-mount
 */

import React from "react";
import type { CardDeck } from "./card-deck";
import { CardDeckContext } from "./card-deck-context";
import { CanvasOverlayRoot } from "./components/chrome/canvas-overlay-root";
import { ResponderChainProvider } from "./components/tugways/responder-chain-provider";
import { TugAlertProvider } from "./components/tugways/tug-alert";
import { TugTooltipProvider } from "./components/tugways/tug-tooltip";
import { useFocusManager } from "./components/tugways/use-focusable";
import { useResponder } from "./components/tugways/use-responder";
import { TugThemeProvider } from "./contexts/theme-provider";

/** One gallery page, as the list and the engine runs name it. */
export interface GalleryStandalonePage {
  componentId: string;
  title: string;
  category: string;
}

/** What a mounted page reports to whoever drives it. */
export interface GalleryStandaloneReadings {
  pages: GalleryStandalonePage[];
  /** The page this load mounts, or null on the list. */
  page: string | null;
  /** True once the page committed with no error caught. */
  mounted: boolean;
  error: { message: string; stack: string; componentStack: string } | null;
  /** The deck members the page asked the stub for, in order, once each. */
  deckAsked: string[];
}

/** One gallery piece, handed to the mount whole: what it draws, and its card's size. */
export interface GalleryPiece {
  componentId: string;
  render: (cardId: string) => React.ReactNode;
  size: { width: number; height: number };
}

/**
 * How the piece's card frame is sized: at the card's preferred size, as the
 * standalone gallery shows it, or across the width it is given at the
 * preferred height, as a plate's window holds it.
 */
export type GalleryFrameFit = "preferred" | "width";

// ---------------------------------------------------------------------------
// The deck stub
// ---------------------------------------------------------------------------

/**
 * A `CardDeck` that answers the two members a reader can take without a
 * deck — a subscription that never fires and a deck with no cards — and
 * records and refuses every other.
 */
function stubDeck(readings: GalleryStandaloneReadings): CardDeck {
  const answered: Record<string, unknown> = {
    subscribe: () => () => {},
    getSnapshot: () => ({ cards: [] }),
  };
  return new Proxy(answered, {
    get(target, prop) {
      if (typeof prop !== "string") return undefined;
      if (!readings.deckAsked.includes(prop)) readings.deckAsked.push(prop);
      if (prop in target) return target[prop];
      return () => {
        throw new Error(`gallery mount: the deck's \`${prop}\` is a stub`);
      };
    },
  }) as unknown as CardDeck;
}

// ---------------------------------------------------------------------------
// The mount
// ---------------------------------------------------------------------------

/** Catches a piece's render error into the readings and shows it. */
class PageBoundary extends React.Component<
  { readings: GalleryStandaloneReadings; children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.props.readings.mounted = false;
    this.props.readings.error = {
      message: error.message,
      stack: error.stack ?? "",
      componentStack: info.componentStack ?? "",
    };
  }

  render(): React.ReactNode {
    if (this.state.error === null) return this.props.children;
    return (
      <pre className="gallery-standalone__error" data-slot="gallery-standalone-error">
        {`${this.state.error.message}\n\n${this.state.error.stack ?? ""}`}
      </pre>
    );
  }
}

/**
 * The piece's card frame: a card responder around the piece, and the page's
 * key card.
 *
 * The frame is the one card on the page, so it is always the key card, as a
 * body page's one card is. That is what lets a text surface keep the focus a
 * click gives it: the focus engine grants DOM focus to a text surface only in
 * the key card, and treats any other holder as a steal its watchdog parks on
 * the key sink a task later. Without a key card every CodeMirror editor lost
 * its caret before a person could type a second letter.
 *
 * The key card is named in a passive effect on purpose. The provider names it
 * in its own layout effect, from the registered deck's first responder, and a
 * page with no deck registered gives it `null`; a parent's layout effect runs
 * after its children's, so naming it here in a layout effect would be undone
 * at once. A passive effect runs after every layout effect of the commit, and
 * the mount's synchronous first render flushes it before the render returns,
 * so the key card is named before any input can reach the page.
 */
function CardFrame({ piece, fit }: { piece: GalleryPiece; fit: GalleryFrameFit }): React.ReactElement {
  const cardId = `standalone-${piece.componentId}`;
  const { ResponderScope, responderRef } = useResponder({ id: cardId, kind: "card", actions: {} });
  const focusManager = useFocusManager();
  React.useEffect(() => {
    if (focusManager === null) return;
    focusManager.setKeyCard(cardId);
    return () => {
      if (focusManager.keyCard() === cardId) focusManager.setKeyCard(null);
    };
  }, [focusManager, cardId]);
  const width = fit === "width" ? "100%" : piece.size.width;
  return (
    <ResponderScope>
      <div
        ref={responderRef as (el: HTMLDivElement | null) => void}
        data-slot="gallery-standalone-card"
        data-card-id={cardId}
        data-component-id={piece.componentId}
        style={{ width, height: piece.size.height, overflow: "auto", position: "relative" }}
      >
        {piece.render(cardId)}
      </div>
    </ResponderScope>
  );
}

/** A gallery piece under the providers it needs, in its card frame. */
export function PieceMount({
  piece,
  readings,
  fit = "preferred",
}: {
  piece: GalleryPiece;
  readings: GalleryStandaloneReadings;
  fit?: GalleryFrameFit;
}): React.ReactElement {
  const deck = React.useMemo(() => stubDeck(readings), [readings]);
  return (
    <TugThemeProvider>
      <TugTooltipProvider>
        <ResponderChainProvider>
          <CardDeckContext.Provider value={deck}>
            <TugAlertProvider>
              <PageBoundary readings={readings}>
                <CardFrame piece={piece} fit={fit} />
              </PageBoundary>
              <CanvasOverlayRoot />
            </TugAlertProvider>
          </CardDeckContext.Provider>
        </ResponderChainProvider>
      </TugTooltipProvider>
    </TugThemeProvider>
  );
}
