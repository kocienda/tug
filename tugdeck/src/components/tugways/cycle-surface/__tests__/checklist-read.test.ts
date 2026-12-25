/**
 * checklist-read — which items' checkboxes are live, what each settled item
 * says, and the prompt that makes an item a sketch.
 */

import { describe, expect, test } from "bun:test";

import { checklistSketchPrompt, readChecklist } from "@/components/tugways/cycle-surface/checklist-read";
import type { ChecklistItemWire, ChecklistWire } from "@/lib/changeset-types";

const list = (items: Partial<ChecklistItemWire>[], state: ChecklistWire["state"] = "open") => ({
  state,
  items: items.map((item, i): ChecklistItemWire => ({ n: i + 1, text: `Item ${i + 1}`, state: "open", ...item })),
});

describe("readChecklist", () => {
  test("in any order every open item can be checked, and a done one put back", () => {
    expect(readChecklist(list([{ can_check: true }, { state: "done" }, { can_check: true }]))).toEqual([
      { n: 1, text: "Item 1", state: "open", press: "check" },
      { n: 2, text: "Item 2", state: "done", press: "put-back" },
      { n: 3, text: "Item 3", state: "open", press: "check" },
    ]);
  });

  test("in order only the first open item is live, and the rest say which comes first", () => {
    const read = readChecklist(list([{ state: "dropped" }, { can_check: true }, {}, {}]));
    expect(read.map((i) => i.press)).toEqual([undefined, "check", undefined, undefined]);
    expect(read.map((i) => i.held)).toEqual([undefined, undefined, "Item 2 comes first", "Item 2 comes first"]);
  });

  test("an item dropped or made a sketch says so, and its checkbox is not live", () => {
    expect(readChecklist(list([{ state: "dropped" }, { state: "sketched", sketch: "3f9a1c2e" }, { state: "sketched" }]))).toEqual([
      { n: 1, text: "Item 1", state: "dropped", became: "Dropped" },
      { n: 2, text: "Item 2", state: "sketched", became: "Now sketch 3f9a1c2e" },
      { n: 3, text: "Item 3", state: "sketched", became: "Now a sketch" },
    ]);
  });

  test("a list that was dropped has nothing to press and holds nothing back", () => {
    const read = readChecklist(list([{ state: "done" }, {}, {}], "dropped"));
    expect(read.every((i) => i.press === undefined && i.held === undefined)).toBe(true);
  });
});

test("an item's prompt opens with its own words and ends on the verb that settles it", () => {
  const prompt = checklistSketchPrompt({ id: "0a1b2c3d", name: "Before the beta" }, { n: 2, text: "Read offline" });
  expect(prompt.split("\n")[0]).toBe("Read offline");
  expect(prompt).toContain("item 2 of the checklist “Before the beta”");
  expect(prompt).toContain("`tugtool sketch record --item 0a1b2c3d/2`");
});
