/**
 * at1064-thought-one-type-shut-and-open.test.ts — a thought is one type
 * whichever way its block stands.
 *
 * The shut block shows the first line of the thought beside its label, and the
 * open one shows the whole of it. They are the same words, so they are drawn in
 * the same face, size, weight and slant, and only the shut line is muted. The
 * label beside them is the same size, upright and semibold, and it and the shut
 * line stand on one baseline.
 *
 * What it reads is the type the page computed, on a block the transcript drew
 * from a replayed turn and a real press on its header.
 *
 * @covers tugdeck/src/components/tugways/chrome/session-thinking-block.tsx
 * @covers tugdeck/src/components/tugways/chrome/session-thinking-block.css
 * @covers tugdeck/styles/tug-type.css
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { SESSION_CARD_SIZE_SHORT, sessionCardShape } from "./_harness/shapes";
import {
  CODE_OUTPUT_FEED,
  REPO_ROOT,
  SHOULD_RUN,
  SID,
  TEST_TIMEOUT_MS,
  asstText,
  replayComplete,
  replayStarted,
  turnDone,
  userMsg,
} from "./annotation-atom-fixture";
import { rowBaselinesJS, type RowBaselines } from "./baseline-probes";

const BLOCK = `[data-card-id="A"] [data-slot="session-thinking-block"]`;
const TOGGLE = `${BLOCK} .session-thinking-block-toggle`;
const LABEL = `${BLOCK} .session-thinking-block-label`;
const PREVIEW = `${BLOCK} .session-thinking-block-preview`;
const PROSE = `${BLOCK} .session-thinking-block-content p`;

const THOUGHT = "The tide table is read before the boats go out.\n\nSo the harbor is asked first.";

interface Type {
  family: string;
  size: string;
  weight: string;
  style: string;
  leading: number;
  color: string;
}

describe.skipIf(!SHOULD_RUN)("at1064 — a thought's type, shut and open", () => {
  test(
    "the shut line and the open words are one type, beside a label of their size",
    async () => {
      const app = await launchTugApp({ testName: "at1064-thought-type" });
      const card = app.body("A");
      const ingest = (decoded: unknown) =>
        app.driveSession("A", { op: "ingestFrame", feedId: CODE_OUTPUT_FEED, decoded });
      const typeOf = (selector: string): Promise<Type> =>
        card.evalJS<Type>(`(() => {
          const s = getComputedStyle(document.querySelector(${JSON.stringify(selector)}));
          return {
            family: s.fontFamily,
            size: s.fontSize,
            weight: s.fontWeight,
            style: s.fontStyle,
            leading: parseFloat(s.lineHeight) / parseFloat(s.fontSize),
            color: s.color,
          };
        })()`);
      const stands = (collapsed: boolean) =>
        card.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(BLOCK)})?.dataset.collapsed === "${collapsed}"`,
          { timeoutMs: 5_000 },
        );
      try {
        await app.seedDeckState({ state: sessionCardShape(SESSION_CARD_SIZE_SHORT), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 10_000 },
        );
        await app.bindSession("A", { tugSessionId: SID, projectDir: REPO_ROOT, sessionMode: "resume" });
        await ingest(replayStarted());
        await ingest(userMsg("when do the boats go"));
        const block = { tug_session_id: SID, msg_id: "m1" };
        await ingest({ ...block, type: "content_block_start", block_index: 0, kind: "thinking" });
        await ingest({
          ...block,
          type: "thinking_text",
          block_index: 0,
          seq: 1,
          rev: 0,
          text: THOUGHT,
          is_partial: false,
          status: "complete",
        });
        await ingest({ ...block, type: "content_block_start", block_index: 1, kind: "text" });
        await ingest({ ...asstText("m1", "At high water.", 2), block_index: 1 });
        await ingest(turnDone("m1"));
        await ingest(replayComplete());
        await card.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(PROSE)}) !== null`, {
          timeoutMs: 10_000,
        });

        // ---- Open.
        const wasShut = await card.evalJS<boolean>(
          `document.querySelector(${JSON.stringify(BLOCK)}).dataset.collapsed === "true"`,
        );
        if (wasShut) await card.click(TOGGLE);
        await stands(false);
        const open = await typeOf(PROSE);

        // ---- Shut, by a press on the header.
        await card.click(TOGGLE);
        await stands(true);
        const label = await typeOf(LABEL);
        const shut = await typeOf(PREVIEW);
        const row = JSON.parse(await card.evalJS<string>(rowBaselinesJS(TOGGLE))) as RowBaselines;
        note("at1064 type", JSON.stringify({ open, shut, label }));
        note("at1064 baselines", JSON.stringify(row));

        const face = ({ family, size, weight, style }: Type) => ({ family, size, weight, style });
        expect(face(shut), "the shut line is the thought").toEqual(face(open));
        expect([open.size, open.weight, open.style], "a thought is regular italic at 14px").toEqual([
          "14px",
          "400",
          "italic",
        ]);
        expect(open.leading, "a thought is set closer than an answer").toBeCloseTo(1.45, 2);
        expect(shut.color, "beside the label, it is muted").not.toBe(open.color);
        expect(
          [label.family, label.size, label.weight, label.style, label.color],
          "the label is a name of the same size and ink",
        ).toEqual([open.family, open.size, "600", "normal", open.color]);
        expect(row.runs?.length ?? 0, "the label and the shut line").toBe(2);
        expect(row.spread, "they stand on one baseline").toBeLessThanOrEqual(0.5);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
