/**
 * at1040-folded-card-no-scrollbar.test.ts — a folded card draws no scrollbar
 * and keeps its place.
 *
 * Nothing in a folded card can scroll, so its scroller's thumb is gone from
 * the settled form. The bar's lane is not: taking it out would re-wrap the
 * text as the fold lands. The offset the reader left is the one the folded
 * form and the unfold both show.
 *
 * @covers tugdeck/src/components/tugways/tug-pane.css
 * @covers tugdeck/src/lib/folded-body.ts
 */

import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import { launchTugApp } from "./_harness";
import { mkTextFixture } from "./_harness/fixtures";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const SCROLLER = `document.querySelector('[data-card-id="A"] .cm-scroller')`;
const FOLD = `document.querySelector('[data-card-host][data-card-id="A"]').getAttribute("data-card-fold")`;
const CLEAR = "rgba(0, 0, 0, 0)";
const BODY = Array.from({ length: 400 }, (_, i) => `fixture line ${i + 1}`).join("\n") + "\n";

describe.skipIf(!SHOULD_RUN)("at1040: a folded card's scrollbar", () => {
  test("the thumb goes, and the lane and the offset stay, across a fold and an unfold", async () => {
    const { dir, file } = mkTextFixture("at1040-", BODY);
    const app = await launchTugApp({ testName: "at1040-folded-card-no-scrollbar" });
    const read = (): Promise<{ thumb: string; lane: number; top: number }> =>
      app.body("A").evalJS(
        `(function(){var s=${SCROLLER}; return {
          thumb:getComputedStyle(s,"::-webkit-scrollbar-thumb").backgroundColor,
          lane:s.offsetWidth-s.clientWidth, top:s.scrollTop};})()`,
      );
    const setFolded = async (folded: boolean): Promise<void> => {
      await app.evalJS(
        `(window.__tug.dispatchControlAction("set-card-folded",{cardId:"A",folded:${folded}}), null)`,
      );
      await app.body("A").waitForCondition<boolean>(`${FOLD}===${folded ? '"settled"' : "null"}`, {
        timeoutMs: 6000,
      });
    };
    try {
      await app.seedDeckState({
        state: {
          cards: [{ id: "A", componentId: "text", title: "File", closable: true }],
          panes: [
            {
              id: "p1",
              position: { x: 40, y: 40 },
              size: { width: 760, height: 560 },
              cardIds: ["A"],
              activeCardId: "A",
              title: "",
              acceptsFamilies: ["standard"],
            },
          ],
          activePaneId: "p1",
          hasFocus: true,
        },
        cardStates: { A: { content: { path: file, anchor: { line: 1, ch: 0 }, scrollTop: 0 } } },
        focusCardId: "A",
      });
      await app.body("A").waitForCondition<boolean>(
        `(function(){var s=${SCROLLER}; return s!==null && s.scrollHeight>2000;})()`,
        { timeoutMs: 15_000 },
      );
      // The editor rests its scroll on a whole line a moment after it moves,
      // so the offset is read once it has stood still.
      await app.body("A").evalJS(`(${SCROLLER}.scrollTop=900, null)`);
      await app.body("A").waitForCondition<boolean>(
        `(function(){var t=${SCROLLER}.scrollTop, w=window, n=performance.now();
          if(w.__at1040Top!==t){w.__at1040Top=t; w.__at1040At=n;}
          return t>800 && n-w.__at1040At>400;})()`,
        { timeoutMs: 6000 },
      );

      const open = await read();
      expect(open.thumb, "open: the thumb is painted").not.toBe(CLEAR);

      await setFolded(true);
      expect(await read(), "folded").toEqual({ ...open, thumb: CLEAR });

      await setFolded(false);
      expect(await read(), "unfolded").toEqual(open);
    } finally {
      await app.close();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
