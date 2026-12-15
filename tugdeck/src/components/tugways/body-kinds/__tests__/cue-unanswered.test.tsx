/**
 * A cue given an `action` that no responder answers reads unavailable and
 * does nothing when pressed.
 *
 * The press marks itself `aria-disabled` when its dispatch target cannot
 * handle the action, and swallows the click. The cue's stylesheet draws that
 * state the way it draws `disabled`, so an unanswered cue looks as dead as
 * it is. A responder that does answer the same action, registered beside the
 * one the cue dispatches to, is never reached.
 *
 * @covers tugdeck/src/components/tugways/body-kinds/cue.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/cue.css
 */

import { afterAll, describe, expect, test } from "bun:test";
import fs from "fs";
import path from "path";
import React from "react";

import { installJsdom } from "../../../../__tests__/jsdom-deck";

const substrate = installJsdom();
afterAll(() => substrate.restore());

describe("a cue whose action no responder answers", () => {
  test("reads unavailable and swallows the press", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { ResponderChainManager, ResponderChainContext, ResponderParentContext } = await import(
      "@/components/tugways/responder-chain"
    );
    const { TUG_ACTIONS } = await import("@/lib/action-vocabulary");
    const { Cue } = await import("../cue");

    const manager = new ResponderChainManager();
    let opened = 0;
    // The cue's own parent handles nothing; a sibling handles the action, so
    // a press that leaked past the parent would reach it.
    manager.register({ id: "card", parentId: null, actions: {} });
    manager.register({ id: "body", parentId: "card", actions: {} });
    manager.register({ id: "elsewhere", parentId: "card", actions: { [TUG_ACTIONS.OPEN_FILE]: () => void (opened += 1) } });

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () =>
      root.render(
        <ResponderChainContext.Provider value={manager}>
          <ResponderParentContext.Provider value="body">
            <Cue action={TUG_ACTIONS.OPEN_FILE}>Open the file</Cue>
          </ResponderParentContext.Provider>
        </ResponderChainContext.Provider>,
      ),
    );

    const cue = host.querySelector<HTMLButtonElement>('[data-slot="tugx-cue"]');
    expect(cue).not.toBeNull();
    expect(cue?.getAttribute("aria-disabled")).toBe("true");

    await act(async () => {
      cue?.click();
    });
    expect(opened).toBe(0);

    await act(async () => root.unmount());
    host.remove();
  });

  test("draws the unavailable state as it draws disabled", () => {
    const css = fs.readFileSync(path.join(import.meta.dir, "..", "cue.css"), "utf8");
    expect(css).toMatch(/\.tugx-cue:disabled,\s*\.tugx-cue\[aria-disabled="true"\]\s*\{[^}]*opacity: 0\.5;/);
    expect(css).toContain('.tugx-cue:hover:not(:disabled):not([aria-disabled="true"])');
  });
});
