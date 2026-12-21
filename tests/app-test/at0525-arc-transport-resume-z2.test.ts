/**
 * at0525-arc-transport-resume-z2.test.ts — the `ARC` placard's footer is the
 * arc's verb row, and Resume there picks the arc back up.
 *
 * ## Why this exists
 *
 * The placard is the reading a card gives of its own arc, reached by clicking
 * the Z2 work cell. It was a reading and nothing else: its one exit was
 * `Show in Changes`, so a user looking straight at a stopped arc had to leave
 * the placard, find the shade, and read a receipt to get back into the work.
 * [D178] puts the transport the Arcs card's row wears into the footer, and the
 * verb row puts the rest of the arc's verbs beside it in the same order and
 * form — the next step, Changes, then Unbind and Discard — and this file is
 * the claim that the second surface really is the first one: one component,
 * one derivation, every mount.
 *
 * Resume rather than Stop, because Resume is the face that proves the actor
 * rule. A stopped arc keeps its binding ([F10]), so the press acts as the
 * bound card — which is this card — and the placard never has to reach for a
 * followed card it does not have.
 *
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-popovers.tsx
 * @covers tugdeck/src/components/tugways/cards/session-cycle-shade.tsx
 * @covers tugdeck/src/components/arcs/arc-verb-row.tsx
 * @covers tugdeck/src/lib/arc-verbs.ts
 * @covers tugdeck/src/lib/arc-transport.ts
 * @covers tugdeck/src/lib/arc-press-store.ts
 * @covers tugrust/crates/tugcast/src/arc_api.rs
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import { restoreSettled } from "./overlay-fixture";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
} from "./_harness/tugbank-helpers";
import {
  createArc,
  arcBriefPath,
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  shellUntil,
  tugtool,
  tugtoolPath,
  type ArcScratchRepo,
} from "./arc-fixture";
import { ARC_ENTRY_VERBS, openArcEntry } from "./arc-entry-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

/** Minted per run, for the reason at0496 gives: a fixed id lets another live
 *  instance's stale row answer `arc bind` for this run. */
const SID = randomUUID();
const CARD = '[data-card-id="A"]';

/** The Z2 ARC cell. */
const CELL = `${CARD} [data-slot="status-cell"][data-priority="arc"]`;
/** The shade's pinned foot, where the arc's verbs stand under every page. */
const PLACARD = ARC_ENTRY_VERBS;
/** The footer's transport — its verb row's first slot. */
const TRANSPORT = `${PLACARD} [data-slot="arc-verb"]:is([data-verb="start"], [data-verb="stop"], [data-verb="resume"])`;
const transportWith = (verb: string): string => `${TRANSPORT}[data-verb="${verb}"]`;

const ARC_NAME = "at0525-resume";
const BRIEF_BODY = "# A brief\n\nSome prose the arc opens on.\n";

/** This checkout — the build under test, and never the tree an arc is cut in. */
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
const projectDir = (): string => scratch?.repo ?? "";

beforeAll(() => {
  if (!SHOULD_RUN) return;
  scratch = makeArcScratchRepo({ prefix: "at0525", checkout: CHECKOUT });
  createArc(projectDir(), ARC_NAME, "at0525 resume fixture", scratch.cli);
  writeFileSync(arcBriefPath(projectDir(), ARC_NAME), BRIEF_BODY);
  fixtureDir = seedScratchSession(projectDir(), SID);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

// Kept local: every file's `arcReport` reads the fields its own arc assertions
// need, so the name is shared and the function is not.
/** What `tugtool arc record --json` says about the arc. */
function arcReport(): {
  stopped: [string, string] | null;
  resume: string | null;
  dispatched: string | null;
  stages: string[];
} {
  const out = JSON.parse(
    tugtool(["arc", "record", ARC_NAME, "--json"], {
      cwd: projectDir(),
      binaryRoot: CHECKOUT,
      env: scratch?.cli.env,
    }),
  ) as {
    data: {
      arc: {
        stopped: [string, string] | null;
        resume: string | null;
        dispatched: string | null;
        stages: Array<{ stage: string }>;
      } | null;
    };
  };
  const arc = out.data.arc;
  if (arc === null) {
    return { stopped: null, resume: null, dispatched: null, stages: [] };
  }
  return {
    stopped: arc.stopped,
    resume: arc.resume,
    dispatched: arc.dispatched,
    stages: arc.stages.map((line) => line.stage),
  };
}

async function pollUntil<T>(
  probe: () => T,
  settled: (value: T) => boolean,
  timeoutMs = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last = probe();
  while (!settled(last) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    last = probe();
  }
  return last;
}

describe.skipIf(!SHOULD_RUN)("AT0525: Resume in the ARC placard's footer", () => {
  test(
    "the placard offers Resume on a stopped arc, and the press picks it up",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at0525-arc-transport-resume-z2",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      const cli = tugtoolPath(CHECKOUT);
      try {
        await app.enableDeckTrace(true);
        await app.seedDeckState({ state: sessionCardShape(), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        // The resume's reveal raises the restore gate after engine ready, and
        // the gate takes the keyboard: the `/shell` line typed under it goes
        // to the overlay a key at a time.
        await restoreSettled(app, "A");

        // Both verbs on one shell line, as `at0476` runs them and for the same
        // reason: a live arc on an idle card is a rotating arc, and a tick
        // between the two would put the interruption somewhere else.
        await shellUntil(
          app,
          `${cli} arc run ${ARC_NAME} && ${cli} arc stop ${ARC_NAME}`,
          "you stopped it",
        );

        // ── The Z2 cell raises the arc shade ──────────────────────────────
        //
        // The cell reads ARC with no arc too, and only a bound arc shows this
        // frame — so the wait is on the arc's own reading standing in the
        // cell rather than on the cell's presence or its label.
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(`${CELL} [data-slot="session-telemetry-arc-value"]`)}) !== null`,
          { timeoutMs: 30_000 },
        );
        await app.body("A").click(CELL);
        // The shade is the card's own surface, so it stands in its body. The
        // arc is on no cycle, so the shade draws the cycle of one it is about
        // to be, and its entry opens on a press to show the arc's frame.
        await openArcEntry(app, "A", 30_000);
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(PLACARD)}) !== null`,
          { timeoutMs: 30_000 },
        );

        // ── And its footer is the verb row, closed by Resume ──────────────
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(transportWith("resume"))}) !== null`,
          { timeoutMs: 30_000 },
        );
        const offered = await app.body("A").evalJS<string>(
          `(() => {
             const footer = document.querySelector(${JSON.stringify(
               PLACARD,
             )});
             const verbs = Array.from(
               footer.querySelectorAll('[data-slot="arc-verb"]'),
             );
             const button = footer.querySelector('[data-slot="arc-verb"][data-lead="true"]');
             // The exit. On the cycle shade the next step stands last, at the
             // trailing edge, and every other verb before it
             // (briefs/cycle-shade-pages-brief.md [R07]).
             const exit = footer.querySelector('[data-slot="arc-verb"][data-verb="changes"]');
             return JSON.stringify({
               kinds: verbs.map((b) => b.getAttribute("data-verb")),
               verb: button.getAttribute("data-verb"),
               refused: button.getAttribute("data-refused"),
               text: (button.textContent || "").trim(),
               exitText: (exit.textContent || "").trim(),
               exitLabel: exit.getAttribute("aria-label"),
               exitTipped: exit.hasAttribute("data-tug-tip"),
               last: verbs[verbs.length - 1] === button,
             });
           })()`,
        );
        note("at0525 the placard's footer control", offered);
        const face = JSON.parse(offered) as {
          kinds: string[];
          verb: string;
          refused: string | null;
          text: string;
          exitText: string;
          exitLabel: string | null;
          exitTipped: boolean;
          last: boolean;
        };
        expect(face.verb).toBe("resume");
        expect(face.text).toBe("Resume");
        // The exit is the Changes verb, drawn as its icon on the shade: its
        // word stands in the bubble it wears, never in the button, so nothing
        // in the row moves under the pointer ([D241]), and the reader with no
        // eyes hears the whole sentence.
        expect(face.exitText).toBe("");
        expect(face.exitTipped).toBe(true);
        expect(face.exitLabel ?? "").toContain("in Changes");
        expect(face.last, "the next step stands last on the shade").toBe(true);
        // The order every arc surface keeps ([B02]) for the verbs before the
        // next step: the view, then the housekeeping verbs — and this card
        // holds the arc, so its binding verb reads Unbind. Discard closes
        // them, and the next step, which the cycle shade sets at the trailing
        // edge ([R07] reverses [B02] there alone), closes the row.
        expect(face.kinds.slice(0, 2)).toEqual(["changes", "unbind"]);
        expect(face.kinds.slice(-2)).toEqual(["discard", "resume"]);
        // The arc kept its binding through the stop, so the bound card is this
        // card and there is nothing to refuse.
        expect(face.refused).toBeNull();
        note("at0525 placard with the Resume", (await app.screenshot()).path);

        // The shade rises on a transform, so the press waits for it to stand
        // on the slot's bottom edge. The arc's frame is in its entry, in the
        // cycle body's list, which is the one part of the shade that scrolls;
        // the list is scrolled to centre the button, and then what is under
        // the point the press will land on is read.
        await app.body("A").waitForCondition<boolean>(
          `(() => {
             const shade = document.querySelector('${CARD} [data-slot="session-arc-shade"]');
             const slot = document.querySelector('${CARD} .session-view-slot');
             if (shade === null || slot === null) return false;
             return Math.abs(shade.getBoundingClientRect().bottom - slot.getBoundingClientRect().bottom) <= 1;
           })()`,
          { timeoutMs: 10_000 },
        );
        // The verbs stand in the shade's pinned foot, outside its scroller,
        // so nothing is scrolled to reach Resume.
        const hit = await app.body("A").evalJS<{ onButton: boolean; under: string; button: string; shade: string }>(
          `(() => {
             const button = document.querySelector(${JSON.stringify(transportWith("resume"))});
             const shade = document.querySelector('${CARD} [data-slot="session-arc-shade"]');
             const r = button.getBoundingClientRect();
             const s = shade.getBoundingClientRect();
             const under = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
             const box = (b) => [b.left, b.top, b.right, b.bottom].map((n) => Math.round(n)).join(",");
             return {
               onButton: under !== null && button.contains(under),
               under: under === null ? "nothing" : under.tagName.toLowerCase() + "." + String(under.className).split(" ")[0] + "[" + (under.getAttribute("data-slot") ?? "") + "]",
               button: box(r),
               shade: box(s),
             };
           })()`,
        );
        note("at0525 what the press lands on", JSON.stringify(hit));
        expect(hit.onButton, "Resume is in view and on top in the raised shade").toBe(true);
        await app.body("A").nativeClickAtElement(transportWith("resume"));

        // ── The record is the reading, and it is a moving target ──────────
        //
        // The press clears the stop and asks for the stopped stage again, and
        // the runner is then free to rotate it — so the claim about *which*
        // stage was asked for accepts any of the three shapes that fact wears
        // as the rotation proceeds. Pinning only the first would pin a race.
        const after = await pollUntil(
          () => arcReport(),
          (report) => report.stopped === null,
        );
        note("at0525 arc after the press", JSON.stringify(after));
        expect(after.stopped).toBeNull();
        const askedForDevise =
          after.resume === "devise" ||
          after.dispatched === "devise" ||
          after.stages.includes("devise");
        expect(askedForDevise).toBe(true);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
