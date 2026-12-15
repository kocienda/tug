/**
 * The standalone gallery: the Component Gallery's pages in an ordinary
 * browser tab, with no deck, no tugcast and no host.
 *
 * It loads as `gallery.html`, built by `vite.gallery.config.ts`. With no
 * query it lists every page, as a folio page grouped by category (the live
 * plate's inks and voices, laid out by `gallery-index.css`);
 * `?page=<componentId>` mounts that one page and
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
import "../library-docs/live-plate/folio-plate.css";
import "./gallery-index.css";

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
  // The pages arrive sorted by category, then title, so each category is one run.
  const categories: { label: string; pages: GalleryStandalonePage[] }[] = [];
  for (const page of pages) {
    const label = page.category === "" ? "Other" : page.category;
    const last = categories[categories.length - 1];
    if (last !== undefined && last.label === label) last.pages.push(page);
    else categories.push({ label, pages: [page] });
  }
  return (
    <main className="gallery-standalone__list gallery-index folio-plate" data-slot="gallery-standalone-list" data-paper="cream" style={{ padding: "calc(80px * var(--folio-scale))" }}>
      <h1 className="gallery-index-title folio-voice-title">Tug component gallery</h1>
      <div className="gallery-index-categories">
        {categories.map((category) => (
          <section key={category.label} className="gallery-index-category">
            <h2 className="folio-voice-heading">{category.label}</h2>
            <ul className="gallery-index-pages">
              {category.pages.map((page) => (
                <li key={page.componentId}>
                  <a className="gallery-index-link folio-voice-callout" href={`?page=${encodeURIComponent(page.componentId)}`}>
                    {page.title}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <footer className="gallery-index-colophon folio-voice-colophon">Tug component library, {pages.length} gallery pages</footer>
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
  // The list is a page that scrolls; a mounted gallery page keeps the deck's frame.
  if (page === null) document.documentElement.dataset.galleryIndex = "";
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
