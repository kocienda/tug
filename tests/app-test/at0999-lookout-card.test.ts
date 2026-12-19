/**
 * at0999-lookout-card.test.ts — the Lookout card opens as a sidebar card and
 * draws a snapshot: the mode line with its Refresh, a section per repo, a row
 * per PR naming the session it is tied to and, when its Live listener
 * stopped, why, a row per check, failures first, and the reason the mode is
 * not the one asked.
 *
 * The instance's tugbank keeps the mode Manual, so the card's first frame
 * carries the kept mode and first use chooses nothing. The card's first load
 * asks tugcast for one real read, which on a harness instance has no GitHub
 * project open and so publishes no rows. The test waits for that read to
 * land, then hands the page's store fixture frames in the wire's own shape,
 * as tugcast would; nothing reads again in Manual, so the fixture is what the
 * card shows.
 *
 * @covers tugdeck/src/components/lookout/lookout-card.tsx
 * @covers tugdeck/src/components/lookout/lookout-card.css
 * @covers tugdeck/src/components/lookout/lookout-card-registration.tsx
 * @covers tugdeck/src/components/lookout/lookout-model.ts
 * @covers tugdeck/src/lib/lookout-store.ts
 * @covers tugdeck/src/lib/lookout-card-id.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note } from "./_harness";
import { priorCardDeck } from "./_harness/shapes";
import {
  mkTempTugbank,
  rmTempTugbank,
  seedTugbankForLaunch,
  tugbankWrite,
} from "./_harness/tugbank-helpers";
import { kindBody } from "./_harness/card-reach";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

/** One read's frame, as tugcast's `LookoutSnapshot` serializes it. */
const FIXTURE = {
  reading: false,
  readAtMs: Date.UTC(2026, 11, 19, 14, 5),
  gh: { state: "signedIn", path: "/opt/homebrew/bin/gh", account: "someone", offer: null },
  repos: [
    { nameWithOwner: "acme/rocket", projects: ["/work/rocket"] },
    { nameWithOwner: "acme/site", projects: ["/work/site"] },
  ],
  prs: [
    {
      repo: "acme/rocket",
      number: 12,
      title: "Throttle the second stage",
      url: "https://github.com/acme/rocket/pull/12",
      isDraft: false,
      headRef: "throttle",
      headOid: "1111111",
      baseRef: "main",
      mergeable: "MERGEABLE",
      reviewDecision: "REVIEW_REQUIRED",
      updatedAt: "2026-12-19T14:00:00Z",
      checksState: "FAILURE",
      checks: [
        { name: "lint", workflow: "CI", outcome: "passed", jobId: 1, runId: 9, url: null },
        { name: "build", workflow: "CI", outcome: "failed", jobId: 2, runId: 9, url: null },
      ],
      projects: ["/work/rocket"],
      session: { sessionId: "s-1", lineId: "line-1", callsign: "mighty-cabin", name: null, via: "created" },
    },
    {
      repo: "acme/site",
      number: 3,
      title: "Move the docs",
      url: "https://github.com/acme/site/pull/3",
      isDraft: true,
      headRef: "docs",
      headOid: "2222222",
      baseRef: "main",
      mergeable: "CONFLICTING",
      reviewDecision: null,
      updatedAt: "2026-12-19T12:00:00Z",
      checksState: "PENDING",
      checks: [{ name: "deploy", workflow: "Pages", outcome: "pending", jobId: 3, runId: 8, url: null }],
      projects: ["/work/site"],
      session: null,
      listenError: "HTTP 404: Not Found",
    },
  ],
  error: null,
  rateLimit: { cost: 1, remaining: 4999 },
  mode: "live",
  modeNotice: null,
};

describe.skipIf(!SHOULD_RUN)("at0999 — the Lookout card", () => {
  test(
    "opens as a sidebar card and draws a snapshot's PRs and checks",
    async () => {
      const tugbankPath = mkTempTugbank();
      try {
        seedTugbankForLaunch(tugbankPath);
        tugbankWrite(tugbankPath, "dev.tugapp.lookout", "update_mode", "string", "manual");
        const app = await launchTugApp({
          testName: "at0999-lookout",
          env: { TUGBANK_PATH: tugbankPath },
        });
        try {
          await app.seedDeckState({ state: priorCardDeck(), focusCardId: "A" });
          await app.waitForCondition<boolean>(
            `window.__tug.assertHostRootRegistered("A")`,
            { timeoutMs: 5_000 },
          );

          await app.dispatchControlAction("toggle-lookout");
          const body = kindBody(app, "lookout");
          await body.waitForCondition<boolean>(
            `document.querySelector('[data-testid="lookout-card"]') !== null`,
            { timeoutMs: 15_000 },
          );

          // The first load's own read lands before the fixture does, so the
          // fixture is the last frame the store sees.
          await body.waitForCondition<boolean>(
            `(() => { const s = window.__tug.lookoutSnapshot(); return s.received && !s.reading && s.readAtMs !== null; })()`,
            { timeoutMs: 20_000 },
          );
          // The kept mode reached the card on tugcast's own frame.
          expect(await body.evalJS<string | null>(`window.__tug.lookoutSnapshot().mode`)).toBe("manual");
          await body.evalJS<null>(`(window.__tug.ingestLookout(${JSON.stringify(FIXTURE)}), null)`);
          await body.waitForCondition<boolean>(
            `document.querySelectorAll('[data-lookout-row="pr"]').length === 2`,
            { timeoutMs: 5_000 },
          );

          const read = await body.evalJS<{
            mode: string;
            read: string;
            refresh: boolean;
            repos: string[];
            prs: string[];
            outcomes: string[];
            summaries: string[];
            notice: boolean;
            empty: boolean;
            sessions: string[];
            listens: string[];
            modeNotice: boolean;
          }>(`(() => {
            const text = (sel) => Array.from(document.querySelectorAll(sel)).map((el) => el.textContent.trim());
            return {
              mode: document.querySelector('[data-slot="lookout-mode"]').textContent.trim(),
              read: document.querySelector('[data-slot="lookout-read"]').textContent.trim(),
              refresh: document.querySelector('.lookout-refresh') !== null,
              repos: text('[data-slot="lookout-repo"]'),
              prs: Array.from(document.querySelectorAll('[data-lookout-row="pr"]')).map((el) => el.getAttribute("data-pr")),
              outcomes: Array.from(document.querySelectorAll('[data-lookout-row="check"]')).map((el) => el.getAttribute("data-outcome")),
              summaries: text('.lookout-checks-summary'),
              notice: document.querySelector('[data-slot="lookout-gh-notice"]') !== null,
              empty: document.querySelector('[data-lookout-line="empty"]') !== null,
              sessions: Array.from(document.querySelectorAll('[data-lookout-row="pr"]')).map((el) => el.querySelector('.lookout-pr-session')?.textContent.trim() ?? ""),
              listens: Array.from(document.querySelectorAll('[data-lookout-row="pr"]')).map((el) => el.querySelector('[data-lookout-listen]')?.textContent.trim() ?? ""),
              modeNotice: document.querySelector('[data-slot="lookout-mode-notice"]') !== null,
            };
          })()`);
          note("at0999 card", JSON.stringify(read));

          expect(read.mode).toBe("Live");
          expect(read.modeNotice).toBe(false);
          expect(read.read.startsWith("Read at ")).toBe(true);
          expect(read.refresh).toBe(true);
          expect(read.repos).toEqual(["acme/rocket", "acme/site"]);
          expect(read.prs).toEqual(["acme/rocket#12", "acme/site#3"]);
          // Failures first within a PR.
          expect(read.outcomes).toEqual(["failed", "passed", "pending"]);
          expect(read.summaries).toEqual(["1 failed", "1 running"]);
          expect(read.notice).toBe(false);
          expect(read.empty).toBe(false);
          // The PR a session opened names that session's line; the other
          // names none.
          expect(read.sessions).toEqual(["mighty-cabin", ""]);
          // The PR whose listener stopped says why; the other says nothing.
          expect(read.listens).toEqual(["", "Not listening: HTTP 404: Not Found"]);

          // A fall to Manual: the mode line says Manual and the reason
          // stands under it.
          const fallen = { ...FIXTURE, mode: "manual", modeNotice: "HTTP 422: Subscription limit exceeded" };
          await body.evalJS<null>(`(window.__tug.ingestLookout(${JSON.stringify(fallen)}), null)`);
          await body.waitForCondition<boolean>(
            `document.querySelector('[data-slot="lookout-mode-notice"]') !== null`,
            { timeoutMs: 5_000 },
          );
          const after = await body.evalJS<{ mode: string; notice: string }>(`(() => ({
            mode: document.querySelector('[data-slot="lookout-mode"]').textContent.trim(),
            notice: document.querySelector('[data-slot="lookout-mode-notice"]').textContent.trim(),
          }))()`);
          expect(after).toEqual({ mode: "Manual", notice: "HTTP 422: Subscription limit exceeded" });
        } finally {
          await app.close();
        }
      } finally {
        rmTempTugbank(tugbankPath);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
