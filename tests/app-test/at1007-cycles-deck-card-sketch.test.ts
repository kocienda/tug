/**
 * AT1007: what an opened sketch holds on the full-size Cycles & Arcs card.
 *
 *   1. It has its rows, each at least 26 px tall, and its full text, and Copy
 *      puts that text on the pasteboard as it was written.
 *   2. An earlier version opens in place, and the frame grows to hold it.
 *   3. A `Followed by` letter opens the sketch it names. That one's proposal
 *      offers two answers, and a press on one settles it in the record.
 *   4. Drop, at the leading edge, drops a sketch no entry came from, which then
 *      says so and offers Drop no more.
 *
 * @covers tugdeck/src/components/arcs/cycles-card.tsx
 * @covers tugdeck/src/components/arcs/cycles-card-detail.tsx
 * @covers tugdeck/src/components/arcs/cycles-card-detail.css
 * @covers tugdeck/src/components/arcs/cycles-card-rows.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-sketch.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type BodyApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import { makeArcScratchRepo, rmArcScratchRepo, rmScratchSession, seedScratchSession, tugtool, type ArcScratchRepo } from "./arc-fixture";
import { restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001007";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
const DETAIL = '[data-slot="cycles-card-opened"]';
const COPY = `${DETAIL} [data-slot="cycles-card-mark-copy"]`;
const PROPOSAL = `${DETAIL} [data-slot="cycle-sketch-proposal"]`;
const VERSIONS = `${DETAIL} [data-slot="cycle-sketch-versions"]`;
const DROP = `${DETAIL} [data-slot="cycle-surface-drop"] button`;
const NOTHING_COPIED = "at1007-nothing-copied";

const EARLIER = "Say what is wanted.\n\nThe first shape of it.\n";
const TEXT = "Read a sketch where it stands.\n\nIts whole text is on the card.\n\n- One part of it.\n- Another part.\n";

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";

const run = (args: string[], stdin?: string): string =>
  tugtool(args, {
    cwd: scratch?.repo ?? "",
    binaryRoot: scratch?.cli.binaryRoot,
    env: scratch?.cli.env,
    stdin,
  }).trim();

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({
    prefix: "at1007",
    checkout: CHECKOUT,
    files: { "briefs/one.md": "# First brief\n\nWhat the first brief says.\n" },
  });
  fixtureDir = seedScratchSession(scratch.repo, SID);
  // `sketch record` prints "sketch <id> v1 (minted)"; the id is its second word.
  const sketch = (text: string, more: string[] = []): string => run(["sketch", "record", ...more], text).split(/\s+/)[1] ?? "";
  const first = sketch(EARLIER);
  sketch(TEXT, ["--id", first]);
  const second = sketch("Want something else.\n\nNothing came of it.\n");
  const id = run(["cycle", "create", "--name", "at1007"]);
  run(["cycle", "add-sketch", id, first]);
  run(["cycle", "add-sketch", id, second]);
  run(["cycle", "add-entry", id, "--brief", "briefs/one.md", "--from", "A"]);
  run(["cycle", "propose", id, "B", "--reason", "It asks for another thing."]);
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
        size: { width: 760, height: 680 },
        cardIds: ["B"],
        activeCardId: "B",
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
  };
}

interface Detail {
  title: string;
  standing: string;
  /** Each row's name and what it says, in order. */
  rows: [string, string][];
  /** The shortest row, in px. */
  shortest: number;
  text: string;
  /** How far the frame's inside stands past the detail's height, in px. */
  spare: number;
  proposal: string[];
  /** Drop's distance from the rows' leading edge, in px; null with no Drop. */
  dropAt: number | null;
}

const READ = `(() => {
  const d = document.querySelector('${DETAIL}');
  const said = (s) => d.querySelector('[data-slot="' + s + '"]')?.textContent ?? "";
  const cells = Array.from(d.querySelectorAll("dd[data-row]"));
  const drop = document.querySelector('${DROP}');
  const rows = d.querySelector('[data-slot="cycles-card-mark-rows"]').getBoundingClientRect();
  return {
    title: said("cycles-card-mark-title"),
    standing: said("cycles-card-mark-standing"),
    rows: cells.map((el) => [el.dataset.row, el.textContent]),
    shortest: Math.min(...cells.map((el) => el.getBoundingClientRect().height)),
    text: said("session-arc-record-text"),
    spare: d.closest('[data-slot="cycle-map-under"]').offsetHeight - d.closest('[data-slot="cycle-map-under-frame"]').offsetHeight - 9,
    proposal: Array.from(document.querySelectorAll('${PROPOSAL} button')).map((el) => el.textContent.trim()),
    dropAt: drop === null ? null : drop.getBoundingClientRect().left - rows.left,
  };
})()`;

/** The mark `key` stands open at its full width, still, and what it holds. */
async function opened(card: BodyApp, key: string): Promise<Detail> {
  await card.waitForCondition<boolean>(
    `(() => {
      const f = document.querySelector('[data-slot="cycle-map-under"]');
      if (f === null || f.dataset.key !== "${key}") return false;
      const r = f.getBoundingClientRect();
      const at = [r.left, r.top, r.width, r.height].join();
      const was = window.__at1007;
      if (was === undefined || was.at !== at) window.__at1007 = { at, since: performance.now() };
      return f.offsetHeight === f.firstElementChild.offsetHeight + 9 && was !== undefined && was.at === at && performance.now() - was.since > 150;
    })()`,
    { timeoutMs: 5000 },
  );
  return card.evalJS<Detail>(READ);
}

const pasteboard = (): string => Bun.spawnSync(["pbpaste"]).stdout.toString();
const putOnPasteboard = (text: string): void => {
  Bun.spawnSync(["pbcopy"], { stdin: Buffer.from(text) });
};

describe.skipIf(!SHOULD_RUN)("AT1007: an opened sketch on the full-size Cycles & Arcs card", () => {
  test(
    "holds its rows, its text to copy, its versions, a proposal to answer, and Drop",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1007-cycles-deck-card-sketch",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({ state: deck(), focusCardId: "A" } as Parameters<typeof app.seedDeckState>[0]);
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: scratch?.repo ?? "" });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        const card = app.body("B");
        await card.waitForCondition<boolean>(
          `document.querySelectorAll('[data-slot="cycles-card"] button[data-key][data-mark]').length === 3`,
          { timeoutMs: 15_000 },
        );

        await card.nativeClickAtElement(`[data-slot="cycles-card"] button[data-key="sA"]`);
        const first = await opened(card, "sA");
        note("at1007 first", JSON.stringify(first));
        expect(first.title).toBe("Read a sketch where it stands.");
        expect(first.rows.map(([name]) => name)).toEqual(["Cycle", "Followed by", "Entries"]);
        expect(first.rows[2]![1]).toBe("1 · First brief");
        expect(first.shortest).toBeGreaterThanOrEqual(26);
        for (const words of ["Read a sketch where it stands.", "Its whole text is on the card.", "Another part."]) {
          expect(first.text).toContain(words);
        }
        expect(first.dropAt, "a sketch an entry came from has no Drop").toBeNull();

        const before = pasteboard();
        try {
          putOnPasteboard(NOTHING_COPIED);
          await card.nativeClickAtElement(COPY);
          for (const deadline = Date.now() + 3000; pasteboard() === NOTHING_COPIED && Date.now() < deadline; ) await Bun.sleep(50);
          expect(pasteboard().trim()).toBe(TEXT.trim());
        } finally {
          putOnPasteboard(before);
        }

        // An earlier version opens where it is listed.
        const tall = `document.querySelector('${DETAIL}').offsetHeight`;
        const shut = await card.evalJS<number>(tall);
        await card.nativeClickAtElement(`${VERSIONS} button`);
        await card.waitForCondition<boolean>(
          `document.querySelector('${VERSIONS}').textContent.includes("The first shape of it.")`,
          { timeoutMs: 3000 },
        );
        const grown = await opened(card, "sA");
        expect(await card.evalJS<number>(tall)).toBeGreaterThan(shut);
        expect(Math.abs(grown.spare), "the frame holds the whole of it").toBeLessThanOrEqual(1);

        // The sketch that follows it, with a proposal waiting.
        await card.nativeClickAtElement(`${DETAIL} [data-to="sB"]`);
        const second = await opened(card, "sB");
        note("at1007 second", JSON.stringify(second));
        expect(second.title).toBe("Want something else.");
        expect(second.rows.map(([name]) => name)).toEqual(["Cycle", "Follows", "Entries"]);
        expect(second.rows[2]![1]).toBe("None yet");
        expect(second.proposal).toEqual(["Make it a want of its own", "Keep following A"]);
        expect(second.dropAt).not.toBeNull();
        expect(Math.abs(second.dropAt!), "Drop is at the leading edge").toBeLessThanOrEqual(1);
        await card.nativeClickAtElement(`${PROPOSAL} button:last-of-type`);
        await card.waitForCondition<boolean>(`document.querySelector('${PROPOSAL}') === null`, { timeoutMs: 8000 });

        await opened(card, "sB");
        await card.nativeClickAtElement(DROP);
        await card.waitForCondition<boolean>(`document.querySelector('${DROP}') === null`, { timeoutMs: 8000 });
        const dropped = await opened(card, "sB");
        expect(dropped.standing).toContain("Dropped.");
        expect(dropped.rows.map(([name]) => name)).toEqual(["Cycle", "Follows"]);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
