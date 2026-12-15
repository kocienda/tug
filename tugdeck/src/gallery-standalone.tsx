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
 * **What a page is mounted under** is `gallery-mount.tsx`'s to say: the
 * providers a body page sets up around a card, cut to the ones a page's
 * hooks need, with a stub deck that records what a page asks of it. The
 * find-bar and file-chooser hosts are ordinary responders and need nothing.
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
import { GalleryMount, galleryPages, type GalleryStandalonePage, type GalleryStandaloneReadings } from "./gallery-mount";
import { applyTheme } from "./contexts/theme-provider";
import { flushSync, installGestureScope } from "./lib/gesture-scope";

export type { GalleryStandalonePage, GalleryStandaloneReadings };

declare global {
  interface Window {
    __galleryStandalone?: GalleryStandaloneReadings;
  }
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
  await initTugmark({ module_or_path: wasmUrl });

  const pages = galleryPages();
  const requested = query.get("page");
  const page = requested !== null && pages.some((p) => p.componentId === requested) ? requested : null;
  const readings: GalleryStandaloneReadings = { pages, page, mounted: false, error: null, deckAsked: [] };
  window.__galleryStandalone = readings;

  const container = document.getElementById("deck-container") ?? document.body;
  const root = createRoot(container);
  // One render, at mount ([L01]), committed before the readings are marked.
  flushSync(() => {
    root.render(page === null ? <PageList pages={pages} /> : <GalleryMount componentId={page} readings={readings} />);
  });
  if (page !== null && readings.error === null) readings.mounted = true;
}

boot().catch((err: unknown) => {
  console.error("standalone gallery: boot failed", err);
});
