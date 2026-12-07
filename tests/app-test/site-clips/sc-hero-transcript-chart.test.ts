/**
 * sc-hero-transcript-chart.test.ts — the transcript hero's fifth chapter:
 * charts in the transcript. A sentence streams in and the chart it speaks
 * of draws itself beneath it.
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
const CHAPTER = "chart";
const CARD = "sc-hero-chart";
const CHUNK_MS = 42;
const HOLD_MS = 2_600;

const PROMPT = "Chart today's tide.";
const CURRENT = "Chart the day's tide heights";
const LEAD = "Today has two highs and two lows, and the evening high is the taller one.\n\n";
const SPEC = {
  tugchart: 1,
  form: "area",
  title: "The evening high is the day's tallest, at 6.1 ft",
  unit: "height (ft)",
  format: "decimal",
  size: { w: 820, h: 215 },
  x: ["00", "02", "04", "06", "08", "10", "12", "14", "16", "18", "20", "22", "24"],
  series: [{ name: "tide", values: [2.9, 4.6, 5.8, 4.7, 2.4, 0.6, 1.3, 3.5, 5.4, 6.1, 4.2, 1.9, 0.9] }],
  annotations: [
    { kind: "mark", at: 9, label: "high 6.1 ft" },
    { kind: "mark", at: 5, label: "low 0.6 ft" },
  ],
};
const FENCE = ["```tugchart", JSON.stringify(SPEC), "```", ""].join("\n");

describe.skipIf(!RUNS)("site hero: the transcript, chart", () => {
  test(
    "records a sentence streaming in and its chart drawing beneath it",
    async () => {
      const card = await heroCard(CHAPTER, CARD);
      try {
        const s = scene().mark("loop-start", 0);
        s.at(300, () => card.open(PROMPT, CURRENT));
        s.at(1_000, () => card.usage("m1", 39_100));
        const done = stream(s, 1_100, card, { msgId: "m1", blockIndex: 0, seq: 1, kind: "text" }, LEAD, CHUNK_MS, FENCE);
        s.mark("loop-end", done + HOLD_MS);
        expectRecorded(await s.record(card.app, { outDir: heroOutDir(CHAPTER), crop: card.crop, settleMs: HERO_SETTLE_MS }));
      } finally {
        await card.app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
