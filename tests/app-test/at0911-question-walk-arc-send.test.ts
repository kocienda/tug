/**
 * at0911-question-walk-arc-send.test.ts — the question dialog's keyboard
 * walk, hosted by an arc stopped to ask, to a sent answer.
 *
 * The same walk `at0911-question-walk-turn` runs on a turn's question
 * (`question-walk-fixture.ts`): the key view opens on the options, arrows
 * move within them, Space selects, Tab cycles the dialog's own stops, a
 * click leaves the keyboard in the dialog, Return commits and lands on
 * Submit, and Return sends — with the card's composer stood down
 * throughout, because the card's pending arc question holds it. Here the
 * answer it sends is the arc's: the record carries it and the arc resumes.
 *
 * @family at0911
 * @covers tugdeck/src/components/tugways/chrome/session-question-dialog.tsx
 * @covers tugdeck/src/components/tugways/cards/session-arc-receipt-block.tsx
 * @covers tugdeck/src/lib/arc-pending-question.ts
 * @covers tugdeck/src/lib/arc-stop-offer.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { note } from "./_harness";
import {
  DIALOG,
  NEW_ONE,
  askOnTheCard,
  dialogGone,
  dropAskScene,
  makeAskScene,
  pollRecord,
  withAskCard,
  type AskScene,
} from "./arc-ask-dialog-fixture";
import { CARD } from "./arc-stop-resume-fixture";
import { walkToSend } from "./question-walk-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const SID = "a7c0d1ea-0000-4000-8000-000000000913";
let scene: AskScene | null = null;

beforeAll(() => {
  if (SHOULD_RUN) scene = makeAskScene("at0911-send", SID);
});
afterAll(() => {
  if (SHOULD_RUN) dropAskScene(scene);
});

describe.skipIf(!SHOULD_RUN)("AT0911: the question walk, on an arc's question, to a sent answer", () => {
  test("keys and clicks answer an arc's question the way they answer a turn's", async () => {
    const s = scene!;
    await withAskCard(s, "at0911-question-walk-arc-send", async (app) => {
      await askOnTheCard(app, s);
      const sent = await walkToSend(app, { card: CARD, dialog: DIALOG });
      expect(sent, "the recommended choice is offered first").toBe(NEW_ONE);
      const after = await pollRecord(s, (r) => r.answer !== null && r.stopped === null);
      note("at0911 record after the walk", JSON.stringify(after));
      expect(after.answer, "SENT: the record carries the answer Return sent").toBe(NEW_ONE);
      expect(after.stopped, "SENT: the arc resumed").toBeNull();
      await dialogGone(app);
    });
  }, 120_000);
});
