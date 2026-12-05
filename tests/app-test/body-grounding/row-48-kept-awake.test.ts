/**
 * row-48-kept-awake.test.ts — a hidden card the shell keeps awake never goes
 * dormant; one it does not keep does.
 *
 * A card is kept while its session is not Idle. Here the harness keeps one of
 * two Session cards (`app.keptCards`) in place of a real turn, shortens both
 * dormant clocks, and parks their workspace. Two seconds on, the unkept card
 * has been declared dormant by the host and reads dormant in its page; the
 * kept card has neither — the host armed no clock for it and the page, told
 * `kept`, ran none of its own. Switched back, the kept card's picture at the
 * cut is its live page, not a last frame.
 *
 * @covers tugapp/Sources/BodyLifecycle.swift
 * @covers tugdeck/src/lib/body-kept.ts
 * @covers tugdeck/src/lib/body-visibility-store.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App } from "../_harness";
import { stubDirectory, STUB_TRANSCRIPT_DIR_ENV } from "../streaming-stub-fixture";
import { bodyOf, pollFor, sessionPane, spawnStub, waitForBody } from "./_bodies";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const A = "r48k-a";
const B = "r48k-b";
/** Both dormant clocks, shortened. */
const DORMANT_AFTER_MS = 400;
/** How long the workspace stays parked before the reading. */
const PARKED_MS = 2_000;
const ACTIVE_SPACE = "window.tugdeck.diag.getSpaces().activeSpaceId";

function deck(): Record<string, unknown> {
  return {
    cards: [
      { id: A, componentId: "session", title: "A", closable: true },
      { id: B, componentId: "session", title: "B", closable: true },
    ],
    panes: [sessionPane(A, 0), sessionPane(B, 1)],
    activePaneId: `${A}-pane`,
    imposition: { kind: "two-up", layout: "fit", sidebars: {} },
    hasFocus: true,
  };
}

/** The host's `bodies dormant` lines for `cardId`, from its own log. */
function declarations(log: string, cardId: string): string[] {
  return log.split("\n").filter((line) => line.includes("tugapp::bodies: dormant") && line.includes(`card=${cardId}`));
}

const hostSaysDormant = (app: App, cardId: string): boolean =>
  (declarations(app.tugappLog(), cardId).at(-1) ?? "").includes("dormant=yes");

const pageSaysDormant = (app: App, cardId: string): Promise<boolean> =>
  app.body(cardId).evalJS<boolean>("window.__tug.bodyDormancy().dormant");

describe.skipIf(!SHOULD_RUN)("body-grounding row 48: a kept card stays awake", () => {
  test(
    "a parked kept card is never declared dormant and cuts back live; an unkept one sleeps",
    async () => {
      const stubDir = stubDirectory();
      const app = await launchTugApp({ testName: "body-grounding-row-48-kept-awake", env: { [STUB_TRANSCRIPT_DIR_ENV]: stubDir } });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: A });
        await spawnStub(app, A, stubDir);
        await spawnStub(app, B, stubDir);
        await waitForBody(app, A);
        await waitForBody(app, B);
        await app.bodyDelays({ dormantAfterMs: DORMANT_AFTER_MS });
        await app.keptCards([A]);

        // ---- Parked past both clocks ----
        const home = await app.evalJS<string>(ACTIVE_SPACE);
        await app.evalJS<null>(`(window.tugdeck.lab.createSpace(), null)`);
        await pollFor(() => app.evalJS<string>(ACTIVE_SPACE), (id) => id !== home, 5_000);
        await pollFor(() => bodyOf(app, A), (b) => b?.shown === false, 5_000);
        await new Promise((r) => setTimeout(r, PARKED_MS));

        const reading = {
          aHost: hostSaysDormant(app, A),
          aPage: await pageSaysDormant(app, A),
          bHost: hostSaysDormant(app, B),
          bPage: await pageSaysDormant(app, B),
        };
        note(`row-48 kept-awake after ${PARKED_MS} ms parked: ${JSON.stringify(reading)}`);
        expect({ host: reading.aHost, page: reading.aPage }, "the kept card is awake on both clocks").toEqual({ host: false, page: false });
        expect({ host: reading.bHost, page: reading.bPage }, "the unkept card sleeps on both").toEqual({ host: true, page: true });

        // ---- Back: the kept card is its own live page at the cut ----
        await app.evalJS<null>(`(window.tugdeck.lab.dispatch("activate-space", { spaceId: ${JSON.stringify(home)} }), null)`);
        await pollFor(() => app.evalJS<string>(ACTIVE_SPACE), (id) => id === home, 5_000);
        const cut = await pollFor(
          async () => (await app.stages()).cuts.filter((c) => c.to === home).at(-1) ?? null,
          (c) => c !== null && c.pictures[A] !== undefined,
          5_000,
        );
        note(`row-48 kept-awake the cut back: ${JSON.stringify(cut?.pictures ?? null)}`);
        expect(cut?.pictures[A], "the kept card's picture at the cut back").toBe("live");
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
