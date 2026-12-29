/**
 * AT1036: how a landed arc came about, read on the full-size Cycles & Arcs
 * card when every session it names is closed.
 *
 *   1. The arc opens to why it began, in the session it was talked over in,
 *      and to what was done, in the one that worked it: the words and a
 *      picture a tool gave back. What was said on the way is counted where it
 *      was, and not shown.
 *   2. Reading starts nothing. No session of the arc's has a process or is
 *      open in the ledger afterwards, and no history has changed.
 *   3. An arc and a sketch whose session is private say so in a line, and none
 *      of its words reach the page, from the history or from the sketch.
 *   4. A sketch whose session's history has been swept still shows the turns
 *      kept of it, word for word, once each. What stood between them, and
 *      inside them, is counted, said to be gone, and is no press.
 *   5. A turn's number is the way to the real session: a press on it opens
 *      that one session, and it is the first thing here that starts anything.
 *
 * It also holds that the Session fact's atom is the 26px one, on a card whose
 * other session atoms are 22px.
 *
 * @covers tugdeck/src/components/arcs/arc-recap.ts
 * @covers tugdeck/src/components/arcs/arc-recap-view.tsx
 * @covers tugdeck/src/components/arcs/work-conversation-view.tsx
 * @covers tugdeck/src/components/arcs/cycles-card-detail.tsx
 * @covers tugdeck/src/lib/work-conversation.ts
 * @covers tugdeck/src/lib/work-conversation-store.ts
 * @covers tugrust/crates/tugcast/src/work_conversation.rs
 * @covers tugrust/crates/tugarc-core/src/excerpt.rs
 * @covers tugrust/crates/tugcore/src/session_transcript/conversation.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import {
  appendArcLogLine,
  arcLogPath,
  commitRound,
  createArc,
  makeArcScratchRepo,
  recordStampedPlan,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { call, historyOf, picture, result, stagePrompt, text, writeHistory } from "./conversation-fixture";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

/** Opens the project, and has no part in either arc. */
const HOST = "a7c0d1ea-0000-4000-8000-000000001036";
const TALK = "a7c0d1ea-0000-4000-8000-000000011036";
const WORK = "a7c0d1ea-0000-4000-8000-000000021036";
const SECRET = "a7c0d1ea-0000-4000-8000-000000031036";
const CLOSED = [TALK, WORK, SECRET];
/** Its history is gone from disk, and two of its turns were kept. */
const SWEPT = "a7c0d1ea-0000-4000-8000-000000041036";
const LANDED_ARC = "at1036-list";
const SECRET_ARC = "at1036-quiet";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
const DETAIL = '[data-slot="cycles-card-opened"]';

const ASKED = "Show me who is connected, the moment they connect.";
const AGREED = "Yes, one socket. Start it.";
const PURPOSE = "The list shows every live connection.";
const LAST = "The list is live. It empties when the server stops.";
const HIDDEN = ["marzipan", "quicksilver", "tamarind"];
const ON_THE_WAY = "I will look at it.";
const KEPT = {
  asked: "Put a meter in the corner, please.",
  offered: "A meter can read frames or seconds.",
  chose: "Frames, since seconds lie.",
  agreed: "Then it reads **whole** frames.",
};

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let cycle = "";
let histories: { path: string; was: string }[] = [];

const run = (args: string[], stdin?: string): string =>
  tugtool(args, { cwd: scratch?.repo ?? "", binaryRoot: scratch?.cli.binaryRoot, env: scratch?.cli.env, stdin }).trim();

/** Keep turns 1 and 3 of the five the swept session held, as the keeper keeps a pick. */
function keepSwept(sketch: string, at: number): void {
  const turn = (number: number, before: number, items: object[]): object => ({
    session: SWEPT,
    turn: number,
    opened_at: new Date(at + number * 1000).toISOString(),
    last_at: new Date(at + number * 1000 + 500).toISOString(),
    model: "claude-opus-4-8",
    left_out_before: before,
    items,
  });
  const pick = {
    subject: { on: "sketch", id: sketch },
    rules: 1,
    at: new Date(at).toISOString(),
    came_about: {
      turns: [
        turn(1, 0, [{ kind: "said", text: KEPT.asked }, { kind: "prose", text: KEPT.offered }]),
        turn(3, 1, [
          { kind: "said", text: KEPT.chose },
          { kind: "left_out", passages: 2, calls: 3 },
          { kind: "prose", text: KEPT.agreed },
        ]),
      ],
      left_out_after: 2,
    },
  };
  const dir = join(dirname(arcLogPath(scratch!.dataRoot)), "cycles", cycle);
  writeFileSync(join(dir, "excerpts.json"), JSON.stringify({ version: 1, picks: [pick] }));
}

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at1036",
    checkout: CHECKOUT,
    files: {
      "briefs/list.md": `# The list\n\n**Purpose:** ${PURPOSE}\n\nMore.\n`,
      "briefs/quiet.md": "# The quiet thing\n\n**Purpose:** It is quiet.\n",
    },
  });
  const { repo, cli } = scratch;
  fixtureDir = seedScratchSession(repo, HOST);
  const talk = historyOf(TALK, repo);
  const work = historyOf(WORK, repo);
  const secret = historyOf(SECRET, repo);

  const opened = Date.now();
  const talked = [
    talk.sent(opened - 60_000, text(ASKED)),
    talk.answered(opened - 50_000, text("I can do that with **one** socket.")),
    talk.sent(opened - 1000, text(AGREED)),
  ];
  const hushed = [
    secret.sent(opened - 60_000, text(`The ${HIDDEN[0]} is for us alone.`)),
    secret.answered(opened - 50_000, text(`I will keep the ${HIDDEN[1]} quiet.`)),
  ];
  // They are on disk when the sketches are recorded, so a sketch may keep words of either.
  writeHistory(fixtureDir, TALK, talked);
  writeHistory(fixtureDir, SECRET, hushed);

  const swept = historyOf(SWEPT, repo);
  const sweptPath = writeHistory(
    fixtureDir,
    SWEPT,
    [KEPT.asked, "Go on.", KEPT.chose, "Good.", "Thanks."].flatMap((words, i) => [
      swept.sent(opened - 50_000 + i * 1000, text(words)),
      swept.answered(opened - 49_500 + i * 1000, text("Yes.")),
    ]),
  );

  const sketch = (words: string, session: string, turns = "turn 1"): string =>
    run(["sketch", "record"], `# Sketch\n\n${words}\n\nSource: session ${session}, ${turns}\n`).split(/\s+/)[1] ?? "";
  cycle = run(["cycle", "create", "--name", "at1036"]);
  run(["cycle", "add-sketch", cycle, sketch("A live list.", TALK)]);
  run(["cycle", "add-sketch", cycle, sketch("A quiet thing.", SECRET)]);
  const meter = sketch("A meter.", SWEPT, "turns 1-5");
  run(["cycle", "add-sketch", cycle, meter]);
  unlinkSync(sweptPath);
  run(["cycle", "add-entry", cycle, "--brief", "briefs/list.md", "--from", "A"]);
  run(["cycle", "add-entry", cycle, "--brief", "briefs/quiet.md", "--from", "B"]);

  const start = (arc: string, brief: string, session: string): string => {
    const { worktree } = createArc(repo, arc, arc, cli);
    recordStampedPlan(repo, arc, worktree, { ...cli, rows: 1 });
    run(["cycle", "place", arc, "--brief", brief]);
    const log = arcLogPath(scratch!.dataRoot);
    appendArcLogLine(log, arc, "arc-start", brief);
    appendArcLogLine(log, arc, "arc-stage", `implement ${session} opus`);
    return worktree;
  };

  const quiet = start(SECRET_ARC, "briefs/quiet.md", SECRET);
  let at = Date.now();
  writeHistory(fixtureDir, SECRET, [
    ...hushed,
    secret.sent(at, stagePrompt(SECRET_ARC, SECRET, quiet)),
    secret.answered(at + 1, text(`The ${HIDDEN[2]} is done.`)),
  ]);

  const list = start(LANDED_ARC, "briefs/list.md", WORK);
  at = Date.now();
  // The turn that agreed to the arc was running when the arc began.
  writeHistory(fixtureDir, TALK, [...talked, talk.answered(at, text("It is started."))]);
  writeHistory(fixtureDir, WORK, [
    work.sent(at, stagePrompt(LANDED_ARC, WORK, list)),
    work.answered(at + 1, text(ON_THE_WAY), call("toolu_1")),
    work.returned(at + 2, result("toolu_1", [picture()])),
    work.answered(at + 3, text(LAST)),
  ]);
  writeFileSync(join(list, "list.txt"), "live\n");
  commitRound(repo, LANDED_ARC, "Add the list", cli);
  run(["arc", "join", LANDED_ARC, "--unaudited", "--message", "Add the list"]);
  keepSwept(meter, opened - 50_000);

  histories = CLOSED.map((session) => {
    const path = join(fixtureDir, `${session}.jsonl`);
    return { path, was: readFileSync(path, "utf8") };
  });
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

/** The pid of every tugcode running on the scratch repository, whose path is this run's alone. */
function bridges(): string[] {
  return Bun.spawnSync(["/bin/ps", "-axww", "-o", "pid=,args="])
    .stdout.toString()
    .split("\n")
    .filter((line) => line.includes(`--dir ${scratch?.repo ?? ""}`))
    .map((line) => line.trim().split(/\s+/)[0]!)
    .sort();
}

/** How each closed session stands in the instance's ledger, read from a copy of it. */
function standing(instance: string): Record<string, string> {
  const db = join(scratch?.dataRoot ?? "", "Tug", "instances", instance, "sessions.db");
  const ids = CLOSED.map((id) => `'${id}'`).join(",");
  const out = Bun.spawnSync(["just", "db-inspect", db, `SELECT session_id || ' ' || state FROM sessions WHERE session_id IN (${ids});`], {
    cwd: CHECKOUT,
  });
  if (out.exitCode !== 0) throw new Error(`at1036: db-inspect failed: ${out.stderr.toString()}`);
  return Object.fromEntries(
    out.stdout
      .toString()
      .trim()
      .split("\n")
      .map((line) => line.trim().split(" ") as [string, string]),
  );
}

interface Read {
  blocks: Record<string, string>;
  halves: {
    title: string;
    sessions: number;
    rows: [string, string][];
    unreadable: string[];
    /** What each mark says, in order, and whether it can be pressed. */
    marks: [string, boolean][];
  }[];
  text: string;
}

const READ = `(() => {
  const d = document.querySelector('${DETAIL}');
  const all = (s, of = d) => Array.from(of.querySelectorAll(s));
  const text = (el) => el.innerText.replace(/\\s+/g, " ").trim();
  return {
    blocks: Object.fromEntries(all('[data-slot="arc-recap-block"]').map((el) => [el.dataset.block, text(el)])),
    halves: all('[data-slot="work-conversation-half"]').map((half) => ({
      title: half.getAttribute("aria-label"),
      sessions: all('[data-slot="work-conversation-session"]', half).length,
      rows: all('.tug-transcript-entry', half).map((el) => [el.dataset.participant, text(el)]),
      unreadable: all('[data-slot="work-conversation-unreadable"]', half).map(text),
      marks: all('[data-slot="work-conversation-gap"], [data-slot="work-conversation-mark"]', half).map((el) => [text(el), el.matches("button, [role=button]") || el.querySelector("button, [role=button]") !== null]),
    })),
    text: text(d),
  };
})()`;

describe.skipIf(!SHOULD_RUN)("AT1036: a landed arc whose sessions are closed", () => {
  test(
    "says why it began and what was done, starts nothing, and keeps a private session's words",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1036-cycles-deck-card-closed-sessions",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: "A" } as Parameters<typeof app.seedDeckState>[0]);
        await app.waitForCondition<boolean>(`(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`, {
          timeoutMs: 30_000,
        });
        const repo = scratch?.repo ?? "";
        app.seedLedger({
          sessions: [...CLOSED, SWEPT].map((session_id) => ({
            session_id,
            workspace_key: repo,
            project_dir: repo,
            state: "closed" as const,
            private: session_id === SECRET,
          })),
        });
        await app.spawnSessionResume("A", { tugSessionId: HOST, projectDir: repo });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        const before = bridges();
        expect(before.length, "the project's own session is the one running").toBe(1);

        const card = app.body("B");
        // The card scrolls to what a press opened, so a press waits for it to rest.
        const rest = (): Promise<boolean> =>
          card.waitForCondition<boolean>(
            `(() => {
              const s = document.querySelector('[data-slot="cycles-card-scroll"]');
              const at = [s.scrollTop, s.scrollHeight].join();
              const was = window.__at1036rest;
              if (was === undefined || was.at !== at) window.__at1036rest = { at, since: performance.now() };
              return was !== undefined && was.at === at && performance.now() - was.since > 250;
            })()`,
            { timeoutMs: 5000 },
          );
        const show = async (selector: string): Promise<void> => {
          await card.evalJS<boolean>(`(() => { document.querySelector('${selector}').scrollIntoView({ block: "center" }); return true; })()`);
          await rest();
        };
        const open = async (key: string, halves: number): Promise<Read> => {
          const mark = `[data-slot="cycles-card"] button[data-key="${key}"]`;
          await card.waitForCondition<boolean>(`document.querySelector('${mark}') !== null`, { timeoutMs: 15_000 });
          await show(mark);
          await card.nativeClickAtElement(mark);
          await card.waitForCondition<boolean>(
            // Text not uncovered yet reads as empty, so the opening is waited for whole.
            `(() => {
              const under = document.querySelector('[data-slot="cycle-map-under"][data-key="${key}"]');
              return under !== null
                && document.querySelectorAll('${DETAIL}').length === 1
                && document.querySelectorAll('${DETAIL} [data-slot="work-conversation-half"]').length === ${halves}
                && under.offsetHeight >= under.firstElementChild.offsetHeight + 9;
            })()`,
            { timeoutMs: 10_000 },
          );
          await rest();
          const read = await card.evalJS<Read>(READ);
          note(`at1036 ${key}`, JSON.stringify(read));
          return read;
        };

        const landed = await open("e1", 2);
        // The Session fact is a row of nothing but session atoms, so they are
        // the taller ones; the same session heading its conversation is not.
        const atoms = await card.evalJS<{ fact: number[]; heading: number[] }>(`(() => {
          const heights = (s) => Array.from(document.querySelectorAll('${DETAIL} ' + s + ' .tug-session-identity[data-tier="chip"]'))
            .map((el) => Math.round(el.getBoundingClientRect().height));
          return { fact: heights('[data-row="Session"]'), heading: heights('[data-slot="work-conversation-session"]') };
        })()`);
        expect(atoms).toEqual({ fact: [26], heading: [22, 22] });
        // And its label stands level with it, as every row's label does.
        const level = await card.evalJS<{ row: number; off: number }>(`(() => {
          const fact = document.querySelector('${DETAIL} [data-row="Session"]');
          const label = fact.previousElementSibling;
          const atom = fact.querySelector('.tug-session-identity[data-tier="chip"]').getBoundingClientRect();
          const middle = label.getBoundingClientRect().top + parseFloat(getComputedStyle(label).lineHeight) / 2;
          return { row: fact.getBoundingClientRect().height, off: Math.abs(middle - (atom.top + atom.height / 2)) };
        })()`);
        note("at1036 the Session fact", JSON.stringify(level));
        expect(level.off, "the label is level with the 26px atom").toBeLessThan(0.6);
        expect(landed.blocks.wanted).toContain(ASKED);
        expect(landed.blocks.purpose).toContain(PURPOSE);
        expect(landed.blocks.last).toContain("How it ended");
        expect(landed.blocks.last).toContain(LAST);
        expect(landed.blocks.pictures).toContain("To look at · 1");
        const [came, work] = landed.halves;
        expect(came!.title).toBe("How it came about");
        expect(came!.sessions, "headed by its session").toBe(1);
        expect(came!.unreadable).toEqual([]);
        const said = came!.rows.map(([, words]) => words).join("\n");
        for (const words of [ASKED, "I can do that with one socket.", AGREED, "It is started."]) expect(said).toContain(words);
        expect(work!.title).toBe("The work");
        expect(work!.sessions).toBe(1);
        expect(work!.unreadable).toEqual([]);
        expect(work!.rows[0]![1]).toMatch(/implement step 1/i);
        expect(work!.rows.map(([, words]) => words).join("\n")).toContain(LAST);
        expect(came!.marks, "nothing was left out of how it began").toEqual([]);
        expect(work!.marks).toEqual([["… 1 passage, 1 tool call", true]]);
        expect(landed.text).not.toContain(ON_THE_WAY);

        const placed = `${DETAIL} .tug-transcript-entry [data-slot="work-conversation-picture"]`;
        await show(placed);
        await card.waitForCondition<boolean>(`document.querySelector('${placed} img')?.naturalWidth === 1`, { timeoutMs: 5000 });
        const kept = join(tmpdir(), "at1036-landed.png");
        copyFileSync((await card.screenshot()).path, kept);
        note(`screenshot: ${kept}`);

        // The private session: its arc and its sketch each say so, and no more.
        const PRIVATE = "This was in a private session.";
        const quiet = await open("e2", 2);
        expect(quiet.halves.map((half) => half.unreadable)).toEqual([[PRIVATE], [PRIVATE]]);
        const sketch = await open("sB", 1);
        expect(sketch.halves[0]!.unreadable).toEqual([PRIVATE]);
        for (const half of [...quiet.halves, ...sketch.halves]) {
          expect(half.rows, "none of its turns").toEqual([]);
          expect(half.sessions, "and not its name").toBe(0);
        }
        // Nor does the page hold what it does not show.
        await card.evalJS<boolean>(`(() => {
          window.__at1036 = null;
          fetch("/api/conversation?cycle=${cycle}&entry=2")
            .then(async (r) => { window.__at1036 = { status: r.status, body: await r.text() }; })
            .catch((e) => { window.__at1036 = { status: 0, body: String(e) }; });
          return true;
        })()`);
        await card.waitForCondition<boolean>(`window.__at1036 !== null`, { timeoutMs: 5000 });
        const answer = await card.evalJS<{ status: number; body: string }>(`window.__at1036`);
        note("at1036 the private answer", JSON.stringify(answer));
        expect(answer.status).toBe(200);
        expect(answer.body).not.toContain(SECRET);
        for (const word of HIDDEN) {
          for (const place of [answer.body, quiet.text, sketch.text]) expect(place.toLowerCase()).not.toContain(word);
        }

        // The swept session: the kept turns stand, and what is gone is said to be.
        const meter = await open("sC", 1);
        const stood = meter.halves[0]!;
        expect(stood.unreadable).toEqual(["Some of this session's history is no longer on this Mac."]);
        expect(stood.sessions).toBe(1);
        expect(stood.rows.map(([who]) => who)).toEqual(["user", "assistant", "user", "assistant"]);
        [KEPT.asked, KEPT.offered, KEPT.chose, "Then it reads whole frames."].forEach((words, i) => expect(stood.rows[i]![1]).toContain(words));
        expect(stood.marks).toEqual([
          ["… 1 turn, no longer on this Mac", false],
          ["… 2 passages, 3 tool calls, no longer on this Mac", false],
          ["… 2 turns, no longer on this Mac", false],
        ]);
        const sweptShot = join(tmpdir(), "at1036-swept.png");
        copyFileSync((await card.screenshot()).path, sweptShot);
        note(`screenshot: ${sweptShot}`);

        // All of that was reading.
        expect(bridges(), "no session was started").toEqual(before);
        expect(standing(app.instanceId), "none was opened").toEqual({ [TALK]: "closed", [WORK]: "closed", [SECRET]: "closed" });
        for (const { path, was } of histories) expect(readFileSync(path, "utf8") === was, `${path} is as it was`).toBe(true);

        // A turn's number goes to the real session, which that press opens.
        await open("e1", 2);
        const link = `${DETAIL} [data-slot="work-conversation-half"] [data-slot="work-conversation-turn-link"]`;
        await show(link);
        await card.nativeClickAtElement(link);
        const deadline = Date.now() + 20_000;
        while (bridges().length < 2 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
        expect(bridges().length, "one more is running").toBe(2);
        while (standing(app.instanceId)[TALK] !== "live" && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
        expect(standing(app.instanceId), "and it is the one the arc was talked over in").toEqual({
          [TALK]: "live",
          [WORK]: "closed",
          [SECRET]: "closed",
        });
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
