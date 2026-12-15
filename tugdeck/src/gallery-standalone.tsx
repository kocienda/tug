/**
 * The standalone gallery: the Component Gallery's pages in an ordinary
 * browser tab, with no deck, no tugcast and no host.
 *
 * It loads as `gallery.html`, built by `vite.gallery.config.ts`. With no
 * query it lists every page; `?page=<componentId>` mounts that one page and
 * nothing else, so a page that throws takes no other page with it, and
 * `?theme=<name>` puts a shipped theme on screen in place of the build's
 * active one. The pages are the gallery's own registrations, read from the
 * card registry after `registerGalleryCards` runs; none is rewritten here.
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
 * fallback they take before one resolves. The find-bar and file-chooser
 * hosts are ordinary responders and need nothing.
 *
 * **What it reports.** `window.__galleryStandalone` carries the page list and,
 * on a page, whether it mounted, the error that stopped it if one did, and
 * which deck members it asked the stub for. The engine runs read it.
 *
 * @module gallery-standalone
 */

import "./css-imports";
import "../styles/tugx-md.css";

import React from "react";
import { createRoot } from "react-dom/client";
import initTugmark from "../crates/tugmark-wasm/pkg/tugmark_wasm.js";
import wasmUrl from "../crates/tugmark-wasm/pkg/tugmark_wasm_bg.wasm?url";
import { getAllRegistrations, getRegistration } from "./card-registry";
import type { CardDeck } from "./card-deck";
import { CardDeckContext } from "./card-deck-context";
import { registerGalleryCards } from "./components/tugways/cards/gallery-registrations";
import { CanvasOverlayRoot } from "./components/chrome/canvas-overlay-root";
import { ResponderChainProvider } from "./components/tugways/responder-chain-provider";
import { TugAlertProvider } from "./components/tugways/tug-alert";
import { TugTooltipProvider } from "./components/tugways/tug-tooltip";
import { useResponder } from "./components/tugways/use-responder";
import { TugThemeProvider, applyTheme } from "./contexts/theme-provider";
import { flushSync, installGestureScope } from "./lib/gesture-scope";

/** One gallery page, as the list and the engine runs name it. */
export interface GalleryStandalonePage {
  componentId: string;
  title: string;
  category: string;
}

/** What the page reports to whoever drives it. */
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

declare global {
  interface Window {
    __galleryStandalone?: GalleryStandaloneReadings;
  }
}

// ---------------------------------------------------------------------------
// The pages
// ---------------------------------------------------------------------------

/** Register the gallery and return its pages: the registrations it added. */
function galleryPages(): GalleryStandalonePage[] {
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
        throw new Error(`standalone gallery: the deck's \`${prop}\` is a stub`);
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

/** The page's card frame: a card responder at the card's preferred size. */
function CardFrame({ componentId }: { componentId: string }): React.ReactElement {
  const registration = getRegistration(componentId)!;
  const cardId = `standalone-${componentId}`;
  const { ResponderScope, responderRef } = useResponder({ id: cardId, kind: "card", actions: {} });
  const size = registration.sizePolicy?.preferred ?? { width: 640, height: 520 };
  return (
    <ResponderScope>
      <div
        ref={responderRef as (el: HTMLDivElement | null) => void}
        data-slot="gallery-standalone-card"
        data-component-id={componentId}
        style={{ width: size.width, height: size.height, overflow: "auto", position: "relative" }}
      >
        {registration.contentFactory(cardId)}
      </div>
    </ResponderScope>
  );
}

function PageRoot({
  componentId,
  readings,
}: {
  componentId: string;
  readings: GalleryStandaloneReadings;
}): React.ReactElement {
  const deck = React.useMemo(() => stubDeck(readings), [readings]);
  return (
    <TugThemeProvider>
      <TugTooltipProvider>
        <ResponderChainProvider>
          <CardDeckContext.Provider value={deck}>
            <TugAlertProvider>
              <PageBoundary readings={readings}>
                <CardFrame componentId={componentId} />
              </PageBoundary>
              <CanvasOverlayRoot />
            </TugAlertProvider>
          </CardDeckContext.Provider>
        </ResponderChainProvider>
      </TugTooltipProvider>
    </TugThemeProvider>
  );
}

function PageList({ pages }: { pages: GalleryStandalonePage[] }): React.ReactElement {
  return (
    <main className="gallery-standalone__list" data-slot="gallery-standalone-list" style={{ padding: 24 }}>
      <h1>Tug component gallery</h1>
      <ul>
        {pages.map((page) => (
          <li key={page.componentId}>
            <a href={`?page=${encodeURIComponent(page.componentId)}`}>{page.title}</a>
            {page.category !== "" ? ` — ${page.category}` : null}
          </li>
        ))}
      </ul>
    </main>
  );
}

async function boot(): Promise<void> {
  installGestureScope(window);
  const query = new URLSearchParams(window.location.search);
  const theme = query.get("theme");
  if (theme !== null && theme !== "") await applyTheme(theme);
  await initTugmark(wasmUrl);

  const pages = galleryPages();
  const requested = query.get("page");
  const page = requested !== null && pages.some((p) => p.componentId === requested) ? requested : null;
  const readings: GalleryStandaloneReadings = { pages, page, mounted: false, error: null, deckAsked: [] };
  window.__galleryStandalone = readings;

  const container = document.getElementById("deck-container") ?? document.body;
  const root = createRoot(container);
  // One render, at mount ([L01]), committed before the readings are marked.
  flushSync(() => {
    root.render(page === null ? <PageList pages={pages} /> : <PageRoot componentId={page} readings={readings} />);
  });
  if (page !== null && readings.error === null) readings.mounted = true;
}

boot().catch((err: unknown) => {
  console.error("standalone gallery: boot failed", err);
});
