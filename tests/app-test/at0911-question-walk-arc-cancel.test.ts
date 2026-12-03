/**
 * at0911-question-walk-arc-cancel.test.ts — Escape cancels an arc's question
 * dialog the way it cancels a turn's, and a cancel here is Keep Stopped.
 *
 * The walk's cancel half (`question-walk-fixture.ts`): the key view opens on
 * the options with the composer stood down, and Escape cancels. On a turn's
 * question that interrupts the turn (`at0911-question-walk-turn`); on an
 * arc's it leaves the arc stopped, unanswered, with the record saying so.
 * Escape takes no confirmation, as on a turn's question: only the Cancel
 * button asks first.
 *
 * @family at0911
 * @covers tugdeck/src/components/tugways/chrome/session-question-dialog.tsx
 * @covers tugdeck/src/components/tugways/cards/session-arc-receipt-block.tsx
 * @covers tugdeck/src/lib/arc-pending-question.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { note } from "./_harness";
import {
  DIALOG,
  askOnTheCard,
  dropAskScene,
  makeAskScene,
  pollRecord,
  withAskCard,
  type AskScene,
} from "./arc-ask-dialog-fixture";
import { CARD } from "./arc-stop-resume-fixture";
import { walkToCancel } from "./question-walk-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const SID = "a7c0d1ea-0000-4000-8000-000000000914";
/** `LEFT_STOPPED_NOTE` in `tugarc-core`. */
const LEFT_STOPPED = "the user left the arc stopped";
let scene: AskScene | null = null;

beforeAll(() => {
  if (SHOULD_RUN) scene = makeAskScene("at0911-cancel", SID);
});
afterAll(() => {
  if (SHOULD_RUN) dropAskScene(scene);
});

describe.skipIf(!SHOULD_RUN)("AT0911: the question walk, on an arc's question, to a cancel", () => {
  test("Escape is Keep Stopped: the arc stays stopped and unanswered", async () => {
    const s = scene!;
    await withAskCard(s, "at0911-question-walk-arc-cancel", async (app) => {
      await askOnTheCard(app, s);
      await walkToCancel(app, { card: CARD, dialog: DIALOG });
      const after = await pollRecord(s, (r) => r.lastNote === LEFT_STOPPED);
      note("at0911 record after Escape", JSON.stringify(after));
      expect(after.lastNote, "ESCAPE: the record says the user left it stopped").toBe(LEFT_STOPPED);
      expect(after.stopped?.[1], "ESCAPE: the arc stays stopped on its question").toBe("needs a decision");
      expect(after.answer, "ESCAPE: nothing was answered").toBeNull();
    });
  }, 120_000);
});
