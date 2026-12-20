/**
 * Pure-logic tests for `SavePluginToolBlock`'s wire-narrowing and row
 * composition, plus the dispatch registration pin
 * (`saveplugin` → `SavePluginToolBlock`).
 *
 * @module components/tugways/cards/blocks/__tests__/save-plugin-tool-block
 */

import { describe, expect, test } from "bun:test";

import {
  SavePluginToolBlock,
  composeSavePluginPlugin,
  composeSavePluginSends,
  narrowSavePluginInput,
} from "../save-plugin-tool-block";
import { BESPOKE_FACTORY_BY_NAME } from "../../session-assistant-renderer-registrations";

describe("narrowSavePluginInput", () => {
  test("reads the folder, the description and the question the tool filled", () => {
    expect(
      narrowSavePluginInput({
        path: "/work/mods/dark-band",
        description: "A dark status band.",
        question: {
          plugin: { name: "dark-band", version: "0.1.0" },
          mode: "replace",
          organization: { id: "org-1", name: "Acme" },
          sends: { files: 4, bytes: 12_400 },
          files: [{ path: "hooks/hooks.json", bytes: 10, sha256: "a", runs: false }],
        },
      }),
    ).toEqual({
      path: "/work/mods/dark-band",
      description: "A dark status band.",
      pluginName: "dark-band",
      pluginVersion: "0.1.0",
      mode: "replace",
      organization: "Acme",
      sendsFiles: 4,
      sendsBytes: 12_400,
    });
  });

  test("the model's own call carries only the folder", () => {
    expect(narrowSavePluginInput({ path: "/work/p" })).toEqual({
      path: "/work/p",
      description: undefined,
      pluginName: undefined,
      pluginVersion: undefined,
      mode: undefined,
      organization: undefined,
      sendsFiles: undefined,
      sendsBytes: undefined,
    });
  });

  test("an organization with no name reads its id", () => {
    expect(
      narrowSavePluginInput({ question: { organization: { id: "org-1" } } })
        .organization,
    ).toBe("org-1");
  });

  test("returns the empty shape for non-object input", () => {
    expect(narrowSavePluginInput(undefined)).toEqual({});
    expect(narrowSavePluginInput([])).toEqual({});
  });
});

describe("composeSavePluginPlugin / composeSavePluginSends", () => {
  test("name and version, or the name alone", () => {
    expect(
      composeSavePluginPlugin({ pluginName: "p", pluginVersion: "1.2.0" }),
    ).toBe("p 1.2.0");
    expect(composeSavePluginPlugin({ pluginName: "p" })).toBe("p");
    expect(composeSavePluginPlugin({})).toBeUndefined();
  });

  test("count and size of what is sent", () => {
    expect(composeSavePluginSends({ sendsFiles: 1, sendsBytes: 900 })).toBe(
      "1 file, 900 B",
    );
    expect(composeSavePluginSends({ sendsFiles: 12, sendsBytes: 48_300 })).toBe(
      "12 files, 48.3 kB",
    );
    expect(composeSavePluginSends({ sendsFiles: 3 })).toBe("3 files");
    expect(composeSavePluginSends({})).toBeUndefined();
  });
});

describe("dispatch registration", () => {
  test("saveplugin → SavePluginToolBlock", () => {
    expect(BESPOKE_FACTORY_BY_NAME.get("saveplugin")).toBe(SavePluginToolBlock);
  });
});
