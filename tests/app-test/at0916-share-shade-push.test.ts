/**
 * at0916-share-shade-push.test.ts — the Share Turns shade pushes the
 * transcript up by its own height, as the arc shade does (at0859), so no turn
 * sits under it.
 *
 * What is read:
 *
 *   1. Before share mode the transcript pane's bottom is the slot's bottom.
 *   2. With the shade up, the pane's bottom meets the shade's top edge, and
 *      the newest turn's prompt row ends at or above it.
 *   3. Done lowers the shade and the pane takes the slot's height back.
 *
 * @covers tugdeck/src/components/tugways/cards/session-card.css
 * @covers tugdeck/src/components/tugways/cards/session-arc-shade.css
 */

import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";

import { launchTugApp, note } from "./_harness";
import { CARD, DONE, SHADE, USER_ROWS, openSeededCard } from "./share-probes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0916-session";
const SLOT = `${CARD} .session-view-slot`;
const PANE = `${CARD} .session-view-pane[data-view="transcript"]`;
const SHEET = `${CARD} .session-view-pane[data-view="share"] .tug-sheet-shade`;

interface Reading {
  slotBottom: number;
  paneBottom: number;
  shadeTop: number | null;
  lastRowBottom: number;
}

const readJs = `(() => {
  const round = (n) => Math.round(n * 100) / 100;
  const slot = document.querySelector(${JSON.stringify(SLOT)});
  const pane = document.querySelector(${JSON.stringify(PANE)});
  const sheet = document.querySelector(${JSON.stringify(SHEET)});
  const rows = document.querySelectorAll(${JSON.stringify(USER_ROWS)});
  const last = rows[rows.length - 1];
  return {
    slotBottom: round(slot.getBoundingClientRect().bottom),
    paneBottom: round(pane.getBoundingClientRect().bottom),
    shadeTop: sheet === null ? null : round(sheet.getBoundingClientRect().top),
    lastRowBottom: last === undefined ? 0 : round(last.getBoundingClientRect().bottom),
  };
})()`;

const paneMeetsShadeJs = `(() => {
  const pane = document.querySelector(${JSON.stringify(PANE)});
  const sheet = document.querySelector(${JSON.stringify(SHEET)});
  return sheet !== null
    && sheet.hasAttribute("data-tug-sheet-presented")
    && Math.abs(pane.getBoundingClientRect().bottom - sheet.getBoundingClientRect().top) <= 1;
})()`;

const paneFillsSlotJs = `(() => {
  const slot = document.querySelector(${JSON.stringify(SLOT)});
  const pane = document.querySelector(${JSON.stringify(PANE)});
  return Math.abs(pane.getBoundingClientRect().bottom - slot.getBoundingClientRect().bottom) <= 1;
})()`;

describe.skipIf(!SHOULD_RUN)("AT0916: the share shade pushes the transcript", () => {
  test(
    "the pane ends on the shade's top edge while it stands, and takes the slot back when it goes",
    async () => {
      const app = await launchTugApp({ testName: "at0916-share-shade-push" });
      let projectDir = "";
      try {
        projectDir = await openSeededCard(app, SID);
        const card = app.body("A");

        // ── Before: the pane fills the slot ─────────────────────────────
        await card.waitForCondition<boolean>(paneFillsSlotJs, { timeoutMs: 6_000 });

        // ── Up: the pane ends where the shade begins ────────────────────
        const share = await app.performMenuItem("file.shareTurns");
        expect(share.found && share.performed, "File ▸ Share Turns… performs").toBe(true);
        await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(SHADE)})`, {
          timeoutMs: 6_000,
        });
        await card.waitForCondition<boolean>(paneMeetsShadeJs, { timeoutMs: 6_000 });
        const up = await card.evalJS<Reading>(readJs);
        note("at0916 up", JSON.stringify(up));
        expect(up.shadeTop, "the shade stands").not.toBeNull();
        expect(up.paneBottom, "the pane gave up the shade's height").toBeLessThan(up.slotBottom - 40);
        expect(up.lastRowBottom, "the newest prompt sits above the shade, not under it")
          .toBeLessThanOrEqual((up.shadeTop ?? 0) + 1);

        // ── Down: Done gives the slot back ──────────────────────────────
        await card.nativeClickAtElement(DONE);
        await card.waitForCondition<boolean>(`!document.querySelector(${JSON.stringify(SHADE)})`, {
          timeoutMs: 6_000,
        });
        await card.waitForCondition<boolean>(paneFillsSlotJs, { timeoutMs: 6_000 });
      } finally {
        await app.close();
        if (projectDir !== "") rmSync(projectDir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
