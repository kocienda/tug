/**
 * at0913-auto-resume-offer.test.ts — a turn refused at a usage limit carries
 * the auto-resume offer, and the offer walks its four states.
 *
 * The scheduler that owns the resume lives in tugcast and publishes each
 * line's state on SESSION_SIDEBAND; this drives the deck's side of that: a
 * refused turn's notice, then the scheduler's frames for it, applied through
 * the test surface, and the presses each state offers, held rather than sent.
 * It reads that the offer stands under the refusal it belongs to and nowhere
 * else, that Armed asks before it turns itself off, that Off and Missed press
 * the right action, and that Done has nothing left to press.
 *
 * @covers tugdeck/src/components/tugways/cards/auto-resume-offer.tsx
 * @covers tugdeck/src/components/tugways/cards/auto-resume-offer.css
 * @covers tugdeck/src/lib/auto-resume-store.ts
 * @covers tugdeck/src/components/tugways/cards/session-usage-limit-notice.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp } from "./_harness";
import type { SessionDriveAction } from "./_harness/client";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;
const FEED_CODE_OUTPUT = 0x40;
const SID = "at0913-A";
const MSG = `${SID}-m1`;
const RESET = Math.floor(Date.now() / 1000) + 2 * 3_600;

const OFFER = ".auto-resume-offer";

function deckShape(): Record<string, unknown> {
  return {
    cards: [{ id: "A", componentId: "session", title: "Session", closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 900, height: 700 },
        cardIds: ["A"],
        activeCardId: "A",
        title: "",
        acceptsFamilies: ["standard"],
      },
    ],
    activePaneId: "p1",
    hasFocus: true,
  };
}

function frame(decoded: Record<string, unknown>): SessionDriveAction {
  return { op: "ingestFrame", feedId: FEED_CODE_OUTPUT, decoded: { tug_session_id: SID, ...decoded } };
}

/** The scheduler's frame for this session's refusal, in `state`. */
function autoResume(state: string, extra: Record<string, unknown> = {}): string {
  const payload = {
    type: "auto_resume",
    tug_session_id: SID,
    state,
    kind: "turn",
    arc: null,
    resets_at: RESET,
    rate_limit_type: "five_hour",
    anchor: MSG,
    at: Math.floor(Date.now() / 1000),
    ...extra,
  };
  return `(window.__tug.ingestAutoResume(${JSON.stringify(payload)}), true)`;
}

const stateIs = (state: string): string =>
  `document.querySelector('${OFFER}')?.getAttribute('data-auto-resume-state') === ${JSON.stringify(state)}`;
const offerGone = `document.querySelector('${OFFER}') === null`;
const offerText = `document.querySelector('${OFFER}')?.textContent ?? ""`;

describe.skipIf(!SHOULD_RUN)("at0913 — the auto-resume offer", () => {
  test(
    "a refused turn's offer walks Armed, Off, Missed and Done",
    async () => {
      const app = await launchTugApp({ testName: "at0913-auto-resume-offer" });
      try {
        await app.seedDeckState({ state: deckShape(), focusCardId: "A" });
        await app.bindSession("A", { tugSessionId: SID });
        await app.awaitEngineReady("A", { timeoutMs: 15_000 });

        await app.driveSessionBatch("A", [
          { op: "send", text: "hi" },
          frame({
            type: "content_block_start",
            msg_id: MSG,
            block_index: 0,
            kind: "text",
            api_error: {
              error: "rate_limit",
              rate_limit_info: {
                status: "rejected",
                resetsAt: RESET,
                rateLimitType: "five_hour",
                overageStatus: "rejected",
                isUsingOverage: false,
              },
            },
          }),
          frame({
            type: "assistant_text",
            seq: 0,
            rev: 0,
            status: "complete",
            msg_id: MSG,
            block_index: 0,
            text: "You've hit your session limit",
            is_partial: false,
          }),
          frame({ type: "turn_complete", seq: 0, msg_id: MSG, result: "success" }),
        ]);
        const card = app.body("A");
        await card.waitForCondition<boolean>(
          "document.querySelector('.session-usage-limit-notice') !== null",
          { timeoutMs: 10_000 },
        );
        await card.evalJS("(window.__tug.captureAutoResumePresses(), true)");

        // ── An entry for another refusal draws nothing under this one. ──
        await card.evalJS(autoResume("armed", { anchor: `${SID}-other` }));
        await card.evalJS(autoResume("armed", { kind: "arc", arc: "demo" }));
        expect(await card.evalJS<boolean>(offerGone)).toBe(true);

        // ── Armed: a countdown to the reset, and a cancel that asks first. ──
        await card.evalJS(autoResume("armed"));
        await card.waitForCondition<boolean>(stateIs("armed"), { timeoutMs: 5_000 });
        expect(await card.evalJS<string>(offerText)).toContain("Resumes automatically in 2h");
        expect(await card.evalJS<string>(offerText)).not.toContain("Mac may sleep");
        // Keep-awake let go for a low battery: the quiet line under it.
        await card.evalJS(autoResume("armed", { mac_may_sleep_below: 20 }));
        await card.waitForCondition<boolean>(
          "document.querySelector('.auto-resume-offer-sleep')?.textContent === 'Mac may sleep, battery below 20%'",
          { timeoutMs: 5_000 },
        );
        await card.click('[data-testid="auto-resume-cancel"]');
        await card.waitForCondition<boolean>(
          "document.querySelector('.tug-confirm-popover-actions') !== null",
          { timeoutMs: 5_000 },
        );
        expect(await card.evalJS<string[]>("window.__tug.autoResumePresses()")).toEqual([]);
        await card.click(".tug-confirm-popover-actions button:last-of-type");
        await card.waitForCondition<boolean>(
          `window.__tug.autoResumePresses().length === 1`,
          { timeoutMs: 5_000 },
        );
        expect(await card.evalJS<string[]>("window.__tug.autoResumePresses()")).toEqual([
          `auto_resume_cancel ${SID}`,
        ]);

        // ── Off: Resume now, or arm it again. ──
        await card.evalJS(autoResume("off"));
        await card.waitForCondition<boolean>(stateIs("off"), { timeoutMs: 5_000 });
        expect(await card.evalJS<string>(offerText)).toContain("Resets at");
        await card.click('[data-testid="auto-resume-arm"]');
        await card.click('[data-testid="auto-resume-resume"]');

        // ── Missed: ask, with Not now beside it. ──
        await card.evalJS(autoResume("missed"));
        await card.waitForCondition<boolean>(stateIs("missed"), { timeoutMs: 5_000 });
        expect(await card.evalJS<string>(offerText)).toContain("The limit reset");
        expect(await card.evalJS<string>(offerText)).not.toContain("while Tug was closed");
        await card.click('[data-testid="auto-resume-not-now"]');
        await card.click('[data-testid="auto-resume-now"]');
        expect(await card.evalJS<string[]>("window.__tug.autoResumePresses()")).toEqual([
          `auto_resume_cancel ${SID}`,
          `auto_resume_arm ${SID}`,
          `auto_resume_now ${SID}`,
          `auto_resume_cancel ${SID}`,
          `auto_resume_now ${SID}`,
        ]);

        // ── Done: said, with nothing left to press. ──
        await card.evalJS(autoResume("done"));
        await card.waitForCondition<boolean>(stateIs("done"), { timeoutMs: 5_000 });
        expect(await card.evalJS<string>(offerText)).toContain("Resumed automatically at");
        expect(await card.evalJS<number>(`document.querySelectorAll('${OFFER} button').length`)).toBe(0);

        // ── And a line with no entry draws no offer at all. ──
        await card.evalJS(
          `(window.__tug.ingestAutoResume(${JSON.stringify({ type: "auto_resume", tug_session_id: SID, state: "none" })}), true)`,
        );
        await card.waitForCondition<boolean>(offerGone, { timeoutMs: 5_000 });
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
