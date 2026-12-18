/**
 * at0982-stage-ground-is-opaque.test.ts — every workspace's ground is
 * marked opaque, and only the active workspace's stage is shown.
 *
 * The ground fills the window with the canvas and its lattice. Marked
 * opaque, the compositor draws nothing beneath it and blends nothing over
 * it. A stage that is not the active one stands at opacity 0, which the
 * compositor skips; it is not hidden, because a page made ahead or parked
 * inside it still paints until the host stops it (at0981).
 *
 * Two workspaces of one Text card each, read before and after a cut:
 * each stage has an opaque ground, and exactly the active one is shown.
 *
 * Once the window is revealed, its standing layers (the shell, the grounds,
 * the cards' host, the overlay) hold no animation: the reveal's fade comes
 * off when it ends, its end held by the layers' own opacity, and the
 * splash's wave, which repeats forever, is stopped with the splash.
 *
 * @covers tugapp/Sources/BodyStages.swift
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch, tugbankWrite } from "./_harness/tugbank-helpers";
import { bodyOf, pollFor } from "./body-grounding/_bodies";
import { deckOf, space } from "./readings/_workspace-deck";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;
const ACTIVE_SPACE = "window.tugdeck.diag.getSpaces().activeSpaceId";

const HOME = space("g982", "home", ["text"]);
const AWAY = space("g982", "away", ["text"]);

describe.skipIf(!SHOULD_RUN)("at0982 — the stage ground is opaque", () => {
  test(
    "each workspace's ground is opaque, and only the active stage is shown, before and after a cut",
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
        testName: "at0982-stage-ground-is-opaque",
        env: { TUGBANK_PATH: tugbankPath },
        persistInTestMode: true,
        restoreInTestMode: true,
      });
      try {
        const read = async (active: string) => {
          const account = await pollFor(
            () => app.stages(),
            (a) => a.active === active && a.stages.length === 2 && a.stages.every((s) => s.grounded),
            10_000,
          );
          const rows = account?.stages ?? [];
          note(`active ${account?.active}: ${rows.map((s) => `${s.id} shown=${s.shown} opaque=${s.groundOpaque}`).join(", ")}`);
          expect(account?.active).toBe(active);
          for (const s of rows) {
            expect(s.groundOpaque, `${s.id}'s ground is opaque`).toBe(true);
            expect(s.shown, `${s.id} is shown only while active`).toBe(s.id === active);
          }
        };

        await pollFor(() => bodyOf(app, HOME.content[0].id), (b) => b?.painted === true && b.visible === true, 30_000);
        await read(HOME.id);

        // The reveal has ended: nothing is left on the standing layers.
        const standing = await pollFor(
          () => app.stages().then((a) => a.standingAnimations),
          (s) => Object.keys(s).length === 0,
          5_000,
        );
        note(`standing animations after the reveal: ${JSON.stringify(standing)}`);
        expect(standing, "no finished animation stays on a standing layer").toEqual({});

        await app.evalJS<null>(`(window.tugdeck.lab.dispatch("activate-space", { spaceId: ${JSON.stringify(AWAY.id)} }), null)`);
        await pollFor(() => app.evalJS<string>(ACTIVE_SPACE), (x) => x === AWAY.id, 5_000);
        await read(AWAY.id);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
