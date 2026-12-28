import { describe, expect, it } from "bun:test";

import type { TugDevLogEntry } from "@/lib/tug-dev-log-store/types";
import {
  EMPTY_LOG_SELECTION,
  clickLogEntry,
  selectedEntries,
  type LogSelection,
} from "../log-selection";

const entries = (...ids: number[]): TugDevLogEntry[] =>
  ids.map((id) => ({ id, timestamp: id, level: "info", source: "s", message: `m${id}` }));

const ids = (selection: LogSelection): number[] =>
  [...selection.ids].sort((a, b) => a - b);

const LOG = entries(1, 2, 3, 4, 5);

describe("clickLogEntry", () => {
  it("a plain click picks one row, replacing the set", () => {
    const some = clickLogEntry(EMPTY_LOG_SELECTION, 2, "pick", LOG);
    expect(ids(clickLogEntry(some, 4, "pick", LOG))).toEqual([4]);
  });

  it("a plain click on the only selected row clears it", () => {
    const one = clickLogEntry(EMPTY_LOG_SELECTION, 2, "pick", LOG);
    expect(clickLogEntry(one, 2, "pick", LOG)).toBe(EMPTY_LOG_SELECTION);
  });

  it("⌘-click adds a row and takes it out again", () => {
    const one = clickLogEntry(EMPTY_LOG_SELECTION, 2, "toggle", LOG);
    const two = clickLogEntry(one, 5, "toggle", LOG);
    expect(ids(two)).toEqual([2, 5]);
    expect(ids(clickLogEntry(two, 2, "toggle", LOG))).toEqual([5]);
  });

  it("successive ⇧-clicks range from the same anchor, in either direction", () => {
    const anchor = clickLogEntry(EMPTY_LOG_SELECTION, 3, "pick", LOG);
    const down = clickLogEntry(anchor, 5, "extend", LOG);
    expect(ids(down)).toEqual([3, 4, 5]);
    expect(ids(clickLogEntry(down, 1, "extend", LOG))).toEqual([1, 2, 3]);
  });

  it("⇧-click ranges over visible rows only", () => {
    const filtered = entries(1, 3, 5);
    const anchor = clickLogEntry(EMPTY_LOG_SELECTION, 1, "pick", filtered);
    expect(ids(clickLogEntry(anchor, 5, "extend", filtered))).toEqual([1, 3, 5]);
  });

  it("⇧-click with no visible anchor picks the row", () => {
    expect(ids(clickLogEntry(EMPTY_LOG_SELECTION, 4, "extend", LOG))).toEqual([4]);
    const hidden = clickLogEntry(EMPTY_LOG_SELECTION, 2, "pick", LOG);
    expect(ids(clickLogEntry(hidden, 4, "extend", entries(3, 4, 5)))).toEqual([4]);
  });
});

describe("selectedEntries", () => {
  it("answers in log order, whatever order the rows were clicked in", () => {
    const first = clickLogEntry(EMPTY_LOG_SELECTION, 5, "toggle", LOG);
    const both = clickLogEntry(first, 1, "toggle", LOG);
    expect(selectedEntries(LOG, both).map((e) => e.id)).toEqual([1, 5]);
  });

  it("leaves out a selected row that is filtered away, and has it back after", () => {
    const first = clickLogEntry(EMPTY_LOG_SELECTION, 2, "toggle", LOG);
    const both = clickLogEntry(first, 4, "toggle", LOG);
    expect(selectedEntries(entries(4, 5), both).map((e) => e.id)).toEqual([4]);
    expect(selectedEntries(LOG, both).map((e) => e.id)).toEqual([2, 4]);
  });
});
