/**
 * at0934-z2-shade-room.test.ts — a Z2 click on a folded Session card in a
 * split slot opens the card with room for its shade.
 *
 * ## Why this exists
 *
 * A pushup shade rises into its card's transcript slot and is capped at four
 * fifths of it. A card standing small in a split slot used to give the shade a
 * crumb to rise into: the click unfolded the card at its stored share and the
 * shade scrolled inside what was left. Now a raised shade claims the member
 * height that holds it whole, the allocator pays that claim from the
 * neighbour down to the neighbour's floor and no further, and lowering the
 * shade drops the claim. Pinned here, in one launch:
 *
 *   1. **An open card's raise claims room too.** STATE raised on the top card
 *      while it is open grows the card past its share, and lowering the shade
 *      gives the neighbour back exactly the height it had.
 *   2. **The folded click opens the card with its shade up and whole**, when
 *      the slot has the room: the card stands at least at its claim and the
 *      shade's body shows everything it holds.
 *   3. **The neighbour gives way down to its floor and no further.** The
 *      slot's run is conserved, so what the card gained the neighbour lost,
 *      and the neighbour never stands below a Session card's floor.
 *   4. **The slot settles once.** The unfold and the claim land in one commit,
 *      so the card does not open at its share and then grow: a sampler in the
 *      shell sees exactly one settle from the click to rest.
 *   5. **Lowering the shade gives the room back and the card stays open.**
 *
 * The first raise, on the open card, is also what makes (4) exact rather than
 * approximate: it is the rise the click's bid remembers, so the folded click
 * bids the height the shade then reports and the report moves nothing.
 *
 * The vehicle is `driveSession`, which commits deterministic turns straight
 * into the store, so no live claude is involved. Two Session cards need 1,200
 * CSS px of floors in one column, more than the default window holds, so the
 * window is made taller and, where the screen cannot give the height, the
 * page is zoomed out to make up the rest (at0626's recipe). Every height read
 * here is a layout height (`offsetHeight`), which the zoom's transform does
 * not scale.
 *
 * @covers tugdeck/src/lib/shade-reservation.ts
 * @covers tugdeck/src/lib/card-fold.ts
 * @covers tugdeck/src/body/body-card-deck.ts
 * @covers tugdeck/src/deck-store-selectors.ts
 * @covers tugdeck/src/action-dispatch.ts
 * @covers tugdeck/src/components/tugways/cards/session-reading-shade.tsx
 * @covers tugdeck/src/components/tugways/cards/session-card-telemetry-renderers.tsx
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note, type App } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = { A: "at0934-session-a", B: "at0934-session-b" } as const;
const FEED_CODE_OUTPUT = 0x40;
/** Enough turns that STATE's log is a reading with real height. */
const TURNS = 8;

/** The column's CSS height: two 600px floors and room above them for a shade. */
const SLOT_CSS_HEIGHT = 1500;
/** A Session card's floor while it is open (`session-card-registration.tsx`). */
const SESSION_FLOOR_PX = 600;
/** Rounding between a claim, a frame and a re-read of either. */
const PX = 2;
/** How long the sampler watches the folded click: the unfold, the rise, and rest. */
const SAMPLE_MS = 2_000;

const TOP = "p1";
const BOTTOM = "p2";
const CARD = '[data-card-id="A"]';
const PROMPT_INPUT = `${CARD} [data-slot="tug-text-editor"] .cm-content`;
const READING_SHADE = `${CARD} [data-slot="session-reading-shade"]`;
const SHADE_BODY = `${READING_SHADE} [data-slot="session-reading-shade-body"]`;
const STATE_CELL = `${CARD} [data-slot="tug-status-cell"][data-priority="state"]`;

const wait = (ms: number): Promise<void> => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Cards A and B split in slot 0, A on top at a quarter of the run so it stands
 * at its floor, and a light gallery card alone in slot 1.
 */
function deckShape(): Record<string, unknown> {
  const pane = (id: string, slot: number, cardId: string) => ({
    id,
    position: { x: 40, y: 40 },
    size: { width: 700, height: 620 },
    cardIds: [cardId],
    activeCardId: cardId,
    title: "",
    acceptsFamilies: ["maker"],
    slot,
  });
  return {
    cards: [
      { id: "A", componentId: "session", title: "Session A", closable: true },
      { id: "B", componentId: "session", title: "Session B", closable: true },
      { id: "C", componentId: "gallery-accordion", title: "Card C", closable: true },
    ],
    panes: [pane(TOP, 0, "A"), pane(BOTTOM, 0, "B"), pane("p3", 1, "C")],
    activePaneId: TOP,
    imposition: {
      kind: "two-up",
      layout: "fit",
      sidebars: {},
      slots: { 0: { mode: "split", order: [TOP, BOTTOM], shares: { [TOP]: 1, [BOTTOM]: 3 } } },
    },
    hasFocus: true,
  };
}

/** Commit one turn on card A: a sent prompt, a text reply, and its `turn_complete`. */
async function buildTurn(app: App, i: number): Promise<void> {
  const msgId = `m-${i}`;
  const frame = (decoded: Record<string, unknown>): Promise<unknown> =>
    app.driveSession("A", {
      op: "ingestFrame",
      feedId: FEED_CODE_OUTPUT,
      decoded: { tug_session_id: SID.A, ...decoded },
    });
  await app.driveSession("A", { op: "send", text: `prompt ${i}` });
  await frame({ type: "content_block_start", msg_id: msgId, block_index: 0, kind: "text" });
  await frame({
    type: "assistant_text",
    seq: 0,
    rev: 0,
    status: "complete",
    msg_id: msgId,
    block_index: 0,
    text: `reply ${i}`,
    is_partial: false,
  });
  await frame({ type: "turn_complete", seq: 0, msg_id: msgId, result: "success" });
}

interface Column {
  top: number;
  bottom: number;
  topFolded: boolean;
  /** The shade claim the live store holds for the top card, if any. */
  claim: number | null;
}

const readColumn = `(function () {
  var h = function (id) { return document.querySelector('.tug-pane[data-pane-id="' + id + '"]').offsetHeight; };
  var claims = window.tugdeck.diag.getDeckState().shadeReservations || {};
  return {
    top: h(${JSON.stringify(TOP)}),
    bottom: h(${JSON.stringify(BOTTOM)}),
    topFolded: window.__tug.getPaneRecord(${JSON.stringify(TOP)}).folded === true,
    claim: typeof claims[${JSON.stringify(TOP)}] === "number" ? claims[${JSON.stringify(TOP)}] : null,
  };
})()`;

/** Let the deck land: no settle in flight, and a beat for the last frame. */
async function landed(app: App): Promise<Column> {
  await app.waitForCondition<boolean>(
    `document.querySelector("[data-imposer-settling]") === null`,
    { timeoutMs: 8_000 },
  );
  await wait(250);
  await app.waitForCondition<boolean>(
    `document.querySelector("[data-imposer-settling]") === null`,
    { timeoutMs: 8_000 },
  );
  return app.evalJS<Column>(readColumn);
}

/** Wait for the top card's claim to be present (`true`) or gone (`false`). */
async function claimIs(app: App, present: boolean): Promise<Column> {
  await app.waitForCondition<boolean>(
    `(function () {
      var c = window.tugdeck.diag.getDeckState().shadeReservations || {};
      return (typeof c[${JSON.stringify(TOP)}] === "number") === ${present};
    })()`,
    { timeoutMs: 6_000 },
  );
  return landed(app);
}

/** Wait for the STATE reading to be raised (`true`) or lowered (`false`) on card A. */
async function stateRaised(app: App, raised: boolean): Promise<void> {
  await app.body("A").waitForCondition<boolean>(
    `(function () {
      var s = document.querySelector(${JSON.stringify(READING_SHADE)});
      var up = s !== null && s.getAttribute("data-raised") === "true" && s.getAttribute("data-kind") === "state";
      return up === ${raised};
    })()`,
    { timeoutMs: 6_000 },
  );
}

async function pressState(app: App): Promise<void> {
  expect(
    await app.body("A").evalJS<boolean>(
      `(function () { var c = document.querySelector(${JSON.stringify(STATE_CELL)}); if (c === null) return false; c.click(); return true; })()`,
    ),
    "the STATE cell is there to press",
  ).toBe(true);
}

interface Whole {
  /** How far the shade's body runs past what it shows. */
  hidden: number;
  /** The shade's height and its natural, uncapped height. */
  height: number;
  natural: number;
}

const readWhole = `(function () {
  var shade = document.querySelector(${JSON.stringify(READING_SHADE)});
  var body = document.querySelector(${JSON.stringify(SHADE_BODY)});
  return {
    hidden: body.scrollHeight - body.clientHeight,
    height: shade.offsetHeight,
    natural: shade.offsetHeight - body.clientHeight + body.scrollHeight,
  };
})()`;

describe.skipIf(!SHOULD_RUN)("at0934: a Z2 click opens the card with room for its shade", () => {
  test(
    "the folded click opens the card with its shade whole, the neighbour gives way to its floor, the slot settles once, and the lower gives the room back",
    async () => {
      const app = await launchTugApp({ testName: "at0934-z2-shade-room" });
      try {
        const took = await app.setWindowContentSize({ height: SLOT_CSS_HEIGHT + 60 });
        const zoom =
          took.height >= SLOT_CSS_HEIGHT + 60
            ? 1
            : await app.setPageZoom(Math.floor((took.height / (SLOT_CSS_HEIGHT + 60)) * 100) / 100);
        note("at0934 window", `content ${took.width}×${took.height}, page zoom ${zoom.toFixed(2)}`);

        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        for (const card of ["A", "B"] as const) {
          await app.waitForCondition<boolean>(
            `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(card)})`,
            { timeoutMs: 30_000 },
          );
        }
        for (const card of ["A", "B"] as const) {
          await app.bindSession(card, { tugSessionId: SID[card] });
          await app.awaitEngineReady(card, { timeoutMs: 30_000 });
        }
        for (let i = 1; i <= TURNS; i += 1) await buildTurn(app, i);
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(STATE_CELL)}) !== null`,
          { timeoutMs: 15_000 },
        );

        // ── At rest: the top card open at its floor, nothing claimed ──────
        const rest = await landed(app);
        note("at0934 rest", JSON.stringify(rest));
        expect(rest.topFolded, "the premise: the top card stands open").toBe(false);
        expect(rest.claim, "and claims nothing").toBeNull();
        expect(
          Math.abs(rest.top - SESSION_FLOOR_PX),
          "the premise: a quarter share holds the top card at its floor",
        ).toBeLessThanOrEqual(PX + 16);
        const run = rest.top + rest.bottom;

        // ── An open card's raise claims room, and the lower gives it back ─
        await pressState(app);
        await stateRaised(app, true);
        const open = await claimIs(app, true);
        note("at0934 open raise", JSON.stringify(open));
        expect(open.claim, "the raise claims more than the card's share").toBeGreaterThan(rest.top);
        expect(open.top, "and the open card grows for it").toBeGreaterThan(rest.top + PX);
        expect(Math.abs(open.top + open.bottom - run), "what it gained the neighbour gave").toBeLessThanOrEqual(PX);
        await pressState(app);
        await stateRaised(app, false);
        const back = await claimIs(app, false);
        expect(Math.abs(back.bottom - rest.bottom), "the lower gives the neighbour its height back").toBeLessThanOrEqual(PX);

        // ── Fold the top card ─────────────────────────────────────────────
        await app.body("A").nativeClickAtElement(PROMPT_INPUT);
        await app.evalJS(`(window.__tug.dispatchControlAction("toggle-card-fold"), null)`);
        await app.waitForCondition<boolean>(
          `window.__tug.getPaneRecord(${JSON.stringify(TOP)}).folded === true`,
          { timeoutMs: 6_000 },
        );
        await app.waitForCondition<boolean>(
          `document.querySelector('.tug-pane[data-pane-id="${TOP}"][data-fold-crossing]') === null`,
          { timeoutMs: 6_000 },
        );
        const folded = await landed(app);
        note("at0934 folded", JSON.stringify(folded));
        expect(folded.topFolded).toBe(true);
        expect(folded.bottom, "the premise: the neighbour took the folded card's room").toBeGreaterThan(rest.bottom + PX);

        // ── The folded click, sampled in the shell from before it lands ───
        await app.evalJS<null>(
          `(function () {
            var w = (window.__at0934 = { frames: [], done: false });
            var top = document.querySelector('.tug-pane[data-pane-id="${TOP}"]');
            var t0 = performance.now();
            var tick = function () {
              w.frames.push({
                t: performance.now() - t0,
                settling: document.querySelector("[data-imposer-settling]") !== null,
                h: top.offsetHeight,
              });
              if (performance.now() - t0 < ${SAMPLE_MS}) requestAnimationFrame(tick);
              else w.done = true;
            };
            requestAnimationFrame(tick);
            return null;
          })()`,
        );
        await app.body("A").nativeClickAtElement(STATE_CELL);
        await app.waitForCondition<boolean>(`window.__at0934.done === true`, { timeoutMs: 8_000 });
        await stateRaised(app, true);
        const opened = await claimIs(app, true);
        const frames = await app.evalJS<{ t: number; settling: boolean; h: number }[]>(`window.__at0934.frames`);
        note("at0934 opened", JSON.stringify(opened));
        note(
          "at0934 folded click frames",
          JSON.stringify(frames.map((f) => [Math.round(f.t), f.settling ? 1 : 0, f.h])),
        );
        expect(opened.topFolded, "the click opens the folded card").toBe(false);
        expect(opened.claim, "and its claim is the one the open raise made").not.toBeNull();
        expect(Math.abs((opened.claim ?? 0) - (open.claim ?? 0)), "the click bid what the shade last rose to").toBeLessThanOrEqual(PX);

        // The neighbour gives way down to its floor and no further.
        expect(Math.abs(opened.top + opened.bottom - run), "the slot's run is conserved").toBeLessThanOrEqual(PX);
        expect(opened.bottom, "the neighbour stands no lower than its floor").toBeGreaterThanOrEqual(SESSION_FLOOR_PX - PX - 16);
        const room = run - SESSION_FLOOR_PX;
        const whole = await app.body("A").evalJS<Whole>(readWhole);
        note("at0934 shade", JSON.stringify({ ...whole, room }));
        if ((opened.claim ?? 0) <= room - PX) {
          expect(opened.top, "with room in the slot the card stands at its claim").toBeGreaterThanOrEqual((opened.claim ?? 0) - PX);
          expect(whole.hidden, "and the shade shows everything it holds").toBeLessThanOrEqual(1);
        } else {
          expect(opened.bottom, "short of room, the neighbour gives all it has above its floor").toBeLessThanOrEqual(SESSION_FLOOR_PX + PX);
        }

        // The slot settles once: no open-at-the-share and then grow.
        let settles = 0;
        for (let i = 0; i < frames.length; i += 1) {
          if (frames[i].settling && (i === 0 || !frames[i - 1].settling)) settles += 1;
        }
        expect(settles, "the unfold and the claim settle as one").toBe(1);
        const moving = frames.filter((f) => f.h > folded.top + PX);
        for (let i = 1; i < moving.length; i += 1) {
          expect(moving[i].h, "the opening card only ever grows").toBeGreaterThanOrEqual(moving[i - 1].h - PX);
        }

        // ── Lowering gives the room back, and the card stays open ─────────
        await pressState(app);
        await stateRaised(app, false);
        const lowered = await claimIs(app, false);
        note("at0934 lowered", JSON.stringify(lowered));
        expect(lowered.topFolded, "the card stays open after the lower").toBe(false);
        expect(Math.abs(lowered.bottom - rest.bottom), "and the neighbour has its height back").toBeLessThanOrEqual(PX);
      } finally {
        await app.quitGracefully();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
