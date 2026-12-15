/// <reference types="vite/client" />
/**
 * The component showcase's plate page: one page's plate, in a frame on the
 * site.
 *
 * It loads as `showcase-plate.html?page=<id>`, built by
 * `vite.showcase.config.ts`, and boots as the live plate's sample page does:
 * the deck's styles, the gesture scope, the theme (`?theme=<name>`, else the
 * base) and the markdown engine. Then it loads the page's own chunk — the
 * plate description and the one gallery piece its window holds, nothing of
 * any other page — and renders once ([L01]). An unknown page, a chunk that
 * does not load, or a description that does not read renders one alert line
 * instead, and says why in the readings.
 *
 * **It tells its frame how tall it is.** `embed.js` sizes the frame from the
 * plate, so after the render a `ResizeObserver` on the plate posts its
 * height to the parent whenever it changes ([L06]: the frame's height is the
 * DOM's, never React state). The page sets no height from the viewport.
 *
 * `window.__showcasePlate` carries the readings the standalone gallery
 * publishes, for the embed check to read.
 */

import "@/css-imports";
import "../../styles/tugx-md.css";
import "./plate-page.css";

import React from "react";
import { createRoot } from "react-dom/client";
import { PLATES } from "virtual:showcase-plates";
import initTugmark from "../../crates/tugmark-wasm/pkg/tugmark_wasm.js";
import wasmUrl from "../../crates/tugmark-wasm/pkg/tugmark_wasm_bg.wasm?url";

import { applyTheme } from "@/contexts/theme-provider";
import { PieceMount, type GalleryPiece, type GalleryStandaloneReadings } from "@/gallery-piece-mount";
import { flushSync, installGestureScope } from "@/lib/gesture-scope";
import { BASE_THEME_NAME } from "@/theme-constants";

import { FolioPlate } from "../live-plate/folio-plate";
import { readPlate, type Plate } from "../live-plate/plate";
import { PieceStage } from "../live-plate/plate-window";

declare global {
  interface Window {
    __showcasePlate?: GalleryStandaloneReadings;
  }
}

/** What the plate page posts to its parent. */
interface PlateMessage {
  tugShowcase: 1;
  page: string;
  height: number;
  title: string;
}

function Alert({ message }: { message: string }) {
  return (
    <pre role="alert" style={{ padding: 24, margin: 0, color: "#b3261e" }}>
      {message}
    </pre>
  );
}

/** The page's plate and piece, or why there is none. */
async function loadPage(page: string | null): Promise<{ plate: Plate; piece: GalleryPiece | null } | { error: string }> {
  if (page === null || page === "") return { error: "no page was asked for; give ?page=<id>" };
  const load = Object.prototype.hasOwnProperty.call(PLATES, page) ? PLATES[page] : undefined;
  if (load === undefined) return { error: `no showcase page is called ${page}` };
  let mod;
  try {
    mod = await load();
  } catch (err) {
    return { error: `the plate of ${page} did not load: ${err instanceof Error ? err.message : String(err)}` };
  }
  const reading = readPlate(mod.plate);
  if (!reading.plate) return { error: reading.errors.join("\n") };
  return { plate: reading.plate, piece: mod.piece };
}

/** Post the plate's height to the parent now and whenever it changes. */
function reportHeight(page: string, title: string, target: Element): void {
  if (window.parent === window) return;
  let last = -1;
  const post = () => {
    const height = Math.ceil(target.getBoundingClientRect().height);
    if (height === last) return;
    last = height;
    const message: PlateMessage = { tugShowcase: 1, page, height, title };
    window.parent.postMessage(message, "*");
  };
  post();
  new ResizeObserver(post).observe(target);
}

async function boot(): Promise<void> {
  installGestureScope(window);
  const query = new URLSearchParams(window.location.search);
  // The window starts in a theme the menu can name: the one asked for, or the base.
  await applyTheme(query.get("theme") || BASE_THEME_NAME);
  await initTugmark({ module_or_path: wasmUrl });

  const page = query.get("page");
  const readings: GalleryStandaloneReadings = { pages: [], page, mounted: false, error: null, deckAsked: [] };
  window.__showcasePlate = readings;

  const loaded = await loadPage(page);
  if ("error" in loaded) readings.error = { message: loaded.error, stack: "", componentStack: "" };

  const container = document.getElementById("plate-root") ?? document.body;
  const root = createRoot(container);
  // One render, at mount, after the chunk is in hand ([L01]).
  flushSync(() => {
    if ("error" in loaded) {
      root.render(<Alert message={loaded.error} />);
      return;
    }
    const { plate, piece } = loaded;
    root.render(
      <FolioPlate
        plate={plate}
        renderPiece={(id) =>
          piece === null ? (
            <Alert message={`the plate's window names ${id}, but its chunk carries no piece`} />
          ) : (
            <PieceStage page={piece.componentId}>
              <PieceMount piece={piece} readings={readings} fit="width" />
            </PieceStage>
          )
        }
      />,
    );
  });
  if (readings.error === null) readings.mounted = true;

  const article = container.querySelector(".folio-plate") ?? container;
  reportHeight(page ?? "", "error" in loaded ? `${page ?? ""} live plate` : loaded.plate.title, article);
}

boot().catch((err: unknown) => {
  console.error("showcase plate: boot failed", err);
});
