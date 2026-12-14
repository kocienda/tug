/**
 * TugEdgePill — what each prop draws, and the connection pill's tones.
 *
 * @covers tugdeck/src/components/tugways/tug-edge-pill.tsx
 * @covers tugdeck/src/components/chrome/connection-pill.tsx
 */

import { afterAll, describe, expect, mock, test } from "bun:test";
import React from "react";

import { installJsdom } from "../../../__tests__/jsdom-deck";

const substrate = installJsdom();
afterAll(() => substrate.restore());

async function render(el: React.ReactElement): Promise<{ host: HTMLElement; unmount: () => Promise<void> }> {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(el));
  return {
    host,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

async function click(el: Element | null): Promise<void> {
  const { act } = await import("react");
  await act(async () => {
    (el as HTMLElement).click();
  });
}

describe("TugEdgePill", () => {
  test("draws a neutral line with no presses by default", async () => {
    const { TugEdgePill } = await import("../tug-edge-pill");
    const { host, unmount } = await render(<TugEdgePill label="Restoring" />);
    const pill = host.querySelector(".tug-edge-pill");
    expect(host.querySelector('[data-slot="tug-edge-pill-anchor"] [data-slot="tug-edge-pill"]')).not.toBeNull();
    expect(pill?.getAttribute("data-tone")).toBe("neutral");
    expect(pill?.hasAttribute("data-trailing")).toBe(false);
    expect(host.querySelector(".tug-edge-pill-label")?.textContent).toBe("Restoring");
    expect(host.querySelectorAll("button").length).toBe(0);
    await unmount();
  });

  test("makes the glyph and the label one open press, beside a dismiss", async () => {
    const { TugEdgePill } = await import("../tug-edge-pill");
    const onOpen = mock(() => {});
    const onDismiss = mock(() => {});
    const { host, unmount } = await render(
      <TugEdgePill
        tone="accent"
        anchorSlot="update-pill"
        icon={<span>i</span>}
        label="An update"
        onPress={onOpen}
        openTestId="open"
        onDismissPress={onDismiss}
        dismissTestId="hide"
        data-stage="available"
      />,
    );
    expect(host.querySelector('[data-slot="update-pill"]')).not.toBeNull();
    const pill = host.querySelector(".tug-edge-pill");
    expect(pill?.getAttribute("data-tone")).toBe("accent");
    expect(pill?.getAttribute("data-stage")).toBe("available");
    expect(pill?.hasAttribute("data-trailing")).toBe(true);
    const open = host.querySelector('[data-testid="open"]');
    expect(open?.querySelector(".tug-edge-pill-label")).not.toBeNull();
    expect(open?.querySelector(".tug-edge-pill-glyph")).not.toBeNull();
    await click(open);
    await click(host.querySelector('[data-testid="hide"]'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    await unmount();
  });

  test("draws a trailing button press", async () => {
    const { TugEdgePill } = await import("../tug-edge-pill");
    const onPress = mock(() => {});
    const { host, unmount } = await render(
      <TugEdgePill label="Stuck" tone="danger" button={{ label: "Try Now", onPress, "data-testid": "try" }} />,
    );
    const press = host.querySelector('[data-testid="try"]');
    expect(press?.textContent).toBe("Try Now");
    await click(press);
    expect(onPress).toHaveBeenCalledTimes(1);
    await unmount();
  });
});

describe("connectionPillTone", () => {
  test("is success once back, danger when stuck, neutral while it tries", async () => {
    const { connectionPillTone } = await import("@/components/chrome/connection-pill");
    expect(connectionPillTone("back")).toBe("success");
    expect(connectionPillTone("stuck")).toBe("danger");
    expect(connectionPillTone("reconnecting")).toBe("neutral");
    expect(connectionPillTone("restoring")).toBe("neutral");
  });
});
