import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  codexConfigToml,
  codexHomeDir,
  codexRoot,
  ensureCodexHome,
  hookCommand,
  resolveTugtool,
} from "../codex/home.ts";
import { CODEX_MODES, codexModeRow, turnModeParams } from "../codex/modes.ts";
import { openedEngine, recordedProbeResult, ScriptedTransport } from "./codex-fixture.ts";

let root: string;
let savedRoot: string | undefined;
let savedData: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tug-codex-root-"));
  savedRoot = process.env.TUG_CODEX_ROOT;
  savedData = process.env.TUG_DATA_DIR;
});

afterEach(() => {
  // Restored by assignment: both readers take an empty value as unset.
  process.env.TUG_CODEX_ROOT = savedRoot ?? "";
  process.env.TUG_DATA_DIR = savedData ?? "";
  rmSync(root, { recursive: true, force: true });
});

describe("the Codex home", () => {
  test("is written once and left byte-identical by a second launch", () => {
    const { home } = ensureCodexHome(root);
    expect(home).toBe(join(root, "home"));
    const config = join(home, "config.toml");
    const first = readFileSync(config, "utf8");

    // An old timestamp shows whether the second launch wrote the file again.
    const old = new Date("2020-01-01T00:00:00Z");
    utimesSync(config, old, old);
    expect(ensureCodexHome(root).home).toBe(home);
    expect(readFileSync(config, "utf8")).toBe(first);
    expect(statSync(config).mtimeMs).toBe(old.getTime());
    expect(readdirSync(home)).toEqual(["config.toml"]);
  });

  test("puts back a config somebody changed", () => {
    const { home } = ensureCodexHome(root);
    writeFileSync(join(home, "config.toml"), 'model_provider = "something-else"\n');
    ensureCodexHome(root);
    expect(readFileSync(join(home, "config.toml"), "utf8")).toBe(codexConfigToml());
  });

  test("names the plan provider, reads the token from the environment, and keeps it from commands", () => {
    const config = codexConfigToml();
    expect(config).toContain('model_provider = "openai_chatgpt_plan"');
    expect(config).toContain("[model_providers.openai_chatgpt_plan]");
    expect(config).toContain('base_url = "https://api.openai.com/v1"');
    expect(config).toContain('env_key = "ACCESS_TOKEN"');
    expect(config).toContain('wire_api = "responses"');
    expect(config).toContain("requires_openai_auth = false");
    expect(config).toContain("supports_websockets = false");
    expect(config).toContain('[shell_environment_policy]\nexclude = ["ACCESS_TOKEN"]\n');
  });

  test("lives under TUG_CODEX_ROOT when set, else under Tug's data root", () => {
    process.env.TUG_CODEX_ROOT = "/somewhere/codex";
    expect(codexRoot()).toBe("/somewhere/codex");
    expect(codexHomeDir()).toBe("/somewhere/codex/home");
    process.env.TUG_CODEX_ROOT = "";
    process.env.TUG_DATA_DIR = "/data";
    expect(codexRoot()).toBe("/data/Tug/codex");
  });
});

describe("Tug's modes on Codex", () => {
  test("each mode is its row of the three settings", () => {
    expect(CODEX_MODES).toEqual({
      default: { approvalPolicy: "untrusted", sandbox: "workspace-write", approvalsReviewer: "user" },
      acceptEdits: { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "user" },
      plan: { approvalPolicy: "on-request", sandbox: "read-only", approvalsReviewer: "user" },
      auto: { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "auto_review" },
      bypassPermissions: { approvalPolicy: "never", sandbox: "danger-full-access", approvalsReviewer: "user" },
    });
  });

  test("a mode with no row runs as default, the row that asks the most", () => {
    expect(codexModeRow("dontAsk")).toEqual(CODEX_MODES.default!);
    expect(codexModeRow(undefined)).toEqual(CODEX_MODES.default!);
  });

  test("a turn names its sandbox as an object", () => {
    expect(turnModeParams("plan")).toEqual({
      approvalPolicy: "on-request",
      sandboxPolicy: { type: "readOnly" },
      approvalsReviewer: "user",
    });
    expect(turnModeParams("bypassPermissions").sandboxPolicy).toEqual({ type: "dangerFullAccess" });
  });
});

describe("Tug's hook in the Codex home", () => {
  const TUGTOOL = "/Applications/Tug.app/Contents/MacOS/tugtool";

  /** The recorded `hooks/list` answer, naming Tug's hook where the capture named its own. */
  function hooksListAnswer(trustStatus: "trusted" | "untrusted" = "untrusted") {
    const recorded = recordedProbeResult("pre-tool-use-hook", "D", "hooks/list");
    const hook = recorded.data[0].hooks[0];
    return {
      data: [{ ...recorded.data[0], hooks: [{ ...hook, command: hookCommand(TUGTOOL), trustStatus }] }],
    };
  }
  const RECORDED_HOOK = recordedProbeResult("pre-tool-use-hook", "D", "hooks/list").data[0].hooks[0];

  test("the hooks file names the resolved tugtool over every tool", () => {
    const { home, hookCommand: command } = ensureCodexHome(root, TUGTOOL);
    expect(command).toBe(`${TUGTOOL} hook pre-tool-use`);
    expect(JSON.parse(readFileSync(join(home, "hooks.json"), "utf8"))).toEqual({
      hooks: {
        PreToolUse: [
          { matcher: "*", hooks: [{ type: "command", command: `${TUGTOOL} hook pre-tool-use` }] },
        ],
      },
    });
  });

  test("with no tugtool the hook is taken out and the session runs without it", () => {
    const { home } = ensureCodexHome(root, TUGTOOL);
    const bare = ensureCodexHome(root, null);
    expect(bare.hookCommand).toBeNull();
    expect(readdirSync(home)).not.toContain("hooks.json");
  });

  test("tugtool is found on PATH, then beside the plugin, then under TUG_BUNDLE_PATH", () => {
    const bundle = join(root, "Tug.app");
    const macos = join(bundle, "Contents", "MacOS");
    mkdirSync(macos, { recursive: true });
    const beside = join(macos, "tugtool");
    writeFileSync(beside, "#!/bin/sh\n");
    chmodSync(beside, 0o755);
    const plugin = join(bundle, "Contents", "Resources", "tugplug");
    const none = () => null;

    expect(resolveTugtool(plugin, {}, () => "/usr/local/bin/tugtool-missing")).toBe(beside);
    expect(resolveTugtool(plugin, {}, () => beside)).toBe(beside);
    expect(resolveTugtool("/nowhere/Resources/tugplug", { TUG_BUNDLE_PATH: bundle }, none)).toBe(beside);
    expect(resolveTugtool("/nowhere/Resources/tugplug", {}, none)).toBeNull();
    // A path that is not absolute is never taken.
    expect(resolveTugtool("", {}, () => "tugtool")).toBeNull();
  });

  test("the first launch trusts the hook with the key and hash Codex reports, and restarts", async () => {
    const { engine, transport } = await openedEngine({
      codexRoot: root,
      tugtool: TUGTOOL,
      transport: scriptedWithHooks(hooksListAnswer()),
    });
    expect(transport.requests("hooks/list")).toEqual([
      expect.objectContaining({ params: { cwds: ["/work/project"] } }),
    ]);
    const config = readFileSync(join(root, "home", "config.toml"), "utf8");
    expect(config).toContain(
      `[hooks.state.${JSON.stringify(RECORDED_HOOK.key)}]\ntrusted_hash = ${JSON.stringify(RECORDED_HOOK.currentHash)}\n`,
    );
    // The process that read the untrusted hook is replaced before the thread opens.
    expect(transport.closedWith).not.toBeNull();
    expect(transport.requests("initialize")).toHaveLength(2);
    expect(transport.requests("thread/start")).toHaveLength(1);
    expect(engine).toBeDefined();
  });

  test("a second launch with the same cache asks nothing", async () => {
    await openedEngine({ codexRoot: root, tugtool: TUGTOOL, transport: scriptedWithHooks(hooksListAnswer()) });
    const again = await openedEngine({
      codexRoot: root,
      tugtool: TUGTOOL,
      transport: scriptedWithHooks(hooksListAnswer()),
    });
    expect(again.transport.requests("hooks/list")).toHaveLength(0);
    expect(again.transport.requests("initialize")).toHaveLength(1);
    expect(again.transport.closedWith).toBeNull();
    expect(readFileSync(join(root, "home", "config.toml"), "utf8")).toContain("trusted_hash");
  });

  test("a hook Codex already trusts is recorded without a restart", async () => {
    const { transport } = await openedEngine({
      codexRoot: root,
      tugtool: TUGTOOL,
      transport: scriptedWithHooks(hooksListAnswer("trusted")),
    });
    expect(transport.requests("hooks/list")).toHaveLength(1);
    expect(transport.requests("initialize")).toHaveLength(1);
    expect(transport.closedWith).toBeNull();
  });

  test("a different tugtool is trusted afresh", async () => {
    await openedEngine({ codexRoot: root, tugtool: TUGTOOL, transport: scriptedWithHooks(hooksListAnswer()) });
    const moved = ensureCodexHome(root, "/elsewhere/tugtool");
    expect(moved.hookTrusted).toBe(false);
    expect(readFileSync(join(root, "home", "config.toml"), "utf8")).not.toContain("trusted_hash");
  });
});

function scriptedWithHooks(answer: unknown): ScriptedTransport {
  const transport = new ScriptedTransport();
  transport.answers.set("hooks/list", () => answer);
  return transport;
}
