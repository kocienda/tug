/**
 * A `git commit` call keeps the command in its header when it ends, and what
 * the commit made is added at the block's foot. The header is what a folded
 * block is as tall as, so a command that took several lines must go on taking
 * them.
 */

import { afterAll, describe, expect, test } from "bun:test";
import React from "react";

import { installJsdom } from "../../../../../__tests__/jsdom-deck";

const substrate = installJsdom();

afterAll(() => substrate.restore());

const COMMAND = 'git add a.ts\ngit commit -m "Teach the parser\n\nIt refused commas."';

describe("a commit's block when its call ends", () => {
  test("the command element stays, and the receipt line follows it", async () => {
    const { act } = await import("react");
    const { createRoot } = await import("react-dom/client");
    const { BashToolBlock } = await import("../bash-tool-block");
    const { TugTooltipProvider } = await import("../../../tug-tooltip");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const draw = (result: { status: "streaming" | "ready"; textOutput?: string }) =>
      act(async () =>
        root.render(
          <TugTooltipProvider>
            <BashToolBlock toolUseId="tu-1" seq={1} toolName="Bash" input={{ command: COMMAND }} {...result} />
          </TugTooltipProvider>,
        ),
      );
    const command = () => host.querySelector('[data-slot="bash-tool-block-command"]');
    const receipt = () => host.querySelector('[data-slot="commit-receipt-line"]');

    await draw({ status: "streaming" });
    const running = command();
    expect(running?.textContent).toBe(COMMAND);
    expect(receipt()).toBeNull();

    await draw({ status: "ready", textOutput: "[main abc1234] Teach the parser\n 1 file changed, 1 insertion(+)\n" });
    expect(command()).toBe(running);
    expect(command()?.textContent).toBe(COMMAND);
    expect(receipt()?.textContent).toContain("Teach the parser");
    expect(receipt()?.textContent).toContain("abc1234");

    await act(async () => root.unmount());
    host.remove();
  });
});
