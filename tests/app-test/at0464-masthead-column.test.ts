/**
 * at0464-masthead-column.test.ts — one leading column, whatever card wears it.
 *
 * A masthead tier is not a list of one kind of row. The same frame is worn by a
 * Session card (a small disc breathing inside a much larger ring) and by a
 * document card (a glyph that fills its box). Two marks, two ink widths — and,
 * since the session tier took a second description line ([D185]), two heights
 * packed from the same first band.
 *
 * Packed the way a RAIL packs — title closed up against the pixels the mark
 * actually paints — those land on different verticals, each correct on its own
 * terms and neither matching: measured, the session tier put its title 25px
 * into the frame and the document tier put its own at 34.
 *
 * So the tier packs against the COLUMN instead — air, then a fixed advance,
 * then the text — and the marks centre in it whatever their ink is. That is one
 * inherited pair of custom properties on `.masthead-frame`, and
 * `SessionIdentityRow`'s `indicatorPacking="column"` to stop the session tier
 * correcting for ink it no longer measures against.
 *
 * The session tier no longer stands in that column. It leads with the
 * session's callsign capsule, 26px tall, whose width moves with the emblem and
 * the lane number it carries, so no fixed advance can hold it and the session's
 * title no longer starts on the document's vertical. That reversal is the
 * callsign's decision, made on purpose; what this file pins is the part of the
 * column's guarantee that survives it, so no tier is ever given a leading of
 * its own by accident:
 *
 *   1. **Both leads start on one edge.** The capsule's leading edge and the
 *      document column's are the same distance into the frame: the frame's
 *      leading air, and nothing a tier added to it.
 *   2. **Every title starts one name gap after its lead.** The same rule on
 *      both tiers, measured: the title ink is the lead's far edge plus the
 *      row's name gap, whatever the lead's width.
 *   3. **The sub-lines hang off one vertical.** The description's box starts
 *      at the same distance into the frame on both tiers.
 *   4. **The document glyph fills the column it stands in.** It is the width of
 *      the frame's advance, which is what makes the tier's mark read at the
 *      size of the tier rather than at a one-line title bar's. Read as a
 *      RATIO against the column, never as a pixel count — the column's width is
 *      free to change, and the claim is that the two track each other.
 *
 * Every number is measured against the elements themselves rather than against
 * the tokens that produced them: a test that restated the tokens would pass on
 * the day the tokens drifted apart.
 *
 * @covers tugdeck/src/components/chrome/masthead-frame.css
 * @covers tugdeck/src/components/tugways/cards/session-identity-row.tsx
 * @covers tugdeck/src/components/tugways/cards/session-masthead.tsx
 * @covers tugdeck/src/components/chrome/card-masthead.tsx
 * @covers tugdeck/src/components/chrome/card-masthead.css
 * @covers tugdeck/src/components/tugways/tug-session-row.tsx
 * @covers tugdeck/src/components/tugways/tug-session-row.css
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 180_000;

/** The settle window, with room for the imposition's landing tween. */
const AFTER_LAND_MS = 900;

const SESSION_FRAME = '[data-slot="session-masthead"]';
const DOC_FRAME = '[data-slot="card-masthead"]';

/** How far two verticals may part and still read as one. Sub-pixel only: these
 *  are the same computed column, so anything above rounding is a real drift. */
const ONE_VERTICAL_PX = 0.51;

const wait = (ms: number): Promise<void> =>
  new Promise<void>((r) => setTimeout(r, ms));

/**
 * A two-up deck: a bound Session card in slot 0, a text card in slot 1.
 *
 * Both kinds at once and side by side, because the whole subject here is
 * whether the two AGREE — a fixture with one of them could only ever restate
 * the numbers this test refuses to restate.
 */
const DECK = {
  cards: [
    { id: "A", componentId: "session", title: "Session A", closable: true },
    { id: "B", componentId: "text", title: "File", closable: true },
  ],
  panes: [
    {
      id: "p1",
      position: { x: 40, y: 40 },
      size: { width: 675, height: 520 },
      cardIds: ["A"],
      activeCardId: "A",
      title: "",
      acceptsFamilies: ["standard"],
      slot: 0,
    },
    {
      id: "p2",
      position: { x: 80, y: 40 },
      size: { width: 675, height: 520 },
      cardIds: ["B"],
      activeCardId: "B",
      title: "",
      acceptsFamilies: ["standard"],
      slot: 1,
    },
  ],
  activePaneId: "p1",
  imposition: { kind: "two-up" },
  hasFocus: true,
};

interface TierGeometry {
  /** The mark's box centre, as a distance from the frame's leading edge. */
  markAxis: number;
  /** The mark's own box width — a phase dot's ring, or the document glyph. */
  markWidth: number;
  /** The tier's leading column, read off the frame's computed advance. */
  columnWidth: number;
  /** Where the title's INK starts — a range, not the line box. */
  titleInk: number;
  /** Where a sub-line's box starts. The indent is padding, so the box IS the
   *  answer here and the ink would only add the run's own bearing. */
  subLineBox: number;
  /** The mark's box leading edge, from the frame's leading edge. */
  leadLeft: number;
  /** The row's name gap, read off the frame's computed custom property. */
  nameGap: number;
  /** Where the description's INK starts, or null for a line with no text. */
  subLineInk: number | null;
}

/**
 * Read one tier. Every number is a distance from the frame's own leading edge,
 * so two panes at different places on the canvas are directly comparable.
 */
const PROBE = `(function () {
  function read(frame, markSel) {
    if (frame === null) return null;
    var f = frame.getBoundingClientRect();
    var mark = frame.querySelector(markSel);
    var title = frame.querySelector(".tug-list-row-title");
    var sub = frame.querySelector(".tug-session-row-description");
    if (mark === null || title === null || sub === null) return null;
    var m = mark.getBoundingClientRect();
    var range = document.createRange();
    range.selectNodeContents(title);
    var t = range.getBoundingClientRect();
    return {
      markAxis: +(m.left + m.width / 2 - f.left).toFixed(2),
      markWidth: +m.width.toFixed(2),
      // The column itself, off the frame's own computed advance rather than
      // off any element standing in it — the point of the column is that it
      // exists whether or not anything fills it.
      columnWidth: +parseFloat(
        getComputedStyle(frame).getPropertyValue("--tugx-session-row-dot-advance")
      ).toFixed(2),
      titleInk: +((t.width === 0 ? title.getBoundingClientRect().left : t.left) - f.left).toFixed(2),
      subLineBox: +(sub.getBoundingClientRect().left - f.left).toFixed(2),
      leadLeft: +(m.left - f.left).toFixed(2),
      subLineInk: (function () {
        var r = document.createRange();
        r.selectNodeContents(sub);
        var b = r.getBoundingClientRect();
        return b.width === 0 ? null : +(b.left - f.left).toFixed(2);
      })(),
      nameGap: +parseFloat(
        getComputedStyle(frame).getPropertyValue("--tugx-session-row-name-gap")
      ).toFixed(2)
    };
  }
  return JSON.stringify({
    session: read(document.querySelector(${JSON.stringify(SESSION_FRAME)}), ".tug-session-row-dot"),
    doc: read(document.querySelector(${JSON.stringify(DOC_FRAME)}), ".card-masthead-icon")
  });
})()`;

async function readTiers(
  app: App,
): Promise<{ session: TierGeometry | null; doc: TierGeometry | null }> {
  type Tiers = { session: TierGeometry | null; doc: TierGeometry | null };
  // Each card draws its masthead in its own page, so each tier is read in the
  // page that draws it.
  const own = JSON.parse(await app.body("A").evalJS<string>(PROBE)) as Tiers;
  const doc = JSON.parse(await app.body("B").evalJS<string>(PROBE)) as Tiers;
  return { session: own.session, doc: doc.doc };
}

describe.skipIf(!SHOULD_RUN)("at0464 — the masthead's leading column", () => {
  test(
    "a session tier and a document tier share one leading edge and one rule from lead to title",
    async () => {
      const app = await launchTugApp({ testName: "at0464-masthead-column" });
      try {
        await app.seedDeckState({ state: DECK, focusCardId: "A" });
        // An UNBOUND session card renders the project picker and wears no
        // masthead at all, so the tier under test would never mount.
        await app.bindSession("A", {
          tugSessionId: "at0464-A",
          projectDir: "/tmp/at0464",
        });
        await app.body("A").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SESSION_FRAME)}) !== null`,
          { timeoutMs: 15_000 },
        );
        await app.body("B").waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(DOC_FRAME)}) !== null`,
          { timeoutMs: 15_000 },
        );
        await wait(AFTER_LAND_MS);

        const { session, doc } = await readTiers(app);
        note(`session ${JSON.stringify(session)}`);
        note(`doc     ${JSON.stringify(doc)}`);

        expect(session, "the Session card's tier is mounted").not.toBeNull();
        expect(doc, "the document card's tier is mounted").not.toBeNull();
        if (session === null || doc === null) return;

        // 1 — both leads start on the frame's leading air.
        expect(
          Math.abs(session.leadLeft - doc.leadLeft),
          "both tiers' leads start on the same edge",
        ).toBeLessThanOrEqual(ONE_VERTICAL_PX);
        expect(
          session.markWidth,
          "the session tier leads with the callsign capsule, which is 26px tall and at least as wide",
        ).toBeGreaterThanOrEqual(26);

        // 2 — every title starts one name gap after its own lead.
        for (const [tier, g] of [["session", session], ["doc", doc]] as const) {
          expect(
            Math.abs(g.titleInk - (g.leadLeft + g.markWidth + g.nameGap)),
            `the ${tier} tier's title starts one name gap after its lead`,
          ).toBeLessThanOrEqual(ONE_VERTICAL_PX);
        }

        // The session's sub-lines still hang off ITS title: the row measured
        // the capsule and indented by it. Ink against ink, so a glyph's own
        // bearing is the only slack.
        expect(session.subLineInk, "the session's description draws text").not.toBeNull();
        expect(
          Math.abs((session.subLineInk ?? 0) - session.titleInk),
          "the session's description starts under its title",
        ).toBeLessThanOrEqual(1.5);

        // 3 — the sub-lines hang off one vertical.
        expect(
          Math.abs(session.subLineBox - doc.subLineBox),
          "and their sub-lines hang off that same vertical",
        ).toBeLessThanOrEqual(ONE_VERTICAL_PX);

        // 4 — and the document glyph fills the column rather than sitting
        //     inside it. A ratio, not a pixel count: the column is free to be
        //     re-tuned, and the claim is that the glyph tracks it.
        expect(
          doc.markWidth / doc.columnWidth,
          "the document glyph is the width of the column it stands in",
        ).toBeCloseTo(1, 2);
        expect(
          doc.markWidth,
          "which is more ink than a one-line title bar's glyph spends",
        ).toBeGreaterThan(15);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
