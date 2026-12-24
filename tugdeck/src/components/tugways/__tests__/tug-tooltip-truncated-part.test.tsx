/**
 * A `truncated` tooltip given a selector opens for a cut part inside its
 * trigger, and stays shut while every such part is whole. jsdom lays nothing
 * out, so the part's widths are stated.
 *
 * @covers tugdeck/src/components/tugways/tug-tooltip.tsx
 */

import { afterAll, describe, expect, test } from "bun:test";
import React from "react";

import { installJsdom } from "../../../__tests__/jsdom-deck";

const substrate = installJsdom();

afterAll(() => substrate.restore());

describe("a truncated tooltip measured by a part of its trigger", () => {
  test("opens only while the part is cut", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { TugTooltip, TugTooltipProvider } = await import("@/components/tugways/tug-tooltip");

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        <TugTooltipProvider delayDuration={0}>
          <TugTooltip content="a long name" truncated=".name">
            <span data-testid="atom">
              <span className="name">a long name</span>
            </span>
          </TugTooltip>
        </TugTooltipProvider>,
      );
    });
    const atom = host.querySelector<HTMLElement>('[data-testid="atom"]')!;
    const name = host.querySelector<HTMLElement>(".name")!;
    const hover = async (): Promise<boolean> => {
      await act(async () => {
        atom.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
        await new Promise((r) => setTimeout(r, 20));
      });
      const open = atom.getAttribute("aria-describedby") !== null;
      await act(async () => {
        atom.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
      });
      return open;
    };

    expect(await hover(), "a whole name needs no bubble").toBe(false);
    Object.defineProperty(name, "scrollWidth", { value: 90 });
    Object.defineProperty(name, "clientWidth", { value: 40 });
    expect(await hover(), "a cut one gets it").toBe(true);

    await act(async () => root.unmount());
    host.remove();
  });
});
