/**
 * at1053-grouped-rows-while-running.test.ts — calls gather into rows while a
 * turn runs, and nothing on screen moves or gets shorter for it.
 *
 *   1. **Every switch off.** A turn of reads, checks, edits and a record
 *      leaves no trace of the grouping in the page: no head, no attribute.
 *   2. **A switch pressed mid-turn.** The heads come and go, and every call is
 *      the element it was before, so nothing in it was lost.
 *   3. **Grouping on, start to finish.** Every block, head and record line of
 *      the turn is read at each change to the page and each frame. None gets
 *      shorter, none leaves or changes its place, and no call is drawn even
 *      once before its row has taken it.
 *   4. **A check that is running.** What it reports is drawn in its row.
 *
 * @covers tugdeck/src/components/tugways/cards/transcript-row-head.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-row-head.css
 * @covers tugdeck/src/components/tugways/cards/transcript-records-line.tsx
 * @covers tugdeck/src/components/tugways/cards/transcript-records-line.css
 * @covers tugdeck/src/components/tugways/cards/transcript-turn-rows.ts
 * @covers tugdeck/src/components/tugways/blocks/transcript-row-context.ts
 * @covers tugdeck/src/lib/transcript-view-store.ts
 * @covers tugdeck/src/lib/transcript-rows/rows.ts
 * @covers tugdeck/src/lib/transcript-rows/call-kind.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { sessionDeckShape, standUpSession } from "./find-probes";
import {
  AT,
  blockOf,
  callsOf,
  FIGURE,
  GROUPING,
  HEAD,
  RECORDS,
  RUNS,
  setSwitches,
  Teller,
  workTurn,
} from "./grouped-turn-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const SID = "at1053-A";

/** Every element and attribute the switches can add, anywhere in the page. */
const TRACES = `(function () {
  const found = Array.from(document.querySelectorAll([
    "[data-row-kind]", "[data-row-open]", "[data-worked-part]",
    '[data-slot^="transcript-row"]', '[data-slot^="transcript-worked"]', '[data-slot^="transcript-records"]',
    '[data-slot="transcript-turn-time"]', '[data-slot="session-head-figure"]', '[data-slot="made-good-mark-words"]',
  ].join(","))).map((el) => el.outerHTML.slice(0, 80));
  const worn = document.documentElement.getAttributeNames().filter((name) => name.startsWith("data-transcript-"));
  return found.concat(worn);
})()`;

interface Track {
  first: number;
  last: number;
  most: number;
  reads: number;
  shrank: string[];
}

describe.skipIf(!SHOULD_RUN)("AT1053: calls gather into rows while a turn runs", () => {
  test(
    "off leaves no trace, a switch remounts nothing, and no row moves or gets shorter",
    async () => {
      const app = await launchTugApp({ testName: "at1053-grouped-rows-while-running" });
      try {
        await standUpSession(app, "A", SID, sessionDeckShape(["A"], { width: 900, height: 900 }));
        const card = app.body("A");
        const until = (probe: string): Promise<unknown> => card.waitForCondition<boolean>(probe, { timeoutMs: 10_000 });
        const count = (selector: string): string => `document.querySelectorAll(${JSON.stringify(selector)}).length`;
        const tell = new Teller(app, "A", SID);

        // ── 1. Every switch off, up to a check that is still running ──────
        const plain = workTurn("off");
        const calls = callsOf(plain).map((call) => blockOf(call.id));
        const drawn = `${JSON.stringify(calls)}.every((block) => document.querySelector(block) !== null)`;
        await tell.open(plain);
        await tell.steps(plain, 0, AT.green);
        await tell.begin(plain, AT.green);
        await until(drawn);
        const traces = { running: await card.evalJS<string[]>(TRACES), back: [] as string[], ended: [] as string[] };

        // ── 2. The switches on and off again, with the turn still running ─
        await card.evalJS(
          `(${JSON.stringify(calls)}.forEach((block) => { document.querySelector(block).__at1053 = true; }), true)`,
        );
        const same = `${JSON.stringify(calls)}.map((block) => { const el = document.querySelector(block); return el !== null && el.__at1053 === true; })`;
        await setSwitches(card, GROUPING, true);
        await until(`${count(HEAD)} === 4 && ${count(RECORDS)} === 1`);
        const sameOn = await card.evalJS<boolean[]>(same);
        await setSwitches(card, GROUPING, false);
        await until(`${count(HEAD)} === 0`);
        const sameOff = await card.evalJS<boolean[]>(same);
        traces.back = await card.evalJS<string[]>(TRACES);
        await tell.steps(plain, AT.green);
        await tell.end(plain);
        await until(`document.querySelector('[data-slot="session-z1b-end-state"]') !== null`);
        traces.ended = await card.evalJS<string[]>(TRACES);

        // ── 3. A whole turn with grouping on, watched ─────────────────────
        await setSwitches(card, GROUPING, true);
        const grouped = workTurn("on");
        await card.evalJS(`(function () {
          const tracks = {};
          const names = new WeakMap();
          const moved = [];
          let made = 0;
          let before = [];
          const nameOf = (el) => {
            if (!names.has(el)) {
              made += 1;
              names.set(el, el.getAttribute("data-tool-use-id") || (el.getAttribute("data-slot") || "record line") + " " + made);
            }
            return names.get(el);
          };
          const read = () => {
            const call = document.querySelector('[data-tool-use-id^="on-"]');
            if (call === null) return;
            const turn = call.closest(".session-card-transcript-assistant-turn");
            const now = [];
            for (const el of turn.querySelectorAll('.tool-block-chrome, ${RECORDS}')) {
              const name = nameOf(el);
              const h = Math.round(el.getBoundingClientRect().height * 100) / 100;
              const t = (tracks[name] ||= { first: h, last: h, most: h, reads: 0, shrank: [] });
              t.reads += 1;
              if (h < t.last - 0.5) t.shrank.push(t.last + " → " + h);
              t.last = h;
              t.most = Math.max(t.most, h);
              now.push(name);
            }
            // What stood before must still stand, in the order it stood.
            const kept = now.filter((name) => before.includes(name));
            if (kept.join() !== before.join()) moved.push(before.join() + " → " + now.join());
            before = now;
          };
          const seen = new MutationObserver(read);
          seen.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
          let on = true;
          const tick = () => { if (on) { read(); requestAnimationFrame(tick); } };
          tick();
          window.__at1053 = { tracks, moved, stop: () => { on = false; seen.disconnect(); } };
          return true;
        })()`);
        await tell.open(grouped);
        await tell.steps(grouped, 0, AT.green);
        await tell.begin(grouped, AT.green);

        // ── 4. The running check's figure is in its row ───────────────────
        const reported = (read: string): string => `(function () {
          const heads = document.querySelectorAll(${JSON.stringify(HEAD)});
          const figure = heads.length === 0 ? null : heads[heads.length - 1].querySelector(${JSON.stringify(`${RUNS} ${FIGURE}`)});
          return figure === null || figure.getBoundingClientRect().height === 0 ? "" : figure.${read};
        })()`;
        await until(`${reported("textContent")}.includes("1 of 2 files")`);

        await tell.steps(grouped, AT.green);
        await tell.end(grouped);
        await until(`${count('[data-slot="session-z1b-end-state"]')} >= 1 && ${reported("dataset.state")} === "passed"`);
        await card.evalJS("(window.__at1053.settled = performance.now(), true)");
        await until("performance.now() > window.__at1053.settled + 400");
        const { tracks, moved } = await card.evalJS<{ tracks: Record<string, Track>; moved: string[] }>(
          "(window.__at1053.stop(), { tracks: window.__at1053.tracks, moved: window.__at1053.moved })",
        );
        note("at1053 heights", JSON.stringify(tracks));

        expect(traces, "with every switch off the page holds nothing of the grouping").toEqual({
          running: [],
          back: [],
          ended: [],
        });
        const every = calls.map(() => true);
        expect(sameOn, "the switches going on remounted no call").toEqual(every);
        expect(sameOff, "nor going off").toEqual(every);

        const ids = callsOf(grouped).map((call) => call.id);
        const names = Object.keys(tracks);
        expect(names.filter((name) => name.startsWith("transcript-row-head"))).toHaveLength(4);
        expect(names.filter((name) => name.startsWith("record line") || name.includes("quiet"))).toHaveLength(1);
        expect(ids.every((id) => names.includes(id)), "every call was watched").toBe(true);
        expect(
          Object.entries(tracks).flatMap(([name, t]) => t.shrank.map((by) => `${name}: ${by}`)),
          "a row got shorter with nobody pressing anything",
        ).toEqual([]);
        expect(moved, "a row left or changed its place").toEqual([]);
        expect(
          ids.filter((id) => tracks[id]!.most > 0),
          "a call was drawn on its own before its closed row took it",
        ).toEqual([]);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
