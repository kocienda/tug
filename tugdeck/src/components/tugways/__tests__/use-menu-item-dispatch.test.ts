/**
 * Which menu rows the command funnel carries. A row the funnel cannot walk
 * from the menu's surface — a `native` command such as Copy, or a `target`
 * command that needs an id the row does not carry — has to stay a targeted
 * dispatch at the menu's owner, or the in-app context menu's Cut, Copy and
 * Paste reach the funnel's native branch and do nothing.
 */

import { describe, expect, test } from "bun:test";

import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { COMMANDS_BY_ID } from "@/components/tugways/command-registry";
import { menuItemTakesFunnel } from "@/components/tugways/use-menu-item-dispatch";

describe("menuItemTakesFunnel", () => {
  test("the text-editing menu's clipboard rows are answered by the surface, not the funnel", () => {
    for (const action of [TUG_ACTIONS.CUT, TUG_ACTIONS.COPY, TUG_ACTIONS.PASTE, TUG_ACTIONS.DELETE]) {
      expect(COMMANDS_BY_ID.get(action)?.routing).toBe("native");
      expect(menuItemTakesFunnel(action)).toBe(false);
    }
  });

  test("a target-routed command stays targeted at the menu's owner", () => {
    expect(COMMANDS_BY_ID.get(TUG_ACTIONS.CLOSE_PANE)?.routing).toBe("target");
    expect(menuItemTakesFunnel(TUG_ACTIONS.CLOSE_PANE)).toBe(false);
  });

  test("a chain-routed command goes through the funnel", () => {
    expect(COMMANDS_BY_ID.get(TUG_ACTIONS.CLOSE)?.routing).toBe("first-responder");
    expect(menuItemTakesFunnel(TUG_ACTIONS.CLOSE)).toBe(true);
  });

  test("currency is not a command", () => {
    expect(menuItemTakesFunnel("set-value")).toBe(false);
  });
});
