/**
 * AT1035: how an arc came about, under the opened arc on the full-size Cycles
 * & Arcs card.
 *
 *   1. What the arc is blocking stands over its sections: the steps, then the
 *      summary, which quotes what the user asked for, the brief's Purpose, the
 *      last thing said on the arc and its picture.
 *   2. Under it stands an excerpt of the conversation that launched the arc
 *      and the one that worked it. A shown turn is the user's words and the
 *      answer, whole, in the type a Session card shows them in; a stage's
 *      prompt is its act alone, and an offered command can be copied and not
 *      run. What was left out inside a turn is a count, and a press shows it.
 *   3. A section is carried by its header and set down above another, and
 *      stands there when the mark is closed and opened again.
 *      The conversation folds away, and stays so for that mark when it is
 *      closed and opened again, and for no other. A quotation's source shows
 *      it for now and scrolls the card to the words in their place, and the
 *      card is the only scroller. The text selects.
 *   4. A picture is read when it is shown, and a press opens it at full size.
 *   5. The opening is taller than the card, and Discard still asks in view.
 *   6. A turn that ends while the arc is open is added to the conversation and
 *      the recap, and what is being read does not move. The next one takes the
 *      place of the last, with a gap where that was, and a press shows it.
 *      An answer taller than most of the card is folded until it is pressed.
 *   7. The sketch the arc came from opens to its own text, and under it the
 *      conversation it came from and nothing of the work.
 *
 * @covers tugdeck/src/components/arcs/arc-recap.ts
 * @covers tugdeck/src/components/arcs/arc-recap-view.tsx
 * @covers tugdeck/src/components/arcs/arc-recap-view.css
 * @covers tugdeck/src/components/arcs/work-conversation-view.tsx
 * @covers tugdeck/src/components/arcs/work-conversation-view.css
 * @covers tugdeck/src/components/arcs/mark-section.tsx
 * @covers tugdeck/src/components/arcs/mark-section.css
 * @covers tugdeck/src/lib/cycle-conversation-store.ts
 * @covers tugdeck/src/components/arcs/cycles-card-detail.tsx
 * @covers tugdeck/src/lib/work-conversation.ts
 * @covers tugdeck/src/lib/work-conversation-store.ts
 * @covers tugdeck/src/lib/conversation-watch-client.ts
 * @covers tugdeck/src/components/arcs/keep-reading.tsx
 * @covers tugdeck/src/components/arcs/reading-order.ts
 * @covers tugrust/crates/tugcast/src/feeds/conversation_watch.rs
 * @covers tugrust/crates/tugcast/src/feeds/file_writes.rs
 * @covers tugrust/crates/tugcast/src/work_conversation.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, copyFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import {
  appendArcLogLine,
  arcLogPath,
  createArc,
  makeArcScratchRepo,
  recordStampedPlan,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { restoreSettled } from "./overlay-fixture";
import { call, historyLines, historyOf, picture, result, stagePrompt, text, writeHistory } from "./conversation-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001035";
const ARC = "at1035-list";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
const DETAIL = '[data-slot="cycles-card-opened"]';

const ASKED = "Show me who is connected, the moment they connect.";
const PURPOSE = "The list shows every live connection.";
const LAST = "The list is live. It empties when the server stops.";
const LATER = "The list now says when it was last read.";
const LONG_END = "And that is the whole of it.";

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";

const run = (args: string[], stdin?: string): string =>
  tugtool(args, { cwd: scratch?.repo ?? "", binaryRoot: scratch?.cli.binaryRoot, env: scratch?.cli.env, stdin }).trim();

/** The session's history: a turn that asks, a minute before the arc began, and the arc's own turn after it. What is returned adds one more each time, the second with a long answer. */
function seedHistory(dir: string, repo: string, worktree: string, began: number): (() => void)[] {
  const paragraphs = Array.from({ length: 24 }, (_, i) => `Paragraph ${i + 1} of what was found on the way.`).join("\n\n");
  const talk = historyOf(SID, repo);
  const path = writeHistory(dir, SID, [
    talk.sent(began - 60_000, text(ASKED)),
    talk.answered(began - 50_000, text("I can do that with **one** socket.")),
    talk.sent(began + 1000, stagePrompt(ARC, SID, worktree)),
    talk.answered(began + 2000, text(paragraphs), call("toolu_1")),
    talk.returned(began + 3000, result("toolu_1", "ok")),
    talk.answered(began + 4000, call("toolu_2")),
    talk.returned(began + 5000, result("toolu_2", [picture()])),
    talk.answered(began + 6000, text(`${LAST}\n\n\`\`\`tugrun\nnpm test\n\`\`\``)),
  ]);
  const adds = (asked: string, answer: string) => (): void => {
    const now = Date.now();
    appendFileSync(path, historyLines([talk.sent(now, text(asked)), talk.answered(now + 10, text(answer))]));
  };
  return [
    adds("Say when it was read.", [LATER, "It is one line.", "It is quiet.", "It is on every list."].join("\n\n")),
    adds("Tell me all of it.", `${paragraphs}\n\n${paragraphs}\n\n${LONG_END}`),
  ];
}

let addTurn: (() => void)[] = [];

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at1035",
    checkout: CHECKOUT,
    files: {
      "briefs/list.md": `# The list\n\n**Purpose:** ${PURPOSE}\n\nMore.\n`,
      "briefs/next.md": "# The next thing\n\nWaits.\n",
    },
  });
  const recorded = run(["sketch", "record"], `# Sketch\n\nA live list.\n\nSource: session ${SID}, turn 1\n`);
  const id = run(["cycle", "create", "--name", "at1035"]);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", id, "--brief", "briefs/list.md", "--from", "A"]);
  run(["cycle", "add-entry", id, "--brief", "briefs/next.md", "--wait", "1", "--from", "A"]);
  const began = Date.now();
  const arc = createArc(scratch.repo, ARC, "at1035 list", scratch.cli);
  recordStampedPlan(scratch.repo, ARC, arc.worktree, { ...scratch.cli, rows: 1 });
  run(["cycle", "place", ARC, "--brief", "briefs/list.md"]);
  const log = arcLogPath(scratch.dataRoot);
  appendArcLogLine(log, ARC, "arc-start", "briefs/list.md");
  appendArcLogLine(log, ARC, "arc-stage", `implement ${SID} opus`);
  fixtureDir = seedScratchSession(scratch.repo, SID);
  addTurn = seedHistory(fixtureDir, scratch.repo, arc.worktree, began);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** A Session card, whose session opens the project, and the cycles card beside it. */
function deck() {
  const base = sessionCardShape({ width: 460, height: 640 });
  return {
    ...base,
    cards: [...base.cards, { id: "B", componentId: "cycles", title: "Cycles & Arcs", closable: true }],
    panes: [
      ...base.panes,
      {
        id: "p2",
        position: { x: 740, y: 40 },
        size: { width: 860, height: 760 },
        cardIds: ["B"],
        activeCardId: "B",
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
  };
}

const READ = `(() => {
  const d = document.querySelector('${DETAIL}');
  const all = (s, of = d) => Array.from(of.querySelectorAll(s));
  const text = (el) => el.innerText.replace(/\\s+/g, " ").trim();
  return {
    blocks: Object.fromEntries(all('[data-slot="arc-recap-block"]').map((el) => [el.dataset.block, text(el)])),
    halves: all('[data-slot="work-conversation-half"]').map((half) => ({
      title: half.getAttribute("aria-label"),
      rows: all('.tug-transcript-entry', half).map((el) => [el.dataset.participant, text(el)]),
    })),
    marks: all('[data-slot="work-conversation-mark"]').map(text),
    links: all('[data-slot="work-conversation-turn-link"]').map(text),
    play: all('.tugx-md-run-play').map((el) => getComputedStyle(el).display),
    pictures: all('[data-slot="work-conversation-picture"]').length,
    blocking: all('[data-slot="cycle-relations"] [data-slot="cycle-entry-group"]').map((el) => [el.querySelector(".cycle-entry-group-heading"), ...el.querySelectorAll(".cycle-entry-list-title")].map(text)),
    order: ["cycle-relations", "cycles-card-mark-steps", "arc-recap", "work-conversation-half"].map((s) => d.querySelector('[data-slot="' + s + '"]').getBoundingClientRect().top),
    scrollers: all("*").filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1).map((el) => el.className),
    wide: d.scrollWidth - d.clientWidth,
  };
})()`;

interface Read {
  blocks: Record<string, string>;
  halves: { title: string; rows: [string, string][] }[];
  marks: string[];
  links: string[];
  play: string[];
  pictures: number;
  blocking: string[][];
  order: number[];
  scrollers: string[];
  wide: number;
}

describe.skipIf(!SHOULD_RUN)("AT1035: an opened arc's recap and conversation", () => {
  test(
    "say how it came about and what was done, and lead to the words and pictures",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1035-cycles-deck-card-conversation",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: "A" } as Parameters<typeof app.seedDeckState>[0]);
        await app.waitForCondition<boolean>(`(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`, {
          timeoutMs: 30_000,
        });
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: scratch?.repo ?? "" });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        const card = app.body("B");
        const keep = async (name: string): Promise<void> => {
          const kept = join(tmpdir(), `${name}.png`);
          copyFileSync((await card.screenshot()).path, kept);
          note(`screenshot: ${kept}`);
        };
        const settled = `(() => {
          const s = document.querySelector('[data-slot="cycles-card-scroll"]');
          const at = [s.scrollTop, s.scrollHeight].join();
          const was = window.__at1035;
          if (was === undefined || was.at !== at) window.__at1035 = { at, since: performance.now() };
          return was !== undefined && was.at === at && performance.now() - was.since > 250;
        })()`;
        // Whatever stood before the last press is no reading of what came of it.
        const settle = async (): Promise<void> => {
          await card.evalJS<boolean>(`(() => { delete window.__at1035; return true; })()`);
          await card.waitForCondition<boolean>(settled, { timeoutMs: 5000 });
        };
        const seal = `[data-slot="cycles-card"] button[data-key="sA"]`;
        await card.waitForCondition<boolean>(`document.querySelector('${seal}') !== null`, { timeoutMs: 15_000 });
        await card.nativeClickAtElement(seal);
        await card.waitForCondition<boolean>(`document.querySelector('${DETAIL} [data-slot="work-conversation-half"]') !== null`, {
          timeoutMs: 10_000,
        });
        await settle();
        const sketch = await card.evalJS<{ text: string; halves: string[]; rows: string[]; under: boolean }>(`(() => {
          const d = document.querySelector('${DETAIL}');
          const halves = Array.from(d.querySelectorAll('[data-slot="work-conversation-half"]'));
          const text = d.querySelector('[data-slot="cycles-card-mark-text"]');
          return {
            text: text.innerText,
            halves: halves.map((el) => el.getAttribute("aria-label")),
            rows: Array.from(d.querySelectorAll(".tug-transcript-entry")).map((el) => el.innerText),
            under: halves[0].getBoundingClientRect().top >= text.getBoundingClientRect().bottom,
          };
        })()`);
        note("at1035 sketch", JSON.stringify(sketch));
        await keep("at1035-sketch");
        expect(sketch.text).toContain("A live list.");
        expect(sketch.halves).toEqual(["How it came about"]);
        expect(sketch.rows.length).toBe(2);
        expect(sketch.rows[0]).toContain(ASKED);
        expect(sketch.rows[1]).toContain("I can do that with one socket.");
        expect(sketch.under, "under the sketch's own text").toBe(true);

        const first = `[data-slot="cycles-card"] button[data-key="e1"]`;
        await card.waitForCondition<boolean>(`document.querySelector('${first}') !== null`, { timeoutMs: 15_000 });
        await card.nativeClickAtElement(first);
        await card.waitForCondition<boolean>(`document.querySelectorAll('${DETAIL} [data-slot="work-conversation-half"]').length === 2`, {
          timeoutMs: 10_000,
        });
        await settle();
        await keep("at1035-opened");
        const read = await card.evalJS<Read>(READ);
        note("at1035 read", JSON.stringify(read));

        expect(read.blocks.wanted).toContain(ASKED);
        expect(read.blocks.purpose).toContain(PURPOSE);
        expect(read.blocks.last).toContain(LAST);
        expect(read.blocks.last).toContain("Last said");
        expect(read.blocks.last, "a quotation cut short says so").toContain("Excerpt");
        expect(read.blocks.pictures).toContain("To look at · 1");
        expect(read.blocking).toEqual([["Blocking:", "The next thing"]]);
        expect(read.blocks.next, "which is what comes next, and is said once").toBeUndefined();
        expect(read.blocks.waiting).toBeUndefined();
        expect(read.order, "what it blocks, the steps, the summary, then the conversation").toEqual([...read.order].sort((a, b) => a - b));

        const [came, work] = read.halves;
        expect(came!.title).toBe("How it came about");
        expect(came!.rows.map(([who]) => who)).toEqual(["user", "assistant"]);
        expect(came!.rows[0]![1]).toContain(ASKED);
        expect(came!.rows[1]![1]).toContain("I can do that with one socket.");
        expect(work!.title).toBe("The work");
        expect(work!.rows.map(([who]) => who)).toEqual(["wheel", "assistant"]);
        expect(work!.rows[0]![1]).toContain("Wheel");
        expect(work!.rows[0]![1]).toMatch(/implement step 1/i);
        expect(work!.rows[0]![1], "the prompt Tug wrote is not shown").not.toContain("worktree");
        expect(work!.rows[1]![1], "named as the Session card names it").toContain("Opus 4.8");
        expect(work!.rows[1]![1], "said before the last call").not.toContain("Paragraph 24");
        expect(work!.rows[1]![1]).toContain(LAST);
        expect(read.marks).toEqual(["… 1 passage, 2 tool calls"]);
        expect(read.links).toEqual(["#u1", "#a1", "#u2", "#a2"]);
        expect(read.play, "an offer has no Play").toEqual(["none"]);
        expect(read.pictures, "in the recap and in its place").toBe(2);
        expect(read.scrollers, "the card is the one scroller").toEqual([]);
        expect(read.wide).toBeLessThanOrEqual(0);

        // The same turn on the Session card, set the same way.
        const SET = (turn: string, body: string): string => `(() => {
          const rows = Array.from(document.querySelectorAll('.tug-transcript-entry[data-participant="assistant"]'));
          const row = rows.find((el) => el.textContent.includes(${JSON.stringify(turn)}));
          const of = (sel) => {
            const el = row.querySelector(sel);
            const s = getComputedStyle(el);
            return [sel, s.fontFamily, s.fontSize, s.fontWeight, s.lineHeight, s.color, s.marginTop].join(" | ");
          };
          const icon = row.querySelector(".tug-transcript-entry__icon > svg").getBoundingClientRect();
          const p = Array.from(row.querySelectorAll("${body} p")).find((el) => el.textContent.includes(${JSON.stringify(turn)}));
          const left = (el) => Math.round(el.getBoundingClientRect().left - row.getBoundingClientRect().left);
          return {
            density: row.dataset.density ?? null,
            set: [of(".tug-transcript-entry__identifier"), of(".tug-transcript-entry__timestamp"), of(".tug-transcript-entry__body"), of("${body} p")],
            icon: Math.round(icon.width * 10),
            column: left(p),
          };
        })()`;
        const words = ".tugx-md-block";
        const there = await app.body("A").evalJS<unknown>(SET(LAST, words));
        const here = await card.evalJS<unknown>(SET(LAST, words));
        note("at1035 set", JSON.stringify({ there, here }));
        copyFileSync((await app.body("A").screenshot()).path, join(tmpdir(), "at1035-session.png"));
        expect(here).toEqual(there);

        // What was left out of the turn is shown where it was, and put away again.
        const mark = `${DETAIL} [data-slot="work-conversation-mark"]`;
        await card.evalJS<boolean>(`(() => { document.querySelector('${mark}').scrollIntoView({ block: "center" }); return true; })()`);
        await card.nativeClickAtElement(mark);
        await card.waitForCondition<boolean>(`document.querySelector('${DETAIL}').innerText.includes("Paragraph 24 of what was found on the way.")`, {
          timeoutMs: 5000,
        });
        await settle();
        await keep("at1035-mark");
        expect(await card.evalJS<string[]>(`Array.from(document.querySelectorAll('${DETAIL} [data-slot="work-conversation-tools"]')).map((el) => el.innerText)`)).toEqual([
          "2 tool calls",
        ]);
        await card.nativeClickAtElement(mark);
        await card.waitForCondition<boolean>(`!document.querySelector('${DETAIL}').innerText.includes("Paragraph 24")`, { timeoutMs: 5000 });
        await card.evalJS<boolean>(`(() => { document.querySelector('[data-slot="cycles-card-scroll"]').scrollTop = 0; return true; })()`);
        await settle();

        // The summary is carried by its header and set down above the steps.
        const SECTIONS = `Array.from(document.querySelectorAll('${DETAIL} .mark-sections > .tug-accordion-item')).map((el) => el.getAttribute("data-accordion-item-value")).join(" ")`;
        expect(await card.evalJS<string>(SECTIONS)).toBe("steps summary conversation");
        // What a section holds stands under its title, clear of the chevron, and its press fills the header.
        const set = await card.evalJS<{ indent: number[]; short: number[] }>(`(() => {
          const items = Array.from(document.querySelectorAll('${DETAIL} .mark-sections > .tug-accordion-item'));
          const box = (item, s) => item.querySelector(s).getBoundingClientRect();
          return {
            indent: items.filter((item) => item.dataset.state === "open").map((item) => box(item, ".mark-sections-body > *").left - box(item, ".mark-section-title").left),
            short: items.map((item) => box(item, ".tug-accordion-header").height - box(item, ".tug-accordion-trigger").height),
          };
        })()`);
        expect(set.indent.length).toBe(2);
        for (const off of set.indent) expect(Math.abs(off), "the content is level with the title").toBeLessThanOrEqual(1);
        for (const off of set.short) expect(off, "only the rule is outside the press").toBeLessThanOrEqual(1.5);
        const STEPS_HEAD = `${DETAIL} [data-slot="cycles-card-mark-steps"] > .tug-accordion-header`;
        await card.evalJS<boolean>(`(() => { document.querySelector('${STEPS_HEAD}').scrollIntoView({ block: "center" }); return true; })()`);
        await settle();
        const stepsHead = await card.getElementBounds(STEPS_HEAD);
        await card.nativeDragElement(`${DETAIL} [data-slot="cycles-card-mark-summary"] > .tug-accordion-header`, {
          x: Math.round(stepsHead.x + stepsHead.width / 2),
          y: Math.round(stepsHead.y + 4),
        });
        await card.waitForCondition<boolean>(`${SECTIONS} === "summary steps conversation"`, { timeoutMs: 5000 });
        expect(await card.evalJS<number>(`document.querySelectorAll('${DETAIL} [data-slot="arc-recap-block"]').length`), "the drop did not fold it").toBeGreaterThan(0);
        await card.evalJS<boolean>(`(() => { document.querySelector('[data-slot="cycles-card-scroll"]').scrollTop = 0; return true; })()`);
        await settle();
        await keep("at1035-carried");

        // Discard asks where it can be seen.
        const CONFIRM = '[data-slot="tug-confirm-popover"]';
        await card.nativeClickAtElement(`${DETAIL} [data-slot="arc-verb"][data-verb="discard"]`);
        await card.waitForCondition<boolean>(
          `(() => {
            const r = document.querySelector('${CONFIRM}')?.getBoundingClientRect();
            return r !== undefined && r.height > 0 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
          })()`,
          { timeoutMs: 5000 },
        );
        await card.click(`${CONFIRM} [data-slot="tug-confirm-cancel"]`);
        await card.waitForCondition<boolean>(`document.querySelector('${CONFIRM}') === null`, { timeoutMs: 5000 });

        // The recap's picture is in view, so it is read.
        const thumb = `${DETAIL} [data-block="pictures"] [data-slot="work-conversation-picture"]`;
        await card.evalJS<boolean>(`(() => { document.querySelector('${thumb}').scrollIntoView({ block: "center" }); return true; })()`);
        await card.waitForCondition<boolean>(`document.querySelector('${thumb} img').naturalWidth === 1`, { timeoutMs: 5000 });

        // Folded away, the conversation stays so for this mark alone.
        const FOLD = `${DETAIL} [data-slot="work-conversation"] .tug-accordion-trigger`;
        const halves = (count: number): Promise<boolean> =>
          card.waitForCondition<boolean>(
            `document.querySelector('${FOLD}') !== null && document.querySelectorAll('${DETAIL} [data-slot="work-conversation-half"]').length === ${count}`,
            { timeoutMs: 10_000 },
          );
        const press = async (selector: string): Promise<void> => {
          await card.evalJS<boolean>(`(() => { document.querySelector('${selector}').scrollIntoView({ block: "center" }); return true; })()`);
          await settle();
          await card.nativeClickAtElement(selector);
        };
        await press(FOLD);
        await halves(0);
        await settle();
        await keep("at1035-conversation-folded");
        await press(seal);
        await halves(1);
        await press(first);
        await halves(0);
        await settle();
        expect(await card.evalJS<string>(SECTIONS), "the sections stand where they were set down").toBe("summary steps conversation");

        // The last words' source goes to them, and shows them for now.
        await card.nativeClickAtElement(`${DETAIL} [data-block="last"] [data-slot="arc-recap-in-place"]`);
        await settle();
        const shown = await card.evalJS<{ top: number; bottom: number; port: [number, number]; selected: string }>(`(() => {
          const passages = document.querySelectorAll('[data-who="model"][data-turn="${SID}:2"] [data-passage]');
          const last = passages[passages.length - 1];
          const r = last.getBoundingClientRect();
          const p = document.querySelector('[data-slot="cycles-card-scroll"]').getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(last);
          const sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
          return { top: r.top, bottom: r.bottom, port: [p.top, p.bottom], selected: sel.toString() };
        })()`);
        await keep("at1035-last-words");
        expect(shown.top).toBeGreaterThanOrEqual(shown.port[0]);
        expect(shown.bottom).toBeLessThanOrEqual(shown.port[1]);
        expect(shown.selected).toContain(LAST);
        await card.evalJS<boolean>(`(() => { window.getSelection().removeAllRanges(); return true; })()`);

        // A turn that ends is added, and the words being read stay where they are.
        const reading = `(() => {
          const passages = document.querySelectorAll('[data-who="model"][data-turn="${SID}:2"] [data-passage]');
          return passages[passages.length - 1].getBoundingClientRect().top;
        })()`;
        const scrolled = `document.querySelector('[data-slot="cycles-card-scroll"]').scrollTop`;
        const before = { top: await card.evalJS<number>(reading), scrolled: await card.evalJS<number>(scrolled) };
        addTurn[0]!();
        await card.waitForCondition<boolean>(`document.querySelector('${DETAIL} [data-who="model"][data-turn="${SID}:3"]') !== null`, {
          timeoutMs: 10_000,
        });
        await settle();
        const after = { top: await card.evalJS<number>(reading), scrolled: await card.evalJS<number>(scrolled) };
        note("at1035 a turn arrived", JSON.stringify({ before, after }));
        const latest = await card.evalJS<string>(`document.querySelector('${DETAIL} [data-block="last"]').innerText`);
        expect(latest).toContain(LATER);
        expect(after.scrolled, "the recap above grew").toBeGreaterThan(before.scrolled);
        expect(Math.abs(after.top - before.top), "what is being read did not move").toBeLessThanOrEqual(1);

        // The next takes the last one's place, and the gap where that was shows it.
        addTurn[1]!();
        const LONG = `${DETAIL} [data-who="model"][data-turn="${SID}:4"]`;
        const gap = `${DETAIL} [data-slot="work-conversation-gap"]`;
        await card.waitForCondition<boolean>(`document.querySelector('${LONG}') !== null`, { timeoutMs: 10_000 });
        await settle();
        const third = `document.querySelector('${DETAIL} [data-who="model"][data-turn="${SID}:3"]')`;
        expect(await card.evalJS<[string, boolean]>(`[document.querySelector('${gap}').innerText.trim(), ${third} === null]`)).toEqual(["… 1 turn", true]);
        await card.evalJS<boolean>(`(() => { document.querySelector('${gap}').scrollIntoView({ block: "center" }); return true; })()`);
        await card.nativeClickAtElement(gap);
        await card.waitForCondition<boolean>(`${third}?.innerText.includes(${JSON.stringify(LATER)}) === true`, { timeoutMs: 5000 });
        await settle();
        await keep("at1035-gap");

        // A long answer stands folded, and a press shows the rest of it in the one scroller.
        const fold = `(() => {
          const words = document.querySelector('${LONG} [data-passage]');
          const rest = document.querySelector('${LONG} [data-slot="work-conversation-rest"]');
          const d = document.querySelector('${DETAIL}');
          return {
            height: Math.round(words.getBoundingClientRect().height),
            whole: Math.round(words.firstElementChild.getBoundingClientRect().height),
            press: rest.innerText.trim(),
            scrollers: Array.from(d.querySelectorAll("*")).filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight + 1).length,
          };
        })()`;
        interface Fold {
          height: number;
          whole: number;
          press: string;
          scrollers: number;
        }
        const folded = await card.evalJS<Fold>(fold);
        const REST = `${LONG} [data-slot="work-conversation-rest"]`;
        await card.evalJS<boolean>(`(() => { document.querySelector('${REST}').scrollIntoView({ block: "center" }); return true; })()`);
        await settle();
        await keep("at1035-folded");
        await card.nativeClickAtElement(REST);
        await settle();
        const whole = await card.evalJS<Fold>(fold);
        note("at1035 fold", JSON.stringify({ folded, whole }));
        expect(folded).toMatchObject({ height: 480, press: "Show the rest", scrollers: 0 });
        expect(folded.whole).toBeGreaterThan(480);
        expect(whole).toMatchObject({ height: folded.whole, press: "Show less", scrollers: 0 });

        // A picture in its place opens at full size.
        const placed = `${DETAIL} .tug-transcript-entry [data-slot="work-conversation-picture"]`;
        await card.evalJS<boolean>(`(() => { document.querySelector('${placed}').scrollIntoView({ block: "center" }); return true; })()`);
        await settle();
        await card.nativeClickAtElement(placed);
        const overlay = app.body("deck-overlay");
        await overlay.waitForCondition<boolean>(
          `(document.querySelector('[data-slot="preview-lightbox"] img')?.src ?? "").startsWith("data:image/png")`,
          { timeoutMs: 8000 },
        );
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
