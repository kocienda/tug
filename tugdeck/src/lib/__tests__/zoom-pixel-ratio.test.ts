/**
 * zoom-pixel-ratio — `devicePixelRatio` already holds View › Zoom, so no file
 * may multiply the zoom factor into it.
 *
 * A source check, because the mistake has no error: the canvas is merely
 * larger than it is shown, and only its memory and its time say so.
 */

import { expect, test } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";

const SRC = join(import.meta.dir, "..", "..");

const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const RATIO = /devicePixelRatio/i;
/** The ratio multiplied or divided by something named for the zoom. */
const PRODUCT =
  /devicePixelRatio[^;\n]*[*/]\s*[\w.]*(?:zoom|factor)|(?:zoom|factor)\w*(?:\(\))?\s*[*/]\s*[^;\n]*devicePixelRatio/i;

/** What is wrong with `source`, or null. */
function doubling(source: string): string | null {
  const code = stripComments(source);
  if (!RATIO.test(code)) return null;
  if (PRODUCT.test(code)) return "multiplies the ratio by the zoom";
  // A component that renders from both is a canvas about to be sized by both.
  if (/\busePageZoom\b/.test(code)) return "reads the ratio and usePageZoom";
  return null;
}

test("the check knows the shapes that double", () => {
  expect(doubling("const d = window.devicePixelRatio * pageZoomStore.getFactor();")).not.toBeNull();
  expect(doubling("const d = (window.devicePixelRatio || 1) * zoomFactor;")).not.toBeNull();
  expect(doubling("const d = zoomFactor * window.devicePixelRatio;")).not.toBeNull();
  expect(doubling("const r = useDevicePixelRatio(); const z = usePageZoom().factor; const d = r * z;")).not.toBeNull();
  expect(doubling("const d = useDevicePixelRatio(); canvas.width = width * d;")).toBeNull();
});

test("no file multiplies the pixel ratio by the zoom it already holds", async () => {
  const offenders: string[] = [];
  let readers = 0;
  for await (const path of new Glob("**/*.{ts,tsx}").scan(SRC)) {
    if (path.includes("__tests__")) continue;
    const source = await Bun.file(join(SRC, path)).text();
    if (RATIO.test(stripComments(source))) readers += 1;
    const wrong = doubling(source);
    if (wrong !== null) offenders.push(`${path}: ${wrong}`);
  }
  expect(readers, "the scan found the readers").toBeGreaterThan(2);
  expect(offenders).toEqual([]);
});
