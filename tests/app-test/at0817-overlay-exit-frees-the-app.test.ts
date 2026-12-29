/**
 * at0817-overlay-exit-frees-the-app — an app-modal leaves by its exit, and
 * the app takes presses again however that exit goes.
 *
 * The overlay-exits brief ([B01], [B02]) gave alerts and the Radix app-modals
 * drawn on the alert's classes an exit. They had none, on purpose: Radix holds
 * a closing layer until `animationend`, and a modal holds `pointer-events:
 * none` on `<body>` until that layer unmounts, so an exit that never finished
 * left the whole app dead with nothing on screen (`tug-alert.css`). The exit
 * now runs in TugAnimator while Radix is still open, and Radix closes when it
 * settles or at its deadline (`overlay-motion.ts`).
 *
 * So this file asks both halves of that, in the overlay page where the
 * app-modals draw:
 *
 * 1. **The exit runs.** An alert (`TugAlert`) and Configure Tug are each marked
 *    `data-closing` with an animation running on the panel when they are
 *    dismissed, rather than vanishing. The alert still wears its rings as it
 *    starts to leave: its focus trap lasts as long as it is on screen ([B09]),
 *    so the key view's ring and the default button's double ring are not
 *    stripped from a fading panel.
 * 2. **The app is freed when the exit cannot finish.** With every new WAAPI
 *    animation paused — what a covered window's suspended rAF does to an
 *    exit's `finished` — the panel still goes, at the deadline, and the
 *    overlay's body lock and window claim come off.
 * 3. **And at a zero timing scale.** With `--tug-timing: 0` the same.
 *
 * The alert is "Stop Work and Open Setup?", which Configure Tug… asks while a
 * turn is running, so a card streams one. The count behind the question and
 * the stop behind its answer both have to reach a session in its card's own
 * page, where every session lives, so both are read here too: Cancel opens
 * nothing and leaves the turn running, and Stop and Open Setup opens the panel
 * and ends the turn.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/tugways/overlay-motion.ts
 * @covers tugdeck/src/components/tugways/tug-alert.tsx
 * @covers tugdeck/src/components/tugways/tug-alert.css
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 * @covers tugdeck/src/components/chrome/configure-tug-request.tsx
 * @covers tugdeck/src/lib/body-interrupt.ts
 * @covers tugdeck/src/lib/live-turns-store.ts
 */

import { describe, expect, test } from "bun:test";

import { note, type App, type BodyApp } from "./_harness";
import {
  DONE,
  folderSeed,
  openPanel,
  panelReads,
  panelUp,
  press,
  present,
  repositoryFolder,
  SETUP,
  withApp,
} from "./configure-tug-fixture";
import { overlayReady } from "./overlay-fixture";
import { launchStreaming, STREAMING_CARD } from "./quit-guard-fixture";
import { promptPhase } from "./session-body-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const TEST_NAME = "at0817-overlay-exit-frees-the-app";
/** Two minutes of turn: it ends here only by being stopped. */
const STREAM_MESSAGES = 40;

const ALERT = '[data-slot="tug-alert"]';
const ALERT_CANCEL = `${ALERT} .tug-alert-actions [data-slot="tug-push-button"]:first-child`;
const ALERT_CONFIRM = `${ALERT} .tug-alert-actions [data-slot="tug-push-button"]:last-child`;

/** Well past the 200ms exit plus its 150ms deadline margin; a close later than this is a hang. */
const GONE_WITHIN_MS = 3000;

const text = (selector: string): string =>
  `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? "").trim()`;

/**
 * Record every element that takes `data-closing`, with how many animations are
 * running on it at that moment. A mutation callback runs after the task that
 * set the mark, and `runOverlayExit` starts its animations in that same task,
 * so the count is the exit's own — read without racing the 200ms it lasts.
 */
const WATCH_CLOSING = `(function () {
  if (window.__at0817 !== undefined) return null;
  window.__at0817 = { seen: [] };
  new MutationObserver(function (records) {
    records.forEach(function (r) {
      var el = r.target;
      if (!el.hasAttribute("data-closing")) return;
      window.__at0817.seen.push({
        slot: el.getAttribute("data-slot"),
        running: el.getAnimations().filter(function (a) { return a.playState === "running"; }).length,
        rings: el.querySelectorAll("[data-key-view-kbd], [data-default-ring]").length,
      });
    });
  }).observe(document.body, { attributes: true, attributeFilter: ["data-closing"], subtree: true });
  return null;
})()`;

const closings = (overlay: BodyApp, slot: string): Promise<{ running: number; rings: number }[]> =>
  overlay.evalJS(`window.__at0817.seen.filter(function (s) { return s.slot === ${JSON.stringify(slot)}; })`);

/** No body lock left, and the overlay no longer claims the whole window. */
const FREED = `(document.body.style.pointerEvents !== "none" &&
  document.documentElement.getAttribute("data-overlay-claim-state") !== "all")`;

/** Choose Configure Tug… with a turn running, and wait for its question. */
async function askedToStop(app: App, overlay: BodyApp): Promise<void> {
  await app.evalJS<null>(`(window.__tug.dispatchControlAction("configure-tug", {}), null)`);
  await overlay.waitForCondition<boolean>(
    `${present(ALERT_CANCEL)} && document.documentElement.getAttribute("data-overlay-claim-state") === "all"`,
    { timeoutMs: 8000 },
  );
  expect(await overlay.evalJS<string>(text(`${ALERT} .tug-alert-title`))).toBe("Stop Work and Open Setup?");
  expect(await overlay.evalJS<string>(text(`${ALERT} .tug-alert-message`))).toContain("1 session is still working.");
}

/** Click an alert's button, guarded on its own words. */
async function pressAlert(overlay: BodyApp, button: string, label: string): Promise<void> {
  const words = await overlay.evalJS<string>(text(button));
  if (words !== label) throw new Error(`refusing to click ${JSON.stringify(words)} where ${label} should be`);
  await overlay.nativeClickAtElement(button);
  await overlay.waitForCondition<boolean>(`!(${present(ALERT)})`, { timeoutMs: GONE_WITHIN_MS });
}

/** Done, then the panel gone and the app freed. */
async function doneAndFreed(overlay: BodyApp, label: string): Promise<void> {
  await panelReads(overlay, { leave: { label: "Done", disabled: false } }, `${label}: Done is ready`, 20_000);
  await press(overlay, DONE);
  await overlay.waitForCondition<boolean>(`!(${present(SETUP)})`, { timeoutMs: GONE_WITHIN_MS });
  await overlay.waitForCondition<boolean>(FREED, { timeoutMs: GONE_WITHIN_MS });
  note(`at0817 ${label}`, "the panel went and the app is freed");
}

describe.skipIf(!SHOULD_RUN)("AT0817: an app-modal leaves by its exit and frees the app", () => {
  test(
    "the alert and the panel animate out, and a stalled or zero-time exit still closes",
    async () => {
      const app = await launchStreaming(TEST_NAME, STREAM_MESSAGES, [folderSeed(repositoryFolder())]);
      await withApp(TEST_NAME, app, async () => {
        const overlay = await overlayReady(app);
        const body = app.body(STREAMING_CARD);
        await overlay.evalJS<null>(WATCH_CLOSING);

        // ---- 1. The alert leaves by its exit ----------------------------
        await askedToStop(app, overlay);
        await pressAlert(overlay, ALERT_CANCEL, "Cancel");
        const alertSeen = await closings(overlay, "tug-alert");
        note("at0817 alert exit", JSON.stringify(alertSeen));
        expect(alertSeen.length, "the dismissed alert was marked closing, not unmounted at once").toBe(1);
        expect(alertSeen[0]!.running, "an exit animation ran on the alert's panel").toBeGreaterThan(0);
        expect(alertSeen[0]!.rings, "the alert's rings stay on the panel as it leaves").toBeGreaterThan(0);
        await overlay.waitForCondition<boolean>(FREED, { timeoutMs: GONE_WITHIN_MS });
        expect(await overlay.evalJS<boolean>(present(SETUP)), "Cancel opens nothing").toBe(false);
        expect(await body.evalJS<string | null>(promptPhase), "Cancel leaves the turn running").toBe("streaming");

        // ---- 2. The panel leaves by its exit ----------------------------
        await askedToStop(app, overlay);
        await pressAlert(overlay, ALERT_CONFIRM, "Stop and Open Setup");
        await panelUp(overlay);
        await body.waitForCondition<boolean>(`${promptPhase} !== "streaming"`, { timeoutMs: 10_000 });
        await doneAndFreed(overlay, "panel, normal timing");
        const setupSeen = await closings(overlay, "configure-tug");
        note("at0817 panel exit", JSON.stringify(setupSeen));
        expect(setupSeen.length, "the panel was marked closing, not unmounted at once").toBe(1);
        expect(setupSeen[0]!.running, "an exit animation ran on the panel").toBeGreaterThan(0);

        // ---- 3. An exit that never finishes still closes ----------------
        //
        // Every WAAPI animation started from here on is paused at birth, so
        // the exit's `finished` never settles — the state a covered window's
        // suspended rAF leaves it in. Only the deadline can close the panel.
        await openPanel(app, overlay);
        await overlay.evalJS<null>(`(function () {
          window.__at0817.animate = Element.prototype.animate;
          Element.prototype.animate = function () {
            var a = window.__at0817.animate.apply(this, arguments);
            a.pause();
            return a;
          };
          return null;
        })()`);
        try {
          await doneAndFreed(overlay, "panel, exit stalled");
        } finally {
          await overlay.evalJS<null>(`(Element.prototype.animate = window.__at0817.animate, null)`);
        }

        // ---- 4. A zero timing scale still closes -----------------------
        await overlay.evalJS<null>(
          `(document.documentElement.style.setProperty("--tug-timing", "0"), null)`,
        );
        try {
          await openPanel(app, overlay);
          await doneAndFreed(overlay, "panel, timing 0");
        } finally {
          await overlay.evalJS<null>(
            `(document.documentElement.style.removeProperty("--tug-timing"), null)`,
          );
        }
      });
    },
    TEST_TIMEOUT_MS,
  );
});
