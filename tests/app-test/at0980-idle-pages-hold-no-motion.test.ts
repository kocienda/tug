/**
 * at0980-idle-pages-hold-no-motion.test.ts — a deck at rest holds no motion
 * and runs no render-cost probe on any page, and a glyph that genuinely runs
 * holds motion without arming the probe while nobody is recording.
 *
 * Idle pages used to hold motion for glyphs nobody could see: the lid wave,
 * a button's activity glyph and the "Loading earlier turns" bar each mount
 * `running` inside a `display:none` subtree and are shown and hidden by an
 * attribute, so the hold their `running` prop took never lapsed, and every
 * held page ran the render-cost probe's at-rest timer chain for nothing. Now
 * a glyph the off-screen rule has stilled holds nothing, and the probe arms
 * only while the record switch is on.
 *
 * **At rest.** One Session card and the Cards and Jots rail cards, nothing
 * in flight: the shell and every card page reach `holds == 0` and
 * `armed == false` within a few seconds of standing up. The wait is for the
 * off-screen observer's first delivery, which is what drops a hidden glyph's
 * hold, and every page's reading is noted before anything is asserted.
 *
 * **Running.** The progress-indicator gallery card shows glyphs running on
 * screen. Its page holds motion — the registry still says something moves —
 * and with recording off the probe stays disarmed.
 *
 * @covers tugdeck/src/components/tugways/tug-progress-indicator.tsx
 * @covers tugdeck/src/components/tugways/internal/tug-progress-pulsing-dot.tsx
 * @covers tugdeck/src/lib/motion-guard/offscreen.ts
 * @covers tugdeck/src/lib/motion-guard/registry.ts
 * @covers tugdeck/src/lib/motion-guard/probe-arming.ts
 * @covers tugdeck/src/lib/motion-guard/record-switch.ts
 * @covers tugdeck/src/lib/motion-guard/render-cost-probe.ts
 * @covers tugdeck/src/lib/motion-guard/index.ts
 *
 * @visible — the off-screen rule rides an IntersectionObserver, which
 * reports from a page that is laying out, so the launch asks for a rendering
 * viewport (`visible: true`), not the screen.
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App } from "./_harness";
import { bodyOfKind, waitForBodyReady } from "./_harness/card-reach";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 90_000;
const QUIET_WITHIN_MS = 10_000;

interface PageProbe {
  holds: number;
  armed: boolean;
  recording: boolean;
}

const PROBE = `(function(){
  var p = window.__tugMotion.probe();
  return { holds: p.holds, armed: p.armed, recording: p.recording };
})()`;
const QUIET = `(function(){
  var p = window.__tugMotion.probe();
  return p.holds === 0 && p.armed === false;
})()`;

/** One Session card in a pane, the deck focused. */
function sessionDeck() {
  return {
    cards: [{ id: "A", componentId: "session", title: "Session", closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 640, height: 520 },
        cardIds: ["A"],
        activeCardId: "A",
        title: "",
        acceptsFamilies: ["maker"],
      },
    ],
    activePaneId: "p1",
    hasFocus: true,
  };
}

/** The same deck with the progress-indicator gallery card beside it. */
function runningDeck() {
  const deck = sessionDeck();
  return {
    ...deck,
    cards: [
      ...deck.cards,
      { id: "G", componentId: "gallery-tug-progress-indicator", title: "Progress", closable: true },
    ],
    panes: [
      ...deck.panes,
      {
        id: "p2",
        position: { x: 720, y: 40 },
        size: { width: 560, height: 520 },
        cardIds: ["G"],
        activeCardId: "G",
        title: "",
        acceptsFamilies: ["maker"],
      },
    ],
  };
}

/** Every page's probe reading: the shell's, then each card page's. */
async function everyPage(app: App): Promise<Record<string, PageProbe & { kind: string }>> {
  const out: Record<string, PageProbe & { kind: string }> = {};
  out.shell = { kind: "shell", ...(await app.evalJS<PageProbe>(PROBE)) };
  for (const b of await app.bodies()) {
    if (b.cardId === null || b.state !== "ready") continue;
    out[b.cardId] = {
      kind: b.componentId ?? "?",
      ...(await app.body(b.cardId).evalJS<PageProbe>(PROBE)),
    };
  }
  return out;
}

describe.skipIf(!SHOULD_RUN)("at0980 — idle pages hold no motion", () => {
  test(
    "a deck at rest holds nothing and arms no probe on any page; a running glyph holds without arming it",
    async () => {
      const app = await launchTugApp({ testName: "at0980-idle-pages", visible: true });
      try {
        // ---- At rest: a Session card and two rail cards. ---------------------
        await app.seedDeckState({ state: sessionDeck(), focusCardId: "A" });
        await waitForBodyReady(app, "A");
        await app.dispatchControlAction("toggle-cards");
        await app.dispatchControlAction("toggle-jots");
        const railKinds = ["cards", "jots"];
        for (const kind of railKinds) {
          const rail = await bodyOfKind(app, kind);
          await rail.waitForCondition<boolean>(QUIET, {
            timeoutMs: QUIET_WITHIN_MS,
          }).catch(() => undefined);
        }
        await app.waitForCondition<boolean>(QUIET, { timeoutMs: QUIET_WITHIN_MS }).catch(() => undefined);
        await app.body("A").waitForCondition<boolean>(QUIET, { timeoutMs: QUIET_WITHIN_MS }).catch(() => undefined);

        const rest = await everyPage(app);
        note("at0980 at rest, every page", rest);
        const kinds = Object.values(rest).map((p) => p.kind);
        for (const kind of ["shell", "session", ...railKinds]) expect(kinds).toContain(kind);
        for (const [page, reading] of Object.entries(rest)) {
          expect({ page, holds: reading.holds, armed: reading.armed }).toEqual({
            page,
            holds: 0,
            armed: false,
          });
          expect(reading.recording).toBe(false);
        }

        // ---- Running: glyphs on screen hold, the probe stays disarmed. -------
        await app.seedDeckState({ state: runningDeck(), focusCardId: "G" });
        const gallery = await waitForBodyReady(app, "G");
        await gallery.waitForCondition<boolean>(
          `window.__tugMotion.probe().holds > 0`,
          { timeoutMs: QUIET_WITHIN_MS },
        );
        const running = await gallery.evalJS<PageProbe>(PROBE);
        note("at0980 running glyphs, recording off", running);
        expect(running.holds).toBeGreaterThan(0);
        expect(running.recording).toBe(false);
        expect(running.armed).toBe(false);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
