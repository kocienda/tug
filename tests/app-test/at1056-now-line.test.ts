/**
 * at1056-now-line.test.ts — a running turn says what it is doing, on one line
 * at its foot, at every moment.
 *
 * A turn is told a frame at a time with grouping on and its rows closed, which
 * is when the transcript shows least of the work. The page is read at each
 * change and each frame, from the line's first appearance to the turn's end:
 *
 *   1. **Never empty, never behind.** The line always stands and always says
 *      something. A call is named while it is still being written, before
 *      anything else in the transcript shows it, and the states come in the
 *      order the turn went through them, with none left over from a call that
 *      has ended.
 *   2. **It never moves the page.** The line is one height in every state, a
 *      subject far longer than the card included, and the turn is as tall
 *      after a call has been written as it was before. (A read's
 *      kind is known by its name, so its row is drawn as it is announced. That
 *      is the row's height, and the first read is measured from there.)
 *      Its words all stand on one level, whichever parts it has and whichever
 *      of them is cut.
 *   3. **It can be read.** Each state stands for a moment before the next, and
 *      a call over in a few milliseconds is passed over. No state here lasts
 *      the half minute it takes to be timed.
 *   4. **The closed row is seen to work.** It is marked when its line comes to
 *      name a new call. That it times a long one is
 *      `at1056-closed-row-timed.test.ts`'s.
 *
 * @covers tugdeck/src/components/tugways/cards/session-card-z1c.tsx
 * @covers tugdeck/src/components/tugways/cards/session-card-z1c.css
 * @covers tugdeck/src/components/tugways/cards/transcript-row-head.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-row-head.css
 * @covers tugdeck/src/lib/now-line.ts
 * @covers tugdeck/src/lib/paced-reading.ts
 * @covers tugdeck/src/components/tugways/internal/middle-truncation.ts
 */

import { describe, expect, test } from "bun:test";
import { copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionDeckShape, standUpSession } from "./find-probes";
import { GROUPING, HEAD, setSwitches, Teller, type Turn } from "./grouped-turn-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const SID = "at1056-A";

const LINE = '[data-slot="session-z1c"]';

/** Far longer than the card is wide. */
const LONG = `Check ${"every file the parser reads and ".repeat(12)}the last of them`;
const LONG_FILE = `lexer-${"that-marks-each-comma-".repeat(8)}by-place.ts`;

const TURN: Turn = {
  id: "now",
  prompt: "Say what you are doing",
  steps: [
    { id: "now-look1", tool: "Read", input: { file_path: "/proj/src/parser.ts" }, output: "1\tconst a = 1;\n" },
    { id: "now-look2", tool: "Read", input: { file_path: `/proj/src/${LONG_FILE}` }, output: "1\tconst b = 1;\n" },
    { say: "The comma is dropped in one place." },
    { id: "now-check", tool: "Bash", input: { command: "bun test src/parser", description: LONG }, output: "2 passed\n" },
    { say: "The parser keeps a trailing comma now." },
    { id: "now-quick", tool: "Read", input: { file_path: "/proj/src/quick.ts" }, output: "1\tconst c = 1;\n" },
    { say: "That is all of it." },
  ],
};

/** The words the line is to go through, each state once, in order. */
const STATES = [
  "Thinking",
  "Reading",
  "Reading | parser.ts",
  "Thinking",
  "Reading",
  `Reading | ${LONG_FILE}`,
  "Thinking",
  "Answering",
  "Writing a command",
  LONG,
  "Thinking",
  "Answering",
];

interface Watched {
  reads: number;
  /** Reads that found no line, or one with no words. */
  empty: number;
  states: string[];
  /** When each of them came to be shown. */
  at: number[];
  /** Every time the line said how long. */
  timed: string[];
  heights: number[];
  /** The states in which some words stood higher than others, and by how much. */
  uneven: Record<string, number>;
  /** Marks the stylesheet played on a head's words. */
  played: string[];
}

/** Watch the line from when it first stands until `stop` is called. */
const WATCH = `(function () {
  const seen = { reads: 0, empty: 0, states: [], at: [], timed: [], uneven: {}, heights: [], played: [] };
  let stood = false;
  // Words cut to the line's room are in the page whole beside what is shown.
  const whole = (el) => (el.querySelector(".tug-middle-cut-full") ?? el).textContent.trim();
  // The words are of one size, so on one level their boxes share a top.
  const unevenBy = (line) => {
    const tops = [];
    const texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const text = texts.currentNode;
      if (text.data.trim() === "" || text.parentElement.closest("[data-truncated] > .tug-middle-cut-full") !== null) continue;
      const range = document.createRange();
      range.selectNodeContents(text);
      for (const box of range.getClientRects()) tops.push(box.top);
    }
    return Math.max(...tops) - Math.min(...tops);
  };
  const read = () => {
    const line = document.querySelector('${LINE}');
    if (line === null && !stood) return;
    stood = true;
    seen.reads += 1;
    const label = line === null ? "" : whole(line.querySelector(".tug-state-mark-label"));
    if (label === "") { seen.empty += 1; return; }
    const about = line.querySelector(".session-z1c-subject .tug-middle-cut-full");
    const said = (about?.textContent ?? "") === "" ? label : label + " | " + about.textContent;
    if (seen.states[seen.states.length - 1] !== said) { seen.states.push(said); seen.at.push(performance.now()); }
    const clock = / · \\d+s/.exec(line.textContent);
    if (clock !== null) seen.timed.push(clock[0]);
    const h = Math.round(line.getBoundingClientRect().height * 100) / 100;
    const uneven = unevenBy(line);
    if (uneven > 0.1) seen.uneven[said.slice(0, 40)] = uneven;
    if (!seen.heights.includes(h)) seen.heights.push(h);
  };
  const changes = new MutationObserver(read);
  changes.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  document.addEventListener("animationstart", (event) => {
    if (event.animationName.startsWith("transcript-row-renamed")) seen.played.push(event.animationName);
  });
  let on = true;
  const tick = () => { if (on) { read(); requestAnimationFrame(tick); } };
  tick();
  window.__at1056 = { stop: () => { on = false; changes.disconnect(); return seen; } };
  return true;
})()`;

/** How tall the running turn is, its foot included. */
const TURN_HEIGHT = `document.querySelector('${LINE}').closest('[data-slot="tug-transcript-entry"]').getBoundingClientRect().height`;

describe.skipIf(!SHOULD_RUN)("AT1056: a running turn says what it is doing", () => {
  test(
    "at every moment, on one line that never moves the page",
    async () => {
      const app = await launchTugApp({ testName: "at1056-now-line" });
      try {
        await standUpSession(app, "A", SID, sessionDeckShape(["A"], { width: 900, height: 900 }));
        const card = app.body("A");
        const until = (probe: string): Promise<unknown> => card.waitForCondition<boolean>(probe, { timeoutMs: 12_000 });
        const says = (words: string): Promise<unknown> =>
          until(`(document.querySelector('${LINE}')?.textContent ?? "").includes(${JSON.stringify(words)})`);
        /** The call is written and runs: the line has dropped how much was written. */
        const runs = (): Promise<unknown> =>
          until(`!(document.querySelector('${LINE}')?.textContent ?? "kB").includes("kB")`);
        const tall = (): Promise<number> => card.evalJS<number>(TURN_HEIGHT);
        const keep = async (name: string): Promise<void> => {
          const kept = join(tmpdir(), `at1056-${name}.png`);
          copyFileSync((await card.screenshot()).path, kept);
          note(`screenshot: ${kept}`);
        };
        const tell = new Teller(app, "A", SID);
        await setSwitches(card, GROUPING, true);
        await card.evalJS(WATCH);

        /** Heights that should be equal, by what stood between the two reads. */
        const held: Record<string, [number, number]> = {};
        const writeCall = async (at: number, named: string): Promise<void> => {
          let before = await tall();
          await tell.announce(TURN, at);
          await says(named);
          if (at === 0) before = await tall();
          await tell.write(TURN, at, 900);
          await says("900 B");
          await tell.write(TURN, at, 2_100);
          await says("2.1 kB");
          held[`writing step ${at}`] = [before, await tall()];
        };

        /** The marks on the heads' words, read as each read is written and as it runs. */
        const beats: (string | null)[][] = [];
        const beatsNow = (): Promise<(string | null)[]> =>
          card.evalJS<(string | null)[]>(
            `Array.from(document.querySelectorAll('${HEAD} .transcript-row-words')).map((el) => el.getAttribute("data-beat"))`,
          );

        await tell.open(TURN);
        await says("Thinking");

        // ── Two reads, the second joining the first's closed row ──────────
        for (const at of [0, 1]) {
          await writeCall(at, "Reading");
          if (at === 1) await keep("writing");
          beats.push(await beatsNow());
          await tell.run(TURN, at);
          await runs();
          beats.push(await beatsNow());
          await tell.finish(TURN, at);
          await says("Thinking");
        }
        await tell.steps(TURN, 2, 3);
        await says("Answering");

        // ── A check whose words are longer than the line ──────────────────
        await writeCall(3, "Writing a command");
        await tell.run(TURN, 3);
        await says(LONG);
        const cut = await card.evalJS<{ line: number; card: number }>(
          `({ line: document.querySelector('${LINE}').scrollWidth, card: document.querySelector('${LINE}').clientWidth })`,
        );
        await keep("running");
        const look = await card.evalJS<{ buttons: number; wave: number; type: string; name: string }>(`({
          buttons: document.querySelectorAll('${LINE} button').length,
          wave: document.querySelector('${LINE} [data-slot="tug-progress-wave"]').offsetHeight,
          type: getComputedStyle(document.querySelector('${LINE} .tug-state-mark-label')).fontSize,
          name: getComputedStyle(document.querySelector('.tug-transcript-entry__identifier')).fontSize,
        })`);
        await tell.finish(TURN, 3);
        await says("Thinking");
        await tell.steps(TURN, 4);
        await says("Answering");

        // ── A read over as soon as it began ───────────────────────────────
        await tell.steps(TURN, 5, 7);
        await until("performance.now() > (window.__at1056.quickAt ??= performance.now()) + 1500");

        const seen = await card.evalJS<Watched>("window.__at1056.stop()");
        await tell.end(TURN);
        await until(`document.querySelector('[data-slot="session-z1b-end-state"]') !== null`);
        const after = await card.evalJS<number>(`document.querySelectorAll('${LINE}').length`);
        note("at1056 readings", JSON.stringify({ seen, held, beats, cut, look }));

        expect(seen.reads, "the line was watched").toBeGreaterThan(20);
        expect(seen.empty, "at no moment was the line gone or without words").toBe(0);
        expect(seen.states).toEqual(STATES);
        const stood = seen.at.slice(1).map((then, i) => then - seen.at[i]!);
        expect(Math.min(...stood), "each state stood long enough to be read").toBeGreaterThan(500);
        expect(seen.timed, "nothing was timed before it had lasted half a minute").toEqual([]);
        expect(look.buttons, "the line has no control of its own").toBe(0);
        expect(look.type, "the words are as large as the name at the head of the turn").toBe(look.name);
        expect(look.wave, "the wave is as tall as it was before it had words beside it").toBe(16);
        expect(after, "it stands only while the turn runs").toBe(0);

        expect(seen.heights, "one height in every state").toHaveLength(1);
        expect(seen.uneven, "all the words of the line stand on one level").toEqual({});
        for (const [what, [before, then]] of Object.entries(held)) {
          expect(Math.abs(then - before), `${what} changed the turn's height, ${before} → ${then}`).toBeLessThan(0.5);
        }
        expect(cut.line, "a long subject is cut to the line").toBeLessThanOrEqual(cut.card);

        expect(beats, "the row is marked when its line names the second read, and not before").toEqual([
          [],
          [null],
          [null],
          ["0"],
        ]);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
