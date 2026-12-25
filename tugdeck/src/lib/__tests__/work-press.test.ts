import { describe, expect, test } from "bun:test";

import { CONTROL_ACTIONS } from "@tugproto/control";

import { WORK_ITSELF, WORK_PRESSES, WorkRefusals, workEntryPart, workPressParams } from "@/lib/work-press";

describe("work-press", () => {
  test("every spike and checklist action on the wire has its press, and no other", () => {
    const wire = CONTROL_ACTIONS.filter((a) => a.startsWith("spike_") || a.startsWith("checklist_"));
    expect([...WORK_PRESSES].sort()).toEqual([...wire].sort());
  });

  test("a press names the checkout, the record, and only the part it acts on", () => {
    expect(workPressParams("/repo", "4d5e6f70")).toEqual({ project_dir: "/repo", id: "4d5e6f70" });
    expect(workPressParams("/repo", "4d5e6f70", { item: 2 })).toEqual({ project_dir: "/repo", id: "4d5e6f70", item: 2 });
    expect(workPressParams("/repo", "5e6f7081", { text: "Name it" })).toEqual({
      project_dir: "/repo",
      id: "5e6f7081",
      text: "Name it",
    });
  });

  test("a refusal is kept for the part pressed, in the record's words, until a press on it goes through", () => {
    const refusals = new WorkRefusals();
    let told = 0;
    refusals.subscribe(() => (told += 1));
    const said = "checklist 5e6f7081 is done in order, and item 1 comes first";
    refusals.hear({ action: "checklist_check_err", project_dir: "/repo", id: "5e6f7081", item: 2, message: said });
    expect(refusals.refusalFor("5e6f7081", 2)).toBe(said);
    // Another item, the list itself, and another list hear nothing.
    expect(refusals.refusalFor("5e6f7081", 1)).toBeNull();
    expect(refusals.refusalFor("5e6f7081", WORK_ITSELF)).toBeNull();
    expect(refusals.refusalFor("00ff00ff", 2)).toBeNull();
    refusals.hear({ action: "checklist_check_ok", id: "5e6f7081", item: 2, changed: true });
    expect(refusals.refusalFor("5e6f7081", 2)).toBeNull();

    // The whole record's refusal stands apart, and has words when none came.
    refusals.hear({ action: "spike_ask_again_err", id: "4d5e6f70" });
    expect(refusals.refusalFor("4d5e6f70", WORK_ITSELF)).toBe("Asking again was refused.");
    refusals.clear("4d5e6f70", WORK_ITSELF);
    expect(refusals.refusalFor("4d5e6f70", WORK_ITSELF)).toBeNull();
    expect(told).toBe(4);
  });

  test("an entry kept and an option chosen of the same number are refused apart", () => {
    const refusals = new WorkRefusals();
    refusals.hear({ action: "spike_keep_err", id: "4d5e6f70", item: 2, message: "not suggested" });
    refusals.hear({ action: "spike_choose_err", id: "4d5e6f70", item: 2, message: "already answered" });
    expect(refusals.refusalFor("4d5e6f70", workEntryPart(2))).toBe("not suggested");
    expect(refusals.refusalFor("4d5e6f70", 2)).toBe("already answered");
    refusals.hear({ action: "spike_keep_ok", id: "4d5e6f70", item: 2 });
    expect(refusals.refusalFor("4d5e6f70", workEntryPart(2))).toBeNull();
    expect(refusals.refusalFor("4d5e6f70", 2)).toBe("already answered");
  });

  test("a frame that is no press's reply changes nothing", () => {
    const refusals = new WorkRefusals();
    let told = 0;
    refusals.subscribe(() => (told += 1));
    refusals.hear(null);
    refusals.hear({ action: "cycle_drop_err", id: "4d5e6f70", message: "no" });
    refusals.hear({ action: "spike_choose_err", message: "no record named" });
    refusals.hear({ action: "spike_choose_ok", id: "4d5e6f70", item: 1 });
    expect(told).toBe(0);
  });
});
