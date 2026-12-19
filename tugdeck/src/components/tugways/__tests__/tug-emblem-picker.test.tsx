/**
 * TugEmblemPicker — the tints and the hundred, what a press picks, and the
 * marks it draws without refusing anything.
 *
 * @covers tugdeck/src/components/tugways/tug-emblem-picker.tsx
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

describe("TugEmblemPicker", () => {
  test("draws the ink and eight tints, then the hundred ten across, and disables nothing", async () => {
    const { TugEmblemPicker } = await import("../tug-emblem-picker");
    const { EMBLEMS } = await import("@/lib/emblems");
    const { host, unmount } = await render(
      <TugEmblemPicker title="Pine’s emblem" emblem="crane" tint={3} used={new Set()} worn={new Map()} onPick={() => {}} />,
    );
    const tints = [...host.querySelectorAll(".tug-emblem-picker-tint")];
    expect(tints.length).toBe(9);
    expect(tints[0]?.hasAttribute("data-ink")).toBe(true);
    expect(tints[3]?.getAttribute("data-hue")).toBe("3");
    expect(tints[3]?.getAttribute("aria-pressed")).toBe("true");
    const emblems = [...host.querySelectorAll(".tug-emblem-picker-emblem")];
    expect(emblems.map((e) => e.getAttribute("data-emblem"))).toEqual(EMBLEMS.map((e) => e.id));
    expect(emblems.length).toBe(100);
    expect(host.querySelectorAll("button:disabled").length).toBe(0);
    expect(host.querySelector('[data-emblem="crane"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector(".tug-emblem-picker-grid")?.getAttribute("data-tint")).toBe("3");
    expect(host.querySelector(".tug-emblem-picker-title")?.textContent).toBe("Pine’s emblem");
    await unmount();
  });

  test("marks the emblems used this round and those worn now, and names the wearer", async () => {
    const { TugEmblemPicker } = await import("../tug-emblem-picker");
    const { host, unmount } = await render(
      <TugEmblemPicker
        title="t"
        emblem="crane"
        tint={null}
        used={new Set(["anchor"])}
        worn={new Map([["boat", "Sheet split"]])}
        onPick={() => {}}
      />,
    );
    const anchor = host.querySelector('[data-emblem="anchor"]');
    const boat = host.querySelector('[data-emblem="boat"]');
    expect(anchor?.hasAttribute("data-used")).toBe(true);
    expect(anchor?.hasAttribute("data-worn")).toBe(false);
    expect(anchor?.getAttribute("title")).toContain("used this round");
    expect(boat?.hasAttribute("data-worn")).toBe(true);
    expect(boat?.getAttribute("title")).toContain("worn by Sheet split");
    expect((boat as HTMLButtonElement).disabled).toBe(false);
    await unmount();
  });

  test("a press on an emblem picks it in the tint shown; a tint re-tints the emblem worn", async () => {
    const { TugEmblemPicker } = await import("../tug-emblem-picker");
    const onPick = mock((_emblem: string, _tint: number | null) => {});
    const { host, unmount } = await render(
      <TugEmblemPicker
        title="t"
        emblem="crane"
        tint={2}
        used={new Set()}
        worn={new Map([["boat", "Sheet split"]])}
        onPick={onPick}
      />,
    );
    // A worn emblem is taken all the same.
    await click(host.querySelector('[data-emblem="boat"]'));
    await click(host.querySelector('.tug-emblem-picker-tint[data-hue="5"]'));
    await click(host.querySelector(".tug-emblem-picker-tint[data-ink]"));
    expect(onPick.mock.calls).toEqual([
      ["boat", 2],
      ["crane", 5],
      ["crane", null],
    ]);
    await unmount();
  });
});

describe("emblemPickerTip", () => {
  test("names the wearer first, then the round, then the family", async () => {
    const { emblemPickerTip } = await import("../tug-emblem-picker");
    const e = { name: "Crane" };
    expect(emblemPickerTip(e, "Birds", "Pine", true)).toBe("Crane · worn by Pine");
    expect(emblemPickerTip(e, "Birds", undefined, true)).toBe("Crane · used this round");
    expect(emblemPickerTip(e, "Birds", undefined, false)).toBe("Crane · Birds");
  });
});
