// What Tug knows of a Codex model's window before the model has run a turn.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readModelWindows, windowsFromCatalog } from "../codex/windows.ts";
import { recordedNotifications } from "./codex-fixture.ts";

/** Entries as codex-cli 0.179.0 prints them, less the fields nothing here reads. */
const CATALOG = {
  models: [
    { slug: "gpt-6-astra", context_window: 272000, max_context_window: 872000, effective_context_window_percent: 95 },
    { slug: "gpt-6.1-sol", context_window: 500000, max_context_window: 872000, effective_context_window_percent: 95 },
    { slug: "gpt-unsized" },
    { slug: "gpt-whole", context_window: 1000 },
  ],
};

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tug-codex-windows-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A `codex` that runs `body` as a shell script. */
function codex(body: string): string {
  const path = join(dir, "codex");
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

describe("a model's window, from Codex's catalog", () => {
  test("is the figure Codex reports once the model runs", () => {
    const windows = windowsFromCatalog(JSON.stringify(CATALOG));
    const usage = recordedNotifications("turn-text").find((n) => n.method === "thread/tokenUsage/updated");
    expect(windows.get("gpt-6-astra")).toBe(usage!.params.tokenUsage.modelContextWindow);
    expect(windows.get("gpt-6.1-sol")).toBe(475000);
    expect(windows.get("gpt-whole")).toBe(1000);
    expect(windows.has("gpt-unsized")).toBe(false);
  });

  test("is asked of the installed codex, in Tug's home for it and with no credential", async () => {
    writeFileSync(join(dir, "catalog.json"), JSON.stringify(CATALOG));
    const path = codex(
      `[ "$1 $2" = "debug models" ] && [ "$CODEX_HOME" = "${dir}/home" ] && [ -z "$ACCESS_TOKEN" ] && cat "${dir}/catalog.json"`,
    );
    const before = process.env.ACCESS_TOKEN;
    process.env.ACCESS_TOKEN = "a-secret";
    try {
      expect((await readModelWindows(path, join(dir, "home"))).size).toBe(3);
    } finally {
      process.env.ACCESS_TOKEN = before ?? "";
      if (before === undefined) delete process.env.ACCESS_TOKEN;
    }
  });

  test("is unknown when codex does not answer", async () => {
    expect((await readModelWindows(codex("exit 2"), dir)).size).toBe(0);
    expect((await readModelWindows(join(dir, "nothing-here"), dir)).size).toBe(0);
  });
});
