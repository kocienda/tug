/**
 * engine-claims — what a session's engine claims, and the chrome gates that
 * read the claim. Pure: `engineClaims` over a capabilities frame and an engine
 * name, the slash-command gates over a claim set, and a drift check that every
 * claim has its row in `tuglaws/engine-divergences.md`.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { CLAUDE_ENGINE_FEATURES, CODEX_ENGINE_FEATURES, ENGINE_FEATURES, engineClaims, type EngineFeature } from "../session-metadata-store";
import { isLocalCommandClaimed, isRemoteCommandClaimed } from "../slash-commands";
import { isHiddenSlashCommand, isUnlistedSlashCommand } from "../slash-supported";

const NONE: ReadonlySet<EngineFeature> = new Set();
const ALL: ReadonlySet<EngineFeature> = new Set(ENGINE_FEATURES);

describe("engineClaims", () => {
  test("a Codex session with no capabilities yet claims its own two, and nothing Claude-only", () => {
    expect([...engineClaims(null, "codex")]).toEqual(["auto_review", "tool_output_stream"]);
    expect([...CODEX_ENGINE_FEATURES]).toEqual(["auto_review", "tool_output_stream"]);
  });

  test("a Claude session with no capabilities yet claims all seven", () => {
    expect([...engineClaims(null, "claude")]).toEqual([...CLAUDE_ENGINE_FEATURES]);
    expect(CLAUDE_ENGINE_FEATURES).toHaveLength(7);
  });

  test("a frame from a build that sent no claims leaves the engine's default", () => {
    expect([...engineClaims({}, "claude")]).toEqual([...CLAUDE_ENGINE_FEATURES]);
    expect([...engineClaims({ features: null }, "codex")]).toEqual([...CODEX_ENGINE_FEATURES]);
  });

  test("explicit claims win over the engine's default", () => {
    expect([...engineClaims({ features: ["rewind"] }, "codex")]).toEqual(["rewind"]);
    expect([...engineClaims({ features: [] }, "claude")]).toEqual([]);
  });

  test("a claim this build does not know is dropped", () => {
    expect([...engineClaims({ features: ["teleport", "plan_usage"] }, "codex")]).toEqual([
      "plan_usage",
    ]);
  });
});

describe("the slash-command gates", () => {
  test("a Claude-only local command is absent where its feature is not claimed", () => {
    for (const name of ["rewind", "btw", "skills", "agents", "hooks", "memory", "permissions", "usage"]) {
      expect(isLocalCommandClaimed(name, NONE)).toBe(false);
      expect(isLocalCommandClaimed(name, ALL)).toBe(true);
    }
  });

  test("a local command naming no feature runs on every engine", () => {
    for (const name of ["compact", "model", "clear", "shell", "help"]) {
      expect(isLocalCommandClaimed(name, NONE)).toBe(true);
    }
  });

  test("a name that is not a local command is never claimed as one", () => {
    expect(isLocalCommandClaimed("no-such-command", ALL)).toBe(false);
  });

  test("the engine's own commands are listed only under claude_slash_commands, /compact always", () => {
    expect(isRemoteCommandClaimed("cost", NONE)).toBe(false);
    expect(isRemoteCommandClaimed("compact", NONE)).toBe(true);
    expect(isRemoteCommandClaimed("cost", new Set(["claude_slash_commands"]))).toBe(true);
  });
});

describe("the popup on an engine with none of Claude Code's commands", () => {
  // The three filters the popup puts on what the engine reported.
  const listed = (name: string) =>
    !isHiddenSlashCommand(name) && !isUnlistedSlashCommand(name) && isRemoteCommandClaimed(name, NONE);

  test("lists Tug's own commands, and no stage of an arc", () => {
    for (const name of ["arc", "brief", "cycle", "draft", "explain", "spike", "viz"]) {
      expect(listed(`tugplug:${name}`)).toBe(true);
    }
    for (const name of ["arc-devise", "arc-review", "arc-implement", "arc-audit"]) {
      expect(listed(`tugplug:${name}`)).toBe(false);
    }
    expect(listed("other:brief")).toBe(false);
  });
});

describe("the divergence list", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const list = readFileSync(join(here, "../../../../tuglaws/engine-divergences.md"), "utf8");
  const rows = list.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("|---"));

  test("every feature the chrome gates on has a row naming it", () => {
    const missing = ENGINE_FEATURES.filter(
      (feature) => !rows.some((row) => row.includes(`\`${feature}\``)),
    );
    expect(missing).toEqual([]);
  });
});
