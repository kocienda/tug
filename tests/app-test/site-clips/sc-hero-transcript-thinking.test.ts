/**
 * sc-hero-transcript-thinking.test.ts — the transcript hero's fourth
 * chapter: thinking you can see. The model's reasoning streams into its own
 * open block, and the answer follows it.
 *
 * A site tool, not a test of the app: it stages a scene and records it, and
 * its one assertion is that frames were written. Run by path, once per mode
 * (`_site-clips.ts` has the invocation; `_hero.ts` says what the chapters
 * share); skips unless the runner and both site variables are set.
 *
 * @visible
 */

import { describe, test } from "bun:test";

import { RUNS, expectRecorded, scene } from "./_site-clips";
import { HERO_SETTLE_MS, heroCard, heroOutDir, stream } from "./_hero";

const TEST_TIMEOUT_MS = 120_000;
const CHAPTER = "thinking";
const CARD = "sc-hero-thinking";
const THINK_MS = 46;
const SAY_MS = 40;
const HOLD_MS = 1_900;

const PROMPT = "Why does the test expect 5.8 when we get 5.75?";
const CURRENT = "Work out why the rounding test fails";
const THINKING = `The test wants one decimal place, and 5.75 has two, so the rounding never ran on this row.

The edit rounds inside \`parse()\`, but the cache returns rows it stored before the edit. So the first call is right and every call after it within the hour is not.

Rounding belongs where the rows are read out, after the cache, so stored rows and fresh ones come back the same.`;
const ANSWER = "The cache is handing back rows saved **before** the rounding. I'll move the rounding to `tidesFor()`, after the cache, so every row is rounded on the way out.";

describe.skipIf(!RUNS)("site hero: the transcript, thinking", () => {
  test(
    "records the model's thinking streaming into its block, then the answer",
    async () => {
      const card = await heroCard(CHAPTER, CARD);
      try {
        const s = scene().mark("loop-start", 0);
        s.at(300, () => card.open(PROMPT, CURRENT));
        s.at(1_000, () => card.usage("m1", 37_800));
        const thought = stream(s, 1_100, card, { msgId: "m1", blockIndex: 0, seq: 1, kind: "thinking" }, THINKING, THINK_MS);
        const said = stream(s, thought + 500, card, { msgId: "m1", blockIndex: 1, seq: 2, kind: "text" }, ANSWER, SAY_MS);
        s.mark("loop-end", said + HOLD_MS);
        expectRecorded(await s.record(card.app, { outDir: heroOutDir(CHAPTER), crop: card.crop, settleMs: HERO_SETTLE_MS }));
      } finally {
        await card.app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
