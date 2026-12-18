/**
 * at0981-parked-page-stops-painting.test.ts — a page parked by a workspace
 * cut paints only until its horizon, then is hidden behind its last frame.
 *
 * A page nobody can see should not ask the window server to composite it.
 * A parked page keeps painting for a while so that a quick bounce back to
 * its workspace finds its layer current and shows it live; past the host's
 * parked-paint horizon its last frame is taken and the page is hidden, as
 * any page nobody can see is.
 *
 * Two workspaces of one Text card each. The away card is shown, the deck
 * goes home, and the parked page is read as it stands:
 *
 *  - **Inside the horizon** it still paints: its page says `visible`, and
 *    the host reads it as not shown.
 *  - **Past the horizon** (shortened through `bodyDelays`) the host says
 *    `park paint ended`, and the page says `hidden`.
 *  - **At the cut back** the card's picture is its last frame, never a
 *    skeleton, and once shown its page says `visible` again.
 *
 * @covers tugapp/Sources/BodyViewController.swift
 * @covers tugapp/Sources/BodyLifecycle.swift
 * @covers tugapp/Sources/BodyCovers.swift
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch, tugbankWrite } from "./_harness/tugbank-helpers";
import { bodyOf, pollFor, settleFor } from "./body-grounding/_bodies";
import { deckOf, space } from "./readings/_workspace-deck";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;
const ACTIVE_SPACE = "window.tugdeck.diag.getSpaces().activeSpaceId";
/** The parked-paint horizon, shortened: already past when it is set. */
const HORIZON_MS = 300;

const HOME = space("g981", "home", ["text"]);
const AWAY = space("g981", "away", ["text"]);
const TEXT = HOME.content[0].id;
const PARKED = AWAY.content[0].id;

describe.skipIf(!SHOULD_RUN)("at0981 — a parked page stops painting at its horizon", () => {
  test(
    "it paints while a bounce back could want it, then is hidden behind its last frame, and the cut back shows that frame",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath);
      const layout = {
        version: 5,
        activeSpaceId: HOME.id,
        spaces: [
          { id: HOME.id, name: "Home", deck: deckOf(HOME) },
          { id: AWAY.id, name: "Away", deck: deckOf(AWAY) },
        ],
      };
      tugbankWrite(tugbankPath, "dev.tugapp.deck.layout", "layout", "json", JSON.stringify(layout));
      const app = await launchTugApp({
        testName: "at0981-parked-page-stops-painting",
        env: { TUGBANK_PATH: tugbankPath },
        persistInTestMode: true,
        restoreInTestMode: true,
      });
      try {
        const go = async (id: string): Promise<void> => {
          await app.evalJS<null>(`(window.tugdeck.lab.dispatch("activate-space", { spaceId: ${JSON.stringify(id)} }), null)`);
          await pollFor(() => app.evalJS<string>(ACTIVE_SPACE), (x) => x === id, 5_000);
        };
        const shown = (id: string) =>
          pollFor(() => bodyOf(app, id), (b) => b?.state === "ready" && b.painted === true && b.visible === true, 30_000);
        const pageVisibility = () =>
          app.body(PARKED).evalJS<string>("document.visibilityState", { timeoutMs: 2_000 }).catch(() => "unreachable");

        // Show the away card, so it parks as a page that has been seen.
        await shown(TEXT);
        await go(AWAY.id);
        await shown(PARKED);
        expect(await pageVisibility()).toBe("visible");

        // Park it. Inside the horizon it still paints.
        await go(HOME.id);
        const parked = await pollFor(() => bodyOf(app, PARKED), (b) => b !== null && !b.shown, 5_000);
        const inside = await pageVisibility();
        note(`parked, inside the horizon: the page says ${inside}, opacity ${parked?.opacity}`);
        expect(inside).toBe("visible");

        // Past the horizon: its last frame is taken, and it is hidden.
        const logAt = app.tugappLog().length;
        await app.bodyDelays({ parkPaintAfterMs: HORIZON_MS });
        const ended = await settleFor(
          async () => app.tugappLog().slice(logAt).includes(`park paint ended card=${PARKED}`),
          (x) => x,
          8_000,
        );
        const past = await settleFor(pageVisibility, (v) => v === "hidden", 5_000);
        const cover = (await app.stages()).parkCovers.cards[PARKED];
        note(`past the horizon: ended ${ended}, the page says ${past}, a last frame ${cover === undefined ? "none" : "kept"}`);
        expect(ended, "the host ended the parked page's painting").toBe(true);
        expect(past, "a parked page past its horizon is hidden").toBe("hidden");
        expect(cover, "a last frame is kept for it").toBeDefined();

        // Cut back: the frame stands for it, then its page is shown.
        const cut = Date.now();
        await go(AWAY.id);
        const record = (await app.stages()).cuts.filter((c) => c.to === AWAY.id && c.gestureWall >= cut - 50).at(-1) ?? null;
        const picture = record?.pictures[PARKED] ?? null;
        await shown(PARKED);
        const again = await settleFor(pageVisibility, (v) => v === "visible", 5_000);
        note(`cut back: the picture ${picture ?? "none recorded"}, the page says ${again}`);
        expect(record?.to, "the cut onto the parked card's workspace was made").toBe(AWAY.id);
        expect(picture, "the parked card's picture at the cut back is its last frame").toBe("lastFrame");
        expect(again, "shown again, the page says visible").toBe("visible");
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
