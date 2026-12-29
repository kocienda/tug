/**
 * row-48-kept-wake.test.ts — a sleeping card wakes when the shell keeps it,
 * and rests on the hidden clock, counted from the letting go, when it stops.
 *
 * The harness keeps the card (`app.keptCards`) in place of a real turn
 * starting, with the dormant clock shortened. Parked until the host declares
 * it dormant, then kept: the host withdraws the declaration, the page catches
 * up while hidden and says its content painted, and the cut back shows its
 * own live page rather than the frame it slept on. Parked again while kept
 * and then let go: the host owes it a fresh last frame (a `park cover` line)
 * and it sleeps a dormant delay after the letting go, not at once, although
 * it has been hidden longer than the delay.
 *
 * @covers tugapp/Sources/BodyLifecycle.swift
 * @covers tugdeck/src/body/body-dormancy.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App } from "../_harness";
import { stubDirectory, STUB_TRANSCRIPT_DIR_ENV } from "../streaming-stub-fixture";
import { bodyOf, pollFor, sessionPane, settleFor, spawnStub, waitForBody } from "./_bodies";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const A = "r48w-a";
/** The dormant clock, shortened. */
const DORMANT_AFTER_MS = 400;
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

const pageSaysDormant = (app: App): Promise<boolean> =>
  app.body(A).evalJS<boolean>("window.__tug.bodyDormancy().dormant");

/** Park A in a new workspace and wait until it is hidden; returns the workspace it left. */
async function park(app: App): Promise<string> {
  const home = await app.evalJS<string>(ACTIVE_SPACE);
  await app.evalJS<null>(`(window.tugdeck.lab.createSpace(), null)`);
  await pollFor(() => app.evalJS<string>(ACTIVE_SPACE), (id) => id !== home, 5_000);
  await pollFor(() => bodyOf(app, A), (b) => b?.shown === false, 5_000);
  return home;
}

async function goBack(app: App, home: string): Promise<void> {
  // card-dom: shell — the workspaces are the deck's.
  await app.evalJS<null>(`(window.tugdeck.lab.dispatch("activate-space", { spaceId: ${JSON.stringify(home)} }), null)`);
  await pollFor(() => app.evalJS<string>(ACTIVE_SPACE), (id) => id === home, 5_000);
}

describe.skipIf(!SHOULD_RUN)("body-grounding row 48: a kept card wakes and rests", () => {
  test(
    "kept while asleep it wakes hidden and cuts back live; let go it takes a frame and sleeps a delay later",
    async () => {
      const stubDir = stubDirectory();
      const app = await launchTugApp({ testName: "body-grounding-row-48-kept-wake", env: { [STUB_TRANSCRIPT_DIR_ENV]: stubDir } });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: A });
        await spawnStub(app, A, stubDir);
        await waitForBody(app, A);
        await app.bodyDelays({ dormantAfterMs: DORMANT_AFTER_MS });

        // ---- Parked until dormant, then kept: it wakes while hidden ----
        const home = await park(app);
        await pollFor(async () => hostSaysDormant(app), (yes) => yes, 5_000);
        const paintsBefore = lines(app, "woken painted").length;
        await app.keptCards([A]);
        const woke = await settleFor(
          async () => ({ host: hostSaysDormant(app), page: await pageSaysDormant(app) }),
          (r) => !r.host && !r.page,
          2_000,
        );
        note(`row-48 kept-wake woken: ${JSON.stringify(woke)}`);
        expect(woke, "kept, the parked card is awake on both clocks within 2 s").toEqual({ host: false, page: false });
        // Its catch-up's content paint, said while it is still parked.
        await pollFor(async () => lines(app, "woken painted").length, (n) => n > paintsBefore, 5_000);
        expect((await bodyOf(app, A))?.shown, "it painted while still parked").toBe(false);

        // ---- Back: its own live page at the cut, not the frame it slept on ----
        await goBack(app, home);
        const cut = await pollFor(
          async () => (await app.stages()).cuts.filter((c) => c.to === home).at(-1) ?? null,
          (c) => c !== null && c.pictures[A] !== undefined,
          5_000,
        );
        note(`row-48 kept-wake the cut back: ${JSON.stringify(cut?.pictures ?? null)}`);
        expect(cut?.pictures[A], "the woken card's picture at the cut back").toBe("live");

        // ---- Parked again while kept, then let go: a fresh frame, and sleep a delay on ----
        await park(app);
        await new Promise((r) => setTimeout(r, DORMANT_AFTER_MS * 3));
        expect(hostSaysDormant(app), "kept, it stays awake past the delay").toBe(false);
        const coversBefore = lines(app, "park cover").length;
        const letGo = Date.now();
        await app.keptCards(null);
        expect(hostSaysDormant(app), "let go, it does not sleep at once").toBe(false);
        await pollFor(async () => hostSaysDormant(app), (yes) => yes, 5_000);
        const sleptAfterMs = Date.now() - letGo;
        note(`row-48 kept-wake let go: dormant ${sleptAfterMs} ms after the letting go`);
        expect(lines(app, "park cover").length, "a fresh last frame is taken at the letting go").toBeGreaterThan(coversBefore);
        expect(sleptAfterMs, "it sleeps on the delay counted from the letting go").toBeGreaterThanOrEqual(DORMANT_AFTER_MS - 100);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
