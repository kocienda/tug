/**
 * at1046-arc-keeps-its-line.test.ts — an arc run on a card that restarted
 * before its first prompt leaves its receipts on that card, under the callsign
 * the card opened with.
 *
 * ## What this gates
 *
 * A session with no prompt yet has nothing on disk to resume, so a restart
 * spawns it again under the same id. That spawn used to name a line of its
 * own: the card went on under one conversation while every stage an arc seated
 * on it was filed under another. Nothing looked wrong until the next restart,
 * which brought the card back under a second callsign with its arc's receipts
 * gone.
 *
 * So the whole path is walked, with a restart on each side of the arc:
 *
 *   1. A new session opens and is sent nothing. Its line and callsign are read.
 *   2. The app restarts. The card restores itself, and the line and callsign
 *      are the same. A plain arc is run from the card's own shell, walks its
 *      implement and audit stages, and is joined from the card. The card's
 *      title names the arc until the join, and drops it then ([D141]).
 *   3. The app restarts again. The card comes back on the audit's segment, on
 *      the same line under the same callsign, with the join receipt in its
 *      transcript.
 *
 * ## What is real and what is not
 *
 * The wheel, the ledgers, the rotations, the restores and the join are all
 * real. The model is not: the session's tugcode replays a stub transcript, and
 * a rotation the wheel asks for is announced as production announces it. What
 * a stage's model would have done — commit a round, close the step, mark the
 * audit — is done here with the same `tugtool` verbs while the stage's turn
 * streams, so each turn is paced to outlast them.
 *
 * A stub writes no transcript to disk, so the two stages' files are written
 * before the last launch, as Claude Code would have left them.
 *
 * @covers tugrust/crates/tugcast/src/feeds/agent_supervisor/spawn.rs
 * @covers tugrust/crates/tugcast/src/feeds/agent_bridge.rs
 * @covers tugrust/crates/tugcast/src/session_ledger.rs
 * @covers tugdeck/src/components/tugways/cards/session-identity-row.tsx
 * @covers tugdeck/src/lib/session-restore.ts
 * @covers tugdeck/src/body/body-intent.ts
 * @covers tugcode/src/stub-replay.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { launchTugApp, note, TUGCODE_TRANSCRIPT_SCHEMA_VERSION, type App } from "./_harness";
import { claudeProjectDir } from "./_harness/claude-home";
import { oneTurnSessionJsonl } from "./_harness/fixtures";
import { sessionCardShape } from "./_harness/shapes";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch, tugbankRead } from "./_harness/tugbank-helpers";
import {
  arcBriefPath,
  arcTasksPath,
  arcWorktreePath,
  commitRound,
  disarmAutoreplay,
  fixturePlanDocument,
  makeArcScratchRepo,
  rmArcScratchRepo,
  tugtool,
  tugtoolPath,
  type ArcFixtureOpts,
  type ArcScratchRepo,
} from "./arc-fixture";
import { restoreSettled } from "./overlay-fixture";
import { STUB_TRANSCRIPT_DIR_ENV, stubDirectory } from "./streaming-stub-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 300_000;

const ARC = "at1046-work";
const SID = randomUUID();
/** One instance across the three launches, so they share one set of ledgers. */
const INSTANCE_ID = `${process.env.TUG_APPTEST_ID_PREFIX ?? "apptest"}-arc-line-${randomUUID()}`;

/** A stage turn's length: {@link TURN_DELTAS} outputs, one per this many ms. */
const TURN_PACE_MS = 100;
const TURN_DELTAS = 15;
/** The two stages' turns, and spares for a turn that ends before its act lands. */
const TURNS = 6;

const EDITOR = `[data-card-id="A"] [data-slot="tug-text-editor"] .cm-content`;
const JOIN_BUTTON = `[data-card-id="A"] .prompt-entry-commit-button[aria-label="Join"]`;
const READY = `[data-card-id="A"] [data-slot="arc-join-register"][data-word="ready"]`;
const MASTHEAD = '[data-slot="session-masthead"]';
const JOIN_RECEIPT = `[data-card-id="A"] [data-slot="join-receipt-block"]`;

/** This checkout — the build under test, and never the tree an arc is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

let scratch: ArcScratchRepo | null = null;
let stubDir = "";
let tugbankPath = "";
const projectDir = (): string => scratch?.repo ?? "";

/**
 * How this file calls `tugtool`: against the scratch project and the shared
 * instance's own ledgers. The ledgers are named outright because a run started
 * from a Session card inherits that card's, which would win.
 */
function cli(): ArcFixtureOpts {
  const instanceDir = join(scratch?.dataRoot ?? "", "Tug/instances", INSTANCE_ID);
  return {
    binaryRoot: CHECKOUT,
    env: {
      ...scratch?.cli.env,
      TUG_INSTANCE_ID: INSTANCE_ID,
      TUG_SESSIONS_DB: join(instanceDir, "sessions.db"),
      TUG_CHANGES_DB: join(instanceDir, "changes.db"),
      TUG_SESSION_INDEX_DB: join(instanceDir, "session_index.db"),
    },
  };
}

/** Turns of one slow message each: what every stage on the card "says". */
function stageTurns(): unknown {
  return {
    schemaVersion: TUGCODE_TRANSCRIPT_SCHEMA_VERSION,
    tugcodeVersion: "stub",
    paceMs: TURN_PACE_MS,
    turns: Array.from({ length: TURNS }, (_, index) => {
      const at = { msg_id: `at1046-msg-${index}`, block_index: 0, ipc_version: 2 };
      const words = Array.from({ length: TURN_DELTAS }, (_unused, i) => `word${i} `);
      const text = { ...at, type: "assistant_text", seq: index };
      return {
        index,
        outputs: [
          { ...at, type: "content_block_start", kind: "text" },
          ...words.map((word, rev) => ({ ...text, rev, text: word, is_partial: true, status: "partial" })),
          { ...text, rev: TURN_DELTAS, text: words.join(""), is_partial: false, status: "complete" },
          { type: "turn_complete", msg_id: at.msg_id, seq: index + 1, result: "success", ipc_version: 2 },
        ],
      };
    }),
  };
}

beforeAll(() => {
  if (!SHOULD_RUN) return;
  // How long a card must be idle before the wheel acts. The default five
  // seconds, waited three times, would outlast the file's budget.
  scratch = makeArcScratchRepo({
    prefix: "at1046",
    checkout: CHECKOUT,
    files: { ".tugtool/config.toml": "[tugtool.arc]\nidle_settle_secs = 0\n" },
  });
  // The documents a door leaves for a plain arc, and no worktree: the wheel
  // makes that when it seats the first stage.
  disarmAutoreplay(projectDir(), ARC);
  writeFileSync(arcBriefPath(projectDir(), ARC), "# A brief\n\nOne small thing.\n");
  writeFileSync(arcTasksPath(projectDir(), ARC), fixturePlanDocument(1));
  stubDir = stubDirectory();
  writeFileSync(join(stubDir, `${SID}.json`), JSON.stringify(stageTurns()));
  tugbankPath = mkTempTugbank();
  seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmSync(claudeProjectDir(projectDir()), { recursive: true, force: true });
  rmArcScratchRepo(scratch);
  rmTempTugbank(tugbankPath);
});

const settle = (ms = 200): Promise<unknown> => new Promise((r) => setTimeout(r, ms));

/**
 * Launch on the shared instance with card `A` on the deck, and close after.
 * The first launch puts the card there. The later ones boot from the deck that
 * launch saved, as a restart does: a deck seeded into a running page brings its
 * cards back by another road, which never lost a line.
 */
async function launched(phase: "open" | "arc" | "return", drive: (app: App) => Promise<void>): Promise<void> {
  const app = await launchTugApp({
    testName: `at1046-arc-keeps-its-line-${phase}`,
    instanceId: INSTANCE_ID,
    env: {
      TUGBANK_PATH: tugbankPath,
      TUG_DATA_DIR: scratch?.dataRoot ?? "",
      [STUB_TRANSCRIPT_DIR_ENV]: stubDir,
    },
    persistInTestMode: true,
    restoreInTestMode: true,
  });
  try {
    await app.enableDeckTrace(true);
    if (phase === "open") {
      await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
    }
    await app.waitForCondition<boolean>(
      `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
      { timeoutMs: 30_000 },
    );
    await drive(app);
  } finally {
    await app.close();
  }
}

interface LineFacts {
  tugSessionId: string;
  lineId: string;
  tag: string | null;
}

/** The card's line and callsign, once it is bound and seated on `seated`. */
async function lineFacts(app: App, seated: string): Promise<LineFacts> {
  try {
    await app.waitForCondition<boolean>(
      `(function(){
         try {
           var facts = window.__tug.cardLineFacts("A");
           return facts.lineId.length > 0 && facts.tag !== null && facts.tugSessionId === ${JSON.stringify(seated)};
         } catch (e) { return false; }
       })()`,
      { timeoutMs: 8_000 },
    );
  } catch (error) {
    const facts = await app.evalJS<string>(
      `(function(){ try { return JSON.stringify(window.__tug.cardLineFacts("A")); } catch (e) { return String(e); } })()`,
    );
    throw new Error(`at1046: card A never sat on ${seated} (${facts}): ${String(error)}`);
  }
  const { tugSessionId, lineId, tag } = await app.evalJS<LineFacts>(`window.__tug.cardLineFacts("A")`);
  return { tugSessionId, lineId, tag };
}

/**
 * Wait until the session is on the instance's ledger. The card is bound before
 * that, and an app closed in between has no session to bring back.
 */
async function sessionIsRecorded(): Promise<void> {
  const deadline = Date.now() + 5_000;
  for (;;) {
    try {
      tugtool(["session", "find", SID], { cwd: projectDir(), ...cli() });
      return;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await settle(100);
    }
  }
}

/** Wait until the deck holding card `A` is saved, for the next launch to boot from. */
async function deckIsSaved(): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!JSON.stringify(tugbankRead(tugbankPath, "dev.tugapp.deck.layout", "layout")).includes("session")) {
    if (Date.now() >= deadline) throw new Error("at1046: the deck was never saved");
    await settle(100);
  }
}

/** Run a `tugtool` verb on the arc, as the stage's model would. */
function arcVerb(...args: string[]): void {
  tugtool(["arc", ...args], { cwd: projectDir(), ...cli() });
}

interface ArcReading {
  stages: { stage: string; session_id: string }[];
  stopped: [string, string] | null;
  done: boolean;
}

/** Wait until the arc's record satisfies `holds`; a stop fails the wait at once. */
async function arcReaches(what: string, holds: (arc: ArcReading) => boolean): Promise<ArcReading> {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const out = JSON.parse(
      tugtool(["arc", "record", ARC, "--json"], { cwd: projectDir(), ...cli() }),
    ) as { data: { arc: ArcReading | null } };
    const arc = out.data.arc;
    if (arc !== null && holds(arc)) return arc;
    if (arc !== null && arc.stopped !== null) {
      throw new Error(`at1046: the arc stopped before ${what} — ${arc.stopped.join(": ")}`);
    }
    if (Date.now() >= deadline) throw new Error(`at1046: no ${what} within a minute: ${JSON.stringify(arc)}`);
    await settle(100);
  }
}

const segmentOf = (arc: ArcReading, stage: string): string =>
  arc.stages.find((s) => s.stage === stage)?.session_id ?? "";

/** The subject of the base's newest commit. */
function baseTip(): string {
  return Bun.spawnSync(["git", "-C", projectDir(), "log", "-1", "--format=%s", "main"]).stdout.toString().trim();
}

/** Replace what the composer holds with `text`. */
async function typeInComposer(app: App, text: string): Promise<void> {
  await app.body("A").nativeClickAtElement(EDITOR);
  await settle();
  await app.nativeKey("a", ["cmd"]);
  await app.nativeKey("Delete");
  await app.nativeType(text);
  await settle();
}

/** Whether `selector` comes to match in the card within `timeoutMs`. */
async function appears(app: App, selector: string, timeoutMs: number): Promise<boolean> {
  try {
    await app.body("A").waitForCondition<boolean>(
      `document.querySelector(${JSON.stringify(selector)}) !== null`,
      { timeoutMs },
    );
    return true;
  } catch {
    return false;
  }
}

/** Join the finished arc from the card: the offer it raises, or `/arc-join`. */
async function joinFromTheCard(app: App): Promise<void> {
  let open = await appears(app, JOIN_BUTTON, 10_000);
  for (let attempt = 0; !open && attempt < 4; attempt += 1) {
    await typeInComposer(app, `/arc-join ${ARC}`);
    // The completion popup takes the first Return otherwise.
    await app.nativeKey("Escape");
    await settle();
    await app.nativeKey("Return", ["cmd"]);
    open = await appears(app, JOIN_BUTTON, 8_000);
  }
  expect(open, "the card stands in join mode").toBe(true);
  expect(await appears(app, READY, 30_000), "the audited arc is ready to join").toBe(true);
  const before = baseTip();
  await typeInComposer(app, "Land the at1046 arc");
  await app.nativeKey("Return", ["cmd"]);
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline && baseTip() === before) await settle(250);
  expect(baseTip(), "the join landed on the base").toContain("Land the at1046 arc");
}

/** Wait until the arc run in the card's title reads `text`, or is gone for `null`. */
async function titleArcReads(app: App, text: string | null): Promise<void> {
  await app.body("A").waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(MASTHEAD)}) !== null &&
     (document.querySelector(${JSON.stringify(`${MASTHEAD} [data-slot="session-identity-arc"]`)})?.textContent?.trim() ?? null) === ${JSON.stringify(text)}`,
    { timeoutMs: 15_000 },
  );
}

/** The join receipt's arc line, once the transcript shows one. */
async function joinReceipt(app: App): Promise<string> {
  expect(await appears(app, JOIN_RECEIPT, 30_000), "the transcript shows the join receipt").toBe(true);
  return app.body("A").evalJS<string>(
    `(document.querySelector(${JSON.stringify(`${JOIN_RECEIPT} .join-receipt-identity`)})?.textContent ?? "").trim()`,
  );
}

describe.skipIf(!SHOULD_RUN)("AT1046: an arc stays in the conversation that opened it", () => {
  test(
    "a card restarted before its first prompt runs an arc to its join, and a second restart shows the receipt under the same callsign",
    async () => {
      let opened: LineFacts = { tugSessionId: "", lineId: "", tag: null };
      let audit = "";

      // ── A new session, sent nothing. ──
      await launched("open", async (app) => {
        await app.spawnSessionNew("A", { tugSessionId: SID, projectDir: projectDir() });
        await sessionIsRecorded();
        await deckIsSaved();
        opened = await lineFacts(app, SID);
        note(`at1046 opened: ${JSON.stringify(opened)}`);
      });

      // ── Restarted, and an arc run from it through its join. ──
      await launched("arc", async (app) => {
        expect(await lineFacts(app, SID), "the restart kept the line and the callsign").toEqual(opened);
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        await typeInComposer(app, `/shell ${tugtoolPath(CHECKOUT)} arc run ${ARC}`);
        await app.nativeKey("Enter", ["cmd"]);
        const implement = segmentOf(
          await arcReaches("the implement stage", (arc) => segmentOf(arc, "implement") !== ""),
          "implement",
        );
        expect((await lineFacts(app, implement)).lineId, "the implement stage joined the card's line").toBe(
          opened.lineId,
        );
        arcVerb("step", ARC, "start", "1", "--through", "1");
        writeFileSync(join(arcWorktreePath(projectDir(), ARC), "one.txt"), "the one round\n");
        commitRound(projectDir(), ARC, `tugarc(${ARC}): Land the one round`, cli());
        arcVerb("step", ARC, "done", "1");

        audit = segmentOf(await arcReaches("the audit stage", (arc) => segmentOf(arc, "audit") !== ""), "audit");
        arcVerb("mark", ARC, "audited");
        await arcReaches("the end of the audit", (arc) => arc.done);
        await titleArcReads(app, `^${ARC}`);
        await joinFromTheCard(app);
        await titleArcReads(app, null);
        const receipt = await joinReceipt(app);
        note(`at1046 joined: ${JSON.stringify({ implement, audit, receipt })}`);
        expect(receipt).toContain(ARC);

        // What Claude Code would have left on disk for each stage.
        const transcripts = claudeProjectDir(projectDir());
        mkdirSync(transcripts, { recursive: true });
        for (const id of [implement, audit]) {
          writeFileSync(join(transcripts, `${id}.jsonl`), oneTurnSessionJsonl(projectDir(), id));
        }
      });

      // ── Restarted again: the same conversation, holding what it did. ──
      await launched("return", async (app) => {
        const back = await lineFacts(app, audit);
        note(`at1046 back: ${JSON.stringify(back)}`);
        expect(back.lineId, "the card is on the line it opened").toBe(opened.lineId);
        expect(back.tag, "under the callsign it opened with").toBe(opened.tag);
        await restoreSettled(app, "A");
        expect(await joinReceipt(app), "with the arc's receipt").toContain(ARC);
      });
    },
    TEST_TIMEOUT_MS,
  );
});
