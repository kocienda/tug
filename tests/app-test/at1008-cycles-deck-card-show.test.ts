/**
 * AT1008: the ways into a full-size Cycles & Arcs card, and what does not
 * cross between it and the sidebar card.
 *
 *   1. Show in Card, on an arc opened in the sidebar, reaches a full-size card
 *      that lacks the arc's cycle: the card takes the cycle in beside the one
 *      it had, opens the arc's mark there and scrolls to the whole of it.
 *   2. A press on either card leaves the other's open marks as they were.
 *   3. Show in Card on a sketch's reading opens the sketch on the same card,
 *      and takes the reading down.
 *   4. Open in Card, in a cycle's `…` menu, opens a card on that cycle alone
 *      with nothing open, and the first card keeps its two. Chosen again it
 *      raises that card rather than making another. A card opened on one cycle
 *      that has taken in a second is not raised for the first.
 *   5. New Cycles & Arcs Card, in the File menu, opens one on all open cycles.
 *   6. With no full-size card on the deck, Show in Card opens one holding that
 *      cycle alone, with the mark open and wholly in view.
 *   7. An open mark is never measured on a page with no width, which is how a
 *      new card's page mounts: it would stand many times its height.
 *
 * @covers tugdeck/src/lib/open-cycles-in-card.ts
 * @covers tugdeck/src/lib/open-card-registry.ts
 * @covers tugdeck/src/components/arcs/cycles-card.tsx
 * @covers tugdeck/src/components/arcs/cycles-card-scope.ts
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-rail.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-arc-line.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-sketch.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map-opening.tsx
 * @covers tugdeck/src/components/tugways/cycle-surface/cycle-map.tsx
 * @covers tugapp/Sources/MenuBarBuilder.swift
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";
import { kindBody, waitForBodyReady } from "./_harness/card-reach";
import { closePopoverUp, pressCloseOfPopover, settleFor } from "./body-grounding/_bodies";
import { sessionCardShape } from "./_harness/shapes";
import { mkTempTugbank, rmTempTugbank, seedTugbankForLaunch } from "./_harness/tugbank-helpers";
import {
  makeArcScratchRepo,
  rmArcScratchRepo,
  rmScratchSession,
  seedScratchSession,
  tugtool,
  type ArcScratchRepo,
} from "./arc-fixture";
import { chooseCycleOption } from "./cycle-rail-options-fixture";
import { overlayReady, restoreSettled } from "./overlay-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "a7c0d1ea-0000-4000-8000-000000001008";
const CHECKOUT = realpathSync(resolve(import.meta.dir, "..", ".."));
const PANEL = '[data-slot="overlay-side-panel"]';

let scratch: ArcScratchRepo | null = null;
let fixtureDir = "";
let firstId = "";
let otherId = "";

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
    prefix: "at1008",
    checkout: CHECKOUT,
    files: {
      "briefs/one.md": "# First brief\n\nReady.\n",
      "briefs/two.md": "# Second brief\n\nWaits.\n",
      "briefs/other.md": "# Other brief\n\nThe other cycle.\n",
    },
  });
  fixtureDir = seedScratchSession(scratch.repo, SID);
  const cycle = (name: string, sketch: string): string => {
    const recorded = run(["sketch", "record"], sketch);
    const id = run(["cycle", "create", "--name", name]);
    run(["cycle", "add-sketch", id, recorded.split(/\s+/)[1] ?? ""]);
    return id;
  };
  firstId = cycle("at1008-first", "# Sketch\n\nA cycle of two.\n");
  run(["cycle", "add-entry", firstId, "--brief", "briefs/one.md", "--from", "A"]);
  run(["cycle", "add-entry", firstId, "--brief", "briefs/two.md", "--wait", "1", "--from", "A"]);
  otherId = cycle("at1008-other", "# Sketch\n\nA cycle of one.\n");
  run(["cycle", "add-entry", otherId, "--brief", "briefs/other.md", "--from", "A"]);
});

afterAll(() => {
  if (!SHOULD_RUN) return;
  rmArcScratchRepo(scratch);
  rmScratchSession(fixtureDir);
});

/** A full-size card, short enough that a second cycle is past its foot, and a Session card, whose session opens the project. */
function deck() {
  const base = sessionCardShape({ width: 460, height: 640 });
  return {
    ...base,
    cards: [...base.cards, { id: "B", componentId: "cycles", title: "Cycles & Arcs", closable: true }],
    panes: [
      ...base.panes.map((pane) => ({ ...pane, position: { x: 660, y: 40 } })),
      {
        id: "p2",
        position: { x: 40, y: 40 },
        // Tall enough for the opened arc to be seen whole under its mark, and
        // short enough that the card has to scroll to it.
        size: { width: 600, height: 800 },
        cardIds: ["B"],
        activeCardId: "B",
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
  };
}

interface Full {
  /** The cycles it holds, in order. */
  cycles: string[];
  choice: string;
  /** The open mark as `cycle/key`, or null. */
  open: string | null;
  /** The open mark stands whole within its map's and the card's view. */
  whole: boolean;
  scrolled: number;
}

const FULL = `(() => {
  const card = document.querySelector('[data-slot="cycles-card"]');
  const scroll = card?.querySelector('[data-slot="cycles-card-scroll"]');
  const frame = card?.querySelector('[data-slot="cycle-map-under"]') ?? null;
  const within = (port) => {
    const a = frame.getBoundingClientRect(), b = port.getBoundingClientRect();
    return a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  };
  return {
    cycles: Array.from(card?.querySelectorAll('[data-slot="cycles-card-cycle"]') ?? []).map((el) => el.dataset.cycle),
    choice: (card?.querySelector('[data-testid="cycles-card-choice"]')?.textContent ?? "").trim(),
    open: frame === null ? null : frame.closest('[data-slot="cycles-card-cycle"]').dataset.cycle + "/" + frame.dataset.key,
    whole: frame !== null && frame.offsetHeight === frame.firstElementChild.offsetHeight + 9 && within(frame.closest('[data-slot="cycle-map"]')) && within(scroll),
    scrolled: Math.round(scroll?.scrollTop ?? 0),
  };
})()`;

async function full(card: BodyApp, why: string, condition: string): Promise<Full> {
  try {
    await card.waitForCondition<boolean>(`(() => { const r = ${FULL}; return ${condition}; })()`, { timeoutMs: 8_000 });
  } catch (err) {
    throw new Error(`${why}: ${JSON.stringify(await card.evalJS<Full>(FULL))}; ${String(err)}`);
  }
  return card.evalJS<Full>(FULL);
}

const surface = (id: string): string => `.arcs-section [data-slot="cycle-surface"][data-cycle="${id}"]`;
const line = (id: string, key: string): string => `${surface(id)} [data-slot="cycle-surface-asset"][data-asset="${key}"]`;
const railMark = (id: string, key: string): string =>
  `${surface(id)} [data-slot="cycle-map"] [data-key="${key}"]`;
const show = (id: string, key: string): string => `${line(id, key)} [data-slot="cycle-arc-show"] button`;

/** The arcs open in the sidebar, as `cycle/key`. */
const railOpen = (rail: BodyApp): Promise<string[]> =>
  rail.evalJS<string[]>(
    `Array.from(document.querySelectorAll('.arcs-section [data-slot="cycle-surface-asset"][data-open]')).map((el) => el.closest('[data-slot="cycle-surface"]').dataset.cycle + "/" + el.dataset.asset)`,
  );

/** The deck's full-size cards. */
const fullCards = async (app: App): Promise<string[]> =>
  (await app.bodies()).filter((b) => b.componentId === "cycles").map((b) => b.cardId ?? "");

/** The full-size card that is not among `known`, once its page stands. */
async function newCard(app: App, known: readonly string[]): Promise<{ id: string; card: BodyApp }> {
  const deadline = Date.now() + 8_000;
  for (;;) {
    const id = (await fullCards(app)).find((one) => !known.includes(one));
    if (id !== undefined) return { id, card: await waitForBodyReady(app, id) };
    if (Date.now() >= deadline) throw new Error(`no full-size card opened beside ${known.join(", ") || "none"}`);
    await Bun.sleep(50);
  }
}

const responder = (id: string): string =>
  `(() => { const d = window.tugdeck.diag.getDeckState(); return d.panes.find((p) => p.id === d.activePaneId)?.activeCardId === ${JSON.stringify(id)}; })()`;

describe.skipIf(!SHOULD_RUN)("AT1008: the ways into a full-size Cycles & Arcs card", () => {
  test(
    "Show in Card reaches a card that lacks the cycle, and a press on either card leaves the other alone",
    async () => {
      const tugbankPath = mkTempTugbank();
      seedTugbankForLaunch(tugbankPath, { sourceTreePath: CHECKOUT });
      const app = await launchTugApp({
        testName: "at1008-cycles-deck-card-show",
        env: { TUGBANK_PATH: tugbankPath, TUG_DATA_DIR: scratch?.dataRoot ?? "" },
      });
      try {
        await app.seedDeckState({
          state: deck(),
          focusCardId: "A",
          cardStates: {
            B: { content: { scope: { all: false, held: [{ id: otherId, name: "at1008-other", dir: scratch?.repo ?? "" }] }, tile: "titled", open: null } },
          },
        } as Parameters<App["seedDeckState"]>[0]);
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
          { timeoutMs: 30_000 },
        );
        await app.spawnSessionResume("A", { tugSessionId: SID, projectDir: scratch?.repo ?? "" });
        await app.awaitEngineReady("A", { timeoutMs: 30_000 });
        await restoreSettled(app, "A");
        const card = app.body("B");
        await full(card, "it starts on the other cycle", `r.cycles.join() === "${otherId}"`);
        await app.dispatchControlAction("toggle-arcs");
        const rail = kindBody(app, "dashes");
        await rail.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(railMark(firstId, "e2"))}) !== null && document.querySelector(${JSON.stringify(railMark(otherId, "e1"))}) !== null`,
          { timeoutMs: 15_000 },
        );
        const ui = await overlayReady(app);

        // 1. An arc of the cycle the card lacks.
        await rail.click(railMark(firstId, "e2"));
        await rail.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(show(firstId, "e2"))}) !== null`, { timeoutMs: 5000 });
        const railBefore = await railOpen(rail);
        await rail.click(show(firstId, "e2"));
        const shown = await full(card, "it takes the cycle in and shows the arc", `r.open === "${firstId}/e2" && r.whole && r.scrolled > 0`);
        note("at1008 shown", JSON.stringify(shown));
        expect(shown.cycles, "beside the one it had").toEqual([otherId, firstId]);
        expect(shown.scrolled, "scrolled down to it").toBeGreaterThan(0);
        await app.waitForCondition<boolean>(responder("B"), { timeoutMs: 5000 });
        expect(await railOpen(rail), "the sidebar's open arcs are as they were").toEqual(railBefore);

        // 2. A press on either leaves the other.
        await rail.click(railMark(otherId, "e1"));
        await rail.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(show(otherId, "e1"))}) !== null`, { timeoutMs: 5000 });
        const railNow = await railOpen(rail);
        expect(railNow, "the sidebar opened its own").toContain(`${otherId}/e1`);
        expect((await card.evalJS<Full>(FULL)).open, "and the card's open mark did not move").toBe(`${firstId}/e2`);
        await card.click(`[data-slot="cycles-card-cycle"][data-cycle="${firstId}"] button[data-key="e1"]`);
        await full(card, "the card opens its own", `r.open === "${firstId}/e1" && r.whole`);
        expect(await railOpen(rail), "and the sidebar's open arcs did not move").toEqual(railNow);

        // 3. A sketch, from its reading.
        await rail.click(railMark(firstId, "sA"));
        await ui.waitForCondition<boolean>(`document.querySelector('${PANEL} [data-slot="cycle-sketch-show"] button') !== null`, { timeoutMs: 8000 });
        await ui.click(`${PANEL} [data-slot="cycle-sketch-show"] button`);
        await full(card, "the sketch opens on the card", `r.open === "${firstId}/sA" && r.whole`);
        await ui.waitForCondition<boolean>(`document.querySelector('${PANEL}') === null`, { timeoutMs: 5000 });

        // 4. Open in Card: a card on that cycle alone, and one only.
        await chooseCycleOption(rail, surface(firstId), "open-in-card");
        const alone = await newCard(app, ["B"]);
        const single = await full(alone.card, "a card on that cycle", `r.cycles.length > 0`);
        expect({ cycles: single.cycles, open: single.open }, "alone, with nothing open").toEqual({ cycles: [firstId], open: null });
        expect((await card.evalJS<Full>(FULL)).cycles, "the first card keeps its two").toEqual([otherId, firstId]);
        await app.dispatchControlAction("focus-pane", { paneId: "p2" });
        await app.waitForCondition<boolean>(responder("B"), { timeoutMs: 5000 });
        await chooseCycleOption(rail, surface(firstId), "open-in-card");
        // card-dom: shell — which card is active is the deck's record.
        await app.waitForCondition<boolean>(responder(alone.id), { timeoutMs: 5000 });
        expect((await fullCards(app)).length, "chosen again, the same card comes forward").toBe(2);
        // The first card was opened on the other cycle alone and holds two now.
        const two = await fullCards(app);
        await chooseCycleOption(rail, surface(otherId), "open-in-card");
        const second = await newCard(app, two);
        const secondHolds = await full(second.card, "a card on the other cycle", `r.cycles.length > 0`);
        expect(secondHolds.cycles, "a card that took in a second cycle is not raised for its first").toEqual([otherId]);

        // 5. The File menu's row.
        const known = await fullCards(app);
        await app.performMenuItem("file.newCyclesCard");
        const every = await newCard(app, known);
        const all = await full(every.card, "a card on all open cycles", `r.cycles.length === 2`);
        expect(all.choice).toBe("All Open");

        // 6. No full-size card on the deck: one is made, on that cycle alone.
        for (const id of await fullCards(app)) {
          const paneId = await app.evalJS<string>(
            `window.tugdeck.diag.getDeckState().panes.find((p) => p.cardIds.includes(${JSON.stringify(id)})).id`,
          );
          await app.dispatchControlAction("focus-pane", { paneId });
          await app.waitForCondition<boolean>(responder(id), { timeoutMs: 5000 });
          await app.performMenuItem("file.closeCard");
          expect(await settleFor(() => closePopoverUp(app, id), (up) => up, 5000), "closing it asks").toBe(true);
          expect(await pressCloseOfPopover(app, id), "and the answer is Close").toBe(true);
          await app.waitForCondition<boolean>(
            `!window.tugdeck.diag.getDeckState().cards.some((c) => c.id === ${JSON.stringify(id)})`,
            { timeoutMs: 5000 },
          );
        }
        await rail.click(show(firstId, "e2"));
        const made = await newCard(app, known.concat(every.id));
        const fresh = await full(made.card, "a new card shows the arc", `r.open === "${firstId}/e2" && r.whole`);
        expect(fresh.cycles, "on that cycle alone").toEqual([firstId]);

        // 7. A page with no width, as a card's is before the deck places it.
        const openHeight = `document.querySelector('[data-slot="cycles-card"] [data-slot="cycle-map-under"]').style.height`;
        const page: BodyApp = made.card;
        const was = await page.evalJS<string>(openHeight);
        // Six frames on, the map's observer and any new cut have run.
        await page.evalJS<null>(`(() => {
          document.querySelector('[data-slot="cycles-card"]').style.width = "0px";
          let left = 6;
          const step = () => { left -= 1; if (left > 0) requestAnimationFrame(step); else window.__at1008 = true; };
          requestAnimationFrame(step);
          return null;
        })()`);
        await page.waitForCondition<boolean>(
          `window.__at1008 === true && document.querySelector('[data-slot="cycles-card"] [data-slot="cycle-map"]').clientWidth < 28`,
          { timeoutMs: 5000 },
        );
        expect(await page.evalJS<string>(openHeight), "an open mark is not measured on a page with no width").toBe(was);
      } finally {
        await app.close();
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
