/**
 * at0935-overview-cap-trim-holds-line.test.ts — a post arriving in a full
 * Overview column does not move the line a reader up in history is reading.
 *
 * The column holds at most `OVERVIEW_MAX_ROWS` (150) posts. Past that, each
 * post that arrives at the bottom trims the oldest from the top in the same
 * commit, so a height leaves from ABOVE the reader. WebKit has no scroll
 * anchoring, so something has to put the reader's line back. The card used to
 * read the new first key as a prepend and push `scrollTop` by the column's
 * growth (the arrival less the trim), which walked the reader by a post at
 * every arrival. A working session narrates often, so a full column read in
 * history jumped every few seconds (Tito's "Overview flickering" report,
 * 2026-12-05). The fix gives the trim to the window's drain hold, which
 * re-lands the reader's post by key.
 *
 * Below the cap nothing leaves the top and the line already held; the
 * assertion is that at the cap it holds the same way: the same post at the
 * scrollport top, at the same offset into it, after each of three arrivals.
 *
 * @covers tugdeck/src/components/overview/overview-card.tsx
 * @covers tugdeck/src/components/overview/use-overview-window.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 90_000;

const TRANSCRIPT = '[data-testid="overview-transcript"]';
const CAP = 150;
const SENTENCE =
  "The session finished a turn and left a note about what it did, long enough to wrap the rail.";

/** The post publisher, in the page: varied lengths, so heights differ. */
const PUBLISH_JS = `function (id) {
  var repeats = 1 + (id % 4);
  var body = "Post " + id + ": " + Array(repeats).fill(${JSON.stringify(SENTENCE)}).join(" ");
  if (id % 7 === 0) body += "\\n\\nA second paragraph for post " + id + ".";
  return window.__tug.publishOverviewPost(JSON.stringify({
    id: 9350000 + id, at_ms: 1754600000000 + id * 1000, author: "observer", body: body, refs: [],
  }));
}`;

/** The post at the scrollport top and how far into it the top sits. */
const TOP_JS = `(function () {
  var el = document.querySelector(${JSON.stringify(TRANSCRIPT)});
  var port = el.getBoundingClientRect().top;
  var cells = el.querySelectorAll(":scope > .overview-cell");
  for (var i = 0; i < cells.length; i++) {
    var r = cells[i].getBoundingClientRect();
    if (r.bottom > port) {
      var m = /Post (\\d+):/.exec(cells[i].textContent || "");
      return { post: m ? Number(m[1]) : -1, offset: port - r.top, scrollTop: el.scrollTop };
    }
  }
  return null;
})()`;

interface Top {
  post: number;
  offset: number;
  scrollTop: number;
}

describe.skipIf(!SHOULD_RUN)("at0935 — a full Overview column holds the reader's line", () => {
  test(
    "each post that trims the oldest leaves the reader on the same post at the same offset",
    async () => {
      const app = await launchTugApp({ testName: "at0935-overview-cap-trim" });
      try {
        await app.nativeKey("o", ["cmd", "ctrl"]);
        const page = kindBody(app, "overview");
        await page.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(TRANSCRIPT)}) !== null`,
          { timeoutMs: 10_000 },
        );
        const published = await page.evalJS<number>(`(function () {
  var publish = ${PUBLISH_JS};
  var n = 0;
  for (var i = 0; i < ${CAP}; i++) if (publish(i)) n++;
  return n;
})()`);
        expect(published).toBe(CAP);
        await page.waitForCondition<boolean>(
          `(function () {
  var el = document.querySelector(${JSON.stringify(TRANSCRIPT)});
  return (window.__tug.overviewPosts() || []).length === ${CAP} &&
    el.hasAttribute("data-window-peak") && !el.hasAttribute("data-window-stale");
})()`,
          { timeoutMs: 30_000 },
        );

        // Up into history, as a reader's wheel puts them there: away from the
        // live edge, so the column is not following.
        await page.evalJS<boolean>(`(function () {
  var el = document.querySelector(${JSON.stringify(TRANSCRIPT)});
  el.dispatchEvent(new WheelEvent("wheel", { deltaY: -1 }));
  el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * 0.5);
  el.dispatchEvent(new Event("scroll"));
  return true;
})()`);
        await page.waitForCondition<boolean>(
          `!document.querySelector(${JSON.stringify(TRANSCRIPT)}).hasAttribute("data-window-stale")`,
          { timeoutMs: 5_000 },
        );
        await new Promise((r) => setTimeout(r, 400));
        const start = await page.evalJS<Top | null>(TOP_JS);
        note("reading", JSON.stringify(start));
        expect(start).not.toBeNull();

        for (let k = 0; k < 3; k++) {
          const id = CAP + k;
          expect(await page.evalJS<boolean>(`(${PUBLISH_JS})(${id})`)).toBe(true);
          // The arrival trims the oldest post; wait for the commit that drops
          // it, then for the arrival's height to drain.
          await page.waitForCondition<boolean>(
            `(function () {
  var posts = window.__tug.overviewPosts() || [];
  return posts.length === ${CAP} &&
    !document.querySelector(${JSON.stringify(TRANSCRIPT)}).hasAttribute("data-window-stale");
})()`,
            { timeoutMs: 5_000 },
          );
          await new Promise((r) => setTimeout(r, 400));
          const now = await page.evalJS<Top | null>(TOP_JS);
          note(`after arrival ${k + 1}`, JSON.stringify(now));
          expect(now).not.toBeNull();
          expect(now!.post, "the same post is under the eye").toBe(start!.post);
          expect(Math.abs(now!.offset - start!.offset)).toBeLessThanOrEqual(1);
        }
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
