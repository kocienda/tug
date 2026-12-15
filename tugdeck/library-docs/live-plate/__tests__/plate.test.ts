/**
 * plate.test.ts — a live plate's description reads strictly: a good one
 * becomes the plate, and a bad one is every error with the path to it.
 *
 * Run: `cd tugdeck && bun test ./library-docs` — `bunfig.toml` pins
 * `[test] root = "src"`, so a bare `bun test` never discovers this file.
 */

import { describe, expect, test } from "bun:test";

import { columnSpacing, readPlate, type PlateColumnItem } from "../plate";
import sample from "../sample-plate.json";
import stillSample from "../sample-still.json";

function clone(): Record<string, any> {
  return JSON.parse(JSON.stringify(sample));
}

describe("readPlate", () => {
  test("the sample reads as a plate on either paper", () => {
    const cream = readPlate(sample);
    expect(cream.errors).toEqual([]);
    expect(cream.plate?.window.piece).toEqual({ page: "gallery-checkbox" });
    expect(cream.plate?.window.callouts.map((c) => [c.side, c.slot, c.nth])).toEqual([
      ["left", "tug-checkbox", undefined],
      ["left", "tug-label", undefined],
      ["right", "tug-checkbox", 2],
    ]);

    const brown = clone();
    brown.paper = "brown";
    expect(readPlate(brown).plate?.paper).toBe("brown");
  });

  test("the still sample reads as a plate whose callouts stand by fraction", () => {
    const { plate, errors } = readPlate(stillSample);
    expect(errors).toEqual([]);
    expect(plate?.window.picture).toBe("sample-still.svg");
    expect(plate?.window.callouts.every((c) => c.at !== undefined && c.slot === undefined)).toBe(true);
  });

  test("a missing field, a misspelt one and a wrong paper are each named by path", () => {
    const bad = clone();
    delete bad.title;
    bad.colophone = "x";
    bad.paper = "white";
    const { plate, errors } = readPlate(bad);
    expect(plate).toBeNull();
    expect(errors).toContain("plate.title: is required");
    expect(errors).toContain("plate.colophone: is not a field of this shape");
    expect(errors).toContain('plate.paper: must be "cream" or "brown"');
  });

  test("a window holds exactly one of a piece and a picture", () => {
    const both = clone();
    both.window.picture = "still.png";
    expect(readPlate(both).errors).toContain("plate.window: must hold exactly one of `piece` and `picture`");

    const neither = clone();
    delete neither.window.piece;
    expect(readPlate(neither).errors).toContain("plate.window: must hold exactly one of `piece` and `picture`");
  });

  test("a live callout names its part by slot, a still one places its dot by at", () => {
    const live = clone();
    live.window.callouts = [{ name: "Box", side: "left", slot: "tug-checkbox", nth: 2 }];
    expect(readPlate(live).plate?.window.callouts[0]).toEqual({ name: "Box", side: "left", slot: "tug-checkbox", nth: 2 });

    live.window.callouts = [{ name: "Box", side: "left", slot: "tug-checkbox", nth: 0 }];
    expect(readPlate(live).errors).toContain("plate.window.callouts[0].nth: must be a whole number from 1");

    live.window.callouts = [{ name: "Box", side: "left", at: [0.5, 0.5] }];
    const liveErrors = readPlate(live).errors;
    expect(liveErrors.some((e) => e.startsWith("plate.window.callouts[0].at:"))).toBe(true);
    expect(liveErrors).toContain("plate.window.callouts[0].slot: is required");

    const still = clone();
    delete still.window.piece;
    still.window.picture = "still.png";
    still.window.callouts = [{ name: "Box", side: "right", at: [0.25, 1] }];
    expect(readPlate(still).plate?.window.callouts[0].at).toEqual([0.25, 1]);

    still.window.callouts = [{ name: "Box", side: "up", at: [1.5, 0] }];
    const stillErrors = readPlate(still).errors;
    expect(stillErrors).toContain('plate.window.callouts[0].side: must be "left" or "right"');
    expect(stillErrors).toContain("plate.window.callouts[0].at: must be [x, y], each a fraction from 0 to 1");
  });

  test("a column item holds exactly one kind, and notes need lines", () => {
    const bad = clone();
    bad.column = [{ heading: "A", legend: "B" }, { notes: { head: "Today", lines: [] } }, "loose"];
    const { errors } = readPlate(bad);
    expect(errors.some((e) => e.startsWith("plate.column[0]: must hold exactly one of"))).toBe(true);
    expect(errors).toContain("plate.column[1].notes.lines: must be a non-empty list of non-empty strings");
    expect(errors).toContain("plate.column[2]: must be an object");
  });
});

describe("columnSpacing", () => {
  test("a heading or a run of notes after anything else stands after a blank line", () => {
    const column: PlateColumnItem[] = [
      { heading: "States" },
      { legend: "Checked" },
      { param: "checked" },
      { heading: "Notes" },
      { notes: { head: "Today", lines: ["One"] } },
      { key: "A: a mark" },
    ];
    expect(columnSpacing(column)).toEqual([false, false, false, true, true, false]);
  });
});
