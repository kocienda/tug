/**
 * at1001-ai-engine-control.test.ts — the Session card names its AI engine in
 * a choice it can be changed from, and Settings chooses the engine new
 * sessions run on ([AT1001]).
 *
 * ## Why this exists
 *
 * A session runs on Claude Code or OpenAI Codex. The Z4B strip's engine
 * control shows which, and offers OpenAI Codex only when `codex` is installed
 * at or above its floor and has an account to run on; otherwise the
 * item is disabled and the control says what is missing. Two properties have
 * to hold in the real app:
 *
 *   1. **A fresh card is on Claude Code, and Codex says why it cannot be
 *      chosen.** The harness gives each launch a credential file of its own
 *      and an empty one is no sign-in, so whatever `codex` is on this machine,
 *      Codex is disabled with "Log in to ChatGPT", "Install Codex" or the
 *      version it is older than.
 *   2. **Settings has the Default Engine row**, beside the AI Model editor.
 *   3. **Both are the segmented badge, two lines a segment.** On the card
 *      Codex's second line is the reason in a word or two and the running
 *      engine's is its version or a dash; in Settings Codex's is the installed
 *      version or "Not installed".
 *   4. **Session ▸ AI Engine is the same choice.** The running engine's row
 *      is checked, and the row of an engine that cannot be chosen is dark
 *      with the control's own short reason in its title.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/tugways/chrome/session-engine-control.tsx
 * @covers tugdeck/src/components/tugways/cards/settings-session-card-body.tsx
 * @covers tugdeck/src/lib/openai-auth-store.ts
 * @covers tugdeck/src/lib/engine-readiness.ts
 * @covers tugdeck/src/lib/engine-settings.ts
 * @covers tugdeck/src/lib/tool-use.ts
 * @covers tugdeck/src/components/tugways/tug-segmented-badge.tsx
 * @covers tugdeck/src/components/tugways/tug-segmented-control.tsx
 * @covers tugapp/Sources/MenuBarBuilder.swift
 * @covers tugdeck/src/components/tugways/cards/use-menu-state-publication.ts
 */

import { describe, expect, test } from "bun:test";
import { launchTugApp, note } from "./_harness";
import { kindBody } from "./_harness/card-reach";
import { sessionCardShape } from "./_harness/shapes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const CARD = '[data-card-id="A"]';
const CONTROL = `${CARD} [data-slot="session-engine-control"]`;
const SEGMENT = (engine: string): string => `${CONTROL} [data-segment-value="${engine}"]`;

const SETTINGS = '[data-testid="settings-session-card"]';
const DEFAULT_ENGINE = `${SETTINGS} [data-testid="settings-default-engine"]`;

/** A segment's second line, read inside the badge that draws it. */
const DETAIL = (scope: string, engine: string): string => `(function(){
  var el = document.querySelector(${JSON.stringify(
    `${scope} [data-slot="tug-segmented-badge"] [data-lines="2"] [data-segment-value="${engine}"] .tug-segmented-badge-detail`,
  )});
  return el ? el.textContent : null;
})()`;

/** What the control knows of Codex: its reason, or null once it is offered. */
const CODEX_REASON = `(function(){
  var el = document.querySelector(${JSON.stringify(CONTROL)});
  return el ? (JSON.parse(el.getAttribute("data-unavailable") || "{}").codex || null) : null;
})()`;

describe.skipIf(!SHOULD_RUN)("AT1001: the AI Engine control and the Default Engine row", () => {
  test(
    "a fresh card is on Claude Code with Codex disabled for a reason, and Settings names the default engine",
    async () => {
      const app = await launchTugApp({ testName: "at1001-ai-engine-control" });
      try {
        await app.seedDeckState({ state: sessionCardShape({ width: 820, height: 560 }), focusCardId: "A" });
        await app.waitForCondition<boolean>(
          `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered("A")`,
        );
        await app.bindSession("A");
        await app.awaitEngineReady("A");

        const body = app.body("A");
        await body.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(SEGMENT("claude"))}) !== null`,
          { timeoutMs: 8000 },
        );
        expect(
          await body.evalJS<string | null>(
            `document.querySelector(${JSON.stringify(SEGMENT("claude"))}).getAttribute("data-state")`,
          ),
        ).toBe("on");

        // The Codex answers arrive after connect; wait for the probe to settle
        // past "Checking for Codex…".
        await body.waitForCondition<boolean>(
          `(function(){ var r = ${CODEX_REASON}; return r !== null && r.indexOf("Checking") !== 0; })()`,
          { timeoutMs: 15000 },
        );
        const reason = await body.evalJS<string | null>(CODEX_REASON);
        expect(
          reason === "Log in to ChatGPT" ||
            reason === "Install Codex" ||
            (reason !== null && /^Codex \S+ is older than \S+$/.test(reason)),
        ).toBe(true);
        expect(
          await body.evalJS<boolean>(
            `document.querySelector(${JSON.stringify(SEGMENT("codex"))}).disabled === true`,
          ),
        ).toBe(true);

        // Two lines a segment: the reason, short, under Codex; a version or a
        // dash under the running engine.
        const codexDetail = await body.evalJS<string | null>(DETAIL(CONTROL, "codex"));
        const claudeDetail = await body.evalJS<string | null>(DETAIL(CONTROL, "claude"));
        note(`at1001 card details: ${JSON.stringify({ claudeDetail, codexDetail, reason })}`);
        expect(["Log in", "Not installed", "Update needed"]).toContain(codexDetail as string);
        expect(claudeDetail === "—" || /^\d+\.\d+/.test(claudeDetail ?? "")).toBe(true);

        // Session ▸ AI Engine says the same: Claude Code checked, Codex dark
        // with the segment's reason in its title. The gate rides the next
        // menu-state push, so the reading is polled.
        const wantCodexTitle = `OpenAI Codex (${codexDetail})`;
        const deadline = Date.now() + 8000;
        const readRow = async (
          engine: string,
        ): Promise<{ title: string; enabled: boolean; state: number } | null> => {
          const item = await app.menuItemState(`session.engine.${engine}`);
          return item.found ? { title: item.title, enabled: item.enabled, state: item.state } : null;
        };
        let rows = { claude: await readRow("claude"), codex: await readRow("codex") };
        while (Date.now() < deadline && !(rows.claude?.state === 1 && rows.codex?.title === wantCodexTitle)) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          rows = { claude: await readRow("claude"), codex: await readRow("codex") };
        }
        note(`at1001 menu rows: ${JSON.stringify(rows)}`);
        expect(rows.claude?.state).toBe(1);
        expect(rows.claude?.enabled).toBe(true);
        expect(rows.codex?.title).toBe(wantCodexTitle);
        expect(rows.codex?.state).toBe(0);
        expect(rows.codex?.enabled).toBe(false);

        // Settings, on its Session Card tab, carries the Default Engine row.
        await app.evalJS(`window.__tug.dispatchControlAction("show-card", { component: "settings" })`);
        const settings = kindBody(app, "settings");
        await settings.waitForCondition<boolean>(
          `document.querySelector('[data-testid="settings-card"]') !== null`,
          { timeoutMs: 8000 },
        );
        await settings.click('[data-testid="tug-tab-view-list"] [data-tab-value="sessionCard"]');
        await settings.waitForCondition<boolean>(
          `document.querySelector(${JSON.stringify(DEFAULT_ENGINE)}) !== null`,
          { timeoutMs: 8000 },
        );
        expect(
          await settings.evalJS<string | null>(
            `(function(){
              var el = document.querySelector(${JSON.stringify(`${DEFAULT_ENGINE} [data-segment-value="claude"]`)});
              return el ? el.getAttribute("data-state") : null;
            })()`,
          ),
        ).toBe("on");
        const defaultCodex = await settings.evalJS<string | null>(DETAIL(DEFAULT_ENGINE, "codex"));
        const defaultClaude = await settings.evalJS<string | null>(DETAIL(DEFAULT_ENGINE, "claude"));
        note(`at1001 settings details: ${JSON.stringify({ defaultClaude, defaultCodex })}`);
        expect(defaultCodex !== null && defaultClaude !== null).toBe(true);
        expect(
          defaultCodex === "Not installed" || defaultCodex === "—" || /^\d+\.\d+/.test(defaultCodex ?? ""),
        ).toBe(true);
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
