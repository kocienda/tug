import { describe, expect, test } from "bun:test";

import { CONTROL_ACTIONS } from "@tugproto/control";

import {
  CYCLE_CLOSE_ACTION,
  CYCLE_DROP_ACTION,
  CYCLE_ITSELF,
  cycleCloseParams,
  CycleDropRefusals,
  cycleDropParams,
} from "@/lib/cycle-drop";

describe("cycle-drop", () => {
  test("both presses are actions the wire knows", () => {
    expect(CONTROL_ACTIONS).toContain(CYCLE_DROP_ACTION);
    expect(CONTROL_ACTIONS).toContain(CYCLE_CLOSE_ACTION);
  });

  test("a drop names the checkout, the cycle and the item as text", () => {
    expect(cycleDropParams("/Users/dev/src/tugtool", "3f9a1c2e", 2)).toEqual({
      project_dir: "/Users/dev/src/tugtool",
      cycle: "3f9a1c2e",
      item: "2",
    });
    expect(cycleDropParams("/Users/dev/src/tugtool", "3f9a1c2e", "B").item).toBe("B");
  });

  test("a close names the checkout and the cycle, and no item", () => {
    expect(cycleCloseParams("/Users/dev/src/tugtool", "3f9a1c2e")).toEqual({
      project_dir: "/Users/dev/src/tugtool",
      cycle: "3f9a1c2e",
    });
  });

  test("a refused drop is kept for its row in the writer's words, until it drops or is pressed again", () => {
    const refusals = new CycleDropRefusals();
    let told = 0;
    refusals.subscribe(() => (told += 1));
    const refused = {
      action: "cycle_drop_err",
      project_dir: "/Users/dev/src/tugtool",
      cycle: "3f9a1c2e",
      item: "2",
      message: "entry 2 is carried by arc fix-join, which is still open: discard the arc instead",
    };
    refusals.hear(refused);
    expect(refusals.refusalFor("3f9a1c2e", 2)).toBe(refused.message);
    expect(told).toBe(1);
    // Another item, and another cycle's item of the same number, hear nothing.
    expect(refusals.refusalFor("3f9a1c2e", 3)).toBeNull();
    expect(refusals.refusalFor("0000beef", 2)).toBeNull();
    // A sketch is one item whichever case names it.
    refusals.hear({ ...refused, item: "b", message: "sketch B has entry 2: drop the entry instead" });
    expect(refusals.refusalFor("3f9a1c2e", "B")).toBe("sketch B has entry 2: drop the entry instead");

    // The same item dropped clears what was said of it.
    refusals.hear({ action: "cycle_drop_ok", project_dir: refused.project_dir, cycle: "3f9a1c2e", item: "2", dropped: [{ entry: 2 }] });
    expect(refusals.refusalFor("3f9a1c2e", 2)).toBeNull();
    // So does pressing it again.
    refusals.clear("3f9a1c2e", "B");
    expect(refusals.refusalFor("3f9a1c2e", "B")).toBeNull();
    expect(told).toBe(4);
  });

  test("a refused close is kept for the cycle's header, apart from any item's", () => {
    const refusals = new CycleDropRefusals();
    const said = "cycle 3f9a1c2e cannot be closed while arc fix-join (entry 2) is still open: join or discard it first";
    refusals.hear({ action: "cycle_close_err", project_dir: "/Users/dev/src/tugtool", cycle: "3f9a1c2e", message: said });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBe(said);
    expect(refusals.refusalFor("3f9a1c2e", 2)).toBeNull();
    expect(refusals.refusalFor("0000beef", CYCLE_ITSELF)).toBeNull();
    // A drop's reply does not touch it, and a close that goes through clears it.
    refusals.hear({ action: "cycle_drop_ok", cycle: "3f9a1c2e", item: "3", dropped: [{ entry: 3 }] });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBe(said);
    refusals.hear({ action: "cycle_close_ok", cycle: "3f9a1c2e", dropped: [], closed: true });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBeNull();
  });

  test("a frame that is no drop's reply changes nothing", () => {
    const refusals = new CycleDropRefusals();
    let told = 0;
    refusals.subscribe(() => (told += 1));
    refusals.hear(null);
    refusals.hear({ action: "cycle_proposal_err", cycle: "3f9a1c2e", item: "2", message: "no" });
    refusals.hear({ action: "cycle_close_ok", cycle: "3f9a1c2e", dropped: [], closed: true });
    refusals.hear({ action: "cycle_drop_err", item: "2", message: "no cycle named" });
    expect(told).toBe(0);
  });
});
