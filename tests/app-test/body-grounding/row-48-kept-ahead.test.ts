/**
 * row-48-kept-ahead.test.ts — a parked workspace's bound Session card whose
 * session process runs is made ahead, resumed on its page before its
 * workspace is first shown, and the first visit does not resume it again.
 *
 * A bound Session card used to wait for its workspace's first visit, when
 * the restore pass resumed it and the user saw its skeleton. Make-ahead now
 * makes one whose session is kept or whose process already runs, handing it
 * the restore pass's own resume, and that pass passes over a card already
 * handed off.
 *
 * The app launches on two workspaces, a Text card shown and a Session card
 * parked, with the make-ahead pass held so the parked card stays unmade. A
 * parked workspace's bindings come only from the ledger, so the test states
 * the ledger's row for the card (`__tug.publishCardBindings`: a session
 * with a turn, its process alive) and lets the pass go. The card's page is
 * made and ready while its workspace is still parked, already bound to the
 * ledger's session, and the visit's `restore.space_pass` resumes nothing
 * (`restore_count: 0`, `fresh_spawn_count: 0`). By the visit the page made
 * ahead has bound its session, so the pass passes over it as bound; a visit
 * that came before that binding is passed over as handed off (its
 * `ahead_count`). The session is the stub tugcode's, so a resume spawns no
 * model.
 *
 * @covers tugdeck/src/lib/body-make-ahead.ts
 * @covers tugdeck/src/lib/session-restore.ts
 */

import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { launchTugApp, note } from "../_harness";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch, tugbankWrite } from "../_harness/tugbank-helpers";
import { stubDirectory, streamingTranscript, STUB_TRANSCRIPT_DIR_ENV } from "../streaming-stub-fixture";
import { bodyOf, pollFor, sessionPane, settleFor } from "./_bodies";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

const HOME = "r48a-home";
const PARKED = "r48a-parked";
const T = "r48a-t";
const K = "r48a-k";
const ACTIVE_SPACE = "window.tugdeck.diag.getSpaces().activeSpaceId";

interface SpacePass {
  space_card_count: number;
  restore_count: number;
  fresh_spawn_count: number;
  ahead_count: number;
  unanswered_count: number;
}

const LAYOUT = {
  version: 5,
  activeSpaceId: HOME,
  spaces: [
    {
      id: HOME,
      name: "Home",
      deck: {
        cards: [{ id: T, componentId: "text", title: "T", closable: true }],
        panes: [
          {
            id: `${T}-pane`,
            position: { x: 60, y: 60 },
            size: { width: 700, height: 500 },
            cardIds: [T],
            activeCardId: T,
            title: "",
            acceptsFamilies: ["standard"],
          },
        ],
        activePaneId: `${T}-pane`,
        imposition: { kind: "one-up", sidebars: {} },
        hasFocus: true,
      },
    },
    {
      id: PARKED,
      name: "Parked",
      deck: {
        cards: [{ id: K, componentId: "session", title: "K", closable: true }],
        panes: [sessionPane(K, 0)],
        activePaneId: `${K}-pane`,
        imposition: { kind: "one-up", sidebars: {} },
      },
    },
  ],
};

describe.skipIf(!SHOULD_RUN)("body-grounding row 48: a running bound card made ahead", () => {
  test(
    "a parked bound Session card whose process runs is made ahead and not resumed again at the visit",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath);
      tugbankWrite(tugbankPath, "dev.tugapp.deck.layout", "layout", "json", JSON.stringify(LAYOUT));
      const stubDir = stubDirectory();
      const sessionId = randomUUID();
      writeFileSync(join(stubDir, `${sessionId}.json`), JSON.stringify(streamingTranscript(2, 1)));
      const projectDir = realpathSync(mkdtempSync(join(tmpdir(), "tug-r48a-project-")));
      const app = await launchTugApp({
        testName: "body-grounding-row-48-kept-ahead",
        env: { TUGBANK_PATH: tugbankPath, [STUB_TRANSCRIPT_DIR_ENV]: stubDir },
        skipAccessibilityPreflight: true,
        persistInTestMode: true,
        restoreInTestMode: true,
      });
      try {
        await app.evalJS<null>("(window.__tug.holdMakeAhead(true), null)");
        await settleFor(() => bodyOf(app, T), (b) => b?.state === "ready" && b.painted && b.visible, 30_000);
        expect(await bodyOf(app, K), "held, the parked card is not made").toBeNull();

        // ---- The ledger says its session runs; the pass goes ----
        await app.evalJS<null>(
          `(window.__tug.publishCardBindings([{
            card_id: ${JSON.stringify(K)},
            session_id: ${JSON.stringify(sessionId)},
            project_dir: ${JSON.stringify(projectDir)},
            state: "live",
            turn_count: 1,
            is_alive: true,
            has_jsonl: true
          }]), null)`,
        );
        await app.evalJS<null>("(window.__tug.holdMakeAhead(false), null)");
        const ahead = await settleFor(() => bodyOf(app, K), (b) => b?.state === "ready", 20_000);
        const stillParked = (await app.evalJS<string>(ACTIVE_SPACE)) === HOME;
        note(`row-48 kept-ahead: made ahead ${JSON.stringify({ state: ahead?.state, start: ahead?.start, visible: ahead?.visible, shown: ahead?.shown })}`);
        expect(ahead?.state, "the parked card's page is made ahead and ready").toBe("ready");
        expect(stillParked, "before its workspace was ever shown").toBe(true);

        // ---- The first visit passes over it ----
        const mark = await app.evalJS<number>("window.__deckTrace.mark()");
        await app.evalJS<null>(`(window.tugdeck.lab.dispatch("activate-space", { spaceId: ${JSON.stringify(PARKED)} }), null)`);
        await pollFor(() => app.evalJS<string>(ACTIVE_SPACE), (id) => id === PARKED, 5_000);
        const passes = await pollFor(
          () =>
            app.evalJS<SpacePass[]>(`window.__deckTrace.since(${mark})
              .filter(function (e) { return e.kind === "session-lifecycle" && e.event === "restore.space_pass"; })
              .map(function (e) { return e.fields; })`),
          (p) => p.length >= 1,
          5_000,
        );
        note(`row-48 kept-ahead: the visit's pass ${JSON.stringify(passes)}`);
        expect(passes[0], "the visit's pass saw the card made ahead and resumed nothing").toMatchObject({
          space_card_count: 1,
          restore_count: 0,
          fresh_spawn_count: 0,
          unanswered_count: 0,
        });
        expect(
          await app.evalJS<string | null>(`(function () {
            try { return window.__tug.cardLineFacts(${JSON.stringify(K)}).tugSessionId; }
            catch (e) { return null; }
          })()`),
          "the card holds the session its page resumed ahead",
        ).toBe(sessionId);
        expect(await bodyOf(app, K), "the card keeps its page, shown").toMatchObject({ state: "ready", page: ahead?.page });
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
        rmSync(projectDir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
