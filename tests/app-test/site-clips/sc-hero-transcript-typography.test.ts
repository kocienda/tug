/**
 * sc-hero-transcript-typography.test.ts — the transcript hero's first
 * chapter: an answer set as a document. A heading, a paragraph with bold
 * and code, a list, a table and a code block stream into a Session card.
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
const CHAPTER = "typography";
const CARD = "sc-hero-typography";
const CHUNK_MS = 34;
const HOLD_MS = 1_900;

const PROMPT = "How does the tide lookup work?";
const CURRENT = "Explain how the harbor page finds today's tides";
const ANSWER = `## How the tide lookup works

The page asks for **one day** of predictions and keeps them for an hour. Everything goes through \`tidesFor()\` in \`src/tides.ts\`.

1. Find the nearest station to the harbor.
2. Fetch that station's highs and lows for the day.
3. Round each height and mark the next one to come.

| Tide | Time  | Height |
| ---- | ----- | ------ |
| High | 04:12 | 5.8 ft |
| Low  | 10:47 | 0.6 ft |

\`\`\`ts
const tides = await tidesFor(station, today);
const next = tides.find((t) => t.at > now);
\`\`\`
`;

describe.skipIf(!RUNS)("site hero: the transcript, typography", () => {
  test(
    "records an answer with a heading, a list, a table and code streaming in",
    async () => {
      const card = await heroCard(CHAPTER, CARD);
      try {
        const s = scene().mark("loop-start", 0);
        s.at(300, () => card.open(PROMPT, CURRENT));
        s.at(1_100, () => card.usage("m1", 31_200));
        const done = stream(s, 1_150, card, { msgId: "m1", blockIndex: 0, seq: 1, kind: "text" }, ANSWER, CHUNK_MS);
        s.at(done + 150, () => card.ingest({ type: "turn_complete", msg_id: "m1", seq: 2, result: "success" }));
        s.mark("loop-end", done + HOLD_MS);
        expectRecorded(await s.record(card.app, { outDir: heroOutDir(CHAPTER), crop: card.crop, settleMs: HERO_SETTLE_MS }));
      } finally {
        await card.app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
