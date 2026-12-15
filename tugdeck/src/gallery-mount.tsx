/**
 * Mounting a Component Gallery page outside the deck: the pages, the
 * providers a page needs, and the frame it stands in.
 *
 * Two pages mount gallery pages this way: the standalone gallery
 * (`gallery-standalone.tsx`), one page to a browser tab, and the live
 * plate (`library-docs/live-plate/`), one page in a plate's window. Both
 * read the gallery's own registrations from the card registry after
 * `registerGalleryCards` runs; none is rewritten for them.
 *
 * **What a page is mounted under.** The providers a body page sets up around
 * a card (`body/body-root.tsx`), cut to the ones whose hooks refuse to run
 * without them, each holding the honest empty a page with no card has:
 *
 * - `TugThemeProvider`, `TugTooltipProvider`, `ResponderChainProvider` and
 *   `TugAlertProvider` — real, as in the app.
 * - `CardDeckContext` — a **stub**. `useCardDeck` throws without a deck, and
 *   one page (the alert's) reads it. The stub answers `subscribe` and an
 *   empty `getSnapshot`; any other member it is asked for is recorded in the
 *   readings and throws, naming itself, so a page that needs more of the
 *   deck fails where the reading can see it.
 * - A card responder around the page, as `BodyPane` registers one, so an
 *   action a control sends has a card to reach.
 * - The canvas overlay root, which popups portal into.
 *
 * Every other card context — the card, app, sheet and banner lifecycles,
 * usage, state preservation, the deck view — is nullable, and its readers
 * already take the null a page with no card gives them. The connection
 * singleton is never set, so the pages that would read a live connection
 * (the prompt entry's and the text editor's completion providers) take the
 * fallback they take before one resolves.
 *
 * @module gallery-mount
 */

import React from "react";
import { getAllRegistrations, getRegistration } from "./card-registry";
import type { CardDeck } from "./card-deck";
import { CardDeckContext } from "./card-deck-context";
import { registerGalleryCards } from "./components/tugways/cards/gallery-registrations";
import { CanvasOverlayRoot } from "./components/chrome/canvas-overlay-root";
import { ResponderChainProvider } from "./components/tugways/responder-chain-provider";
import { TugAlertProvider } from "./components/tugways/tug-alert";
import { TugTooltipProvider } from "./components/tugways/tug-tooltip";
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

// ---------------------------------------------------------------------------
// The pages
// ---------------------------------------------------------------------------

let registered: GalleryStandalonePage[] | null = null;

/** Register the gallery, once, and return its pages: the registrations it added. */
export function galleryPages(): GalleryStandalonePage[] {
  if (registered !== null) return registered;
  const before = new Set(getAllRegistrations().keys());
  registerGalleryCards();
  const pages: GalleryStandalonePage[] = [];
  for (const [componentId, registration] of getAllRegistrations()) {
    if (before.has(componentId)) continue;
    pages.push({
      componentId,
      title: registration.defaultMeta.title,
      category: registration.category?.label ?? "",
    });
  }
  pages.sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title));
  registered = pages;
  return pages;
}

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

/** Catches a page's render error into the readings and shows it. */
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
 * How the page's card frame is sized: at the card's preferred size, as the
 * standalone gallery shows it, or across the width it is given at the
 * preferred height, as a plate's window holds it.
 */
export type GalleryFrameFit = "preferred" | "width";

/** The page's card frame: a card responder around the page. */
function CardFrame({ componentId, fit }: { componentId: string; fit: GalleryFrameFit }): React.ReactElement {
  const registration = getRegistration(componentId)!;
  const cardId = `standalone-${componentId}`;
  const { ResponderScope, responderRef } = useResponder({ id: cardId, kind: "card", actions: {} });
  const size = registration.sizePolicy?.preferred ?? { width: 640, height: 520 };
  const width = fit === "width" ? "100%" : size.width;
  return (
    <ResponderScope>
      <div
        ref={responderRef as (el: HTMLDivElement | null) => void}
        data-slot="gallery-standalone-card"
        data-component-id={componentId}
        style={{ width, height: size.height, overflow: "auto", position: "relative" }}
      >
        {registration.contentFactory(cardId)}
      </div>
    </ResponderScope>
  );
}

/** A gallery page under the providers it needs, in its card frame. */
export function GalleryMount({
  componentId,
  readings,
  fit = "preferred",
}: {
  componentId: string;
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
                <CardFrame componentId={componentId} fit={fit} />
              </PageBoundary>
              <CanvasOverlayRoot />
            </TugAlertProvider>
          </CardDeckContext.Provider>
        </ResponderChainProvider>
      </TugTooltipProvider>
    </TugThemeProvider>
  );
}
