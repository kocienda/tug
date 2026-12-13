/**
 * at0958-transient-dismissal-surfaces.test.ts — of the six surfaces on the
 * shared dismissal contract, an unrelated chain dispatch closes the five that
 * stand over something the user has moved on from, and leaves the editor's
 * completion list standing.
 *
 * | Surface                 | On an unrelated dispatch | Why                       |
 * |-------------------------|--------------------------|---------------------------|
 * | TugPopover              | closes                   | older than the contract   |
 * | TugPopupMenu            | closes                   | older than the contract   |
 * | TugEditorContextMenu    | closes                   | older than the contract   |
 * | TugTooltip              | closes                   | older than the contract   |
 * | TugComboBox list        | closes                   | older than the contract   |
 * | editor completion list  | stays                    | the user is typing under  |
 * |                         |                          | it, and typing dispatches |
 *
 * Each surface is mounted for real, from its gallery page in a card of its
 * own, and opened by its own gesture. The dispatch is the test surface's
 * `sendChainProbe`: an action no responder handles, sent to the page's first
 * responder, which the chain still tells every observer of. A real editing
 * chord or Undo would also change the text under the completion list and
 * could end its session on the completion state's own terms; the probe
 * isolates the one thing this file gates, the dispatch rule.
 *
 * What would break without it: the completion list hearing the chain again
 * (an editing chord or Undo closing it mid-word), or a menu, popover,
 * tooltip or combo list losing the close it has always had.
 *
 * @covers tugdeck/src/components/tugways/tug-text-editor/completion-overlay.tsx
 * @covers tugdeck/src/components/tugways/use-environment.ts
 * @covers tugdeck/src/lib/card-environment.ts
 */

import { describe, expect, test } from "bun:test";

import { launchTugApp, note, type App, type BodyApp } from "./_harness";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 90_000;

function deckShape(cardId: string, componentId: string, title: string): Record<string, unknown> {
  return {
    cards: [{ id: cardId, componentId, title, closable: true }],
    panes: [
      {
        id: "p1",
        position: { x: 40, y: 40 },
        size: { width: 760, height: 560 },
        cardIds: [cardId],
        activeCardId: cardId,
        title: "",
        acceptsFamilies: ["maker"],
      },
    ],
    activePaneId: "p1",
    hasFocus: true,
  };
}

// Kept local: every file's `seed` builds its own deck and waits on its own
// readiness, so the name is shared and the function is not.
async function seed(app: App, cardId: string, componentId: string, ready: string): Promise<BodyApp> {
  await app.seedDeckState({ state: deckShape(cardId, componentId, cardId), cardStates: {}, focusCardId: cardId });
  await app.waitForCondition<boolean>(
    `(typeof window.__tug !== "undefined") && window.__tug.assertHostRootRegistered(${JSON.stringify(cardId)})`,
  );
  const body = app.body(cardId);
  await body.waitForCondition<boolean>(`document.querySelector(${JSON.stringify(ready)}) !== null`, {
    timeoutMs: 5_000,
  });
  return body;
}

/** Give a gallery element a selector a native gesture can name. */
async function tag(body: BodyApp, js: string, mark: string): Promise<string> {
  await body.evalJS<null>(`(function () {
    var el = ${js};
    el.setAttribute("data-at0958", ${JSON.stringify(mark)});
    return null;
  })()`);
  return `[data-at0958="${mark}"]`;
}

/** Whether `selector` is on screen: in the page, with a box, not hidden. */
function shownExpr(selector: string): string {
  return `(function () {
    var el = document.querySelector(${JSON.stringify(selector)});
    if (el === null) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).display !== "none";
  })()`;
}

interface Surface {
  name: string;
  cardId: string;
  componentId: string;
  ready: string;
  /** The open surface's selector. */
  open: string;
  /** Open it with its own gesture. */
  raise: (app: App, body: BodyApp) => Promise<void>;
  /** Whether an unrelated dispatch closes it. */
  closes: boolean;
}

const BUTTON_BY_TEXT = (root: string, text: string) =>
  `Array.from(document.querySelectorAll(${JSON.stringify(`${root} button`)}))
    .find(function (x) { return x.textContent.trim() === ${JSON.stringify(text)}; })`;

const SURFACES: Surface[] = [
  {
    name: "TugPopover",
    cardId: "popover",
    componentId: "gallery-popover",
    ready: '[data-testid="gallery-popover"]',
    open: '[data-slot="tug-popover"]',
    raise: async (_app, body) => {
      const trigger = await tag(body, BUTTON_BY_TEXT('[data-testid="gallery-popover"]', "Bottom"), "popover");
      await body.nativeClickAtElement(trigger);
    },
    closes: true,
  },
  {
    name: "TugPopupMenu",
    cardId: "popup",
    componentId: "gallery-tug-popup-menu",
    ready: '[data-testid="gallery-tug-popup-menu"]',
    open: '[data-testid="gallery-tug-popup-menu-options"]',
    raise: async (_app, body) => {
      await body.nativeClickAtElement('[aria-label="Options for gallery-conformance"]');
    },
    closes: true,
  },
  {
    name: "TugEditorContextMenu",
    cardId: "context",
    componentId: "gallery-tug-editor-context-menu",
    ready: '[data-testid="gallery-tug-editor-context-menu"]',
    open: '[data-slot="tug-editor-context-menu"]',
    raise: async (_app, body) => {
      const target = await tag(
        body,
        `document.querySelector('[data-testid="gallery-tug-editor-context-menu"] .cg-section > div')`,
        "context",
      );
      await body.nativeRightClickAtElement(target);
    },
    closes: true,
  },
  {
    name: "TugTooltip",
    cardId: "tooltip",
    componentId: "gallery-tooltip",
    ready: '[data-testid="gallery-tooltip"]',
    open: '[data-slot="tug-tooltip"]',
    // A background app-test window runs no native hover, so the hover is
    // synthesized as at0404 does it: `pointerenter` plus a `pointermove`.
    raise: async (_app, body) => {
      const trigger = await tag(body, BUTTON_BY_TEXT('[data-testid="gallery-tooltip"]', "Save"), "tooltip");
      await body.evalJS<null>(`(function () {
        var t = document.querySelector(${JSON.stringify(trigger)});
        t.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false }));
        t.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
        return null;
      })()`);
    },
    closes: true,
  },
  {
    name: "TugComboBox list",
    cardId: "combo",
    componentId: "gallery-tug-combo-box",
    ready: '[data-testid="gallery-tug-combo-box"]',
    open: ".tug-combo-box-menu",
    raise: async (_app, body) => {
      await body.nativeClickAtElement('[data-testid="gallery-tug-combo-box"] [data-slot="tug-combo-box-chevron"]');
    },
    closes: true,
  },
  {
    name: "editor completion list",
    cardId: "editor",
    componentId: "gallery-text-editor",
    ready: '[data-card-id="editor"] [data-slot="tug-text-editor"] .cm-content',
    open: '[data-slot="tug-completion-menu"]',
    raise: async (app, body) => {
      const content = '[data-card-id="editor"] [data-slot="tug-text-editor"] .cm-content';
      await app.awaitEngineReady("editor");
      await body.nativeClickAtElement(content);
      await body.waitForCondition<boolean>(
        `document.activeElement !== null && document.activeElement.matches(${JSON.stringify(content)})`,
        { timeoutMs: 2_000 },
      );
      await app.nativeType("/");
    },
    closes: false,
  },
];

describe.skipIf(!SHOULD_RUN)("AT0958: an unrelated chain dispatch and the six transient surfaces", () => {
  test(
    "closes the menus, popover, tooltip and combo list, and leaves the completion list open",
    async () => {
      const app = await launchTugApp({ testName: "at0958-transient-dismissal-surfaces" });
      const outcomes: Record<string, string> = {};
      try {
        for (const surface of SURFACES) {
          const body = await seed(app, surface.cardId, surface.componentId, surface.ready);
          await surface.raise(app, body);
          await body.waitForCondition<boolean>(shownExpr(surface.open), { timeoutMs: 5_000 });
          const sent = await body.evalJS<boolean>(`window.__tug.sendChainProbe()`);
          expect(sent, `${surface.name}: its page has a chain to dispatch on`).toBe(true);
          if (surface.closes) {
            await body.waitForCondition<boolean>(`!${shownExpr(surface.open)}`, { timeoutMs: 3_000 });
            outcomes[surface.name] = "closed";
            continue;
          }
          // The close an observer makes is synchronous and CodeMirror paints
          // it on its next update, so two frames after the dispatch is past
          // any close it could cause.
          await body.evalJS<null>(`(function () {
            window.__at0958_after = undefined;
            requestAnimationFrame(function () {
              requestAnimationFrame(function () { window.__at0958_after = ${shownExpr(surface.open)}; });
            });
            return null;
          })()`);
          await body.waitForCondition<boolean>(`window.__at0958_after !== undefined`, { timeoutMs: 2_000 });
          const stillShown = await body.evalJS<boolean>(`window.__at0958_after === true`);
          outcomes[surface.name] = stillShown ? "stayed" : "closed";
          expect(stillShown, `${surface.name}: an unrelated dispatch leaves it open`).toBe(true);
        }
        note("outcome per surface", outcomes);
        expect(outcomes).toEqual({
          TugPopover: "closed",
          TugPopupMenu: "closed",
          TugEditorContextMenu: "closed",
          TugTooltip: "closed",
          "TugComboBox list": "closed",
          "editor completion list": "stayed",
        });
      } catch (err) {
        note("outcome per surface (to the failure)", outcomes);
        throw err;
      } finally {
        await app.close();
      }
    },
    TEST_TIMEOUT_MS,
  );
});
