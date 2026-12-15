/// <reference types="vite/client" />
/**
 * The live plate's sample page: one plate, holding a real gallery page in
 * its window.
 *
 * It loads as `plate.html`, built beside the standalone gallery by
 * `vite.gallery.config.ts`, and boots as that gallery does: the deck's
 * styles, the gesture scope and the markdown engine, then one render.
 * `?paper=brown` draws the plate on brown in place of the description's
 * paper, and `?theme=<name>` starts the window in that theme rather than
 * the base one. `?page=<id>` draws the plate of a page source, read from its
 * generated document under `library-docs/generated/`, in place of the
 * sample. `?still` draws the still sample in place of the live one:
 * a picture in the window, its callouts placed by fractions. One plate a
 * page, because a live window carries its own
 * responder chain and theme provider, and a page holds one of each.
 *
 * A description that does not read is shown as its errors, each with its
 * path, in place of the plate.
 *
 * The window's piece is a registered gallery page (`RegistryPiece`): this
 * page loads the whole gallery, which is what lets it draw any page's plate.
 * The showcase export hands the plate one piece instead.
 */

import "@/css-imports";
import "../../styles/tugx-md.css";
import "./plate-sample.css";

import React, { useMemo } from "react";
import { createRoot } from "react-dom/client";
import initTugmark from "../../crates/tugmark-wasm/pkg/tugmark_wasm.js";
import wasmUrl from "../../crates/tugmark-wasm/pkg/tugmark_wasm_bg.wasm?url";

import { applyTheme } from "@/contexts/theme-provider";
import { GalleryMount, galleryPages, type GalleryStandaloneReadings } from "@/gallery-mount";
import { flushSync, installGestureScope } from "@/lib/gesture-scope";
import { BASE_THEME_NAME } from "@/theme-constants";

import { FolioPlate } from "./folio-plate";
import { readPlate, type PlatePaper } from "./plate";
import { PieceStage } from "./plate-window";
import sample from "./sample-plate.json";
import stillSample from "./sample-still.json";
import stillPicture from "./sample-still.svg?url";

// Every generated page document, and every picture a page source holds, by path.
const GENERATED = import.meta.glob("../generated/*.json", { eager: true, import: "default" }) as Record<string, { plate: unknown }>;
const PICTURES = import.meta.glob("../pages/*/*.{svg,png,jpg,webp}", { eager: true, query: "?url", import: "default" }) as Record<string, string>;

/** The plate description of page `id`, with a still window's picture given its built address; null when no page has that id. */
function pagePlate(id: string): unknown {
  const doc = GENERATED[`../generated/${id}.json`];
  if (doc === undefined) return null;
  const plate = doc.plate as { window: { picture?: string } };
  const picture = plate.window.picture;
  if (picture === undefined) return plate;
  return { ...plate, window: { ...plate.window, picture: PICTURES[`../pages/${id}/${picture}`] ?? picture } };
}

/** A registered gallery page, mounted live on its theme's surface. */
function RegistryPiece({ page }: { page: string }) {
  const known = useMemo(() => galleryPages().some((p) => p.componentId === page), [page]);
  const readings = useMemo<GalleryStandaloneReadings>(
    () => ({ pages: galleryPages(), page, mounted: false, error: null, deckAsked: [] }),
    [page],
  );
  if (!known) {
    return (
      <p role="alert" className="folio-voice-statement">
        No gallery page is called {page}
      </p>
    );
  }
  return (
    <PieceStage page={page}>
      <GalleryMount componentId={page} readings={readings} fit="width" />
    </PieceStage>
  );
}

function SamplePage({ paper, still, page }: { paper: string | null; still: boolean; page: string | null }) {
  if (page !== null && pagePlate(page) === null) {
    return (
      <pre role="alert" style={{ padding: 24, color: "#b3261e" }}>
        {`no generated page document is named ${page}; run just library-docs ${page}`}
      </pre>
    );
  }
  // The still description names its picture by file; the build gives the picture its address.
  const reading = readPlate(
    page !== null ? pagePlate(page) : still ? { ...stillSample, window: { ...stillSample.window, picture: stillPicture } } : sample,
  );
  if (!reading.plate) {
    return (
      <pre role="alert" style={{ padding: 24, color: "#b3261e" }}>
        {reading.errors.join("\n")}
      </pre>
    );
  }
  const asked: PlatePaper | null = paper === "cream" || paper === "brown" ? paper : null;
  const plate = asked ? { ...reading.plate, paper: asked } : reading.plate;
  return <FolioPlate plate={plate} renderPiece={(id) => <RegistryPiece page={id} />} />;
}

async function boot(): Promise<void> {
  installGestureScope(window);
  const query = new URLSearchParams(window.location.search);
  // The window starts in a theme the menu can name: the one asked for, or the base.
  await applyTheme(query.get("theme") || BASE_THEME_NAME);
  await initTugmark({ module_or_path: wasmUrl });
  const container = document.getElementById("plate-root") ?? document.body;
  const root = createRoot(container);
  // One render, at mount ([L01]).
  flushSync(() => {
    root.render(<SamplePage paper={query.get("paper")} still={query.has("still")} page={query.get("page")} />);
  });
}

boot().catch((err: unknown) => {
  console.error("live plate: boot failed", err);
});
