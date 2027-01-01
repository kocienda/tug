/**
 * AT1006: what an opened entry holds on the full-size Cycles & Arcs card.
 *
 *   1. A running arc's entry has its rows, its verbs, and its arc's steps, which
 *      are a count until a press unfolds them, each
 *      row at least 26 px tall. A drag over its text selects it, a link and
 *      all, and Select All takes the whole of it.
 *   2. Its Discard asks first, and Cancel leaves the arc and the open mark.
 *   3. A `Needed by` link opens the entry it names, and a sketch's letter its
 *      sketch, and Escape still closes what a link opened.
 *   4. A stub says who promised it and what that brief is for, and offers Brief.
 *   5. A press on the brief's atom opens the brief in a card.
 *   6. A step, the cycle's name and the arc's, cut short, each say themselves
 *      whole on hover, as the heading over the stubs does.
 *   7. An arc stopped by the user says so in a band under the title and over the verbs, and the
 *      band holds the entry's one Resume.
 *
 * @covers tugdeck/src/components/arcs/cycles-card.tsx
 * @covers tugdeck/src/components/arcs/cycles-card-detail.tsx
 * @covers tugdeck/src/components/arcs/cycles-card-detail.css
 * @covers tugdeck/src/components/arcs/cycles-card-rows.ts
 * @covers tugdeck/src/components/arcs/arc-step-list.tsx
 * @covers tugdeck/src/components/arcs/arc-row-verbs.tsx
 * @covers tugdeck/src/components/arcs/arc-stop-mark.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-name-atom.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.css
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-opening.tsx
 * @covers tugdeck/src/components/tugways/use-read-only-text-surface.tsx
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";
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

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001006";
const ARC = "at1006-first";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
const DETAIL = '[data-slot="cycles-card-opened"]';
const CONFIRM = '[data-slot="tug-confirm-popover"]';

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
    prefix: "at1006",
    checkout: CHECKOUT,
    files: {
      "briefs/one.md": "# First brief\n\nWhat the first brief says.\n",
      "briefs/two.md": "# Second brief\n\n**Purpose:** The second is what the first makes room for.\n\nWaits.\n",
    },
  });
  fixtureDir = seedScratchSession(scratch.repo, SID);
  const recorded = run(["sketch", "record"], "# Sketch\n\nA cycle of two.\n");
  const id = run(["cycle", "create", "--name", "at1006"]);
  run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
  run(["cycle", "add-entry", id, "--brief", "briefs/one.md", "--from", "A"]);
  run(["cycle", "add-entry", id, "--brief", "briefs/two.md", "--wait", "1", "--from", "A"]);
  run(["brief", "stub", "briefs/two.md", "the docs pass"]);
  const arc = createArc(scratch.repo, ARC, "at1006 first", scratch.cli);
  recordStampedPlan(scratch.repo, ARC, arc.worktree, { ...scratch.cli, rows: 3 });
  run(["cycle", "place", ARC, "--brief", "briefs/one.md"]);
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

const mark = (key: string): string => `[data-slot="cycles-card"] button[data-key="${key}"]`;

interface Detail {
  title: string;
  standing: string;
  /** The rows' names, in order. */
  names: string[];
  /** Each row's name and what it says. */
  rows: Record<string, string>;
  /** What stands before and after it, each heading with the titles under it. */
  relations: Record<string, string[]>;
  /** How far each label's middle stands from the middle of its content's first words, in px. */
  off: number[];
  /** The distances from each label to the next, in px. */
  pitch: number[];
  /** The shortest row, in px. */
  shortest: number;
  steps: number;
  verbs: string[];
  /** Where the verbs stand from the top right corner of the mark's first line, in px: the topmost, and the last. */
  corner: { top: number; right: number; clear: number } | null;
}

const READ = `(() => {
  const d = document.querySelector('${DETAIL}');
  const said = (s) => d.querySelector('[data-slot="' + s + '"]')?.textContent ?? "";
  const cells = Array.from(d.querySelectorAll("dd[data-row]"));
  const middle = (el) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    range.selectNodeContents(walk.nextNode());
    const r = range.getClientRects()[0];
    return r.top + r.height / 2;
  };
  const labels = cells.map((el) => middle(el.previousElementSibling));
  return {
    off: cells.map((el, i) => middle(el) - labels[i]),
    pitch: labels.slice(1).map((y, i) => y - labels[i]),
    title: said("cycles-card-mark-title"),
    standing: said("cycles-card-mark-standing"),
    names: cells.map((el) => el.dataset.row),
    rows: Object.fromEntries(cells.map((el) => [el.dataset.row, el.textContent])),
    relations: Object.fromEntries(Array.from(d.querySelectorAll('[data-slot="cycle-relations"] [data-slot="cycle-entry-group"]')).map((el) => [
      el.querySelector(".cycle-entry-group-heading").textContent,
      Array.from(el.querySelectorAll(".cycle-entry-list-title")).map((t) => t.textContent),
    ])),
    shortest: cells.length === 0 ? 0 : Math.min(...cells.map((el) => el.getBoundingClientRect().height)),
    steps: d.querySelectorAll('[data-slot="arc-step"]').length,
    verbs: Array.from(d.querySelectorAll('[data-slot="cycle-arc-verbs"] button')).map((el) => el.dataset.verb ?? el.textContent.trim()),
    corner: (() => {
      const top = d.querySelector('[data-slot="cycle-mark-top"]');
      const boxes = Array.from(top?.querySelectorAll('[data-slot="cycle-arc-verbs"] button') ?? []).map((el) => el.getBoundingClientRect());
      if (boxes.length === 0) return null;
      const t = top.getBoundingClientRect();
      return {
        top: Math.max(...boxes.map((b) => b.top)) - t.top,
        right: t.right - Math.max(...boxes.map((b) => b.right)),
        clear: Math.min(...boxes.map((b) => b.left)) - top.firstElementChild.getBoundingClientRect().right,
      };
    })(),
  };
})()`;

/** The verbs are on the mark's first line, at its right edge, and clear of its title. */
function inCorner({ title, corner }: Detail): void {
  expect(corner, `${title} has verbs in its corner`).not.toBeNull();
  expect(Math.abs(corner!.top), `${title}: on the first line`).toBeLessThanOrEqual(3);
  expect(Math.abs(corner!.right), `${title}: at the right edge`).toBeLessThanOrEqual(1);
  expect(corner!.clear, `${title}: clear of the title`).toBeGreaterThanOrEqual(8);
}

/** The mark `key` stands open at its full width with the card done scrolling to it, and what it holds. */
async function opened(card: BodyApp, key: string): Promise<Detail> {
  await card.waitForCondition<boolean>(
    `(() => {
      const f = document.querySelector('[data-slot="cycle-map-under"]');
      if (f === null || f.dataset.key !== "${key}") return false;
      const r = f.getBoundingClientRect();
      const at = [r.left, r.top, r.width, r.height].join();
      const was = window.__at1006;
      if (was === undefined || was.at !== at) window.__at1006 = { at, since: performance.now() };
      return f.offsetHeight === f.firstElementChild.offsetHeight + 9 && was !== undefined && was.at === at && performance.now() - was.since > 150;
    })()`,
    { timeoutMs: 5000 },
  );
  return card.evalJS<Detail>(READ);
}

/** A Text card shows `words`. Each is a page of its own, so every one is asked. */
async function textCardShows(app: App, words: string): Promise<void> {
  for (const deadline = Date.now() + 8000; Date.now() < deadline; await Bun.sleep(50)) {
    for (const body of await app.bodies()) {
      if (body.componentId !== "text" || body.cardId === null || (body.state !== "bound" && body.state !== "ready")) continue;
      const shows = await app
        .body(body.cardId)
        .evalJS<boolean>(`(document.querySelector('[data-slot="tug-text-card-editor"] .cm-content')?.textContent ?? "").includes(${JSON.stringify(words)})`)
        .catch(() => false);
      if (shows) return;
    }
  }
  throw new Error(`no Text card showed ${JSON.stringify(words)}`);
}

describe.skipIf(!SHOULD_RUN)("AT1006: an opened entry on the full-size Cycles & Arcs card", () => {
  test(
    "says what is known of it, in text that selects, atoms and links that go, and verbs that ask",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1006-cycles-deck-card-entry",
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
          `document.querySelectorAll('[data-slot="cycles-card"] button[data-key][data-mark]').length === 4`,
          { timeoutMs: 15_000 },
        );

        // A running arc's entry.
        await card.nativeClickAtElement(mark("e1"));
        await opened(card, "e1");
        const STEPS = `${DETAIL} [data-slot="cycles-card-mark-steps"]`;
        await card.waitForCondition<boolean>(`document.querySelector('${STEPS}') !== null`, { timeoutMs: 5000 });
        const folded = await card.evalJS<string>(`document.querySelector('${STEPS}').textContent`);
        expect(folded, "the steps are folded to a count").toMatch(/^Steps · \d of 3 done$/);
        await card.nativeClickAtElement(`${STEPS} button`);
        await card.waitForCondition<boolean>(`document.querySelectorAll('${DETAIL} [data-slot="arc-step"]').length === 3`, { timeoutMs: 5000 });
        await opened(card, "e1");
        const first = await card.evalJS<Detail>(READ);
        note("at1006 first", JSON.stringify(first));
        expect(first.title).toBe("First brief");
        expect(first.standing).toContain("Running");
        expect(first.names).toEqual(["Cycle", "Arc", "Brief", "From"]);
        expect(first.rows.Cycle).toContain("at1006");
        expect(first.rows.Arc).toContain(ARC);
        expect(first.rows.Brief).toBe("one.md");
        expect(first.relations).toEqual({ "Blocking:": ["Second brief"] });
        expect(first.shortest).toBeGreaterThanOrEqual(26);
        for (const [i, off] of first.off.entries()) expect(Math.abs(off), `${first.names[i]}'s label is level with it`).toBeLessThanOrEqual(1.5);
        for (const pitch of first.pitch) expect(Math.abs(pitch - first.pitch[0]!), "the rows are evenly spaced").toBeLessThanOrEqual(0.5);
        expect(first.verbs).toContain("discard");
        inCorner(first);

        // A drag from the title to the last thing it blocks selects what is between.
        const at = await card.evalJS<{ from: { x: number; y: number }; to: { x: number; y: number } }>(`(() => {
          const t = document.querySelector('${DETAIL} [data-slot="cycles-card-mark-title"]').getBoundingClientRect();
          const l = document.querySelector('${DETAIL} [data-to="e2"] .cycle-entry-list-title').getBoundingClientRect();
          return { from: { x: t.left + 2, y: t.top + t.height / 2 }, to: { x: l.right + 20, y: l.top + l.height / 2 } };
        })()`);
        await card.nativeDrag(at.from, at.to);
        const dragged = await card.evalJS<string>(`window.getSelection().toString()`);
        note("at1006 dragged", JSON.stringify(dragged));
        for (const words of ["First brief", "Running", "Blocking:", "Second brief"]) expect(dragged).toContain(words);
        await app.nativeKey("a", ["cmd"]);
        await card.waitForCondition<boolean>(`window.getSelection().toString().includes("Steps")`, { timeoutMs: 3000 });
        await card.evalJS<boolean>(`(() => { window.getSelection().removeAllRanges(); return true; })()`);

        // What is cut short says itself whole on hover. Each part is squeezed
        // here, since how much room it has is the card's width to say.
        const cut: [trigger: string, squeezed: string, whole: string][] = [
          [`${DETAIL} [data-slot="arc-step"] .tug-popup-list-item-primary`, "", "The only step"],
          [`${DETAIL} [data-slot="cycle-atom"] .cycle-atom-name`, "", "at1006"],
          [`${DETAIL} [data-row="Arc"] .tug-arc-atom`, ".tug-session-identity-arc-name", ARC],
          [`[data-slot="cycle-map-stubs-head"] .cycle-map-shelf-words`, "", "1 stub"],
        ];
        for (const [trigger, squeezed, whole] of cut) {
          await card.evalJS<boolean>(`(() => {
            const el = document.querySelector(${JSON.stringify(trigger)});
            const part = ${JSON.stringify(squeezed)} === "" ? el : el.querySelector(${JSON.stringify(squeezed)});
            part.style.maxWidth = "20px";
            el.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
            return true;
          })()`);
          await card.waitForCondition<boolean>(
            `(document.querySelector('.tug-tooltip-content')?.textContent ?? "").includes(${JSON.stringify(whole)})`,
            { timeoutMs: 5000 },
          );
          await card.evalJS<boolean>(`(() => {
            const el = document.querySelector(${JSON.stringify(trigger)});
            const part = ${JSON.stringify(squeezed)} === "" ? el : el.querySelector(${JSON.stringify(squeezed)});
            part.style.maxWidth = "";
            return true;
          })()`);
        }

        // Discard asks, and Cancel leaves everything as it was.
        await card.nativeClickAtElement(`${DETAIL} [data-slot="arc-verb"][data-verb="discard"]`);
        await card.waitForCondition<boolean>(`document.querySelector('${CONFIRM}') !== null`, { timeoutMs: 5000 });
        await card.click(`${CONFIRM} [data-slot="tug-confirm-cancel"]`);
        await card.waitForCondition<boolean>(`document.querySelector('${CONFIRM}') === null`, { timeoutMs: 5000 });
        expect((await opened(card, "e1")).rows.Arc).toContain(ARC);

        // A link opens the entry it names, and a sketch's letter its sketch.
        await card.nativeClickAtElement(`${DETAIL} [data-to="e2"]`);
        const second = await opened(card, "e2");
        expect(second.title).toBe("Second brief");
        expect(second.relations).toEqual({ "Blocked by:": ["First brief"] });
        expect(second.verbs).toEqual(["Drop"]);
        inCorner(second);
        await card.nativeClickAtElement(`${DETAIL} [data-to="sA"]`);
        await opened(card, "sA");
        await app.nativeKey("Escape");
        await card.waitForCondition<boolean>(`document.querySelector('${DETAIL}') === null`, { timeoutMs: 5000 });

        // A stub.
        await card.nativeClickAtElement(mark("e3"));
        const stub = await opened(card, "e3");
        expect(stub.title).toBe("the docs pass");
        expect(stub.rows["Promised by"]).toBe("two.md");
        expect(stub.rows.Brief).toBeUndefined();
        expect(stub.verbs).toEqual(["Drop", "Brief"]);
        inCorner(stub);
        const pictured = join(tmpdir(), "at1006-stub.png");
        copyFileSync((await card.screenshot()).path, pictured);
        note(`screenshot: ${pictured}`);
        const PROMISED = `${DETAIL} [data-slot="arc-recap-block"]`;
        await card.waitForCondition<boolean>(`document.querySelector('${PROMISED}') !== null`, { timeoutMs: 5000 });
        const why = await card.evalJS<string[]>(`Array.from(document.querySelectorAll('${PROMISED}')).map((el) => el.innerText)`);
        expect(why.length, "promised work has the one block").toBe(1);
        expect(why[0]).toContain("The second is what the first makes room for.");
        expect(why[0]).toContain("two.md");

        await card.nativeClickAtElement(`[data-testid="cycles-card-tile"] [data-segment-value="discs"]`);
        await card.nativeClickAtElement(mark("e1"));
        await opened(card, "e1");

        // The user stops the arc: a band says so and ends in the way back.
        const log = arcLogPath(scratch?.dataRoot ?? "");
        appendArcLogLine(log, ARC, "arc-start", "briefs/one.md");
        appendArcLogLine(log, ARC, "arc-stage", "implement claude-at1006 opus");
        appendArcLogLine(log, ARC, "arc-stop", "implement stopped by user");
        const BAND = `${DETAIL} [data-slot="tug-state-mark"][data-layout="band"]`;
        await card.waitForCondition<boolean>(`document.querySelector('${BAND}') !== null`, { timeoutMs: 15_000 });
        const band = await card.evalJS<{ stop: string; text: string; under: number; standing: number; resumes: string[] }>(`(() => {
          const el = document.querySelector('${BAND}');
          return {
            stop: el.dataset.stop,
            text: el.textContent,
            under: el.getBoundingClientRect().top - document.querySelector('${DETAIL} [data-slot="cycles-card-mark-title"]').getBoundingClientRect().bottom,
            standing: document.querySelector('${DETAIL} [data-slot="cycles-card-mark-standing"]').getClientRects().length,
            resumes: Array.from(document.querySelectorAll('${DETAIL} [data-verb="resume"]')).map((v) => el.contains(v) ? "band" : "row"),
          };
        })()`);
        note("at1006 stopped", JSON.stringify(band));
        const kept = join(tmpdir(), "at1006-stopped.png");
        copyFileSync((await card.screenshot()).path, kept);
        note(`screenshot: ${kept}`);
        expect(band.stop).toBe("yours");
        expect(band.text).toContain("You stopped it");
        expect(band.text).toContain("in implement");
        expect(band.under, "the band stands clear of the title").toBeGreaterThanOrEqual(6);
        expect(band.standing, "nothing over the band still says it is running").toBe(0);
        expect(band.resumes).toEqual(["band"]);

        // The brief's atom opens the brief.
        await card.nativeClickAtElement(`${DETAIL} [data-row="Brief"] [data-slot="tug-atom-ref"]`);
        await textCardShows(app, "What the first brief says.");
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
