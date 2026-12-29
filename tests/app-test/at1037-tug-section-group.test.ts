/**
 * at1037-tug-section-group.test.ts — `TugSectionFrame` and `TugSectionGroup`,
 * mounted from their gallery pages in the running app, with the large header
 * step they and `TugModalPanel` share.
 *
 * Held to:
 *
 * - a frame draws its title at 18px and its description at 16px, its body and
 *   its question in the title's column, and its buttons at the frame's end;
 * - a title too long for its row wraps inside the frame;
 * - a section not in use draws its header quieter and nothing else;
 * - a question takes the section's own button row and Cancel gives it back;
 * - a group folds by a press on its name, on a badge and on its chevron, and
 *   by Space on the keyboard's cursor, and a closed group keeps its badges;
 * - badges past the header's room wrap inside it;
 * - the panel is 600px at its `xwide` step, with the same large title.
 *
 * @covers tugdeck/src/components/tugways/tug-section-frame.tsx
 * @covers tugdeck/src/components/tugways/tug-section-frame.css
 * @covers tugdeck/src/components/tugways/tug-section-group.tsx
 * @covers tugdeck/src/components/tugways/tug-section-group.css
 * @covers tugdeck/src/components/tugways/tug-sheet-header.css
 * @covers tugdeck/src/components/tugways/cards/gallery-tug-section-frame.tsx
 * @covers tugdeck/src/components/tugways/cards/gallery-tug-section-group.tsx
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

// Kept local: every file's `seed` builds its own deck and waits on its own
// readiness, so the name is shared and the function is not.
async function seed(app: App, cardId: string, componentId: string): Promise<BodyApp> {
  await app.seedDeckState({
    state: {
      cards: [{ id: cardId, componentId, title: cardId, closable: true }],
      panes: [
        {
          id: "p1",
          position: { x: 40, y: 40 },
          size: { width: 760, height: 900 },
          cardIds: [cardId],
          activeCardId: cardId,
          title: "",
          acceptsFamilies: ["maker"],
        },
      ],
      activePaneId: "p1",
      hasFocus: true,
    },
    cardStates: {},
    focusCardId: cardId,
  });
  await app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(cardId)})`,
  );
  const body = app.body(cardId);
  await body.waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(`[data-testid="${componentId}"]`)}) !== null`,
    { timeoutMs: 5_000 },
  );
  return body;
}

interface FrameReading {
  slot: string | null;
  named: boolean;
  titleSize: string;
  descriptionSize: string | null;
  headerOpacity: string;
  /** How far the body's content starts from the title's leading edge. */
  bodyOffTitle: number | null;
  questionOffTitle: number | null;
  /** The room between the last button and the frame's end, padding and border included. */
  buttonsOffEnd: number | null;
  titleLines: number;
  overflow: number;
}

/** One frame, read by its test id. */
function readFrame(id: string): string {
  return `(function () {
    var frame = document.querySelector('[data-testid="${id}"]');
    var title = frame.querySelector(".tug-sheet-title");
    var description = frame.querySelector(".tug-sheet-description");
    var titleBox = title.getBoundingClientRect();
    function offTitle(selector) {
      var part = frame.querySelector(selector);
      if (part === null) return null;
      return Math.round(part.firstElementChild.getBoundingClientRect().left - titleBox.left);
    }
    var buttons = frame.querySelectorAll('[data-slot="tug-sheet-actions"] .tug-button');
    var last = buttons.length > 0 ? buttons[buttons.length - 1] : null;
    return {
      slot: frame.getAttribute("data-slot"),
      named: document.getElementById(frame.getAttribute("aria-labelledby")) === title,
      titleSize: getComputedStyle(title).fontSize,
      descriptionSize: description === null ? null : getComputedStyle(description).fontSize,
      headerOpacity: getComputedStyle(frame.querySelector('[data-slot="tug-sheet-header"]')).opacity,
      bodyOffTitle: offTitle(".tug-section-frame-body"),
      questionOffTitle: offTitle(".tug-section-frame-question"),
      buttonsOffEnd: last === null ? null : Math.round(frame.getBoundingClientRect().right - last.getBoundingClientRect().right),
      titleLines: Math.round(titleBox.height / parseFloat(getComputedStyle(title).lineHeight)),
      overflow: frame.scrollWidth - frame.clientWidth,
    };
  })()`;
}

const GROUPS = '[data-testid="gallery-section-groups"]';
const group = (value: string): string => `${GROUPS} [data-slot="tug-section-group"][data-accordion-item-value="${value}"]`;
const HEADER = "> .tug-accordion-header";

/** The open groups, by value. */
const OPEN = `Array.from(document.querySelectorAll('${GROUPS} [data-slot="tug-section-group"][data-state="open"]')).map(function (el) { return el.getAttribute("data-accordion-item-value"); }).join()`;

async function opened(body: BodyApp, values: string): Promise<void> {
  await body.waitForCondition<boolean>(`${OPEN} === ${JSON.stringify(values)}`, { timeoutMs: 5_000 });
}

describe.skipIf(!SHOULD_RUN)("at1037 — sections in frames, and groups that fold", () => {
  test(
    "a frame seats its parts, a group folds by pointer and by keyboard, and the panel takes the large step",
    async () => {
      const app = await launchTugApp({ testName: "at1037-tug-section-group" });
      try {
        // ── The frame ──────────────────────────────────────────────────────
        const frames = await seed(app, "frames", "gallery-tug-section-frame");
        const plain = await frames.evalJS<FrameReading>(readFrame("gallery-section-frame-needs"));
        expect(plain, "a section with a body and a button").toEqual({
          slot: "tug-section-frame",
          named: true,
          titleSize: "18px",
          descriptionSize: "16px",
          headerOpacity: "1",
          bodyOffTitle: 0,
          questionOffTitle: null,
          buttonsOffEnd: 17,
          titleLines: 1,
          overflow: 0,
        });
        const dimmed = await frames.evalJS<FrameReading>(readFrame("gallery-section-frame-dimmed"));
        expect(dimmed, "a section not in use: a quiet header, no body, its button").toMatchObject({
          headerOpacity: "0.75",
          bodyOffTitle: null,
          buttonsOffEnd: 17,
        });
        const long = await frames.evalJS<FrameReading>(readFrame("gallery-section-frame-long"));
        expect(long.titleLines, "a long title wraps").toBeGreaterThan(1);
        expect(long, "inside its frame, with the body still in its column").toMatchObject({ overflow: 0, bodyOffTitle: 0 });

        // ── The question ───────────────────────────────────────────────────
        const asks = "gallery-section-frame-asks";
        const rows = `document.querySelectorAll('[data-testid="${asks}"] [data-slot="tug-sheet-actions"]').length`;
        await frames.click('[data-testid="gallery-section-frame-ask"]');
        await frames.waitForCondition<boolean>(
          `document.querySelector('[data-testid="${asks}"] .tug-section-frame-question') !== null`,
          { timeoutMs: 5_000 },
        );
        const asked = await frames.evalJS<FrameReading>(readFrame(asks));
        expect(asked, "the question stands in the body's column").toMatchObject({ bodyOffTitle: 0, questionOffTitle: 0, buttonsOffEnd: 17 });
        expect(await frames.evalJS<number>(rows), "and is answered in the section's one button row").toBe(1);
        await frames.click('[data-testid="gallery-section-frame-cancel"]');
        await frames.waitForCondition<boolean>(
          `document.querySelector('[data-testid="${asks}"] .tug-section-frame-question') === null`,
          { timeoutMs: 5_000 },
        );

        // ── The group, by pointer ──────────────────────────────────────────
        const groups = await seed(app, "groups", "gallery-tug-section-group");
        await opened(groups, "ai");
        await groups.click(`${group("projects")} ${HEADER} .tug-label`);
        await opened(groups, "ai,projects");
        await groups.click(`${group("projects")} ${HEADER} [data-slot="tug-badge"]`);
        await opened(groups, "ai");
        await groups.click(`${group("projects")} ${HEADER} > [data-slot="tug-accordion-end-chevron"]`);
        await opened(groups, "ai,projects");

        const header = await groups.evalJS<{
          badges: number;
          badgeRows: number;
          overflow: number;
          clearOfName: boolean;
          clearOfChevron: boolean;
          sections: number;
          sectionGap: number;
        }>(`(function () {
          var git = document.querySelector('${group("git")} ${HEADER}');
          var badges = Array.from(git.querySelectorAll('[data-slot="tug-badge"]')).map(function (b) { return b.getBoundingClientRect(); });
          var name = git.querySelector(".tug-label").getBoundingClientRect();
          var chevron = git.querySelector('[data-slot="tug-accordion-end-chevron"]').getBoundingClientRect();
          var ai = Array.from(document.querySelectorAll('${group("ai")} [data-slot="tug-section-frame"]')).map(function (f) { return f.getBoundingClientRect(); });
          return {
            badges: badges.length,
            badgeRows: new Set(badges.map(function (b) { return Math.round(b.top); })).size,
            overflow: git.scrollWidth - git.clientWidth,
            clearOfName: badges.every(function (b) { return b.left >= name.right; }),
            clearOfChevron: badges.every(function (b) { return b.right <= chevron.left; }),
            sections: document.querySelectorAll('${group("git")} [data-slot="tug-section-frame"]').length,
            sectionGap: Math.round(ai[1].top - ai[0].bottom),
          };
        })()`);
        note("at1037 git header", JSON.stringify(header));
        expect(header.badgeRows, "badges past the header's room wrap").toBeGreaterThan(1);
        expect(header, "a closed group keeps every badge between its name and its chevron, and none of its sections").toMatchObject({
          badges: 4,
          overflow: 0,
          clearOfName: true,
          clearOfChevron: true,
          sections: 0,
          sectionGap: 8,
        });

        // ── The group, by keyboard ─────────────────────────────────────────
        const onGroups = `document.querySelector('${GROUPS} .tug-accordion[data-key-view-kbd]') !== null`;
        for (let i = 0; i < 6 && !(await groups.evalJS<boolean>(onGroups)); i += 1) {
          await app.nativeKey("Tab");
          await groups.waitForCondition<boolean>(onGroups, { timeoutMs: 1_000 }).catch(() => undefined);
        }
        expect(await groups.evalJS<boolean>(onGroups), "Tab reaches the groups").toBe(true);
        const cursor = `(document.querySelector('${GROUPS} [data-key-cursor]')?.getAttribute("data-accordion-value") ?? null)`;
        const at = await groups.evalJS<string | null>(cursor);
        note("at1037 cursor", String(at));
        const before = (await groups.evalJS<string>(OPEN)).split(",");
        expect(at, "with a cursor on one of them").not.toBeNull();
        await app.nativeKey(" ");
        const after = ["ai", "projects", "git"].filter((value) => before.includes(value) !== (value === at)).join();
        await opened(groups, after);
        await app.nativeKey(" ");
        await opened(groups, before.join());

        // ── The panel ──────────────────────────────────────────────────────
        const panel = await seed(app, "panel", "gallery-tug-modal-panel");
        await panel.nativeClickAtElement('[data-testid="gallery-modal-panel-show-large"]');
        const PANEL = '[data-slot="tug-modal-panel"]';
        await panel.waitForCondition<boolean>(`document.querySelector('${PANEL}[data-state="open"]') !== null`, { timeoutMs: 5_000 });
        const large = await panel.evalJS<Record<string, string>>(`(function () {
          var el = document.querySelector('${PANEL}');
          return {
            maxWidth: getComputedStyle(el).maxWidth,
            title: getComputedStyle(el.querySelector(".tug-alert-title")).fontSize,
            message: getComputedStyle(el.querySelector(".tug-alert-message")).fontSize,
          };
        })()`);
        expect(large, "the panel's widest column and its large header").toEqual({ maxWidth: "600px", title: "18px", message: "16px" });
        await app.nativeKey("Escape");
        await panel.waitForCondition<boolean>(`document.querySelector('${PANEL}') === null`, { timeoutMs: 5_000 });
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
