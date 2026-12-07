/**
 * sc-hero-transcript-reports.test.ts — the transcript hero's third chapter:
 * a command reports while it runs. A test run fills its panel a file at a
 * time, and one file comes back red with its reason.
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
import { HERO_SETTLE_MS, heroCard, heroOutDir } from "./_hero";

const TEST_TIMEOUT_MS = 120_000;
const CHAPTER = "reports";
const CARD = "sc-hero-reports";
/** A file of the suite finishes every this long. */
const FILE_MS = 420;
const HOLD_MS = 2_200;

const PROMPT = "Run the tests.";
const CURRENT = "Run the harbor page's test suite";
const TEST_CMD = "bun test";

/** The suite's files in the order they run, with each one's tests; the one red carries its first failure. */
const FILES: ReadonlyArray<{ name: string; total: number; secs: number; fail?: { title: string; message: string } }> = [
  { name: "tests/station.test.ts", total: 6, secs: 0.31 },
  { name: "tests/fetch.test.ts", total: 9, secs: 0.84 },
  { name: "tests/cache.test.ts", total: 5, secs: 0.22 },
  { name: "tests/tides.test.ts", total: 12, secs: 0.47, fail: { title: "rounds heights to one decimal", message: "expected 5.8, received 5.75" } },
  { name: "tests/next-tide.test.ts", total: 7, secs: 0.29 },
  { name: "tests/format.test.ts", total: 8, secs: 0.18 },
  { name: "tests/page.test.ts", total: 11, secs: 1.12 },
  { name: "tests/a11y.test.ts", total: 4, secs: 0.65 },
];
const TEST_OUT = "57 pass\n1 fail\nRan 62 tests across 8 files. [4.08s]";

function report(done: number): Record<string, unknown> {
  const failures = FILES.slice(0, done).filter((f) => f.fail !== undefined).length;
  return {
    type: "report",
    tool_use_id: "tu-test",
    label: "bun test",
    text: done < FILES.length ? `${FILES[done]!.name} running` : `${FILES.length - failures} of ${FILES.length} files passed`,
    done,
    total: FILES.length,
    failures,
    unit: "file",
    units: FILES.map((f, i) => ({
      name: f.name,
      index: i,
      status: i < done ? (f.fail ? "fail" : "pass") : i === done ? "running" : "pending",
      total: f.total,
      ...(i < done ? { secs: f.secs, passed: f.fail ? f.total - 1 : f.total } : {}),
      ...(i < done && f.fail ? { title: f.fail.title, message: f.fail.message } : {}),
      ...(i === done ? { started_at_ms: Date.now() } : {}),
    })),
    ...(done === FILES.length ? { finished: true } : {}),
  };
}

describe.skipIf(!RUNS)("site hero: the transcript, reports", () => {
  test(
    "records a test run filling its panel, with one red and its reason",
    async () => {
      const card = await heroCard(CHAPTER, CARD);
      try {
        const s = scene().mark("loop-start", 0);
        s.at(300, () => card.open(PROMPT, CURRENT));
        s.at(1_000, () => card.usage("m1", 35_400));
        s.at(1_100, () => card.ingest({ type: "tool_use", msg_id: "m1", seq: 1, tool_name: "Bash", tool_use_id: "tu-test", input: { command: TEST_CMD, description: "Run the test suite" } }));
        for (let done = 0; done <= FILES.length; done++) {
          s.at(1_500 + done * FILE_MS, () => card.ingest(report(done)));
        }
        const ran = 1_500 + (FILES.length + 1) * FILE_MS;
        s.at(ran, () => card.ingest({ type: "tool_result", tool_use_id: "tu-test", output: TEST_OUT, is_error: true }));
        s.mark("loop-end", ran + HOLD_MS);
        expectRecorded(await s.record(card.app, { outDir: heroOutDir(CHAPTER), crop: card.crop, settleMs: HERO_SETTLE_MS }));
      } finally {
        await card.app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
