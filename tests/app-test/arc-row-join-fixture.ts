/**
 * arc-row-join-fixture.ts — the scratch repository, the launch and the
 * helpers the at0683-arc-row-join-* files share: Join… on an arc row is a door
 * onto the bound card's join mode, and only that card's own Join lands.
 *
 * The fixture is at0496's — a scratch repository with one landable round and a
 * clean merge, resolved by a no-op — bound to card `A`. Each file builds its
 * own from the same seed, so each launch fits its own budget.
 *
 * The proof of a landing is the **base's git log**: the squash commit carrying
 * the draft's subject. A press that only opens the room leaves the log as it
 * was, which is how "nothing sent" is read.
 *
 * @module tests/app-test/arc-row-join-fixture
 */

import { randomUUID } from "node:crypto";
import { realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { note, type App, type BodyApp } from "./_harness";
import { sessionCardShape } from "./_harness/shapes";
import {
  bindArc,
  makeJoinScratchRepo,
  rmJoinScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type JoinScratchRepo,
} from "./arc-fixture";

export const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
export const TEST_TIMEOUT_MS = 240_000;

/** Minted per run, for the reason at0496 gives: a fixed id lets another live
 *  instance's stale row answer `arc bind` for this run. */
export const SID = randomUUID();
export const ARC = "at0683-work";
export const DRAFT_SUBJECT = "at0683 join draft";
const DRAFT_MESSAGE = `${DRAFT_SUBJECT}\n\nLanded by the bound card's own Join.`;

/** Selectors inside a session card's page, with no card id: a card the row
 *  reopens is minted a fresh id. */
export const SHEET = `.session-view-pane[data-view="changes"] [data-slot="tug-sheet"]`;
export const LANE = `${SHEET} [data-slot="session-changes-arc-lane"]`;
export const LANE_ROW = `${LANE} [data-slot="session-changes-arc-row"][data-arc="${ARC}"]`;
export const LANE_JOIN = `${LANE_ROW} [data-slot="arc-verb"][data-verb="join"]`;
export const EDITOR = `[data-slot="tug-text-editor"] .cm-content`;
/** The composer's Join (⇧↑) — the button join mode puts in Z5. */
export const COMPOSER_JOIN = `.prompt-entry-commit-button[aria-label="Join"]`;
/** The join register reading `ready`: the offer stands and the gate admits it. */
export const READY = `[data-slot="arc-join-register"][data-word="ready"]`;

export const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));

export let scratch: JoinScratchRepo | null = null;
let fixtureDir = "";
export const projectDir = (): string => scratch?.repo ?? "";

export const settle = (ms = 200): Promise<unknown> => new Promise((r) => setTimeout(r, ms));

export function seedArcRowJoinScratch(prefix: string): void {
  if (!SHOULD_RUN) return;
  scratch = makeJoinScratchRepo({
    prefix,
    arc: ARC,
    description: "at0683 fixture (a round to land)",
    checkout: CHECKOUT,
    file: "subject.txt",
    fork: "at0683 the arc's file\n",
    base: "at0683 the base's own file\n",
    arcBody: "at0683 the arc rewrote it\n",
    cleanMerge: true,
    resolver: "#!/bin/sh\nexit 0\n",
  });
  fixtureDir = seedScratchSession(projectDir(), SID);
}

export function rmArcRowJoinScratch(): void {
  if (!SHOULD_RUN) return;
  rmJoinScratchRepo(scratch);
  rmScratchSession(fixtureDir);
}

/** Seed the deck (card `A` alone unless `state` says more), resume the
 *  scratch session in `A`, and bind it to the arc.
 *  The binding frame goes to the card's own page as well as the shell, since
 *  the lane's binding store is the body's (at0496 says why). */
export async function launchBoundCard(
  app: App,
  state: unknown = sessionCardShape(),
): Promise<void> {
  await app.enableDeckTrace(true);
  await app.seedDeckState({ state, focusCardId: "A" });
  await app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
  );
  await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: projectDir() });
  await app.awaitEngineReady("A", { timeoutMs: 15000 });
  bindArc(projectDir(), ARC, SID, scratch?.cli ?? {});
  const bindOk = { tug_session_id: SID, arc_id: scratch?.arcId ?? "", arc_name: ARC };
  await app.dispatchControlAction("bind_arc_ok", bindOk);
  await app.body("A").evalJS<null>(
    `(window.__tug.dispatchControlAction("bind_arc_ok", ${JSON.stringify(bindOk)}), null)`,
  );
}

/**
 * Write the arc's draft into this launch's private changes ledger (at0405
 * says why it goes there), and nudge the aggregate's recompose with a file in
 * the project until `shows` reads it. The nudge is removed before returning.
 */
export async function writeDraft(
  app: App,
  page: BodyApp,
  shows: string,
): Promise<void> {
  tugtool(["draft", "set", "--owner", `arc:${ARC}`, "--message", DRAFT_MESSAGE, "--json"], {
    cwd: projectDir(),
    binaryRoot: CHECKOUT,
    env: {
      ...scratch?.cli.env,
      TUG_CHANGES_DB: join(scratch?.dataRoot ?? "", "Tug/instances", app.instanceId, "changes.db"),
    },
  });
  const nudge = join(projectDir(), "at0683-nudge.txt");
  writeFileSync(nudge, "at0683 recompose nudge\n");
  try {
    await page.waitForCondition<boolean>(shows, { timeoutMs: 30000 });
  } finally {
    rmSync(nudge, { force: true });
  }
}

/** The subject of the base's newest commit. */
export function baseSubject(): string {
  const out = Bun.spawnSync(["git", "-C", projectDir(), "log", "-1", "--format=%s"]);
  return new TextDecoder().decode(out.stdout).trim();
}

/**
 * Wait for the page to stand in join mode, then read it after a beat, so a
 * landing the press might have sent has had time to reach git: whether the
 * shade is up, whether the composer's Z5 button is Join, what the editor
 * holds, and the base's newest subject.
 */
export async function readJoinMode(
  page: BodyApp,
  before: string,
  label: string,
): Promise<{ sheet: boolean; join: boolean; editor: string; subject: string }> {
  await page.waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(SHEET)}) !== null &&
     document.querySelector(${JSON.stringify(COMPOSER_JOIN)}) !== null`,
    { timeoutMs: 30000 },
  );
  await settle(1000);
  const seen = await page.evalJS<{ sheet: boolean; join: boolean; editor: string }>(
    `({
       sheet: document.querySelector(${JSON.stringify(SHEET)}) !== null,
       join: document.querySelector(${JSON.stringify(COMPOSER_JOIN)}) !== null,
       editor: document.querySelector(${JSON.stringify(EDITOR)})?.textContent ?? "",
     })`,
  );
  const reading = { ...seen, subject: baseSubject() };
  note(`${label} after Join…: ${JSON.stringify(reading)} (base before: ${JSON.stringify(before)})`);
  return reading;
}
