/**
 * The rows a card's title-bar `⋯` menu builds from its items: each row's
 * label (a command's dynamic title, read from the chain, wins over its fixed
 * title) and where its separators fall.
 */
import { describe, expect, test } from "bun:test";
import type {
  CommandEntry,
  CommandMenuFacts,
  CommandValidationSource,
} from "@/components/tugways/command-registry";
import {
  titleBarItemLabel,
  titleBarMenuEntries,
  type PaneTitleBarItem,
} from "@/lib/pane-title-bar-items-store";

/** A chain whose only reading is whether every cycle is folded. */
function chainReading(allFolded: boolean): CommandValidationSource {
  return {
    validateAction: () => true,
    validateActionInKeyCard: () => true,
    queryActionState: (action) => (action === "fold-all" ? allFolded : undefined),
    queryActionStateInKeyCard: () => undefined,
    menu: {} as CommandMenuFacts,
  };
}

const FOLD: CommandEntry = {
  id: "fold-all",
  title: "Fold All Cycles",
  routing: "key-card",
  dynamicTitle: (chain) =>
    chain.queryActionState("fold-all") === true ? "Unfold All Cycles" : "Fold All Cycles",
};

const FIT: CommandEntry = { id: "fit", title: "Resize to Fit", routing: "key-card" };

describe("titleBarItemLabel", () => {
  test("a dynamic title says what the next press will do", () => {
    const item: PaneTitleBarItem = { commandId: "fold-all", placement: "menu" };
    expect(titleBarItemLabel(item, FOLD, chainReading(false))).toBe("Fold All Cycles");
    expect(titleBarItemLabel(item, FOLD, chainReading(true))).toBe("Unfold All Cycles");
  });

  test("a command with no dynamic title keeps its fixed title", () => {
    expect(titleBarItemLabel({ commandId: "fit" }, FIT, chainReading(true))).toBe("Resize to Fit");
  });

  test("a body's title, asked of its own chain, wins over the shell's reading", () => {
    const item: PaneTitleBarItem = { commandId: "fold-all", title: "Unfold All Cycles" };
    expect(titleBarItemLabel(item, FOLD, chainReading(false))).toBe("Unfold All Cycles");
  });

  test("a command the registry does not know is named by its id", () => {
    expect(titleBarItemLabel({ commandId: "gone" }, undefined, chainReading(false))).toBe("gone");
  });
});

describe("titleBarMenuEntries", () => {
  const resolve = (item: PaneTitleBarItem) => ({ label: item.commandId, disabled: false });

  test("a separator falls between groups, never before the first row", () => {
    const items: PaneTitleBarItem[] = [
      { commandId: "fit", placement: "menu", separatorBefore: true },
      { commandId: "fold-all", placement: "menu", separatorBefore: true },
      { commandId: "maps", placement: "menu" },
      { commandId: "shelved", placement: "menu", separatorBefore: true },
    ];
    expect(titleBarMenuEntries(items, resolve)).toEqual([
      { id: "fit", label: "fit", disabled: false },
      { type: "separator" },
      { id: "fold-all", label: "fold-all", disabled: false },
      { id: "maps", label: "maps", disabled: false },
      { type: "separator" },
      { id: "shelved", label: "shelved", disabled: false },
    ]);
  });

  test("a disabled row carries its reason, and an enabled one does not", () => {
    const item: PaneTitleBarItem = { commandId: "fit", placement: "menu", unavailableHint: "Not on a shared sidebar" };
    expect(titleBarMenuEntries([item], () => ({ label: "Resize to Fit", disabled: true }))).toEqual([
      { id: "fit", label: "Resize to Fit", disabled: true, description: "Not on a shared sidebar" },
    ]);
    expect(titleBarMenuEntries([item], () => ({ label: "Resize to Fit", disabled: false }))).toEqual([
      { id: "fit", label: "Resize to Fit", disabled: false },
    ]);
  });

  test("a single row with no separator is the one row", () => {
    const rows = titleBarMenuEntries([{ commandId: "clear", placement: "menu" }], () => ({
      label: "Clear",
      disabled: true,
    }));
    expect(rows).toEqual([{ id: "clear", label: "Clear", disabled: true }]);
  });

  test("a group of choices wears its heading after its separator, and only the held one is checked", () => {
    const items: PaneTitleBarItem[] = [
      { commandId: "fit", placement: "menu" },
      { commandId: "live", placement: "menu", separatorBefore: true, heading: "Updates", selected: false },
      { commandId: "timer", placement: "menu", selected: true },
      { commandId: "manual", placement: "menu", selected: false },
    ];
    expect(titleBarMenuEntries(items, resolve)).toEqual([
      { id: "fit", label: "fit", disabled: false },
      { type: "separator" },
      { type: "label", label: "Updates" },
      { id: "live", label: "live", disabled: false, selected: false },
      { id: "timer", label: "timer", disabled: false, selected: true },
      { id: "manual", label: "manual", disabled: false, selected: false },
    ]);
  });
});
