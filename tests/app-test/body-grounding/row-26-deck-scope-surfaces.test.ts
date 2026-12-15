/**
 * row-26-deck-scope-surfaces.test.ts — a body card's Z2 surfaces: a cell's
 * reading stands in the body, and what the body raises past its own content
 * box, the overlay draws.
 *
 * A body's viewport is its card's content box. A Z2 cell's reading is a
 * pushup shade over the transcript, so it stands inside that box, in the
 * body's own page, and the overlay draws nothing for it. The `/btw` placard
 * is still built to stand up off the status row over the card, so the body
 * keeps it rendered, hidden, and the overlay draws its content above every
 * card at the card's rest rect (`overlay/overlay-surface-drawer.ts`). And
 * `/logout`'s confirm belongs to the app-level `Logout`, which a body never
 * mounts, so a body hands its logout to the shell, which asks the overlay
 * for its confirm.
 *
 * One body Session card split under two Text cards, with eight turns sent
 * through its composer. The TIME cell, clicked in the body, raises the shade
 * there; a turn button in it takes a real press; and a second press on the
 * cell lowers it. Then `/btw` with a question opens the placard: the overlay
 * draws it while the body keeps its own hidden, a press on the drawn copy's
 * dismiss button is the overlay's to take (its pointer claim) and the body's
 * own button receives the click, and a click in the body outside the panel
 * dismisses it there, and the drawn copy goes. The eight-turn TIME placard
 * that stood past the body's top edge is gone with the cells' placards, so
 * the composite reading of paint past the card went with it.
 * Then `/logout`, typed in the composer and sent, raises the app's "Log Out
 * of Claude?" confirm in the overlay, which is cancelled — guarded on the button's words,
 * the way at0598 guards it, so nothing ever logs the machine out.
 *
 * @covers tugdeck/src/overlay/overlay-surface-drawer.ts
 * @covers tugdeck/src/lib/surface-relay.ts
 * @covers tugdeck/src/lib/surface-mirror.ts
 * @covers tugdeck/src/lib/logout-store.ts
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-renderers.tsx
 * @covers tugdeck/src/components/tugways/cards/session-reading-shade.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "../_harness";
import { overlayReady } from "../overlay-fixture";
import { STUB_TRANSCRIPT_DIR_ENV, stubDirectory } from "../streaming-stub-fixture";
import { bodyOf, focusBody, settleFor, promptPhase, sessionPane, SETTLE_MS, spawnStub, waitForBody } from "./_bodies";

const TEST_NAME = "body-grounding-row-26-deck-scope-surfaces";
const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 240_000;

const A = "r26-a";
const T = "r26-t";
const U = "r26-u";
/** The turns committed before the TIME shade rises. */
const TURNS = 8;
const TIME_CELL = '[data-slot="status-cell"][data-priority="time"]';
const DRAWN = `[data-overlay-surface="${A}"]`;
const HIDDEN = ".session-placard.session-placard-drawn-elsewhere";
const SHADE_UP = '[data-slot="session-reading-shade"][data-raised="true"]';
const PRESS_TARGET = "[data-r26-target]";
const BTW_DISMISS = ".side-question-dismiss";
const TURN_BUTTON = '[data-slot="session-popover-row-turn"]';
const ALERT = '[data-slot="tug-alert"]';
const ALERT_TITLE = `${ALERT} .tug-alert-title`;
const ALERT_CANCEL = `${ALERT} .tug-alert-actions [data-slot="tug-push-button"]`;

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const rectOf = (selector: string): string => `(function () {
  var el = document.querySelector(${JSON.stringify(selector)});
  if (el === null) return null;
  var r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
})()`;

const present = (selector: string): string => `document.querySelector(${JSON.stringify(selector)}) !== null`;

describe.skipIf(!SHOULD_RUN)("body-grounding row 26: the overlay draws a body's deck-scope surfaces", () => {
  test(
    "a cell's shade stands in the body; the overlay draws /btw and takes the click; /logout raises the app's confirm",
    async () => {
      const stubDir = stubDirectory();
      const app = await launchTugApp({
        testName: TEST_NAME,
        env: { [STUB_TRANSCRIPT_DIR_ENV]: stubDir },
      });
      try {
        await app.seedDeckState({
          state: {
            cards: [
              { id: T, componentId: "text", title: "T", closable: true },
              { id: U, componentId: "text", title: "U", closable: true },
              { id: A, componentId: "session", title: "A", closable: true },
            ],
            // One slot split three ways, two Text cards above the body
            // card: the room above its Z2 row is less than the placard's
            // height.
            panes: [sessionPane(T, 0), sessionPane(U, 0), sessionPane(A, 0)],
            activePaneId: `${A}-pane`,
            imposition: { kind: "two-up", slots: { 0: { mode: "split", order: [`${T}-pane`, `${U}-pane`, `${A}-pane`] } } },
            hasFocus: true,
          },
          focusCardId: A,
        });
        // Each turn's one message arrives whole: the TIME reading needs the turns, not their text.
        await spawnStub(app, A, stubDir, 1, TURNS, undefined, 1);
        await waitForBody(app, A);
        // The unbound card's picker claimed its floor in the split; the bind
        // closes the picker and drops the claim, and the slot divides again,
        // carrying the body from a third of it to most of it. Every press
        // below waits for the body to stand still where that leaves it: the
        // claim gone, and the body presented where it is placed, unmoved
        // across reads 250 ms apart. The re-division is the product's: a
        // picker's claim stands until its card binds, on the shown workspace
        // as on a first visit, where the claim now lands after the switch
        // (the bodies migration's [B24], amended). A press aimed while the
        // slot re-divides lands on a body still moving, which is all the
        // wait guards.
        let lastAt = "";
        const rested = await settleFor(
          async () => {
            await Bun.sleep(250);
            const claimed = await app.evalJS<boolean>(`(window.tugdeck.diag.getDeckState().sheetReservations || {})[${JSON.stringify(`${A}-pane`)}] !== undefined`);
            const b = await bodyOf(app, A);
            const at = b === null ? "" : JSON.stringify(b.presentedFrame);
            const still = at !== "" && at === lastAt;
            lastAt = at;
            return { claimed, still, b };
          },
          (r) => !r.claimed && r.still && r.b !== null && Math.abs(r.b.presentedFrame.height - r.b.frame.height) < 0.5,
          SETTLE_MS * 3,
        );
        note(`at rest after the bind: ${JSON.stringify(rested.b?.frame)}`);
        await focusBody(app, A);
        const body = app.body(A);
        // Each prompt replays the stub's next turn: the turns the TIME
        // reading lists.
        for (let i = 0; i < TURNS; i++) {
          // A turn that arrives whole is over in a few frames, so the page
          // records every frame's phase: the turn ran once it left idle and
          // came back.
          await body.evalJS<null>(`(function () {
            var w = (window.__r26Phase = { left: false, done: false });
            var tick = function () {
              if (w.done) return;
              var p = ${promptPhase};
              if (p !== null && p !== "idle") w.left = true;
              requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
            return null;
          })()`);
          await app.nativeType(`turn ${i + 1}`);
          await app.nativeKey("Return", ["cmd"]);
          await body.waitForCondition<boolean>(`window.__r26Phase.left && ${promptPhase} === "idle"`, { timeoutMs: 30_000 });
          await body.evalJS<null>("(window.__r26Phase.done = true, null)");
        }
        // The placard and the confirm are drawn in the overlay page.
        const ui = await overlayReady(app);

        // ---- A cell's reading: a shade in the body ----
        await body.nativeClickAtElement(TIME_CELL);
        const raised = await settleFor(() => body.evalJS<boolean>(present(SHADE_UP)), (v) => v, SETTLE_MS);
        expect(raised, "the TIME cell raises its shade in the body").toBe(true);
        // At rest: the rise is 240 ms.
        await Bun.sleep(400);
        expect(await ui.evalJS<boolean>(present(DRAWN)), "the overlay draws nothing for a shade").toBe(false);
        expect(await body.evalJS<boolean>(present(HIDDEN)), "and the body holds no hidden placard").toBe(false);

        // A real press on a turn button in the shade is the body's own.
        const marked = await body.evalJS<string | null>(`(function () {
          window.__r26Clicks = [];
          document.addEventListener("click", function (e) {
            var t = e.target instanceof Element ? e.target : e.target.parentElement;
            if (t !== null && t.closest(${JSON.stringify(SHADE_UP)}) !== null) window.__r26Clicks.push(t.textContent);
          }, true);
          var buttons = Array.from(document.querySelectorAll(${JSON.stringify(`${SHADE_UP} ${TURN_BUTTON}`)}));
          var last = buttons[buttons.length - 1];
          if (last === undefined) return null;
          last.setAttribute("data-r26-target", "");
          return last.textContent;
        })()`);
        note(`turn button to press: ${JSON.stringify(marked)}`);
        expect(marked, "the shade lists a turn to press").not.toBeNull();
        await body.nativeClickAtElement(PRESS_TARGET);
        const shadeClicks = await settleFor(() => body.evalJS<string[]>("window.__r26Clicks"), (c) => c.length > 0, SETTLE_MS);
        expect(shadeClicks, "the shade's own button received the press").toEqual([marked!]);

        // A second press on the cell lowers it.
        await body.nativeClickAtElement(TIME_CELL);
        const lowered = await settleFor(() => body.evalJS<boolean>(present(SHADE_UP)), (v) => !v, SETTLE_MS);
        expect(lowered, "a second press on the cell lowers the shade").toBe(false);

        // ---- The /btw placard: drawn by the overlay ----
        await focusBody(app, A);
        await app.nativeType("/btw");
        await Bun.sleep(200);
        await app.nativeKey("Escape");
        await Bun.sleep(200);
        await app.nativeType(" r26 side question");
        await app.nativeKey("Return", ["cmd"]);
        const drawn = await settleFor(() => ui.evalJS<Rect | null>(rectOf(DRAWN)), (r) => r !== null, SETTLE_MS);
        expect(drawn, "the overlay draws the placard the body opened").not.toBeNull();
        expect(await body.evalJS<boolean>(present(HIDDEN)), "the body keeps its own, hidden").toBe(true);
        // At rest: the entrance travels 4 pt.
        await Bun.sleep(300);
        const panel = (await ui.evalJS<Rect | null>(rectOf(DRAWN)))!;
        const frame = (await bodyOf(app, A))!.frame;
        note(`panel ${JSON.stringify(panel)}; body frame ${JSON.stringify(frame)}`);
        expect(panel.left, "inside the window").toBeGreaterThanOrEqual(0);

        // A press in the panel is the overlay's to take and the body's
        // button receives it.
        await body.evalJS<null>(`(function () {
          window.__r26Clicks = [];
          document.addEventListener("click", function (e) {
            var t = e.target instanceof Element ? e.target : e.target.parentElement;
            if (t !== null && t.closest(${JSON.stringify(HIDDEN)}) !== null) window.__r26Clicks.push(t.closest("button") !== null ? "button" : "other");
          }, true);
          return null;
        })()`);
        const dismiss = await settleFor(() => ui.evalJS<Rect | null>(rectOf(`${DRAWN} ${BTW_DISMISS}`)), (r) => r !== null, SETTLE_MS);
        expect(dismiss, "the drawn copy carries the exchange's dismiss button").not.toBeNull();
        await app.nativeClick({ x: (dismiss!.left + dismiss!.right) / 2, y: (dismiss!.top + dismiss!.bottom) / 2 });
        const clicks = await settleFor(() => body.evalJS<string[]>("window.__r26Clicks"), (c) => c.length > 0, SETTLE_MS);
        expect(clicks, "the body's own button received the press").toEqual(["button"]);

        // A click in the body outside the panel dismisses it there, and the
        // drawn copy goes with it.
        const after = (await settleFor(() => ui.evalJS<Rect | null>(rectOf(DRAWN)), (r) => r !== null, SETTLE_MS))!;
        const outside = { x: frame.x + 30, y: frame.y + 30 };
        expect(
          outside.x < after.left || outside.y < after.top,
          "the dismissing click lands outside the panel",
        ).toBe(true);
        await app.nativeClick(outside);
        const gone = await settleFor(() => ui.evalJS<Rect | null>(rectOf(DRAWN)), (r) => r === null, SETTLE_MS);
        expect(gone, "the overlay takes the panel down").toBeNull();
        expect(await body.evalJS<boolean>(present(HIDDEN)), "the body's closed too").toBe(false);

        // ---- /logout ----
        await focusBody(app, A);
        await app.nativeType("/logout");
        await Bun.sleep(200);
        await app.nativeKey("Escape");
        await Bun.sleep(200);
        await app.nativeKey("Return", ["cmd"]);
        await ui.waitForCondition<boolean>(present(ALERT), { timeoutMs: 8_000 });
        expect((await ui.evalJS<string>(`document.querySelector(${JSON.stringify(ALERT_TITLE)}).textContent`)).trim()).toBe(
          "Log Out of Claude?",
        );
        // Never press the confirm: guard the click on the button's own words.
        const cancelLabel = (await ui.evalJS<string>(`document.querySelector(${JSON.stringify(ALERT_CANCEL)}).textContent`)).trim();
        if (cancelLabel !== "Cancel") {
          throw new Error(`refusing to click ${JSON.stringify(cancelLabel)} in the logout confirm`);
        }
        await ui.nativeClickAtElement(ALERT_CANCEL);
        await ui.waitForCondition<boolean>(`!(${present(ALERT)})`, { timeoutMs: 8_000 });
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
