/**
 * at1057-finished-work-said-in-one-line.test.ts — a grouped row names its call
 * while the call runs, says what all its calls did once they have ended, and
 * is then given one written line; so is the turn that folds it away; and a
 * card opened again has the same lines.
 *
 * A stub session (`tugcode/src/stub-replay.ts`) plays two turns through the
 * real tugcast: two reads, an edit and an answer, and then a word more, since
 * it is the next prompt that folds a finished turn. The side model spawns no
 * worker under an app-test, so the launch names its answer in
 * `TUG_SUMMARIZE_WORK_SCRIPT`. The rows are read at each change to the page
 * and each frame:
 *
 *   1. **The title's course.** The row of reads names the first read as it
 *      runs, is counted when it ends, goes back to a call when the second read
 *      joins it, is counted again over both, and is the written line once the
 *      assistant has moved on.
 *   2. **One line until the written one, and then whole.** The files' names are
 *      long, so the counted title has more to say than one line holds, and is
 *      held to one. The written line is long as well: it takes the lines it
 *      needs, is never cut, and has no empty room under it. No row gets shorter.
 *   3. **The folded turn.** The next prompt folds it, and its "Worked" row says
 *      the line written for it.
 *   4. **Opened again.** The card's page is evicted and made anew, so nothing
 *      it knew is left. It reads the session back, and each line with it, from
 *      the ledger: a replayed row is never asked about.
 *
 * A second launch names an answer too long to be a title, so no line is
 * written. The counted title is held to one line only until that is known, and
 * is then shown whole.
 *
 * @covers tugrust/crates/tugcast/src/work_summaries.rs
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/mod.rs
 * @covers tugrust/crates/tugcast/src/feeds/agent_bridge.rs
 * @covers tugrust/crates/tugcast/src/session_ledger.rs
 * @covers tugcode/src/stub-replay.ts
 * @covers tugdeck/src/components/tugways/cards/work-summary-requests.ts
 * @covers tugdeck/src/components/tugways/cards/transcript-row-head.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-row-line.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-worked-head.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-worked.ts
 * @covers tugdeck/src/lib/transcript-rows/head-text.ts
 * @covers tugdeck/src/lib/transcript-rows/work-summary.ts
 * @covers tugdeck/src/lib/summarize-work-store.ts
 * @covers tugdeck/src/lib/unsettled-work-store.ts
 * @covers tugdeck/src/components/tugways/cards/transcript-row-head.css
 */

import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note, TUGCODE_TRANSCRIPT_SCHEMA_VERSION, type BodyApp, type TugcodeTranscript } from "./_harness";
import { onTestRunEnd } from "./_harness/test-cleanup";
import { bodyOf, evictByWarning, pollFor, promptPhase, sessionPane, waitForBody } from "./body-grounding/_bodies";
import { GROUPING, HEAD, setSwitches, WORKED } from "./grouped-turn-fixture";
import { STUB_TRANSCRIPT_DIR_ENV, stubDirectory } from "./streaming-stub-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const A = "at1057-a";
/** Between one stub output and the next: long enough for each title to be drawn. */
const PACE_MS = 300;
const IPC_VERSION = 2;
const ACTIVE_SPACE = "window.tugdeck.diag.getSpaces().activeSpaceId";
/** Long enough to take more than one line of the card. */
const LINE =
  "Traced where the trailing comma is dropped, across the parser that reads the list and the lexer that marks each comma, and kept it in both of them";
/** Past the longest answer tugcast takes as a title. */
const NO_TITLE = "word ".repeat(60);
/** Long enough that a counted title naming both takes more than one line of the card. */
const PARSER = "parser-that-reads-a-list-and-keeps-its-trailing-comma.ts";
const LEXER = "lexer-that-marks-each-comma-with-the-place-it-was-found.ts";
const ANSWER = "The parser keeps a trailing comma now.";
const COUNTED = [PARSER, `Read ${PARSER}`, LEXER, `Read 2 files · ${PARSER} and ${LEXER}`];

function deck(): Record<string, unknown> {
  return {
    cards: [{ id: A, componentId: "session", title: "A", closable: true }],
    panes: [sessionPane(A, 0)],
    activePaneId: `${A}-pane`,
    imposition: { kind: "one-up", layout: "fit", sidebars: {} },
    hasFocus: true,
  };
}

/** Two reads, an edit, and what is said before, between and after them; then a turn with no work in it. */
function transcript(): TugcodeTranscript {
  let seq = 0;
  const said = (id: string, text: string) => [
    { type: "content_block_start", msg_id: id, block_index: 0, kind: "text", ipc_version: IPC_VERSION },
    { type: "assistant_text", msg_id: id, block_index: 0, seq: seq++, rev: 0, text, is_partial: false, status: "complete", ipc_version: IPC_VERSION },
  ];
  const called = (id: string, tool: string, input: Record<string, unknown>, output: string) => [
    { type: "tool_use", msg_id: `m-${id}`, tool_use_id: `at1057-${id}`, tool_name: tool, input, seq: seq++, ipc_version: IPC_VERSION },
    { type: "tool_result", tool_use_id: `at1057-${id}`, is_error: false, output, ipc_version: IPC_VERSION },
  ];
  return {
    schemaVersion: TUGCODE_TRANSCRIPT_SCHEMA_VERSION,
    tugcodeVersion: "stub",
    paceMs: PACE_MS,
    keepsTranscript: true,
    turns: [
      {
        index: 0,
        description: "two reads, an edit and an answer",
        outputs: [
          ...said("m-first", "Let me find where the comma goes."),
          ...called("read1", "Read", { file_path: `/proj/src/${PARSER}` }, "1\tconst a = 1;\n"),
          ...called("read2", "Read", { file_path: `/proj/src/${LEXER}` }, "1\tconst b = 1;\n"),
          ...said("m-between", "It is dropped in one place."),
          ...called(
            "edit",
            "Edit",
            { file_path: "/proj/src/parser.ts", old_string: "const a = 1;", new_string: "const a = 2;" },
            "The file /proj/src/parser.ts has been updated.",
          ),
          ...said("m-last", ANSWER),
          { type: "turn_complete", msg_id: "m-last", seq: seq++, result: "success", ipc_version: IPC_VERSION },
        ],
      },
      {
        index: 1,
        description: "a word more",
        outputs: [
          ...said("m-more", "Nothing else drops it."),
          { type: "turn_complete", msg_id: "m-more", seq: seq++, result: "success", ipc_version: IPC_VERSION },
        ],
      },
    ],
  } as TugcodeTranscript;
}

interface Row {
  titles: string[];
  heights: number[];
  /** Titles held to one line, and those not held that were not shown whole. */
  held: string[];
  cut: string[];
  /** How many lines of the title's room its words left empty, when last read. */
  empty: number;
}

/** Keep each row's titles, and its heights while it is drawn, until `stop` is called. */
const WATCH = `(function () {
  const rows = [];
  const known = new Map();
  const read = () => {
    for (const head of document.querySelectorAll('${HEAD}')) {
      let row = known.get(head);
      if (row === undefined) { row = { titles: [], heights: [], held: [], cut: [], empty: 0 }; known.set(head, row); rows.push(row); }
      const title = head.querySelector(".transcript-row-words")?.textContent ?? "";
      if (row.titles[row.titles.length - 1] !== title) row.titles.push(title);
      const line = head.querySelector('[data-slot="transcript-row-line"]');
      if (line !== null) {
        const style = getComputedStyle(line);
        if (line.querySelector("[data-passing]") !== null) {
          if (style.webkitLineClamp === "1" && !row.held.includes(title)) row.held.push(title);
        } else if (style.webkitLineClamp !== "none" || line.scrollHeight > line.clientHeight + 1) row.cut.push(title);
        const words = line.firstElementChild.getBoundingClientRect().height;
        row.empty = Math.round((line.getBoundingClientRect().height - words) / parseFloat(style.lineHeight));
      }
      const h = Math.round(head.getBoundingClientRect().height * 100) / 100;
      if (h > 0 && row.heights[row.heights.length - 1] !== h) row.heights.push(h);
    }
  };
  const changes = new MutationObserver(read);
  changes.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  let on = true;
  const tick = () => { if (on) { read(); requestAnimationFrame(tick); } };
  tick();
  window.__at1057 = { stop: () => { on = false; changes.disconnect(); return rows; } };
  return true;
})()`;

/** What the page says of the turn: each row's title, and the folded turn's. */
interface Lines {
  phase: string | null;
  rows: string[];
  worked: string | null;
}
const LINES = `(function () {
  return {
    phase: ${promptPhase},
    rows: Array.from(document.querySelectorAll('${HEAD} .transcript-row-words')).map((el) => el.textContent),
    worked: document.querySelector('${WORKED} [data-slot="transcript-row-line"]')?.textContent ?? null,
  };
})()`;
const ENDED: Lines = { phase: "idle", rows: [LINE, LINE], worked: null };
const FOLDED: Lines = { phase: "idle", rows: [LINE, LINE], worked: LINE };
const linesOf = (body: BodyApp, wanted: Lines): Promise<Lines> =>
  pollFor(
    () => body.evalJS<Lines>(LINES),
    (lines) => JSON.stringify(lines) === JSON.stringify(wanted),
    8_000,
  );

/** The app with a new session in its card, whose side model answers `script`. */
async function launched(script: string) {
  const stubDir = stubDirectory();
  const app = await launchTugApp({
    testName: "at1057-finished-work-said-in-one-line",
    env: { [STUB_TRANSCRIPT_DIR_ENV]: stubDir, TUG_SUMMARIZE_WORK_SCRIPT: script },
  });
  try {
    await app.seedDeckState({ state: deck(), focusCardId: A });
    const tugSessionId = randomUUID();
    const projectDir = realpathSync(mkdtempSync(join(tmpdir(), "tug-at1057-project-")));
    onTestRunEnd(() => rmSync(projectDir, { recursive: true, force: true }));
    writeFileSync(join(stubDir, `${tugSessionId}.json`), JSON.stringify(transcript()));
    await app.spawnSessionNew(A, { tugSessionId, projectDir });
    await waitForBody(app, A);
    const live = app.body(A);
    await setSwitches(live, [...GROUPING, "fold_finished"], true);
    return { app, live };
  } catch (error) {
    await app.close();
    throw error;
  }
}

/** The first turn's rows, watched from before its first call until the page reads `ended` and holds no title. */
async function watchedTurn(live: BodyApp, ended: Lines): Promise<Row[]> {
  await live.evalJS(WATCH);
  await live.driveSession({ op: "send", text: "Keep the trailing comma" });
  await linesOf(live, ended);
  await pollFor(() => live.evalJS<boolean>(`document.querySelector("[data-passing]") === null`), (none) => none, 5_000);
  return live.evalJS<Row[]>("window.__at1057.stop()");
}

describe.skipIf(!SHOULD_RUN)("AT1057: finished work is said in one line", () => {
  test(
    "a row names its call, then counts them, then says the line written for them, and keeps it",
    async () => {
      const { app, live } = await launched(LINE);
      try {
        const rows = await watchedTurn(live, ENDED);
        await live.driveSession({ op: "send", text: "Is that all of it?" });
        const folded = await linesOf(live, FOLDED);
        note("at1057 rows", JSON.stringify({ rows, folded }));

        // ── The card's page is taken down, and made again ─────────────────
        const home = await app.evalJS<string>(ACTIVE_SPACE);
        await live.evalJS("(window.__at1057old = true)");
        await app.unkeptCards("all");
        await app.evalJS<null>(`(window.tugdeck.lab.createSpace(), null)`);
        await pollFor(() => app.evalJS<string>(ACTIVE_SPACE), (id) => id !== home, 5_000);
        const standing = await evictByWarning(app, [A]);
        await app.evalJS<null>(`(window.tugdeck.lab.dispatch("activate-space", { spaceId: ${JSON.stringify(home)} }), null)`);
        await pollFor(() => bodyOf(app, A), (made) => made?.state === "ready" && made.visible, 5_000);
        const again = app.body(A);
        const kept = await again.evalJS<boolean>("window.__at1057old === true");
        const reopened = await linesOf(again, FOLDED);
        note("at1057 reopened", JSON.stringify(reopened));

        expect(rows.map((row) => row.titles)).toEqual([
          [...COUNTED, LINE],
          ["parser.ts", LINE],
        ]);
        for (const { titles, heights, held, cut, empty } of rows) {
          expect(held, "every title but the written one was held to one line").toEqual(titles.slice(0, -1));
          expect(cut, "the written one was cut").toEqual([]);
          expect(empty, "the written one fills its room").toBe(0);
          expect(heights, `never shorter through ${titles.join(" → ")}`).toEqual([...heights].sort((a, b) => a - b));
          expect(heights.length, "one line, and then as many as the written one takes").toBe(2);
        }
        expect(folded, "the finished turn's rows, and the turn").toEqual(FOLDED);

        expect(standing, "the card's page was taken down").toEqual([]);
        expect(kept, "and another made").toBe(false);
        expect(reopened, "the card opened again says the same lines").toEqual(FOLDED);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "a row no line could be written for shows its count whole, once that is known",
    async () => {
      const { app, live } = await launched(NO_TITLE);
      try {
        const rows = await watchedTurn(live, { phase: "idle", rows: [COUNTED[3]!, "parser.ts"], worked: null });
        note("at1057 unwritten", JSON.stringify(rows));
        expect(rows.map((row) => row.titles)).toEqual([COUNTED, ["parser.ts"]]);
        for (const { titles, held, cut, empty } of rows) {
          expect(held, "each title was held to one line first").toEqual(titles);
          expect(cut, "the one that stayed was cut").toEqual([]);
          expect(empty, "and fills its room").toBe(0);
        }
        expect(rows.map((row) => row.heights.length), "the long count opened in full, the short one never moved").toEqual([2, 1]);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
