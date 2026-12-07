/**
 * sc-hero-canvas.test.ts — the site's canvas hero: three sessions on one
 * canvas, read at a glance from their dots — working, asking, done, and
 * working again once the question is answered.
 *
 * A site tool, not a test of the app: it stages a scene and records it, and
 * its assertions are that frames were written and each card reached the
 * state its chapter is named for. Run by path, once per mode
 * (`_site-clips.ts` has the invocation; `_hero.ts` says what the heroes
 * share); skips unless the runner and both site variables are set.
 *
 * Like the version-control hero, the four chapters are four bursts of ONE
 * launch, each starting from the state the one before it left.
 *
 * The scene: three Session cards stacked in one column (`heroColumnDeck`)
 * and FOLDED, each to its 145 points: the dot, the session's name, the two
 * lines under it, the activity tape, and the status row. Three cards at
 * their open floor of 600 points would need a frame 1800 points tall;
 * folded, the three stand in 880 × 465 at real size, and a folded card
 * still shows everything the story is about. Each card is bound to a
 * synthetic session (`bindHeroSession`), so its name is the scene's own and
 * the same in both modes.
 *
 *   working    all three turns run: blue dots, the tapes drawing, the
 *              line under each name changing
 *   asks       the middle session asks a question: its dot turns yellow
 *              and its status row says a question is waiting
 *   ready      the lower session's turn ends unattended: its dot turns green
 *   answered   the question is answered: the middle dot is blue again
 *
 * What is fed by hand, and why. A synthetic session has no tugcode behind
 * it, so nothing flushes the activity feed: a timer in each card's page
 * records units on the session's channels while its turn runs, the way
 * `sc-masthead` meters its stub. The unread mark that turns a finished
 * session's dot green is two stamps tugcast writes on the ledger row; the
 * driver writes the same two. And the answer is given to the wizard the
 * folded card keeps mounted out of sight: its first option and its Submit
 * button are clicked where they stand, so the answer is the app's own
 * path, but the frame shows only the card going back to work — a folded
 * card offers Unfold for a question, not the question itself.
 *
 * @visible
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { App } from "../_harness";
import { onTestRunEnd } from "../_harness/test-cleanup";
import { pollFor } from "../body-grounding/_frames";
import type { Rect } from "../one-view-fixture";
import { RUNS, expectRecorded, launchForMode, scene, standIns } from "./_site-clips";
import { HERO_PANE, HERO_SETTLE_MS, bindHeroSession, heroColumnDeck, heroOutDir, type HeroIdentity, type HeroSession } from "./_hero";

const TEST_TIMEOUT_MS = 240_000;
const HERO = "canvas";
const PROJECT_NAME = "harbor";
/** The window: room for the column's three cards as they launch, open; the frame is the folded column. */
const CONTENT_SIZE = { width: 920, height: 1_260 };
/** The turns run this long before the first frame, so each tape has a history to show. */
const PREROLL_MS = 7_000;
/** The activity timer's tick: the tape's own bin. */
const FEED_TICK_MS = 250;

const WIZARD = '[data-slot="session-question-dialog"]';
const OPTION_ROWS = `${WIZARD} [data-slot="session-question-dialog-panel-face"] [data-slot="tug-list-row"]`;
const ACTION_BUTTONS = `${WIZARD} [data-slot="session-question-dialog-actionbar"] button`;
const DOT = '[data-slot="session-masthead"] [data-slot="tug-progress-indicator"]';
const STATUS_BAR = '[data-slot="session-card-status-bar"]';

interface Staged {
  card: string;
  identity: HeroIdentity;
  prompt: string;
  /** The Observer's line under the name, in the order the scene shows them. */
  lines: readonly string[];
  /** The context window's fill as the scene opens, in tokens. */
  tokens: number;
}

const TIDES: Staged = {
  card: "sc-hero-canvas-tides",
  identity: { name: "tide-table", name_user_set: true, tag: "amber-quay", synopsis: "Show today's tides on the harbor page" },
  prompt: "Show today's tides on the harbor page.",
  lines: [
    "Reading the tide station's feed",
    "Writing the tide table component",
    "Running the page's tests",
    "Fixing the one test that reads a height",
    "Checking the table at phone width",
    "Rounding heights to one decimal place",
    "Running the tests again",
  ],
  tokens: 48_200,
};

const MOON: Staged = {
  card: "sc-hero-canvas-moon",
  identity: { name: "moon-phase", name_user_set: true, tag: "silver-buoy", synopsis: "Add tonight's moon phase to the almanac" },
  prompt: "Add tonight's moon phase to the almanac page.",
  lines: [
    "Reading the almanac page",
    "Working out the moon's age from the date",
    "Asking how many phases to name",
    "Naming eight phases in the almanac",
    "Adding the phase beside sunrise and sunset",
  ],
  tokens: 31_600,
};

const FERRY: Staged = {
  card: "sc-hero-canvas-ferry",
  identity: { name: "ferry-times", name_user_set: true, tag: "green-mole", synopsis: "List the next three ferries on the home page" },
  prompt: "List the next three ferries on the home page.",
  lines: [
    "Reading the ferry timetable",
    "Sorting departures by time",
    "Writing the list for the home page",
    "Checking the page at phone width",
    "Listed the next three ferries on the home page",
  ],
  tokens: 62_900,
};

const SESSIONS = [TIDES, MOON, FERRY] as const;

/** The question the middle session asks: short, since nothing of it shows on a folded card but that it waits. */
const QUESTION = {
  question: "How many moon phases should the almanac name?",
  header: "Phases",
  multiSelect: false,
  options: [{ label: "Eight (Recommended)" }, { label: "Four" }],
};
const TOOL_USE_ID = "toolu_sc_hero_canvas_q";

/** One session at work: its feed, and the turn's frames with their ids kept in step. */
interface Worker {
  staged: Staged;
  session: HeroSession;
  /** Show `staged.lines[i]` under the name. */
  line(i: number): Promise<unknown>;
  /** A block of prose lands: the turn reads Streaming. */
  say(text: string): Promise<void>;
  /** A shell call opens: the turn reads Working until {@link Worker.ran}. */
  run(command: string): Promise<void>;
  ran(output: string): Promise<void>;
  /** Start or stop the activity timer's recording. */
  feed(on: boolean): Promise<unknown>;
  /** What the card's dot and status row say, for the notes. */
  read(): Promise<unknown>;
}

function worker(app: App, staged: Staged, session: HeroSession): Worker {
  const key = staged.card;
  let n = 0;
  let seq = 0;
  let open: string | null = null;
  const body = app.body(staged.card);
  return {
    staged,
    session,
    line: (i) => session.current(staged.lines[i]!),
    async say(text) {
      const id = `${key}-m${++n}`;
      await session.ingest({ type: "content_block_start", msg_id: id, block_index: 0, kind: "text" });
      await session.ingest({ type: "assistant_text", msg_id: id, block_index: 0, seq, rev: 0, text, is_partial: true, status: "partial" });
      await session.ingest({ type: "assistant_text", msg_id: id, block_index: 0, seq: seq++, rev: 1, text, is_partial: false, status: "complete" });
      await session.usage(id, staged.tokens + n * 2_300);
    },
    async run(command) {
      open = `toolu_${key}_${++n}`;
      await session.ingest({ type: "tool_use", msg_id: `${key}-m${n}`, seq: seq++, tool_name: "Bash", tool_use_id: open, input: { command } });
    },
    async ran(output) {
      if (open === null) return;
      await session.ingest({ type: "tool_result", tool_use_id: open, output, is_error: false });
      open = null;
    },
    feed: (on) => body.evalJS<boolean>(`(window.__heroFeed = ${on ? "true" : "false"}, true)`),
    read: () =>
      body
        .evalJS<unknown>(
          `(function(){
             var dot = document.querySelector(${JSON.stringify(DOT)});
             var bar = document.querySelector(${JSON.stringify(STATUS_BAR)});
             var m = document.querySelector('[data-slot="session-masthead"]');
             return {
               dot: dot === null ? null : Array.prototype.slice.call(dot.attributes).filter(function (a) { return a.name.indexOf("data-") === 0 || a.name === "aria-label" || a.name === "title"; }).map(function (a) { return a.name + "=" + a.value; }).join(" "),
               bar: bar === null ? null : (bar.textContent || "").slice(0, 80),
               masthead: m === null ? null : (m.textContent || "").slice(0, 160),
               wizard: document.querySelector(${JSON.stringify(WIZARD)}) !== null,
             };
           })()`,
        )
        .catch((e) => String(e)),
  };
}

/**
 * The activity timer, installed in a card's own page: every tick while
 * `window.__heroFeed` is set, units on the session's text and tokens
 * channels, and now and then on its tools channel, in a shape that rises
 * and falls and differs from card to card.
 */
function installFeed(sessionId: string, index: number): string {
  return `(function(){
    var sid = ${JSON.stringify(sessionId)};
    var seed = ${index};
    var n = 0;
    window.__heroFeed = true;
    if (window.__heroFeedTimer) clearInterval(window.__heroFeedTimer);
    window.__heroFeedTimer = setInterval(function () {
      n++;
      if (!window.__heroFeed) return;
      var wave = Math.abs(Math.sin(n * 0.31 + seed * 1.7)) * Math.abs(Math.sin(n * 0.11 + seed));
      var units = Math.round(40 + 420 * wave);
      window.__tug.recordActivity(sid, "text", units);
      window.__tug.recordActivity(sid, "tokens", Math.round(units / 4));
      if ((n + seed * 5) % 13 === 0) window.__tug.recordActivity(sid, "tools", 360);
    }, ${FEED_TICK_MS});
    return true;
  })()`;
}

describe.skipIf(!RUNS)("site hero: canvas", () => {
  test(
    "records three folded sessions working, one asking, one finishing, and the question answered",
    async () => {
      const scratch = realpathSync(mkdtempSync(join(tmpdir(), "sc-hero-canvas-")));
      onTestRunEnd(() => rmSync(scratch, { recursive: true, force: true }));
      const projectDir = join(scratch, PROJECT_NAME);
      mkdirSync(projectDir);

      const app = await launchForMode("sc-hero-canvas", heroColumnDeck(SESSIONS.map((s) => s.card)), undefined, { contentSize: CONTENT_SIZE });
      try {
        const workers: Worker[] = [];
        for (const s of SESSIONS) {
          await app.waitForCondition<boolean>(`(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(s.card)})`, { timeoutMs: 30_000 });
          workers.push(worker(app, s, await bindHeroSession(app, s.card, `${s.card}-session`, projectDir, s.identity)));
        }
        const [tides, moon, ferry] = workers as [Worker, Worker, Worker];
        for (const s of SESSIONS) await app.dispatchControlAction("set-card-folded", { cardId: s.card, folded: true });
        // The upper card is the one attended: the others' turns end, and ask, unattended.
        await app.dispatchControlAction("focus-pane", { paneId: `${TIDES.card}-pane` });
        await Bun.sleep(1_000);

        // Every turn opens and runs for a while before the first frame.
        for (const [i, w] of workers.entries()) {
          await w.session.open(w.staged.prompt, w.staged.lines[0]!);
          await app.body(w.staged.card).evalJS<boolean>(installFeed(w.session.sessionId, i));
          await w.say("Reading what is there first.");
        }
        await Bun.sleep(PREROLL_MS);

        const rects = await standIns(app);
        const top = rects[TIDES.card]!;
        const bottom = rects[FERRY.card]!;
        const crop: Rect = { x: top.x, y: top.y, width: HERO_PANE.width, height: bottom.y + bottom.height - top.y };
        const notes: Record<string, unknown> = { rects, crop };
        const note = async (label: string) => {
          notes[label] = await Promise.all(workers.map((w) => w.read()));
        };
        const record = (chapter: string, s: ReturnType<typeof scene>) => s.record(app, { outDir: heroOutDir(chapter, HERO), crop, settleMs: HERO_SETTLE_MS });

        // ---- working: three turns, three lines changing --------------------
        const working = scene().mark("loop-start", 0);
        working.at(500, async () => {
          await tides.run("bun test src/tides");
          await tides.line(1);
        });
        working.at(1_400, async () => {
          await ferry.run("bun run timetable");
          await ferry.line(1);
        });
        working.at(2_300, async () => {
          await moon.say("The almanac page has sunrise and sunset and nothing about the moon.");
          await moon.line(1);
        });
        working.at(3_200, async () => {
          await tides.ran("3 pass, 1 fail");
          await tides.say("One test reads a height as text.");
          await tides.line(2);
        });
        working.at(4_100, async () => {
          await ferry.ran("14 departures");
          await ferry.say("Fourteen departures today, sorted.");
          await ferry.line(2);
        });
        working.at(4_600, () => note("working"));
        working.mark("loop-end", 5_200);
        const readWorking = await record("working", working);

        // ---- asks: the middle session's question ---------------------------
        const asks = scene().mark("loop-start", 0);
        asks.at(700, async () => {
          await moon.feed(false);
          await moon.line(2);
          await moon.session.ingest({ type: "tool_use", msg_id: `${MOON.card}-q`, seq: 90, tool_name: "AskUserQuestion", tool_use_id: TOOL_USE_ID, input: { questions: [QUESTION] } });
          await moon.session.ingest({ type: "control_request_forward", request_id: "sc-hero-canvas-q1", tool_use_id: TOOL_USE_ID, is_question: true, tool_name: "AskUserQuestion", input: { questions: [QUESTION] } });
        });
        asks.at(2_000, async () => {
          await tides.run("bun test src/tides");
          await tides.line(3);
        });
        asks.at(3_000, async () => {
          await ferry.run("bun run check --width 390");
          await ferry.line(3);
        });
        asks.at(3_800, () => note("asks"));
        asks.mark("loop-end", 4_600);
        const readAsks = await record("asks", asks);

        // ---- ready: the lower session's turn ends, unattended --------------
        const ready = scene().mark("loop-start", 0);
        ready.at(800, async () => {
          await ferry.feed(false);
          await ferry.ran("the list fits at 390");
          await ferry.say("The next three ferries are on the home page.");
          await ferry.line(4);
          await ferry.session.ingest({ type: "turn_complete", msg_id: `${FERRY.card}-end`, seq: 99, result: "success" });
          await app.body(FERRY.card).evalJS<boolean>(
            `window.__tug.publishSessionUpdated(${JSON.stringify(JSON.stringify({ session_id: ferry.session.sessionId, fields: { ...FERRY.identity, turn_count: 1, last_user_prompt: FERRY.prompt, last_used_at: Date.now(), last_turn_end_at: Date.now(), last_attended_at: 1 } }))})`,
          );
        });
        ready.at(2_600, async () => {
          await tides.ran("4 pass");
          await tides.say("All four pass.");
          await tides.line(4);
        });
        ready.at(3_800, () => note("ready"));
        ready.mark("loop-end", 4_600);
        const readReady = await record("ready", ready);

        // ---- answered: the question is answered, the session works on ------
        const answered = scene().mark("loop-start", 0);
        answered.at(900, async () => {
          const body = app.body(MOON.card);
          notes.options = await body.evalJS<number>(`document.querySelectorAll(${JSON.stringify(OPTION_ROWS)}).length`);
          await body.evalJS<boolean>(`(function(){ var r = document.querySelectorAll(${JSON.stringify(OPTION_ROWS)})[0]; if (!r) return false; r.click(); return true; })()`);
          await Bun.sleep(150);
          notes.submit = await body.evalJS<boolean>(
            `(function(){ var b = Array.prototype.slice.call(document.querySelectorAll(${JSON.stringify(ACTION_BUTTONS)})).find(function (e) { return (e.textContent || "").trim() === "Submit"; }); if (!b) return false; b.click(); return true; })()`,
          );
          notes.settled = await pollFor(() => body.evalJS<boolean>(`document.querySelector(${JSON.stringify(WIZARD)}) === null`).catch(() => false), (gone) => gone, 3_000).catch(() => false);
          await moon.session.ingest({
            type: "tool_result",
            tool_use_id: TOOL_USE_ID,
            output: `User has answered your questions: "${QUESTION.question}"="${QUESTION.options[0].label}". You can now continue with the user's answers in mind.`,
            is_error: false,
          });
          await moon.say("Eight phases it is.");
          await moon.line(3);
          await moon.feed(true);
        });
        answered.at(2_600, async () => {
          await tides.run("bun run check --width 390");
          await tides.line(5);
        });
        answered.at(3_700, async () => {
          await moon.run("bun test src/moon");
          await moon.line(4);
        });
        answered.at(4_300, () => note("answered"));
        answered.mark("loop-end", 5_000);
        const readAnswered = await record("answered", answered);

        writeFileSync(join(heroOutDir("working", HERO), "notes.json"), JSON.stringify(notes, null, 2));
        for (const reading of [readWorking, readAsks, readReady, readAnswered]) expectRecorded(reading);
        expect(notes.settled, "the question was answered and its wizard settled").toBe(true);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
