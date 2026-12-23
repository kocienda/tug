import { describe, expect, test } from "bun:test";

import { CONTROL_ACTIONS } from "@tugproto/control";

import {
  CYCLE_DROP_ACTION,
  CYCLE_DROP_ALL_ACTION,
  CYCLE_ITSELF,
  CYCLE_SHELVE_ACTION,
  CYCLE_UNSHELVE_ACTION,
  CycleDropRefusals,
  cycleDropParams,
  cycleWholeParams,
} from "@/lib/cycle-drop";

describe("cycle-drop", () => {
  test("every press is an action the wire knows", () => {
    expect(CONTROL_ACTIONS).toContain(CYCLE_DROP_ACTION);
    expect(CONTROL_ACTIONS).toContain(CYCLE_DROP_ALL_ACTION);
    expect(CONTROL_ACTIONS).toContain(CYCLE_SHELVE_ACTION);
    expect(CONTROL_ACTIONS).toContain(CYCLE_UNSHELVE_ACTION);
    // Close became Drop All, and the old frame is gone with the old word.
    expect(CONTROL_ACTIONS as readonly string[]).not.toContain("cycle_close");
  });

  test("a drop names the checkout, the cycle and the item as text", () => {
    expect(cycleDropParams("/Users/dev/src/tugtool", "3f9a1c2e", 2)).toEqual({
      project_dir: "/Users/dev/src/tugtool",
      cycle: "3f9a1c2e",
      item: "2",
    });
    expect(cycleDropParams("/Users/dev/src/tugtool", "3f9a1c2e", "B").item).toBe("B");
  });

  test("a press on the whole cycle names the checkout and the cycle, and no item", () => {
    expect(cycleWholeParams("/Users/dev/src/tugtool", "3f9a1c2e")).toEqual({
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
    // A Stop that did not stop says why on the same row.
    const still = "The session writing this brief did not stop.";
    refusals.hear({ action: "cycle_stop_brief_err", cycle: "3f9a1c2e", item: "2", message: still });
    expect(refusals.refusalFor("3f9a1c2e", 2)).toBe(still);
    refusals.hear({ action: "cycle_stop_brief_ok", cycle: "3f9a1c2e", item: "2" });
    expect(refusals.refusalFor("3f9a1c2e", 2)).toBeNull();
  });

  // The guarantee the Close frame's refusal was tested for, under the name
  // the frame has now: Drop All.
  test("a refused drop of all is kept for the cycle's header, apart from any item's", () => {
    const refusals = new CycleDropRefusals();
    const said = "cycle 3f9a1c2e cannot be closed while arc fix-join (entry 2) is still open: join or discard it first";
    refusals.hear({ action: "cycle_drop_all_err", project_dir: "/Users/dev/src/tugtool", cycle: "3f9a1c2e", message: said });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBe(said);
    expect(refusals.refusalFor("3f9a1c2e", 2)).toBeNull();
    expect(refusals.refusalFor("0000beef", CYCLE_ITSELF)).toBeNull();
    // A drop's reply does not touch it, and a drop of all that goes through clears it.
    refusals.hear({ action: "cycle_drop_ok", cycle: "3f9a1c2e", item: "3", dropped: [{ entry: 3 }] });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBe(said);
    refusals.hear({ action: "cycle_drop_all_ok", cycle: "3f9a1c2e", dropped: [], closed: true });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBeNull();
  });

  test("a refused shelve or unshelve is kept for the cycle's header, until one goes through", () => {
    const refusals = new CycleDropRefusals();
    const said = "cycle 3f9a1c2e cannot be shelved while arc fix-join (entry 2) is still open: join or discard it first";
    refusals.hear({ action: "cycle_shelve_err", project_dir: "/Users/dev/src/tugtool", cycle: "3f9a1c2e", message: said });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBe(said);
    expect(refusals.refusalFor("0000beef", CYCLE_ITSELF)).toBeNull();
    refusals.hear({ action: "cycle_shelve_ok", cycle: "3f9a1c2e", shelved: "2026-11-30T00:00:00Z" });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBeNull();
    // A refusal with no words of the writer's still says what was refused.
    refusals.hear({ action: "cycle_unshelve_err", cycle: "3f9a1c2e" });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBe("The unshelve was refused.");
    refusals.hear({ action: "cycle_unshelve_ok", cycle: "3f9a1c2e" });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBeNull();
  });

  test("a refused move to Completed or move back is kept for the cycle's header, until one goes through", () => {
    const refusals = new CycleDropRefusals();
    const said = "cycle 3f9a1c2e cannot be moved to Completed while entry 3 is ready";
    refusals.hear({ action: "cycle_complete_err", cycle: "3f9a1c2e", message: said });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBe(said);
    refusals.hear({ action: "cycle_complete_ok", cycle: "3f9a1c2e", completed: "2026-12-20T00:00:00.000Z", closed: true });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBeNull();
    refusals.hear({ action: "cycle_uncomplete_err", cycle: "3f9a1c2e" });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBe("The move back was refused.");
    refusals.hear({ action: "cycle_uncomplete_ok", cycle: "3f9a1c2e", closed: false });
    expect(refusals.refusalFor("3f9a1c2e", CYCLE_ITSELF)).toBeNull();
  });

  test("a frame that is no drop's reply changes nothing", () => {
    const refusals = new CycleDropRefusals();
    let told = 0;
    refusals.subscribe(() => (told += 1));
    refusals.hear(null);
    refusals.hear({ action: "cycle_proposal_err", cycle: "3f9a1c2e", item: "2", message: "no" });
    refusals.hear({ action: "cycle_drop_all_ok", cycle: "3f9a1c2e", dropped: [], closed: true });
    refusals.hear({ action: "cycle_drop_err", item: "2", message: "no cycle named" });
    expect(told).toBe(0);
  });
});
