/**
 * A button's bubble: the immediate name tip and the pinned activity report.
 *
 * `TugButton` keeps its size under every interaction
 * (`briefs/stable-verb-buttons-brief.md` [B01]): an icon button names itself
 * in a bubble over it rather than growing a word (`tip`), and a press in
 * flight is reported in that same bubble, pinned open, rather than in the
 * button (`activityLabel`). These read the real bubble in a jsdom document.
 *
 * @covers tugdeck/src/components/tugways/internal/tug-button.tsx
 * @covers tugdeck/src/components/tugways/tug-tooltip.tsx
 */

import { afterAll, describe, expect, test } from "bun:test";
import React from "react";

import { installJsdom } from "../../../__tests__/jsdom-deck";

const substrate = installJsdom();

afterAll(() => substrate.restore());

/** Mount `node` under a provider whose hover delay is long enough to notice. */
async function mount(node: React.ReactElement): Promise<{
  host: HTMLElement;
  button: HTMLButtonElement;
  rerender: (next: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}> {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { TugTooltipProvider } = await import("@/components/tugways/tug-tooltip");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const wrap = (child: React.ReactElement): React.ReactElement => (
    <TugTooltipProvider delayDuration={400}>{child}</TugTooltipProvider>
  );
  await act(async () => root.render(wrap(node)));
  return {
    host,
    button: host.querySelector<HTMLButtonElement>("button")!,
    rerender: async (next) => {
      await act(async () => root.render(wrap(next)));
    },
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

/**
 * The standing bubble's text, or null when none stands. Radix repeats the
 * content in a visually hidden copy for assistive technology, so a caller
 * asks whether the text is in it rather than whether it is all of it.
 */
function bubbleText(): string | null {
  return document.querySelector('[data-slot="tug-tooltip"]')?.textContent ?? null;
}

describe("a button's bubble", () => {
  test("an icon button's tip opens at once, whatever the delay", async () => {
    const { act } = await import("react");
    const { TugButton } = await import("@/components/tugways/internal/tug-button");
    const view = await mount(
      <TugButton subtype="icon" icon={<svg />} aria-label="Unbind arc a" tip="Unbind" />,
    );
    await act(async () => {
      view.button.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
      // Radix opens even a zero delay on its own timer: one tick, far short of
      // the provider's 400 ms, is the whole wait.
      await new Promise((r) => window.setTimeout(r, 20));
    });
    expect(view.button.getAttribute("aria-describedby"), "open long before the provider's delay").not.toBeNull();
    expect(bubbleText(), "the bubble mounted — if not, Radix was loaded without a document earlier in this run").toContain(
      "Unbind",
    );
    await view.unmount();
  });

  test("a null tip never opens on hover", async () => {
    const { act } = await import("react");
    const { TugButton } = await import("@/components/tugways/internal/tug-button");
    const view = await mount(
      <TugButton subtype="icon" icon={<svg />} aria-label="Unbind arc a" tip={null} />,
    );
    await act(async () => {
      view.button.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse" }));
      await new Promise((r) => window.setTimeout(r, 20));
    });
    expect(view.button.getAttribute("aria-describedby")).toBeNull();
    expect(bubbleText()).toBeNull();
    await view.unmount();
  });

  test("a reported activity is pinned over the button, survives a click, and the button takes no press", async () => {
    const { act } = await import("react");
    const { TugButton } = await import("@/components/tugways/internal/tug-button");
    const { dismissTooltips } = await import("@/lib/tooltip-dismiss");
    let presses = 0;
    const button = (busy: boolean): React.ReactElement => (
      <TugButton
        subtype="icon-text"
        icon={<svg />}
        activity={busy ? "busy" : undefined}
        activityIcon={<i>wave</i>}
        activityLabel="Stopping…"
        onClick={() => {
          presses += 1;
        }}
      >
        Stop
      </TugButton>
    );
    const view = await mount(button(true));
    const pressed = view.button;
    expect(bubbleText(), "the report stands with no hover").toContain("waveStopping…");
    expect(pressed.textContent, "the button keeps its own word").toBe("Stop");
    expect(pressed.getAttribute("aria-disabled")).toBe("true");
    expect(pressed.getAttribute("data-tug-activity-report")).toBe("true");

    await act(async () => {
      pressed.click();
      dismissTooltips();
      await new Promise((r) => window.setTimeout(r, 20));
    });
    expect(presses, "a reporting button takes no press").toBe(0);
    expect(bubbleText(), "a click ends a hover, never a report").toContain("waveStopping…");

    // The answer lands: the report goes, and the button is the same element.
    await view.rerender(button(false));
    await act(async () => {
      await new Promise((r) => window.setTimeout(r, 20));
    });
    expect(view.host.querySelector("button")).toBe(pressed);
    expect(pressed.hasAttribute("data-tug-activity-report")).toBe(false);
    expect(pressed.getAttribute("aria-disabled")).toBeNull();
    await act(async () => {
      pressed.click();
    });
    expect(presses).toBe(1);
    await view.unmount();
  });
});
