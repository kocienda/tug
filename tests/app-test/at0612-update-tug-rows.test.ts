/**
 * AT0612: the update wizard's rows — four, always, and the dot says where the
 * flow is; and the check row says which Tug you are running.
 *
 * ## What this pins
 *
 * Claim 5 of `at0612-update-tug-pill.test.ts`'s seven: **four rows, always,
 * and the dot says where the flow is** [B02]. Unpacking is the download row's
 * detail phase rather than a row of its own, and a failure lands on the row
 * that was waiting rather than on a row the snapshot never named. And the
 * check row's detail line, the one fact the panel could not otherwise give:
 * which version is on disk.
 *
 * Every stage is raised by the reveal door, so nothing here touches the pill.
 * This was the middle of `at0612-update-tug-pill.test.ts` until that file
 * outgrew the 20 s budget on 2026-12-09, when the zoomed open and close
 * between the pill and the wizard took a settle and a fade they had not.
 * `update-tug-fixture.ts` holds what the files share.
 *
 * @covers tugdeck/src/components/chrome/update-tug.tsx
 * @covers tugdeck/src/components/chrome/update-tug-rows.tsx
 * @covers tugdeck/src/components/tugways/tug-step-row.tsx
 * @covers tugdeck/src/components/tugways/tug-wizard.tsx
 * @covers tugdeck/src/components/tugways/tug-wizard.css
 * @covers tugdeck/src/components/tugways/tug-step-row.css
 * @covers tugdeck/src/lib/update-store.ts
 */

import { describe, expect, test } from "bun:test";

import { note } from "./_harness";
import {
  SHOULD_RUN,
  STEP_ROWS,
  TEST_TIMEOUT_MS,
  WIZARD,
  checkDetail,
  elementCount,
  goIdle,
  nextReveal,
  push,
  snapshot,
  stepKeys,
  stepLabels,
  stepStatuses,
  waitForWizard,
  withUpdateDeck,
} from "./update-tug-fixture";

describe.skipIf(!SHOULD_RUN)("AT0612: the update wizard's rows", () => {
  test(
    "four rows in every stage, the dot on the flow's step, and the check row naming the installed Tug",
    () =>
      withUpdateDeck("at0612-update-tug-rows", async (app) => {
        // ---- Four rows, always, and the dot says where the flow is [B02]
        //
        // Unpacking is the download row's detail phase rather than a fourth
        // row: the user named four steps, and "Verifying the signature…" is a
        // sentence about the download rather than a step anybody can act on.
        //
        // The third column is the deck's row, and on this deck it has one
        // answer: nothing is mid-turn, so it is pending until the download
        // lands and done from there. Its other branch is a unit test.
        const stepCases: Array<[string, string[]]> = [
          ["idle", ["active", "pending", "pending", "pending"]],
          ["checking", ["busy", "pending", "pending", "pending"]],
          ["available", ["done", "active", "pending", "pending"]],
          ["downloading", ["done", "busy", "pending", "pending"]],
          ["extracting", ["done", "busy", "pending", "pending"]],
          ["readyToInstall", ["done", "done", "done", "active"]],
          ["installing", ["done", "done", "done", "busy"]],
          ["upToDate", ["done", "pending", "pending", "pending"]],
          // A failure lands on the row that was waiting. Reached from idle,
          // that row is Check — the snapshot never says which step failed, so
          // a red dot anywhere else would assert something nobody reported.
          ["error", ["error", "pending", "pending", "pending"]],
        ];
        for (const [stage, statuses] of stepCases) {
          await goIdle(app);
          await push(
            app,
            snapshot(stage, {
              message: "the feed did not answer",
              revealCount: nextReveal(),
            }),
          );
          await waitForWizard(app, stage);
          expect(await elementCount(app, STEP_ROWS)).toBe(4);
          expect(
            await elementCount(app, `${WIZARD}.tug-wizard .tug-wizard-steps > [data-slot="tug-step-row"]`),
            "every row stands in the wizard's one list, and none behind a fold",
          ).toBe(4);
          expect(await stepKeys(app)).toEqual([
            "check",
            "download",
            "stop-work",
            "relaunch",
          ]);
          // The labels are the same four in every stage and carry no version:
          // the panel's title says which update this is, and a label that grew
          // and shrank with the version number was the one row that reflowed.
          expect(await stepLabels(app)).toEqual([
            "Check for an update",
            "Download the update",
            "Stop work in flight",
            "Install and relaunch",
          ]);
          const read = await stepStatuses(app);
          note(`at0612 steps ${stage}`, JSON.stringify(read));
          expect(read).toEqual(statuses);
        }
        // No bar survived the rewrite, in any stage. Addressed by variant
        // rather than by `role="progressbar"`: every step row's dot is a
        // `TugProgressIndicator` and carries that role too, so the role alone
        // would be counting the very rows the bar was replaced by.
        expect(await elementCount(app, `[data-variant="bar"]`)).toBe(0);
        expect(
          await elementCount(app, `${WIZARD} [data-variant="pulsing-dot"]`),
        ).toBe(4);

        // ---- The check row says which Tug you are running ---------------
        //
        // The one fact the panel could not otherwise give them: the title says
        // which flow they are in, never which version is on disk. Same sentence
        // shape at every stage that has something to say — what you have, then
        // what that means for you.
        const detailCases: Array<[string, string]> = [
          ["idle", "You have Tug v0.8.10. Look for a newer version."],
          ["available", "You have Tug v0.8.10. Tug v0.9.0 is available."],
          ["upToDate", "You have the latest version, Tug v0.8.10."],
        ];
        for (const [stage, detail] of detailCases) {
          await goIdle(app);
          await push(app, snapshot(stage, { revealCount: nextReveal() }));
          await waitForWizard(app, stage);
          const read = await checkDetail(app);
          note(`at0612 check detail ${stage}`, read);
          expect(read).toBe(detail);
        }

        await goIdle(app);
      }),
    TEST_TIMEOUT_MS,
  );
});
