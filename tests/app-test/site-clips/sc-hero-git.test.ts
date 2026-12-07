/**
 * sc-hero-git.test.ts — the site's version-control hero: two sessions in one
 * checkout, each with its own changes, and one of them committing only its
 * own.
 *
 * A site tool, not a test of the app: it stages a scene and records it, and
 * its assertions are that frames were written and the commit landed. Run by
 * path, once per mode (`_site-clips.ts` has the invocation; `_hero.ts` says
 * what the heroes share); skips unless the runner and both site variables
 * are set.
 *
 * Unlike the transcript hero, whose chapters are separate launches, this
 * hero's four chapters are four bursts of ONE launch: each chapter starts
 * from the state the one before it left — the edits made, the shade open,
 * the commit landed in a real repository — so staging them apart would mean
 * replaying the story up to each cut. The site's `tools/clip hero` runs a
 * driver once however many chapters name it.
 *
 * The scene: a scratch git repository named `harbor`, and two Session cards
 * stacked in one column (`heroColumnDeck`), each a spawned stub session
 * whose one turn is the Edit calls for its own files — three for the upper
 * session, two for the lower. The edits are on disk and in the ledger under
 * each session before a frame is taken, the way `sc-changes-commit` seeds
 * them, so each Changes shade lists its session's files and no other's.
 *
 *   edits     both turns play: the Edit blocks land in each transcript
 *   changes   the upper session's shade rises: its three files, not five
 *   commit    the message is written, Commit is pressed, the receipt lands
 *   other     the lower session's shade rises: its two files, still there
 *
 * The first three chapters are framed on the upper card with the top of the
 * lower one beneath it; the last is framed on the lower card with the foot
 * of the upper one above it. Both frames are the same size.
 *
 * @visible
 */

import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { TUGCODE_TRANSCRIPT_SCHEMA_VERSION } from "../_harness";
import { onTestRunEnd } from "../_harness/test-cleanup";
import { pollFor } from "../body-grounding/_frames";
import type { Rect } from "../one-view-fixture";
import { stubDirectory } from "../streaming-stub-fixture";
import { RUNS, expectRecorded, launchForMode, scene, standIns } from "./_site-clips";
import { HERO_PANE, HERO_SETTLE_MS, heroColumnDeck, heroOutDir } from "./_hero";

const TEST_TIMEOUT_MS = 240_000;
const HERO = "git";
const IPC_VERSION = 2;
const PROJECT_NAME = "harbor";
const PACE_MS = 170;
const DELTA_MS = 55;
/** The window: the column's two cards at their 600-point floor, with the deck's margins. */
const CONTENT_SIZE = { width: 920, height: 1_260 };
/** The frame's height, in content points: one whole card, the seam, and the other card's masthead (or, framed on the lower card, the upper one's button row). */
const FRAME_HEIGHT = 712;
/** Where the scratch checkout stands: a short path, since the commit's receipt prints it. Removed when the run ends. */
const SCRATCH = "/tmp/src";
/** The sessions' ids, fixed so the two modes' recordings are of the same sessions. */
const SESSION_IDS = ["5c9e7a10-4b1d-4e6f-9a3c-2f8d1b7e6a01", "5c9e7a10-4b1d-4e6f-9a3c-2f8d1b7e6a02"] as const;

const SHEET = '.session-view-pane[data-view="changes"] [data-slot="tug-sheet"]';
const ANY_ROWS = `${SHEET} [data-testid="tug-changes-list-file-block"]`;
const COMMIT_BUTTON = '[data-testid="tug-prompt-entry-commit-button"]';
const RECEIPT = '[data-slot="tug-commit-changes-list"] [data-testid="tug-changes-list-file-block"]';
const PROMPT_PHASE = `(function(){ var e = document.querySelector('[data-slot="tug-prompt-entry"]'); return e === null ? null : e.getAttribute("data-phase"); })()`;

interface FileEdit {
  path: string;
  before: string;
  old: string;
  new: string;
}

/** One staged session: its card, what it is about, its turn and its files. Its masthead carries the callsign the app mints for it, which differs from run to run. */
interface Staged {
  card: string;
  name: string;
  prompt: string;
  closing: string;
  files: readonly FileEdit[];
}

const TIDES: Staged = {
  card: "sc-hero-git-tides",
  name: "tide-table",
  prompt: "Round the tide heights to one decimal place, on the page and in the tests.",
  closing: "Heights are rounded where they are read, the page prints one decimal, and the test expects it. Three files changed.",
  files: [
    {
      path: "src/tides.ts",
      before: "export function height(row: { v: string }): number {\n  return Number(row.v);\n}\n",
      old: "  return Number(row.v);",
      new: "  return Math.round(Number(row.v) * 10) / 10;",
    },
    {
      path: "src/pages/tides.astro",
      before: "---\nconst { tides } = Astro.props;\n---\n<ul>\n  {tides.map((t) => <li>{t.kind} {t.height} ft</li>)}\n</ul>\n",
      old: "  {tides.map((t) => <li>{t.kind} {t.height} ft</li>)}",
      new: "  {tides.map((t) => <li>{t.kind} {t.height.toFixed(1)} ft</li>)}",
    },
    {
      path: "tests/tides.test.ts",
      before: 'import { expect, test } from "bun:test";\nimport { height } from "../src/tides";\n\ntest("reads a height", () => {\n  expect(height({ v: "5.75" })).toBe(5.75);\n});\n',
      old: '  expect(height({ v: "5.75" })).toBe(5.75);',
      new: '  expect(height({ v: "5.75" })).toBe(5.8);',
    },
  ],
};

const MOON: Staged = {
  card: "sc-hero-git-moon",
  name: "moon-phase",
  prompt: "Add tonight's moon phase to the almanac page.",
  closing: "The almanac names tonight's phase from a new helper. Two files changed.",
  files: [
    {
      path: "src/moon.ts",
      before: "export const SYNODIC_DAYS = 29.530588;\n",
      old: "export const SYNODIC_DAYS = 29.530588;",
      new: 'export const SYNODIC_DAYS = 29.530588;\n\nexport function phase(age: number): string {\n  return ["new", "waxing", "full", "waning"][Math.floor((age / SYNODIC_DAYS) * 4) % 4]!;\n}',
    },
    {
      path: "src/pages/almanac.astro",
      before: "---\nconst { sunrise, sunset } = Astro.props;\n---\n<p>Sunrise {sunrise}, sunset {sunset}.</p>\n",
      old: "<p>Sunrise {sunrise}, sunset {sunset}.</p>",
      new: "<p>Sunrise {sunrise}, sunset {sunset}.</p>\n<p>Moon: {phase(moonAge)}.</p>",
    },
  ],
};

const SESSIONS = [TIDES, MOON] as const;

/** The message the scribe writes for the upper session. */
const MESSAGE =
  "fix(tides): round heights to one decimal place\n" +
  "\n" +
  "- tides.ts: round where the height is read\n" +
  "- tides.astro: print one decimal\n" +
  "- tides.test.ts: expect 5.8 from 5.75";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
}

/** The scratch checkout: every file committed as it was, then every session's edit applied. */
function makeRepo(root: string): string {
  const repo = join(root, PROJECT_NAME);
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "ken@example.com");
  git(repo, "config", "user.name", "Ken Kocienda");
  const files = SESSIONS.flatMap((s) => s.files);
  for (const f of files) {
    mkdirSync(dirname(join(repo, f.path)), { recursive: true });
    writeFileSync(join(repo, f.path), f.before);
  }
  writeFileSync(join(repo, "README.md"), "# Harbor\n\nA tide-table service for small boats.\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "harbor: tide table and almanac pages");
  for (const f of files) writeFileSync(join(repo, f.path), f.before.replace(f.old, f.new));
  return repo;
}

const toolUseId = (s: Staged, i: number): string => `toolu_${s.card}_${i + 1}`;

/** One turn: the session's edits, each an Edit call that opens, beats and returns, and a closing line. */
function transcript(s: Staged, repo: string): unknown {
  const outputs: unknown[] = [];
  s.files.forEach((f, i) => {
    const id = toolUseId(s, i);
    outputs.push({ type: "tool_use", msg_id: `${s.card}-m1`, seq: i, tool_name: "Edit", tool_use_id: id, input: { file_path: join(repo, f.path), old_string: f.old, new_string: f.new }, ipc_version: IPC_VERSION });
    for (let b = 0; b < 3; b++) outputs.push({ type: "tool_progress", tool_use_id: id, tool_name: "Edit", elapsed_time_seconds: 0, parent_tool_use_id: null, ipc_version: IPC_VERSION });
    outputs.push({ type: "tool_result", tool_use_id: id, output: `The file ${join(repo, f.path)} has been updated successfully.`, is_error: false, ipc_version: IPC_VERSION });
  });
  outputs.push({ type: "content_block_start", msg_id: `${s.card}-m2`, block_index: 0, kind: "text", ipc_version: IPC_VERSION });
  outputs.push({ type: "assistant_text", msg_id: `${s.card}-m2`, block_index: 0, seq: s.files.length, rev: 0, text: s.closing, is_partial: false, status: "complete", ipc_version: IPC_VERSION });
  outputs.push({ type: "turn_complete", msg_id: `${s.card}-m2`, seq: s.files.length + 1, result: "success", ipc_version: IPC_VERSION });
  return { schemaVersion: TUGCODE_TRANSCRIPT_SCHEMA_VERSION, tugcodeVersion: "stub", paceMs: PACE_MS, turns: [{ index: 0, description: `${s.name}: the edits`, outputs }] };
}

/** The scribe's stream: the message so far, two words at a time. */
function deltas(message: string): string[] {
  const words = message.match(/\S+\s*/g) ?? [message];
  const out: string[] = [];
  let sofar = "";
  words.forEach((w, i) => {
    sofar += w;
    if (i % 2 === 1 || i === words.length - 1) out.push(sofar);
  });
  return out;
}

describe.skipIf(!RUNS)("site hero: version control", () => {
  test(
    "records two sessions changing one checkout and one committing only its own files",
    async () => {
      rmSync(SCRATCH, { recursive: true, force: true });
      mkdirSync(SCRATCH, { recursive: true });
      const scratch = realpathSync(SCRATCH);
      onTestRunEnd(() => rmSync(scratch, { recursive: true, force: true }));
      const repo = makeRepo(scratch);
      const stubDir = stubDirectory();
      const sids = SESSION_IDS;
      SESSIONS.forEach((s, i) => writeFileSync(join(stubDir, `${sids[i]}.json`), JSON.stringify(transcript(s, repo))));

      const app = await launchForMode("sc-hero-git", heroColumnDeck(SESSIONS.map((s) => s.card)), stubDir, { contentSize: CONTENT_SIZE });
      try {
        const focus = (s: Staged) => app.dispatchControlAction("focus-pane", { paneId: `${s.card}-pane` });
        const phase = (s: Staged) => () => app.body(s.card).evalJS<string | null>(PROMPT_PHASE).catch(() => null);

        for (const [i, s] of SESSIONS.entries()) {
          await focus(s);
          await app.waitForCondition<boolean>(`(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(s.card)})`, { timeoutMs: 30_000 });
          await app.spawnSessionNew(s.card, { tugSessionId: sids[i]!, projectDir: repo });
          await pollFor(
            () =>
              app
                .body(s.card)
                .evalJS<boolean>(`document.querySelector('[data-testid="session-card-transcript"]') !== null && document.querySelector('.session-card-picker-form') === null`)
                .catch(() => false),
            (bound) => bound,
            30_000,
          );
          await app.ingestSessionMetadata(s.card, { type: "system_metadata", cwd: repo, model: "claude-fable-5-2", version: "2.1.285", permissionMode: "auto", ipc_version: IPC_VERSION });
          await Bun.sleep(500);
        }

        // The ledger's account of every edit under its session, so each
        // shade lists its own files as this session's.
        app.seedLedger({
          file_events: SESSIONS.flatMap((s, i) =>
            s.files.map((f, j) => ({
              tug_session_id: sids[i]!,
              tool_use_id: toolUseId(s, j),
              file_path: join(repo, f.path),
              tool_name: "Edit",
              op: "write",
              origin: "exact",
              ambiguous: false,
              project_dir: repo,
              at: Date.now(),
            })),
          ),
        });
        for (const s of SESSIONS) {
          const file = join(repo, s.files[0]!.path);
          writeFileSync(file, readFileSync(file));
        }
        await Bun.sleep(1_500);
        await focus(TIDES);
        await Bun.sleep(400);

        const rects = await standIns(app);
        const upper = rects[TIDES.card]!;
        const lower = rects[MOON.card]!;
        const onUpper: Rect = { x: upper.x, y: upper.y, width: HERO_PANE.width, height: FRAME_HEIGHT };
        const onLower: Rect = { x: lower.x, y: lower.y + lower.height - FRAME_HEIGHT, width: HERO_PANE.width, height: FRAME_HEIGHT };
        const notes: Record<string, unknown> = { rects, onUpper, onLower };
        const record = (chapter: string, s: ReturnType<typeof scene>, crop: Rect) => s.record(app, { outDir: heroOutDir(chapter, HERO), crop, settleMs: HERO_SETTLE_MS });

        // ---- edits: both turns play ---------------------------------------
        const edits = scene().mark("loop-start", 0);
        edits.at(300, () => app.body(TIDES.card).driveSession({ op: "send", text: TIDES.prompt }));
        edits.at(900, () => app.body(MOON.card).driveSession({ op: "send", text: MOON.prompt }));
        edits.mark("loop-end", 5_600);
        const readEdits = await record("edits", edits, onUpper);
        for (const s of SESSIONS) await pollFor(phase(s), (p) => p !== null && p !== "streaming", 30_000);

        // ---- changes: the upper session's shade ----------------------------
        const changes = scene().mark("loop-start", 0);
        changes.at(500, async () => {
          await focus(TIDES);
          await Bun.sleep(120);
          await app.nativeKey("c", ["ctrl", "cmd"]);
        });
        changes.mark("loop-end", 4_200);
        const readChanges = await record("changes", changes, onUpper);
        notes.upperRows = await app.body(TIDES.card).evalJS<number>(`document.querySelectorAll(${JSON.stringify(ANY_ROWS)}).length`);

        // ---- commit: the message, the press, the receipt -------------------
        const draftFrame = (frame: Record<string, unknown>) =>
          app
            .body(TIDES.card)
            .evalJS<boolean>(`window.__tug.publishDraftFrame(${JSON.stringify(JSON.stringify({ workspace_key: repo, owner_kind: "session", owner_id: sids[0], ...frame }))})`);
        const words = deltas(MESSAGE);
        const wordsAt = 800;
        const readyAt = wordsAt + words.length * DELTA_MS;
        const commitAt = readyAt + 1_000;
        const commit = scene().mark("loop-start", 0);
        commit.at(300, () => draftFrame({ action: "changeset_draft_state", state: "drafting" }));
        words.forEach((text, i) => commit.at(wordsAt + i * DELTA_MS, () => draftFrame({ action: "changeset_draft_delta", text })));
        commit.at(readyAt, () => draftFrame({ action: "changeset_draft_state", state: "ready" }));
        commit.at(commitAt, async () => {
          await app.body(TIDES.card).nativeClickAtElement(COMMIT_BUTTON);
          await app.body(TIDES.card).waitForCondition<boolean>(`document.querySelector(${JSON.stringify(RECEIPT)}) !== null`, { timeoutMs: 60_000 });
        });
        commit.mark("loop-end", commitAt + 3_200);
        const readCommit = await record("commit", commit, onUpper);
        notes.committed = git(repo, "log", "-1", "--format=%s");
        notes.left = git(repo, "status", "--porcelain");

        // ---- other: the lower session's shade ------------------------------
        const other = scene().mark("loop-start", 0);
        other.at(500, async () => {
          await focus(MOON);
          await Bun.sleep(120);
          await app.nativeKey("c", ["ctrl", "cmd"]);
        });
        other.mark("loop-end", 4_200);
        const readOther = await record("other", other, onLower);
        notes.lowerRows = await app.body(MOON.card).evalJS<number>(`document.querySelectorAll(${JSON.stringify(ANY_ROWS)}).length`);

        writeFileSync(join(heroOutDir("edits", HERO), "notes.json"), JSON.stringify(notes, null, 2));
        for (const reading of [readEdits, readChanges, readCommit, readOther]) expectRecorded(reading);
        expect(notes.committed, "the press produced the commit it asked for").toBe(MESSAGE.split("\n")[0]);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
