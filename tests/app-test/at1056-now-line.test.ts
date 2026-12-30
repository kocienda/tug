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
 *      after a call has been written, or timed, as it was before. (A read's
 *      kind is known by its name, so its row is drawn as it is announced. That
 *      is the row's height, and the first read is measured from there.)
 *   3. **The closed row is seen to work.** Its head times a call that has run
 *      five seconds, and it is marked when its line comes to name a new call.
 *
 * @covers tugdeck/src/components/tugways/cards/session-card-z1c.tsx
 * @covers tugdeck/src/components/tugways/cards/session-card-z1c.css
 * @covers tugdeck/src/components/tugways/cards/transcript-row-head.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-row-head.css
 * @covers tugdeck/src/components/tugways/blocks/block-header.tsx
 * @covers tugdeck/src/lib/now-line.ts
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
const HEAD_CLOCK = `${HEAD} [data-slot="tool-call-header-elapsed"]`;

/** Far longer than the card is wide. */
const LONG = `Check ${"every file the parser reads and ".repeat(12)}the last of them`;

const TURN: Turn = {
  id: "now",
  prompt: "Say what you are doing",
  steps: [
    { id: "now-look1", tool: "Read", input: { file_path: "/proj/src/parser.ts" }, output: "1\tconst a = 1;\n" },
    { id: "now-look2", tool: "Read", input: { file_path: "/proj/src/lexer.ts" }, output: "1\tconst b = 1;\n" },
    { say: "The comma is dropped in one place." },
    { id: "now-check", tool: "Bash", input: { command: "bun test src/parser", description: LONG }, output: "2 passed\n" },
    { say: "The parser keeps a trailing comma now." },
  ],
};

/** The words the line is to go through, each state once, in order. */
const STATES = [
  "Waiting for the model",
  "Reading",
  "Reading | parser.ts",
  "Waiting for the model",
  "Reading",
  "Reading | lexer.ts",
  "Waiting for the model",
  "Answering",
  "Writing a command",
  LONG,
  "Waiting for the model",
  "Answering",
];

interface Watched {
  reads: number;
  /** Reads that found no line, or one with no words. */
  empty: number;
  states: string[];
  heights: number[];
  /** Marks the stylesheet played on a head's words. */
  played: string[];
}

/** Watch the line from when it first stands until `stop` is called. */
const WATCH = `(function () {
  const seen = { reads: 0, empty: 0, states: [], heights: [], played: [] };
  let stood = false;
  // Words cut to the line's room are in the page whole beside what is shown.
  const whole = (el) => (el.querySelector(".tug-middle-cut-full") ?? el).textContent.trim();
  const read = () => {
    const line = document.querySelector('${LINE}');
    if (line === null && !stood) return;
    stood = true;
    seen.reads += 1;
    const label = line === null ? "" : whole(line.querySelector(".tug-state-mark-label"));
    if (label === "") { seen.empty += 1; return; }
    const about = line.querySelector(".session-z1c-subject .tug-middle-cut-full");
    const said = about === null ? label : label + " | " + about.textContent;
    if (seen.states[seen.states.length - 1] !== said) seen.states.push(said);
    const h = Math.round(line.getBoundingClientRect().height * 100) / 100;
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
        await says("Waiting for the model");

        // ── Two reads, the second joining the first's closed row ──────────
        for (const at of [0, 1]) {
          await writeCall(at, "Reading");
          if (at === 1) await keep("writing");
          beats.push(await beatsNow());
          await tell.run(TURN, at);
          await runs();
          beats.push(await beatsNow());
          await tell.finish(TURN, at);
          await says("Waiting for the model");
        }
        await tell.steps(TURN, 2, 3);
        await says("Answering");

        // ── A check that runs long enough to be timed ─────────────────────
        await writeCall(3, "Writing a command");
        await tell.run(TURN, 3);
        await says(LONG);
        await until(`document.querySelectorAll('${HEAD}').length === 2`);
        const clockAtStart = await card.evalJS<number>(`document.querySelectorAll('${HEAD_CLOCK}').length`);
        const running = await tall();
        await until(`document.querySelector('${HEAD_CLOCK}') !== null`);
        const clock = await card.evalJS<string>(`document.querySelector('${HEAD_CLOCK}').textContent`);
        held["timing a call"] = [running, await tall()];
        const cut = await card.evalJS<{ line: number; card: number }>(
          `({ line: document.querySelector('${LINE}').scrollWidth, card: document.querySelector('${LINE}').clientWidth })`,
        );
        await keep("running");
        await tell.finish(TURN, 3);
        await says("Waiting for the model");
        await tell.steps(TURN, 4);
        await says("Answering");

        const seen = await card.evalJS<Watched>("window.__at1056.stop()");
        await tell.end(TURN);
        await until(`document.querySelector('[data-slot="session-z1b-end-state"]') !== null`);
        const after = await card.evalJS<number>(`document.querySelectorAll('${LINE}').length`);
        note("at1056 readings", JSON.stringify({ seen, held, beats, clock, cut }));

        expect(seen.reads, "the line was watched").toBeGreaterThan(20);
        expect(seen.empty, "at no moment was the line gone or without words").toBe(0);
        expect(seen.states).toEqual(STATES);
        expect(after, "it stands only while the turn runs").toBe(0);

        expect(seen.heights, "one height in every state").toHaveLength(1);
        for (const [what, [before, then]] of Object.entries(held)) {
          expect(Math.abs(then - before), `${what} changed the turn's height, ${before} → ${then}`).toBeLessThan(0.5);
        }
        expect(cut.line, "a long subject is cut to the line").toBeLessThanOrEqual(cut.card);

        expect(clockAtStart, "a call that has only begun is not timed").toBe(0);
        expect(clock).toMatch(/^0m 0[5-9]s$/);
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
