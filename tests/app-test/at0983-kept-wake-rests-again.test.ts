/**
 * at0983-kept-wake-rests-again.test.ts — a parked card woken by the shell
 * keeping it paints its catch-up, then stops painting again.
 *
 * A page parked by a cut paints until its parked-paint horizon, then is
 * hidden behind its last frame (at0981). Asleep past that, and then kept,
 * it is woken while hidden and paints parked so its catch-up can come
 * (row-48). A card the shell keeps awake is bounded by the horizon as any
 * parked page is, so once that catch-up has painted, its frame is taken and
 * it is hidden again rather than painting for as long as it is kept.
 *
 * Both clocks are shortened, the parked-paint horizon inside the dormant one,
 * as the product's are (30 s and five minutes).
 *
 * @covers tugapp/Sources/BodyLifecycle.swift
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App } from "./_harness";
import { stubDirectory, STUB_TRANSCRIPT_DIR_ENV } from "./streaming-stub-fixture";
import { bodyOf, pollFor, sessionPane, settleFor, spawnStub, waitForBody } from "./body-grounding/_bodies";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const A = "a983-a";
/** The parked-paint horizon, shortened. */
const PARK_PAINT_AFTER_MS = 200;
/** The dormant clock, shortened, past the horizon. */
const DORMANT_AFTER_MS = 600;
const ACTIVE_SPACE = "window.tugdeck.diag.getSpaces().activeSpaceId";

function deck(): Record<string, unknown> {
  return {
    cards: [{ id: A, componentId: "session", title: "A", closable: true }],
    panes: [sessionPane(A, 0)],
    activePaneId: `${A}-pane`,
    hasFocus: true,
  };
}

/** The host's log lines under `bodies: <what>` for card A. */
function lines(app: App, what: string): string[] {
  return app
    .tugappLog()
    .split("\n")
    .filter((line) => line.includes(`tugapp::bodies: ${what}`) && line.includes(`card=${A}`));
}

const hostSaysDormant = (app: App): boolean => (lines(app, "dormant").at(-1) ?? "").includes("dormant=yes");

const pageVisibility = (app: App): Promise<string> =>
  app.body(A).evalJS<string>("document.visibilityState", { timeoutMs: 2_000 }).catch(() => "unreachable");

describe.skipIf(!SHOULD_RUN)("at0983 — a kept card woken while parked rests again", () => {
  test(
    "parked past its horizon and asleep, then kept: it paints its catch-up, then is hidden behind a fresh frame",
    async () => {
      const stubDir = stubDirectory();
      const app = await launchTugApp({ testName: "at0983-kept-wake-rests-again", env: { [STUB_TRANSCRIPT_DIR_ENV]: stubDir } });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: A });
        await spawnStub(app, A, stubDir);
        await waitForBody(app, A);
        await app.bodyDelays({ dormantAfterMs: DORMANT_AFTER_MS, parkPaintAfterMs: PARK_PAINT_AFTER_MS });

        // Park it: past the horizon it stops painting, then it sleeps.
        const home = await app.evalJS<string>(ACTIVE_SPACE);
        await app.evalJS<null>(`(window.tugdeck.lab.createSpace(), null)`);
        await pollFor(() => app.evalJS<string>(ACTIVE_SPACE), (id) => id !== home, 5_000);
        await pollFor(() => bodyOf(app, A), (b) => b?.shown === false, 5_000);
        await pollFor(async () => lines(app, "park paint ended").length, (n) => n > 0, 5_000);
        await pollFor(async () => hostSaysDormant(app), (yes) => yes, 5_000);

        // Kept: woken while hidden, it paints parked until its catch-up has.
        const endedBefore = lines(app, "park paint ended").length;
        const paintsBefore = lines(app, "woken painted").length;
        await app.keptCards([A]);
        await pollFor(async () => lines(app, "woken painted").length, (n) => n > paintsBefore, 5_000);

        // Then it rests again: its frame taken, and its page hidden.
        const ended = await settleFor(
          async () => lines(app, "park paint ended").length > endedBefore,
          (x) => x,
          5_000,
        );
        const past = await settleFor(() => pageVisibility(app), (v) => v === "hidden", 5_000);
        note(`woken and caught up: ended again ${ended}, the page says ${past}, dormant ${hostSaysDormant(app)}`);
        expect(ended, "the woken page's painting is ended again once it has caught up").toBe(true);
        expect(past, "kept, it is hidden behind its frame rather than painting").toBe("hidden");
        expect(hostSaysDormant(app), "kept, it is not declared dormant").toBe(false);
        expect((await bodyOf(app, A))?.shown, "it is still parked").toBe(false);
      } finally {
        await app.keptCards(null).catch(() => null);
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
