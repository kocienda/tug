/**
 * at0709-insert-file-image.test.ts — Session ▸ Insert File… attaches an
 * image as an image, the same thing dropping it does.
 *
 * ## The gap this pins
 *
 * Insert File used to mint a `file` atom for whatever the panel returned, so
 * choosing a PNG put a chip *naming its path* in the prompt where dropping the
 * same PNG attached the picture. Two doors, one file, two meanings. The door
 * now reads an image's bytes back through tugcast and runs them through the
 * drop pipeline, so the result is an `image-N` attachment; anything else is
 * still the `file` atom it always was.
 *
 * ## Shape
 *
 * One bound Session card. The `insert-file` control — the frame the host's
 * NSOpenPanel sends — is dispatched three times through the real control
 * door, and then the chord is pressed:
 *
 *   **An image becomes an image atom.** A real PNG on disk lands as a
 *   `data-atom-type="image"` chip labelled `image-1`, and no `file` atom
 *   appears.
 *
 *   **A HEIC photo is an image too.** A real `.heic` on disk (made by
 *   `sips` from the PNG) lands as an image chip, not as its filename: the
 *   gate admits the extension, and WebKit decodes it in the downsample
 *   worker, which re-encodes it as JPEG for the API.
 *
 *   **Anything else stays a file atom.** A `.txt` path lands as a
 *   `data-atom-type="file"` chip whose value is the absolute path.
 *
 *   **Several files land in the panel's order.** The panel allows a
 *   multiple selection, and the frame carries `paths`. An image then a text
 *   file lands image-then-file, though the image's bytes are read back
 *   asynchronously and the file atom is synchronous.
 *
 *   **The chord asks for paths.** In the shipping app the web view sees
 *   ⇧⌘I before AppKit's menu scan does, so the deck's key funnel catches it
 *   and dispatches Insert File with no path — which used to return, so the
 *   keystroke was eaten and nothing happened. A ⇧⌘I keydown is fired into
 *   the page (the harness's native keystroke reaches the menu first, which
 *   is not the path a user's press takes), the host's `choosePath` panel is
 *   stubbed to answer with the PNG chosen twice, and two more image atoms
 *   have to land.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/tugways/cards/insert-picked-file.ts
 * @covers tugdeck/src/components/tugways/tug-text-editor/drop-extension.ts
 * @covers tugdeck/src/lib/native-path-picker.ts
 */

import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchTugApp } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";

const TEST_TIMEOUT_MS = 120_000;

/** A valid 1×1 PNG — real bytes a real decoder has to handle. */
const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** The composer's editable surface. */
const EDITOR_CONTENT = `[data-card-id="A"] [data-slot="tug-text-editor"] .cm-content`;

const atomOfType = (type: string): string =>
  `${EDITOR_CONTENT} img[data-atom-type="${type}"]`;

const DECK_STATE = {
  cards: [
    { id: "A", componentId: "session", title: "Session A", closable: true },
  ],
  panes: [
    {
      id: "p1",
      position: { x: 20, y: 20 },
      size: { width: 720, height: 520 },
      cardIds: ["A"],
      activeCardId: "A",
      title: "",
      acceptsFamilies: ["maker"],
    },
  ],
  activePaneId: "p1",
  hasFocus: true,
};

describe.skipIf(!SHOULD_RUN)(
  "at0709: Insert File attaches an image the way a drop does",
  () => {
    test(
      "an image path lands as an image atom, any other path as a file atom",
      async () => {
        const fixtureDir = mkdtempSync(join(tmpdir(), "at0709-insert-file-"));
        const pngPath = join(fixtureDir, "picked.png");
        const txtPath = join(fixtureDir, "notes.txt");
        const laterPath = join(fixtureDir, "later.txt");
        writeFileSync(pngPath, PNG_1X1);
        const heicPath = join(fixtureDir, "IMG_0001.HEIC");
        execFileSync("/usr/bin/sips", ["-s", "format", "heic", pngPath, "--out", heicPath], { stdio: "ignore" });
        writeFileSync(txtPath, "notes\n");
        writeFileSync(laterPath, "later\n");

        try {
          const app = await launchTugApp({
            testName: "at0709-insert-file-image",
          });

          await app.seedDeckState({ state: DECK_STATE, focusCardId: "A" });
          await app.waitForCondition<boolean>(
            `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          );
          await app.bindSession("A");
          await app.body("A").waitForCondition<boolean>(
            `document.querySelector(${JSON.stringify(EDITOR_CONTENT)}) !== null`,
            { timeoutMs: 15_000 },
          );
          await app.body("A").nativeClickAtElement(EDITOR_CONTENT);

          // ── An image becomes an image atom ───────────────────────────
          // card-dom: shell — the menu's route: the deck dispatches the action, and the shell forwards it to the key card's body.
          await app.evalJS<void>(
            `(window.__tug.dispatchControlAction("insert-file", { path: ${JSON.stringify(pngPath)} }), null)`,
          );
          await app.body("A").waitForCondition<boolean>(
            `document.querySelector(${JSON.stringify(atomOfType("image"))}) !== null`,
            { timeoutMs: 15_000 },
          );
          const image = await app.body("A").evalJS<{ label: string | null; files: number }>(
            `(function(){
              var img = document.querySelector(${JSON.stringify(atomOfType("image"))});
              return {
                label: img.getAttribute("data-atom-label"),
                files: document.querySelectorAll(${JSON.stringify(atomOfType("file"))}).length,
              };
            })()`,
          );
          expect(
            image.label,
            "axis image: an inserted PNG is an attachment named like a dropped one",
          ).toBe("image-1");
          expect(
            image.files,
            "axis image: an inserted PNG mints no file atom",
          ).toBe(0);

          // ── A HEIC photo is an image too ─────────────────────────────
          // card-dom: shell — the menu's route, as above.
          await app.evalJS<void>(
            `(window.__tug.dispatchControlAction("insert-file", { path: ${JSON.stringify(heicPath)} }), null)`,
          );
          await app.body("A").waitForCondition<boolean>(
            `document.querySelectorAll(${JSON.stringify(atomOfType("image"))}).length === 2`,
            { timeoutMs: 15_000 },
          );
          const heic = await app.body("A").evalJS<{ label: string | null; text: string }>(
            `(function(){
              var imgs = document.querySelectorAll(${JSON.stringify(atomOfType("image"))});
              return {
                label: imgs[1].getAttribute("data-atom-label"),
                text: document.querySelector(${JSON.stringify(EDITOR_CONTENT)}).textContent,
              };
            })()`,
          );
          expect(
            heic.label,
            "axis heic: an inserted HEIC decodes and attaches as an image",
          ).toBe("image-2");
          expect(
            heic.text.includes("IMG_0001"),
            "axis heic: the HEIC did not degrade to its filename",
          ).toBe(false);

          // ── Anything else stays a file atom ──────────────────────────
          // card-dom: shell — the menu's route, as above.
          await app.evalJS<void>(
            `(window.__tug.dispatchControlAction("insert-file", { path: ${JSON.stringify(txtPath)} }), null)`,
          );
          await app.body("A").waitForCondition<boolean>(
            `document.querySelector(${JSON.stringify(atomOfType("file"))}) !== null`,
            { timeoutMs: 15_000 },
          );
          const fileValue = await app.body("A").evalJS<string | null>(
            `document.querySelector(${JSON.stringify(atomOfType("file"))}).getAttribute("data-atom-value")`,
          );
          expect(
            fileValue,
            "axis file: a non-image path is a file atom carrying its absolute path",
          ).toBe(txtPath);

          // ── Several files land in the panel's order ─────────────────
          // card-dom: shell — the menu's route, as above.
          await app.evalJS<void>(
            `(window.__tug.dispatchControlAction("insert-file", { paths: ${JSON.stringify([pngPath, laterPath])} }), null)`,
          );
          await app.body("A").waitForCondition<boolean>(
            `document.querySelectorAll(${JSON.stringify(`${EDITOR_CONTENT} img[data-atom-type]`)}).length === 5`,
            { timeoutMs: 15_000 },
          );
          const order = await app.body("A").evalJS<Array<string | null>>(
            `Array.prototype.map.call(document.querySelectorAll(${JSON.stringify(`${EDITOR_CONTENT} img[data-atom-type]`)}), function(img){
              return img.getAttribute("data-atom-type") === "file" ? img.getAttribute("data-atom-value") : img.getAttribute("data-atom-type");
            })`,
          );
          expect(
            order,
            "axis several: a multiple selection lands every file, in the panel's order",
          ).toEqual(["image", "image", txtPath, "image", laterPath]);

          // ── The chord asks the host's panel for paths ───────────────
          // The keydown goes to the composer, in A's body, and the panel is
          // asked for — and answers — in the page that posts `choosePath`, so
          // the stub is installed there too.
          await app.body("A").nativeClickAtElement(EDITOR_CONTENT);
          await app.body("A").evalJS<void>(
            `(function(){
              var h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.choosePath;
              var answer = function(posted){
                var m = typeof posted === "string" ? JSON.parse(posted) : posted;
                window.__at0709Asked = m;
                setTimeout(function(){ window.__tugBridge.onPathChosen({ id: m.id, path: ${JSON.stringify(pngPath)}, paths: ${JSON.stringify([pngPath, pngPath])} }); }, 0);
              };
              Object.defineProperty(h, "postMessage", { value: answer, configurable: true, writable: true });
              var target = document.activeElement || document.body;
              target.dispatchEvent(new KeyboardEvent("keydown", {
                key: "i", code: "KeyI", metaKey: true, shiftKey: true,
                bubbles: true, cancelable: true,
              }));
            })()`,
          );
          await app.body("A").waitForCondition<boolean>(
            `document.querySelectorAll(${JSON.stringify(atomOfType("image"))}).length === 5`,
            { timeoutMs: 15_000 },
          );
          expect(
            await app.body("A").evalJS<string | null>(
              `window.__at0709Asked ? window.__at0709Asked.kind : null`,
            ),
            "axis chord: ⇧⌘I with no path asks for Insert File's any-file panel",
          ).toBe("insert");
        } finally {
          rmSync(fixtureDir, { recursive: true, force: true });
        }
      },
      TEST_TIMEOUT_MS,
    );
  },
);
