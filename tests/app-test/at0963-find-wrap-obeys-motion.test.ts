/**
 * at0963-find-wrap-obeys-motion.test.ts — the find-wrap panel obeys the
 * app's motion setting ([AT0963]).
 *
 * ## Why this exists
 *
 * When Find navigation wraps past an end, `FindWrapOverlay` shows a brief
 * circular-arrow panel. Its scale-and-fade choreography is motion, so it is
 * gated on `isTugMotionEnabled()`: the app's own motion switch, of which the
 * system's Reduce Motion is only one input. Gated on the system media query
 * instead, the panel would animate with the app's motion turned off.
 *
 * ## What it reads
 *
 * One Text card over a temp file with three matches. With `--tug-motion: 0`
 * written on the body page's root (the inline value `isTugMotionEnabled()`
 * reads first), a wrap shows the panel with no animation running on it.
 * With motion back on, the next wrap's panel carries its animation.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/tugways/chrome/find-wrap-overlay.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchTugApp, type App, type BodyApp } from "./_harness";
import { waitForBodyReady } from "./_harness/card-reach";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

let dir = "";
let filePath = "";

const FILE_BODY = [
  "alpha meridian line one",
  "beta meridian line two",
  "gamma meridian line three",
].join("\n");

beforeAll(() => {
  if (!SHOULD_RUN) return;
  dir = mkdtempSync(join(tmpdir(), "at0963-"));
  filePath = join(dir, "fixture.txt");
  writeFileSync(filePath, FILE_BODY);
});

afterAll(() => {
  if (dir !== "" && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
});

const EDITOR_CONTENT_SELECTOR =
  '[data-card-id="A"] [data-slot="tug-text-card-editor"] .cm-content';
const BAR_SELECTOR = '[data-card-id="A"] [data-slot="text-card-find-bar"]';
const INPUT_SELECTOR = `${BAR_SELECTOR} [data-testid="text-card-find-input"] .cm-content`;
const CHIP_SELECTOR = `${BAR_SELECTOR} [data-slot="find-count"] [data-slot="find-count-value"]`;

async function mountTextCard(app: App): Promise<BodyApp> {
  await app.seedDeckState({
    state: {
      cards: [{ id: "A", componentId: "text", title: "File", closable: true }],
      panes: [
        {
          id: "p1",
          position: { x: 30, y: 30 },
          size: { width: 720, height: 480 },
          cardIds: ["A"],
          activeCardId: "A",
          title: "",
          acceptsFamilies: ["maker"],
        },
      ],
      activePaneId: "p1",
      hasFocus: true,
    },
    cardStates: {
      A: { content: { path: filePath, anchor: { line: 1, ch: 0 }, scrollTop: 0 } },
    },
    focusCardId: "A",
  });
  const body = await waitForBodyReady(app, "A");
  await body.waitForCondition<boolean>(
    `(function(){
      var el = document.querySelector(${JSON.stringify(EDITOR_CONTENT_SELECTOR)});
      return el !== null && el.innerText.indexOf("alpha meridian") !== -1;
    })()`,
    { timeoutMs: 15_000 },
  );
  return body;
}

async function openBar(body: BodyApp): Promise<void> {
  await body.nativeClickAtElement(EDITOR_CONTENT_SELECTOR);
  await body.evalJS<boolean>(
    `(function(){
      var target = document.activeElement || document;
      return target.dispatchEvent(new KeyboardEvent("keydown", {
        code: "KeyF", key: "f", metaKey: true,
        bubbles: true, cancelable: true, composed: true,
      }));
    })()`,
  );
  await body.waitForCondition<boolean>(
    `(() => {
      const input = document.querySelector(${JSON.stringify(INPUT_SELECTOR)});
      return input !== null && document.activeElement !== null &&
        (input.contains(document.activeElement) || input === document.activeElement);
    })()`,
    { timeoutMs: 6000 },
  );
}

async function waitForChip(body: BodyApp, expected: string): Promise<void> {
  await body.waitForCondition<boolean>(
    `(() => {
      const el = document.querySelector(${JSON.stringify(CHIP_SELECTOR)});
      return el !== null && (el.textContent || '').trim() === ${JSON.stringify(expected)};
    })()`,
    { timeoutMs: 6000 },
  );
}

/** Walk from "1 of 3" past the last match and return the wrap panel's animation count. */
async function wrapAndCountAnimations(app: App, body: BodyApp): Promise<number> {
  // No panel left over from an earlier wrap.
  await body.waitForCondition<boolean>(
    `document.querySelector('.tugx-find-wrap') === null`,
    { timeoutMs: 4000 },
  );
  await app.nativeKey("Return");
  await waitForChip(body, "2 of 3");
  await app.nativeKey("Return");
  await waitForChip(body, "3 of 3");
  await app.nativeKey("Return");
  // Read the panel the moment it appears; it removes itself when done.
  await body.waitForCondition<boolean>(
    `(() => {
      const panel = document.querySelector('.tugx-find-wrap');
      if (panel === null) return false;
      window.__at0963Animations = panel.getAnimations().length;
      return true;
    })()`,
    { timeoutMs: 5000 },
  );
  await waitForChip(body, "1 of 3");
  return body.evalJS<number>(`window.__at0963Animations`);
}

describe.skipIf(!SHOULD_RUN)("AT0963: find-wrap panel obeys the app's motion setting", () => {
  test(
    "with motion off the wrap panel does not animate; with motion on it does",
    async () => {
      const app = await launchTugApp({ testName: "at0963-wrap-motion" });
      try {
        const body = await mountTextCard(app);
        await openBar(body);
        await app.nativeType("meridian");
        await waitForChip(body, "1 of 3");

        await body.evalJS<boolean>(
          `(document.documentElement.style.setProperty('--tug-motion', '0'), true)`,
        );
        const still = await wrapAndCountAnimations(app, body);
        expect(still, "motion off: the wrap panel must run no animation").toBe(0);

        await body.evalJS<boolean>(
          `(document.documentElement.style.setProperty('--tug-motion', '1'), true)`,
        );
        const moving = await wrapAndCountAnimations(app, body);
        expect(moving, "motion on: the wrap panel must animate").toBeGreaterThan(0);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
