/** `panesRaisedBeneath`: a card comes forward and the user's own pane stays on top. */

import { describe, expect, test } from "bun:test";

import type { TugPaneState } from "../../layout-tree";
import { panesRaisedBeneath } from "../raise-beneath";

function pane(id: string, cardIds: string[], activeCardId = cardIds[0]): TugPaneState {
  return {
    id,
    position: { x: 0, y: 0 },
    size: { width: 400, height: 300 },
    cardIds,
    activeCardId,
    title: "",
    acceptsFamilies: [],
  };
}

const ids = (panes: readonly TugPaneState[]): string[] => panes.map((p) => p.id);

describe("panesRaisedBeneath", () => {
  const panes = [pane("p1", ["a"]), pane("p2", ["b", "c"]), pane("p3", ["d"]), pane("rail", ["r"])];

  test("raises the card's pane above the others and under the active one", () => {
    expect(ids(panesRaisedBeneath(panes, "a", "rail"))).toEqual(["p2", "p3", "p1", "rail"]);
  });

  test("shows the card when it is a background tab", () => {
    const next = panesRaisedBeneath(panes, "c", "rail");
    expect(ids(next)).toEqual(["p1", "p3", "p2", "rail"]);
    expect(next[2].activeCardId).toBe("c");
  });

  test("goes to the top when the active pane is not there", () => {
    expect(ids(panesRaisedBeneath(panes, "a", "p2"))).toEqual(["p2", "p3", "rail", "p1"]);
    expect(ids(panesRaisedBeneath(panes, "a", undefined))).toEqual(["p2", "p3", "rail", "p1"]);
  });

  test("gives the same array back when nothing changes", () => {
    expect(panesRaisedBeneath(panes, "d", "rail")).toBe(panes);
    expect(panesRaisedBeneath(panes, "r", "rail")).toBe(panes);
    expect(panesRaisedBeneath(panes, "nobody", "rail")).toBe(panes);
  });

  test("a lone pane that is not active stays as it is", () => {
    const one = [pane("p1", ["a"])];
    expect(panesRaisedBeneath(one, "a", undefined)).toBe(one);
  });
});
