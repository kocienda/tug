/**
 * at0921-picker-directory-strip-and-paging.test.ts — the Choose Session sheet
 * keeps its project directory strip under the list, and shows a long project a
 * page at a time.
 *
 * ## What this gates
 *
 * The sheet opens on a project holding 45 sessions, whose order the fixture
 * fixes: session 3 is titled `zyzzyva`, on the first page, and session 30
 * `quokka`, past it.
 *
 *   - **The strip is there on open.** Browse and the path field stand under
 *     the list before anything is selected, and the field already shows the
 *     directory Open would go to. Fails if the field waits on a row again.
 *   - **A long project shows 20, and Show more shows 40.** The list ends on
 *     "Show 20 more · 20 of 45" directly after the 20th-newest session; a
 *     click pages in the next 20, puts the selection on the first of them,
 *     and the row then reads "Show 5 more · 40 of 45" after the 40th. The
 *     list is windowed, so the reading is the row that stands last, not a
 *     count of mounted rows.
 *   - **The filter reads only what is paged in.** `quokka` finds nothing while
 *     its session is past the page — and says "No match in the sessions shown"
 *     — and finds it once the page is in. `zyzzyva` is found from the start.
 *   - **The field follows the list, and takes the selection when edited.**
 *     Typing a second project's directory adds its group and gives the field
 *     the selection; picking one of its sessions hands the selection back to
 *     the list with the field still naming that project; picking a row of the
 *     first project rewrites the field to the first project's directory and
 *     retires the typed group.
 *   - **A directory the list does not know is a place Open goes.** Typing one
 *     adds its band, drawn selected, and Open submits a new session there —
 *     read off the page's own `picker.submit` record.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`.
 *
 * @covers tugdeck/src/components/tugways/cards/session-picker-form.tsx
 * @covers tugdeck/src/components/tugways/cards/session-picker-rows.ts
 * @covers tugdeck/src/components/tugways/cards/session-picker-cells.tsx
 * @covers tugdeck/src/components/tugways/cards/session-picker-groups.ts
 */

import { describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";

import { launchTugApp, note } from "./_harness";
import { waitForBodyReady } from "./_harness/card-reach";
import { sessionCardShape, SESSION_CARD_SIZE } from "./_harness/shapes";
import { testTmpDir } from "./_harness/test-cleanup";
import { mkSeededTugbank, rmTempTugbank } from "./_harness/tugbank-helpers";
import {
  PICKER_DIRECTORY_STRIP,
  PICKER_PATH_FIELD,
  PICKER_RESUME_ROW,
  removePickerSessions,
  seedLongPickerProject,
  seedPickerSessions,
  typePickerPathScript,
  type PickerSessionsFixture,
} from "./picker-sessions-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;
const WAIT = { timeoutMs: 10_000 };

const LONG_COUNT = 45;
const ON_FIRST_PAGE = 3;
const PAST_FIRST_PAGE = 30;

const LIST = ".session-card-picker-list-view";
const FILTER = '[data-tug-focus-key="session-picker-cycle:1"]';
const OPEN = '[data-testid="session-card-picker-open"]';
const MORE = '[data-testid="session-card-picker-more"]';
const BAND = '[data-testid="session-card-picker-group"]';
const NEW_ROW = '[data-testid="session-card-picker-session-new"]';
const EMPTY = '[data-testid="session-card-picker-sessions-empty"]';

const q = (v: string): string => JSON.stringify(v);

/** Scroll the Sessions list to an end, so the rows there are mounted. */
function scrollListScript(end: "top" | "bottom"): string {
  return `(function () {
    var list = document.querySelector(${q(LIST)});
    if (list === null) return false;
    list.scrollTop = ${end === "top" ? "0" : "list.scrollHeight"};
    return true;
  })()`;
}

/** The strip's field text, and whether the field holds the selection. */
const STRIP_STATE = `(function () {
  var strip = document.querySelector(${q(PICKER_DIRECTORY_STRIP)});
  var field = document.querySelector(${q(PICKER_PATH_FIELD)});
  if (strip === null || field === null) return null;
  return { value: field.value, owns: strip.getAttribute("data-owns-selection") === "true" };
})()`;

function stripIs(value: string, owns: boolean): string {
  return `(function () {
    var s = ${STRIP_STATE};
    return s !== null && s.value === ${q(value)} && s.owns === ${owns};
  })()`;
}

interface ListEnd {
  shown: string | null;
  total: string | null;
  label: string;
  /** The session row standing directly above the Show more row. */
  lastSession: string | null;
}

/**
 * With the list scrolled to its end: the Show more row's reading and the
 * session above it, or `null` until that row is mounted showing `shown`.
 */
function listEndScript(shown: number): string {
  return `(function () {
    ${scrollListScript("bottom")};
    var more = document.querySelector(${q(MORE)});
    if (more === null || more.getAttribute("data-shown") !== "${shown}") return null;
    var sessions = document.querySelectorAll(${q(PICKER_RESUME_ROW)});
    return {
      shown: more.getAttribute("data-shown"),
      total: more.getAttribute("data-total"),
      label: (more.textContent || "").trim(),
      lastSession: sessions.length === 0
        ? null
        : sessions[sessions.length - 1].getAttribute("data-session-id"),
    };
  })()`;
}

/** Type `query` into the picker's filter the way a keystroke lands it. */
function typeFilterScript(query: string): string {
  return `(function () {
    var el = document.querySelector(${q(FILTER)});
    if (el === null) return false;
    if (el.tagName !== "INPUT") el = el.querySelector("input");
    if (el === null) return false;
    var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(el, ${q(query)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  })()`;
}

/** The session ids of the mounted session rows, in order. */
const SESSION_IDS = `Array.from(document.querySelectorAll(${q(PICKER_RESUME_ROW)})).map(function (r) {
  return r.getAttribute("data-session-id");
})`;

function clickScript(selector: string): string {
  return `(function () {
    var el = document.querySelector(${q(selector)});
    if (el === null) return false;
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    return true;
  })()`;
}

const sessionRow = (id: string): string => `${PICKER_RESUME_ROW}[data-session-id="${id}"]`;
const bandOf = (dir: string): string => `${BAND}[data-project-dir=${q(dir)}]`;
const present = (selector: string): string => `document.querySelector(${q(selector)}) !== null`;

describe.skipIf(!SHOULD_RUN)("at0921 — the picker's directory strip and paged sessions", () => {
  test(
    "the strip stands under the list and follows it; a long project pages 20 at a time",
    async () => {
      let long: PickerSessionsFixture | null = null;
      let second: PickerSessionsFixture | null = null;
      long = seedLongPickerProject("at0921-long", LONG_COUNT, {
        [ON_FIRST_PAGE]: "zyzzyva ledger",
        [PAST_FIRST_PAGE]: "quokka ledger",
      });
      second = seedPickerSessions("at0921-second");
      const unknownDir = realpathSync(testTmpDir("at0921-unknown-"));
      const ids = long.sessions.map((s) => s.id);
      // The picker opens on the long project, which every page reads at mount.
      const tugbank = mkSeededTugbank([
        {
          domain: "dev.tugapp.app",
          key: "default-project-path",
          type: "string",
          value: long.projectDir,
        },
      ]);
      const app = await launchTugApp({
        testName: "at0921-picker-directory-strip-and-paging",
        env: { TUGBANK_PATH: tugbank },
      });
      try {
        await app.seedDeckState({ state: sessionCardShape(SESSION_CARD_SIZE), focusCardId: "A" });
        await waitForBodyReady(app, "A");
        const body = app.body("A");

        // ---- The strip is there on open, naming where Open goes ----
        await body.waitForCondition<boolean>(present(PICKER_DIRECTORY_STRIP), WAIT);
        await body.waitForCondition<boolean>(stripIs(long.projectDir, false), WAIT);
        expect(
          await body.evalJS<boolean>(present('[data-slot="tug-file-chooser-browse"]')),
          "Browse stands in the strip on open",
        ).toBe(true);

        // ---- A project of 45 shows 20 and a Show more row ----
        await body.waitForCondition<boolean>(`${listEndScript(20)} !== null`, WAIT);
        const firstPage = (await body.evalJS<ListEnd | null>(listEndScript(20))) as ListEnd;
        note(`at0921 first page: ${JSON.stringify(firstPage)}`);
        expect(firstPage.total).toBe(String(LONG_COUNT));
        expect(firstPage.label).toContain("Show 20 more · 20 of 45");
        expect(firstPage.lastSession, "the 20th-newest session ends the first page").toBe(ids[19]);

        // ---- The filter reads only the sessions paged in ----
        expect(await body.evalJS<boolean>(typeFilterScript("quokka"))).toBe(true);
        await body.waitForCondition<boolean>(present(EMPTY), WAIT);
        expect(
          (await body.evalJS<string>(`document.querySelector(${q(EMPTY)}).textContent`)).trim(),
        ).toBe("No match in the sessions shown");
        // The empty section reads as a quiet hint: italic.
        expect(
          await body.evalJS<string>(`getComputedStyle(document.querySelector(${q(EMPTY)})).fontStyle`),
          "the picker's empty line is an italic hint",
        ).toBe("italic");
        expect(await body.evalJS<boolean>(typeFilterScript("zyzzyva"))).toBe(true);
        await body.waitForCondition<boolean>(
          `JSON.stringify(${SESSION_IDS}) === ${q(JSON.stringify([ids[ON_FIRST_PAGE]]))}`,
          WAIT,
        );
        expect(await body.evalJS<boolean>(present(MORE)), "no Show more row under a filter").toBe(
          false,
        );
        expect(await body.evalJS<boolean>(typeFilterScript(""))).toBe(true);
        await body.waitForCondition<boolean>(`${listEndScript(20)} !== null`, WAIT);

        // ---- Show more pages in the next 20 and selects the first of them ----
        expect(await body.evalJS<boolean>(clickScript(MORE))).toBe(true);
        await body.waitForCondition<boolean>(
          present(`${sessionRow(ids[20])}[data-selected="true"]`),
          WAIT,
        );
        await body.waitForCondition<boolean>(`${listEndScript(40)} !== null`, WAIT);
        const secondPage = (await body.evalJS<ListEnd | null>(listEndScript(40))) as ListEnd;
        note(`at0921 second page: ${JSON.stringify(secondPage)}`);
        expect(secondPage.label).toContain("Show 5 more · 40 of 45");
        expect(secondPage.lastSession, "the 40th-newest session ends the second page").toBe(
          ids[39],
        );
        // Paged in, the session the filter missed is found.
        expect(await body.evalJS<boolean>(typeFilterScript("quokka"))).toBe(true);
        await body.waitForCondition<boolean>(
          `JSON.stringify(${SESSION_IDS}) === ${q(JSON.stringify([ids[PAST_FIRST_PAGE]]))}`,
          WAIT,
        );
        expect(await body.evalJS<boolean>(typeFilterScript(""))).toBe(true);
        await body.waitForCondition<boolean>(`${listEndScript(40)} !== null`, WAIT);

        // ---- An edit takes the selection; a pick hands it back ----
        expect(await body.evalJS<boolean>(typePickerPathScript(second.projectDir))).toBe(true);
        await body.waitForCondition<boolean>(stripIs(second.projectDir, true), WAIT);
        await body.waitForCondition<boolean>(
          present(`${bandOf(second.projectDir)}[data-selected="true"]`),
          WAIT,
        );
        // The typed project is the list's last group: its sessions are at the end.
        const secondIds = second.sessions.map((s) => s.id);
        const aSecondSession = `(function () {
          ${scrollListScript("bottom")};
          var want = ${JSON.stringify(secondIds)};
          var found = ${SESSION_IDS}.filter(function (id) { return want.indexOf(id) !== -1; });
          return found.length === 0 ? null : found[0];
        })()`;
        await body.waitForCondition<boolean>(`${aSecondSession} !== null`, WAIT);
        const picked = (await body.evalJS<string | null>(aSecondSession)) as string;
        expect(await body.evalJS<boolean>(clickScript(sessionRow(picked)))).toBe(true);
        await body.waitForCondition<boolean>(stripIs(second.projectDir, false), WAIT);
        await body.waitForCondition<boolean>(
          present(`${sessionRow(picked)}[data-selected="true"]`),
          WAIT,
        );

        // ---- A pick in another project rewrites the field ----
        const longNew = `${NEW_ROW}[data-project-dir=${q(long.projectDir)}]`;
        await body.waitForCondition<boolean>(
          `(function () { ${scrollListScript("top")}; return ${present(longNew)}; })()`,
          WAIT,
        );
        expect(await body.evalJS<boolean>(clickScript(longNew))).toBe(true);
        await body.waitForCondition<boolean>(stripIs(long.projectDir, false), WAIT);
        // The typed group is retired: the long project's Show more row ends the list again.
        await body.waitForCondition<boolean>(
          `${listEndScript(40)} !== null && !(${present(bandOf(second.projectDir))})`,
          WAIT,
        );

        // ---- A directory the list does not know: its band, and Open goes there ----
        expect(await body.evalJS<boolean>(typePickerPathScript(unknownDir))).toBe(true);
        await body.waitForCondition<boolean>(stripIs(unknownDir, true), WAIT);
        await body.waitForCondition<boolean>(
          `${present(`${bandOf(unknownDir)}[data-selected="true"]`)} &&
            document.querySelector(${q(OPEN)}).disabled === false`,
          WAIT,
        );
        const mark = await body.markDeckTrace();
        expect(await body.evalJS<boolean>(clickScript(OPEN))).toBe(true);
        const submits: Record<string, unknown>[] = [];
        for (const e of await body.getDeckTrace({ since: mark })) {
          if (e.kind === "session-lifecycle" && e.event === "picker.submit") {
            submits.push(e.fields as Record<string, unknown>);
          }
        }
        note(`at0921 submit: ${JSON.stringify(submits)}`);
        expect(submits.length).toBe(1);
        const fields = submits[0];
        expect(fields.project_dir).toBe(unknownDir);
        expect(fields.session_mode).toBe("new");
      } catch (err) {
        const tail = app.tailLog(200);
        if (tail !== "") process.stderr.write(`\n[at0921] log tail:\n${tail}\n`);
        throw err;
      } finally {
        await app.close();
        rmTempTugbank(tugbank);
        removePickerSessions(long);
        removePickerSessions(second);
      }
    },
    TEST_TIMEOUT_MS,
  );
});
