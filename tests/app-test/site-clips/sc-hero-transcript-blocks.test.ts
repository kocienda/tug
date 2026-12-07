/**
 * sc-hero-transcript-blocks.test.ts — the transcript hero's second chapter:
 * every action is a block. An edit lands and is opened to its diff, then a build and a
 * `git diff --stat` each open, run and settle beneath it.
 *
 * A site tool, not a test of the app: it stages a scene and records it, and
 * its one assertion is that frames were written. Run by path, once per mode
 * (`_site-clips.ts` has the invocation; `_hero.ts` says what the chapters
 * share); skips unless the runner and both site variables are set.
 *
 * @visible
 */

import { describe, test } from "bun:test";
import { join } from "node:path";

import { RUNS, expectRecorded, scene } from "./_site-clips";
import { press } from "./_components";
import { HERO_SETTLE_MS, heroCard, heroOutDir } from "./_hero";

const TEST_TIMEOUT_MS = 120_000;
const CHAPTER = "blocks";
const CARD = "sc-hero-blocks";
const HOLD_MS = 1_800;
const EDIT_DISCLOSURE = '[data-tool-use-id="tu-edit"] [data-slot="tool-call-header-disclosure"]';

const PROMPT = "Round the heights to one decimal place.";
const CURRENT = "Round tide heights to one decimal place";

const FILE = "src/tides.ts";
const EDIT_OLD = `  return rows.map((row) => ({
    kind: row.type === "H" ? "high" : "low",
    at: new Date(row.t),
    height: Number(row.v),
  }));`;
const EDIT_NEW = `  return rows.map((row) => ({
    kind: row.type === "H" ? "high" : "low",
    at: new Date(row.t),
    height: Math.round(Number(row.v) * 10) / 10,
  }));`;

const BUILD_CMD = "bun run build";
const BUILD_OUT = "$ vite build\n✓ 42 modules transformed.\ndist/index.html   1.84 kB\n✓ built in 612ms";
const STAT_CMD = "git diff --stat";
const STAT_OUT = " src/tides.ts | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)";

describe.skipIf(!RUNS)("site hero: the transcript, blocks", () => {
  test(
    "records an edit landing as a diff and two commands settling under it",
    async () => {
      const card = await heroCard(CHAPTER, CARD);
      try {
        const path = join(card.projectDir, FILE);
        const s = scene().mark("loop-start", 0);
        s.at(300, () => card.open(PROMPT, CURRENT));
        s.at(1_000, () => card.usage("m1", 33_900));

        s.at(1_100, () => card.ingest({ type: "tool_use", msg_id: "m1", seq: 1, tool_name: "Edit", tool_use_id: "tu-edit", input: { file_path: path, old_string: EDIT_OLD, new_string: EDIT_NEW } }));
        s.at(1_900, () => card.ingest({ type: "tool_result", tool_use_id: "tu-edit", output: `The file ${path} has been updated.`, is_error: false }));
        s.at(2_300, () => press(card.app.body(CARD), EDIT_DISCLOSURE, { index: 0 }));

        s.at(3_300, () => card.ingest({ type: "tool_use", msg_id: "m1", seq: 2, tool_name: "Bash", tool_use_id: "tu-build", input: { command: BUILD_CMD, description: "Build the harbor page" } }));
        s.at(3_900, () => card.ingest({ type: "tool_progress", tool_use_id: "tu-build", tool_name: "Bash", elapsed_time_seconds: 1, parent_tool_use_id: null }));
        s.at(4_500, () => card.ingest({ type: "tool_result", tool_use_id: "tu-build", output: BUILD_OUT, is_error: false }));

        s.at(5_100, () => card.ingest({ type: "tool_use", msg_id: "m1", seq: 3, tool_name: "Bash", tool_use_id: "tu-stat", input: { command: STAT_CMD, description: "Show what changed" } }));
        s.at(5_800, () => card.ingest({ type: "tool_result", tool_use_id: "tu-stat", output: STAT_OUT, is_error: false }));

        s.mark("loop-end", 5_800 + HOLD_MS);
        expectRecorded(await s.record(card.app, { outDir: heroOutDir(CHAPTER), crop: card.crop, settleMs: HERO_SETTLE_MS }));
      } finally {
        await card.app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
