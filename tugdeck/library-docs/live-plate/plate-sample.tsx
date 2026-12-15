/**
 * The live plate's sample page: one plate, holding a real gallery page in
 * its window.
 *
 * It loads as `plate.html`, built beside the standalone gallery by
 * `vite.gallery.config.ts`, and boots as that gallery does: the deck's
 * styles, the gesture scope and the markdown engine, then one render.
 * `?paper=brown` draws the plate on brown in place of the description's
 * paper, and `?theme=<name>` starts the window in that theme rather than
 * the base one. `?still` draws the still sample in place of the live one:
 * a picture in the window, its callouts placed by fractions. One plate a
 * page, because a live window carries its own
 * responder chain and theme provider, and a page holds one of each.
 *
 * A description that does not read is shown as its errors, each with its
 * path, in place of the plate.
 */

import "@/css-imports";
import "../../styles/tugx-md.css";
import "./plate-sample.css";

import React from "react";
import { createRoot } from "react-dom/client";
import initTugmark from "../../crates/tugmark-wasm/pkg/tugmark_wasm.js";
import wasmUrl from "../../crates/tugmark-wasm/pkg/tugmark_wasm_bg.wasm?url";

import { applyTheme } from "@/contexts/theme-provider";
import { flushSync, installGestureScope } from "@/lib/gesture-scope";
import { BASE_THEME_NAME } from "@/theme-constants";

import { FolioPlate } from "./folio-plate";
import { readPlate, type PlatePaper } from "./plate";
import sample from "./sample-plate.json";
import stillSample from "./sample-still.json";
import stillPicture from "./sample-still.svg?url";

function SamplePage({ paper, still }: { paper: string | null; still: boolean }) {
  // The still description names its picture by file; the build gives the picture its address.
  const reading = readPlate(still ? { ...stillSample, window: { ...stillSample.window, picture: stillPicture } } : sample);
  if (!reading.plate) {
    return (
      <pre role="alert" style={{ padding: 24, color: "#b3261e" }}>
        {reading.errors.join("\n")}
      </pre>
    );
  }
  const asked: PlatePaper | null = paper === "cream" || paper === "brown" ? paper : null;
  const plate = asked ? { ...reading.plate, paper: asked } : reading.plate;
  return <FolioPlate plate={plate} />;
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
    root.render(<SamplePage paper={query.get("paper")} still={query.has("still")} />);
  });
}

boot().catch((err: unknown) => {
  console.error("live plate: boot failed", err);
});
