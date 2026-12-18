/**
 * diagnostics-seed.test.ts — the keys a harness launch writes to turn
 * Diagnostics on, and the bank it writes them into.
 *
 * @covers tests/app-test/_harness/diagnostics-seed.ts
 */

import { describe, expect, test } from "bun:test";

import { DIAGNOSTIC_TOOLS } from "../../../tugproto/src/diagnostics-tools";
import { diagnosticsSeeds, launchBankPath } from "./diagnostics-seed";

describe("diagnosticsSeeds", () => {
  test("turns on the master and every switch tool, as bools", () => {
    const seeds = diagnosticsSeeds();
    const keys = seeds.map((s) => s.key);
    expect(keys[0]).toBe("enabled");
    for (const tool of DIAGNOSTIC_TOOLS.filter((t) => t.kind === "switch")) {
      expect(keys).toContain(tool.id);
    }
    for (const seed of seeds) {
      expect(seed.domain).toBe("dev.tugapp.diagnostics");
      expect(seed.type).toBe("bool");
      expect(seed.value).toBe("true");
    }
  });

  test("writes no key for a state row or a button", () => {
    const keys = new Set(diagnosticsSeeds().map((s) => s.key));
    for (const tool of DIAGNOSTIC_TOOLS.filter((t) => t.kind !== "switch")) {
      expect(keys.has(tool.id)).toBe(false);
    }
  });
});

describe("launchBankPath", () => {
  test("is the launch's TUGBANK_PATH when it hands one over", () => {
    expect(launchBankPath({ TUGBANK_PATH: "/tmp/b.db" }, "/data/instances/x")).toBe("/tmp/b.db");
  });

  test("is the instance's own bank otherwise", () => {
    expect(launchBankPath({}, "/data/instances/x")).toBe("/data/instances/x/tugbank.db");
    expect(launchBankPath({ TUGBANK_PATH: "" }, "/data/instances/x")).toBe("/data/instances/x/tugbank.db");
  });
});
