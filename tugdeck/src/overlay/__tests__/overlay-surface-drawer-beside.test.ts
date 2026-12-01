/**
 * A surface placed beside its card's pane.
 *
 * A sidebar card is too narrow to hold a sketch's reading, so the reading is
 * drawn by the overlay beside the card's pane: on the side with room, its top
 * on the line it was raised from, kept inside the visible canvas. It is a
 * panel of its own, with no placard class and no placard header. A surface
 * that names no placement is the Z2 placard, drawn as it always was.
 *
 * jsdom lays nothing out, so a drawn panel measures 0 by 0 and the overlay
 * root's box is given by hand; the arithmetic is checked on `placeBeside`
 * with real boxes.
 *
 * @covers tugdeck/src/overlay/overlay-surface-drawer.ts
 * @covers tugdeck/src/bus/declarations/card.ts
 */

import { afterAll, describe, expect, test } from "bun:test";

import { installJsdom } from "../../__tests__/jsdom-deck";
import type { CardSurface } from "../../bus/declarations/card";
import type { OverlaySurfaceEntry } from "../../bus/declarations/overlay";

const substrate = installJsdom();

afterAll(() => {
  substrate.restore();
});

const CANVAS = { left: 0, top: 0, right: 1200, bottom: 800 };

describe("placeBeside", () => {
  test("a pane at the canvas's left has the panel on its right, a gap off its edge, on the line", async () => {
    const { placeBeside } = await import("../overlay-surface-drawer");
    const placed = placeBeside({
      pane: { left: 0, right: 240 },
      bound: CANVAS,
      panel: { width: 420, height: 300 },
      lineY: 120,
    });
    expect(placed).toEqual({ left: 246, top: 120, side: "right" });
  });

  test("a pane at the canvas's right has the panel on its left", async () => {
    const { placeBeside } = await import("../overlay-surface-drawer");
    const placed = placeBeside({
      pane: { left: 960, right: 1200 },
      bound: CANVAS,
      panel: { width: 420, height: 300 },
      lineY: 120,
    });
    expect(placed).toEqual({ left: 534, top: 120, side: "left" });
  });

  test("a panel whose foot would pass the canvas is moved up until it is inside", async () => {
    const { placeBeside } = await import("../overlay-surface-drawer");
    const placed = placeBeside({
      pane: { left: 0, right: 240 },
      bound: CANVAS,
      panel: { width: 420, height: 300 },
      lineY: 700,
    });
    expect(placed.top).toBe(492);
  });

  test("a line above the canvas starts the panel at the canvas's top", async () => {
    const { placeBeside } = await import("../overlay-surface-drawer");
    const placed = placeBeside({
      pane: { left: 0, right: 240 },
      bound: { ...CANVAS, top: 40 },
      panel: { width: 420, height: 300 },
      lineY: 10,
    });
    expect(placed.top).toBe(48);
  });

  test("a canvas too narrow to hold the panel beside the pane keeps it inside the canvas", async () => {
    const { placeBeside } = await import("../overlay-surface-drawer");
    const placed = placeBeside({
      pane: { left: 0, right: 240 },
      bound: { left: 0, top: 0, right: 500, bottom: 800 },
      panel: { width: 420, height: 300 },
      lineY: 120,
    });
    expect(placed.left).toBe(72);
  });

  test("the room it may take is the canvas less its insets", async () => {
    const { besideRoom } = await import("../overlay-surface-drawer");
    expect(besideRoom(CANVAS)).toEqual({ inline: 1184, block: 784 });
    expect(besideRoom({ left: 0, top: 0, right: 10, bottom: 10 })).toEqual({ inline: 0, block: 0 });
  });
});

const READING = '<div class="tug-cycle-sketch-reading"><button type="button">Drop</button></div>';

function entryOf(surface: Partial<CardSurface>): OverlaySurfaceEntry {
  return {
    body: { x: 0, y: 0, width: 240, height: 600 },
    pane: { x: 0, y: 0, width: 240, height: 600 },
    bound: { x: 0, y: 0, width: 1200, height: 800 },
    surface: {
      title: "Sketch A: Pare the cards down",
      className: "tug-cycle-sketch-side",
      growth: "down",
      anchorX: 200,
      lineY: 120,
      html: READING,
      scroll: [],
      ...surface,
    },
  };
}

async function drawerOn(activated: Array<{ cardId: string; path: number[] }> = []) {
  const registry = await import("../../lib/canvas-overlay-registry");
  const { OverlaySurfaceDrawer } = await import("../overlay-surface-drawer");
  const root = document.createElement("div");
  Object.defineProperty(root, "clientWidth", { configurable: true, value: 1200 });
  Object.defineProperty(root, "clientHeight", { configurable: true, value: 800 });
  document.body.appendChild(root);
  registry.register(root);
  const drawer = new OverlaySurfaceDrawer({
    onActivate: (cardId, path) => activated.push({ cardId, path }),
    onDismiss() {},
  });
  return {
    root,
    drawer,
    done(): void {
      drawer.dispose();
      registry.unregister(root);
      root.remove();
    },
  };
}

describe("OverlaySurfaceDrawer — a surface beside its pane", () => {
  test("is a panel of its own, beside the pane, with the room the canvas leaves written on it", async () => {
    const { root, drawer, done } = await drawerOn();
    try {
      drawer.draw("A", entryOf({ placement: "beside" }));
      const panel = root.querySelector<HTMLElement>('[data-overlay-surface="A"]')!;
      expect(panel.className).toBe("tug-overlay-side-panel tug-cycle-sketch-side");
      expect(panel.dataset.slot).toBe("tug-overlay-side-panel");
      expect(panel.querySelector(".tug-placard-header")).toBeNull();
      expect(panel.querySelector('[data-slot="tug-overlay-side-panel-body"]')!.innerHTML).toBe(READING);
      expect(panel.dataset.side).toBe("right");
      expect(panel.style.left).toBe("246px");
      expect(panel.style.top).toBe("120px");
      expect(panel.style.getPropertyValue("--tugx-overlay-side-max-block")).toBe("784px");
      expect(panel.style.getPropertyValue("--tugx-overlay-side-max-inline")).toBe("1184px");
      expect(panel.getAttribute("aria-label")).toBe("Sketch A: Pare the cards down");
    } finally {
      done();
    }
  });

  test("a press in the drawn reading goes back by its path", async () => {
    const activated: Array<{ cardId: string; path: number[] }> = [];
    const { root, drawer, done } = await drawerOn(activated);
    try {
      drawer.draw("A", entryOf({ placement: "beside" }));
      root.querySelector("button")!.click();
      expect(activated).toEqual([{ cardId: "A", path: [0, 0] }]);
    } finally {
      done();
    }
  });

  test("a surface that names no placement is the placard, header and all", async () => {
    const { root, drawer, done } = await drawerOn();
    try {
      drawer.draw("A", entryOf({ className: "session-telemetry-status-placard", growth: "up" }));
      const panel = root.querySelector<HTMLElement>('[data-overlay-surface="A"]')!;
      expect(panel.className).toBe("tug-placard session-telemetry-status-placard");
      expect(panel.dataset.slot).toBe("tug-placard");
      expect(panel.dataset.growth).toBe("up");
      expect(panel.querySelector(".tug-placard-header")).not.toBeNull();
      expect(panel.querySelector('[data-slot="tug-placard-body"]')).not.toBeNull();
      expect(panel.style.top).toBe("");
    } finally {
      done();
    }
  });

  test("a card whose surface changes kind is drawn afresh", async () => {
    const { root, drawer, done } = await drawerOn();
    try {
      drawer.draw("A", entryOf({ className: "session-telemetry-status-placard", growth: "up" }));
      const placard = root.querySelector('[data-overlay-surface="A"]');
      drawer.draw("A", entryOf({ placement: "beside" }));
      const panels = root.querySelectorAll<HTMLElement>('[data-overlay-surface="A"]');
      expect(panels.length).toBe(1);
      expect(panels[0]).not.toBe(placard);
      expect(panels[0]!.dataset.slot).toBe("tug-overlay-side-panel");
    } finally {
      done();
    }
  });
});

describe("a surface's placement on the bus", () => {
  test("is carried when given, and absent when not", async () => {
    const { cardSurfaceCodec } = await import("../../bus/declarations/card");
    const surface = entryOf({}).surface;
    expect(cardSurfaceCodec.decode({ ...surface, placement: "beside" })).toEqual({ ...surface, placement: "beside" });
    expect((cardSurfaceCodec.decode(surface) as CardSurface).placement).toBeUndefined();
  });

  test("a placement the bus does not know is refused", async () => {
    const { cardSurfaceCodec } = await import("../../bus/declarations/card");
    const { INVALID } = await import("../../bus/codec");
    expect(cardSurfaceCodec.decode({ ...entryOf({}).surface, placement: "above" }) === INVALID).toBe(true);
  });
});
