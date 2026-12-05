/**
 * row-48-aged-spare.test.ts — a spare whose page has sat hidden past the
 * dormant delay is not handed a card: the card is made cold and reaches
 * ready, and a fresh spare is made behind it.
 *
 * On the user's machine a spare left standing while the app idled lost its
 * socket to tugcast's heartbeat, did not reconnect while hidden, and a card
 * handed to it waited out its whole ready deadline before failing and being
 * made cold. Here the dormant delay is shortened and the spare is left to age
 * past it. A new card then passes it over (a `spare aged out` line), is made
 * on a page of its own, starts cold, and is ready, painted and shown well
 * inside its deadline; a spare stands again afterwards.
 *
 * @covers tugapp/Sources/BodyViewController.swift
 * @covers tugapp/Sources/BodyState.swift
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "../_harness";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "../_harness/tugbank-helpers";
import { bodyOf, pollFor, sessionPane, settleFor } from "./_bodies";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const A = "r48s-a";
/** The dormant delay, shortened: the age past which a spare is passed over. */
const DORMANT_AFTER_MS = 1_000;
/** How far past the delay the spare is left to age before a card is opened. */
const AGE_PAST_MS = 600;
/** The host's ready deadline for a body (`readyDeadlineMs`). */
const READY_DEADLINE_MS = 10_000;

function deck(): Record<string, unknown> {
  return {
    cards: [{ id: A, componentId: "session", title: "A", closable: true }],
    panes: [sessionPane(A, 0)],
    activePaneId: `${A}-pane`,
    imposition: { kind: "one-up", layout: "fit", sidebars: {} },
    hasFocus: true,
  };
}

describe.skipIf(!SHOULD_RUN)("body-grounding row 48: an aged spare", () => {
  test(
    "a card opened after the spare aged past the dormant delay is made cold and is ready",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath);
      const app = await launchTugApp({
        testName: "body-grounding-row-48-aged-spare",
        env: { TUGBANK_PATH: tugbankPath },
      });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: A });
        await pollFor(() => bodyOf(app, A), (b) => b?.state === "ready" && b.visible, 30_000);
        await app.bodyDelays({ dormantAfterMs: DORMANT_AFTER_MS });

        // ---- The spare stands, and ages past the delay ----
        const standing = await settleFor(
          () => app.bodies(),
          (all) => all.some((b) => b.cardId === null && b.state === "connected"),
          10_000,
        );
        const sparePage = standing.find((b) => b.cardId === null && b.state === "connected")?.page;
        expect(sparePage, "a warm spare stands").toBeDefined();
        await Bun.sleep(DORMANT_AFTER_MS + AGE_PAST_MS);
        const agedOutBefore = app.tugappLog().split("\n").filter((l) => l.includes("tugapp::bodies: spare aged out")).length;

        // ---- A new card passes it over, and is made cold ----
        const t0 = performance.now();
        await app.evalJS<null>(`(window.tugdeck.lab.dispatch("show-card", { component: "session" }), null)`);
        const shown = await settleFor(
          async () => (await app.bodies()).find((b) => b.cardId !== null && b.cardId !== A) ?? null,
          (b) => b?.state === "ready" && b.painted && b.visible,
          READY_DEADLINE_MS,
        );
        const tookMs = Math.round(performance.now() - t0);
        const agedOut = app.tugappLog().split("\n").filter((l) => l.includes("tugapp::bodies: spare aged out"));
        note(`row-48 aged-spare: new card ${shown?.cardId ?? "?"} page ${shown?.page ?? "?"} (spare was ${sparePage}), start ${shown?.start ?? "?"}, shown in ${tookMs} ms; ${agedOut.at(-1) ?? "no aged-out line"}`);
        expect(agedOut.length, "the aged spare was passed over").toBeGreaterThan(agedOutBefore);
        expect(shown, "the new card is ready, painted and shown").toMatchObject({ state: "ready", painted: true, visible: true });
        expect(shown?.start, "it was made for its card").toBe("cold");
        expect(shown?.page, "on a page of its own, not the aged spare's").not.toBe(sparePage);

        // ---- A fresh spare stands behind it ----
        const after = await pollFor(
          () => app.bodies(),
          (all) => all.some((b) => b.cardId === null && b.state === "connected" && b.page !== sparePage),
          10_000,
        );
        expect(after.some((b) => b.cardId === null && b.page === sparePage), "the aged spare is gone").toBe(false);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
