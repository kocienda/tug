import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import { CodexEngine } from "../codex/engine.ts";
import {
  TOKEN_REFRESH_INTERVAL_MS,
  codexConfigToml,
  codexCredentialArgs,
  codexHooksJson,
  codexPlaces,
  codexRoot,
  codexThreadsDir,
  ensureCodexHome,
  hookCommand,
  readHookTrust,
  recordHookTrust,
  resolveTugtool,
  trustVouched,
} from "../codex/home.ts";
import { CODEX_MODES, codexModeRow, turnModeParams } from "../codex/modes.ts";
import { openedEngine, recordedProbeResult, recordedResult, ScriptedTransport } from "./codex-fixture.ts";

const TUGTOOL = "/Applications/Tug.app/Contents/MacOS/tugtool";

let root: string;
let savedRoot: string | undefined;
let savedData: string | undefined;
let savedInstance: string | undefined;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tug-codex-root-"));
  savedRoot = process.env.TUG_CODEX_ROOT;
  savedData = process.env.TUG_DATA_DIR;
  savedInstance = process.env.TUG_INSTANCE_ID;
});

afterEach(() => {
  // Restored by assignment: every reader takes an empty value as unset.
  process.env.TUG_CODEX_ROOT = savedRoot ?? "";
  process.env.TUG_DATA_DIR = savedData ?? "";
  process.env.TUG_INSTANCE_ID = savedInstance ?? "";
  rmSync(root, { recursive: true, force: true });
});

describe("the Codex home", () => {
  test("is written once and left byte-identical by a second launch", () => {
    const { home } = ensureCodexHome(codexPlaces(root), TUGTOOL);
    expect(home).toBe(join(root, "home"));
    const config = join(home, "config.toml");
    const first = readFileSync(config, "utf8");

    // An old timestamp shows whether the second launch wrote the file again.
    const old = new Date("2020-01-01T00:00:00Z");
    utimesSync(config, old, old);
    expect(ensureCodexHome(codexPlaces(root), TUGTOOL).home).toBe(home);
    expect(readFileSync(config, "utf8")).toBe(first);
    expect(statSync(config).mtimeMs).toBe(old.getTime());
    // Nothing but the files and the link: a write leaves no temporary file behind.
    expect(readdirSync(home).sort()).toEqual(["config.toml", "hooks.json", "rules", "sessions"]);
    expect(readdirSync(join(home, "rules"))).toEqual(["tug.rules"]);
  });

  test("puts back a config somebody changed", () => {
    const { home } = ensureCodexHome(codexPlaces(root), TUGTOOL);
    writeFileSync(join(home, "config.toml"), 'model_provider = "something-else"\n');
    ensureCodexHome(codexPlaces(root), TUGTOOL);
    expect(readFileSync(join(home, "config.toml"), "utf8")).toBe(codexConfigToml());
  });

  test("names one provider for either account, leaves its credential to the launch, and keeps it from commands", () => {
    const config = codexConfigToml();
    expect(config).toContain('model_provider = "openai_chatgpt_plan"');
    expect(config).toContain("[model_providers.openai_chatgpt_plan]");
    expect(config.match(/^\[model_providers\./gm)).toHaveLength(1);
    expect(config).toContain('name = "OpenAI account"');
    expect(config).toContain('base_url = "https://api.openai.com/v1"');
    expect(config).not.toContain("env_key");
    expect(config).toContain('wire_api = "responses"');
    expect(config).toContain("requires_openai_auth = false");
    expect(config).toContain("supports_websockets = false");
    expect(config).toContain('[shell_environment_policy]\nexclude = ["ACCESS_TOKEN", "TUG_CODEX_HOOK_DOOR"]\n');
  });

  test("gives the agent the tool that asks the user, without Codex's warning about it", () => {
    for (const trust of [null, { key: "/a/hooks.json:pre_tool_use:0:0", hash: "sha256:00" }]) {
      const config = Bun.TOML.parse(codexConfigToml(trust)) as Record<string, any>;
      expect(config.features).toEqual({ default_mode_request_user_input: true });
      // A key of the file itself: under a table Codex would not read it.
      expect(config.suppress_unstable_features_warning).toBe(true);
      expect(config.model_provider).toBe("openai_chatgpt_plan");
      expect(config.agents).toEqual({ enabled: false });
    }
  });

  test("takes the sub-agent tools away, and lets tugtool run by its name and its bundle's path", () => {
    expect(codexConfigToml()).toContain("[agents]\nenabled = false\n");
    const { home } = ensureCodexHome(codexPlaces(root), "/usr/local/bin/tugtool", "/My Apps/Tug.app/Contents/MacOS/tugtool");
    expect(readFileSync(join(home, "rules", "tug.rules"), "utf8")).toBe(
      'prefix_rule(pattern=["tugtool"], decision="allow")\n' +
        'prefix_rule(pattern=["/usr/local/bin/tugtool"], decision="allow")\n' +
        'prefix_rule(pattern=["/My Apps/Tug.app/Contents/MacOS/tugtool"], decision="allow")\n',
    );
  });

  test("a plan's Codex asks tugtool for its token, again before the one in hand can expire", () => {
    const args = codexCredentialArgs("plan", "/My Apps/Tug.app/Contents/MacOS/tugtool");
    const settings = args.filter((arg) => arg !== "-c");
    expect(args).toHaveLength(settings.length * 2);
    expect(settings).toContain(
      'model_providers.openai_chatgpt_plan.auth.command="/My Apps/Tug.app/Contents/MacOS/tugtool"',
    );
    expect(settings).toContain('model_providers.openai_chatgpt_plan.auth.args=["openai","token"]');
    expect(settings.join("\n")).not.toContain("env_key");
    // `REFRESH_MARGIN_SECS` in tugopenai-core: what a printed token has left at the least.
    expect(TOKEN_REFRESH_INTERVAL_MS).toBeLessThan(300_000);
  });

  test("a key is read from the environment, and nothing renews it", () => {
    expect(codexCredentialArgs("key", TUGTOOL)).toEqual([
      "-c",
      'model_providers.openai_chatgpt_plan.env_key="ACCESS_TOKEN"',
    ]);
  });

  test("the shared root is TUG_CODEX_ROOT when set, else under Tug's data root", () => {
    process.env.TUG_CODEX_ROOT = "/somewhere/codex";
    expect(codexRoot()).toBe("/somewhere/codex");
    process.env.TUG_CODEX_ROOT = "";
    process.env.TUG_DATA_DIR = "/data";
    expect(codexRoot()).toBe("/data/Tug/codex");
  });

  test("the home is the instance's own, and the root every instance shares", () => {
    process.env.TUG_CODEX_ROOT = "";
    process.env.TUG_DATA_DIR = "/data";
    process.env.TUG_INSTANCE_ID = "release-main";
    expect(codexPlaces()).toEqual({
      root: "/data/Tug/codex",
      home: "/data/Tug/instances/release-main/codex/home",
    });
    process.env.TUG_INSTANCE_ID = "debug-main";
    expect(codexPlaces()).toEqual({
      root: "/data/Tug/codex",
      home: "/data/Tug/instances/debug-main/codex/home",
    });
    // A process with no instance uses the home under the shared root.
    process.env.TUG_INSTANCE_ID = "";
    expect(codexPlaces()).toEqual({ root: "/data/Tug/codex", home: "/data/Tug/codex/home" });
  });

  test("a redirected root holds its own home, whatever the instance", () => {
    // The harness isolation: one variable moves the home, the threads and the journals.
    process.env.TUG_CODEX_ROOT = "/scratch/codex";
    process.env.TUG_INSTANCE_ID = "apptest-x";
    expect(codexPlaces()).toEqual({ root: "/scratch/codex", home: "/scratch/codex/home" });
    expect(codexThreadsDir()).toBe("/scratch/codex/sessions");
    expect(codexPlaces("/named")).toEqual({ root: "/named", home: "/named/home" });
  });

  test("two instances' homes name their own tugtool and share one set of threads", () => {
    const release = { root, home: join(root, "instances", "release", "home") };
    const debug = { root, home: join(root, "instances", "debug", "home") };
    ensureCodexHome(release, "/Release/Tug.app/Contents/MacOS/tugtool");
    ensureCodexHome(debug, "/Debug/Tug.app/Contents/MacOS/tugtool");
    // The second launch left the first instance's files alone.
    expect(readFileSync(join(release.home, "hooks.json"), "utf8")).toContain("/Release/Tug.app");
    expect(readFileSync(join(debug.home, "hooks.json"), "utf8")).toContain("/Debug/Tug.app");
    for (const home of [release.home, debug.home]) {
      expect(lstatSync(join(home, "sessions")).isSymbolicLink()).toBe(true);
      expect(readlinkSync(join(home, "sessions"))).toBe(join(root, "sessions"));
    }
    writeFileSync(join(release.home, "sessions", "rollout.jsonl"), "{}\n");
    expect(readdirSync(join(debug.home, "sessions"))).toEqual(["rollout.jsonl"]);
  });

  test("threads written into the one shared home become the shared store", () => {
    const earlier = join(root, "home", "sessions", "2026");
    mkdirSync(earlier, { recursive: true });
    writeFileSync(join(earlier, "rollout.jsonl"), "{}\n");
    const instance = { root, home: join(root, "instances", "release", "home") };
    ensureCodexHome(instance, TUGTOOL);
    expect(readdirSync(join(root, "sessions", "2026"))).toEqual(["rollout.jsonl"]);
    expect(readdirSync(join(instance.home, "sessions", "2026"))).toEqual(["rollout.jsonl"]);
    // The home under the root reaches them the same way.
    ensureCodexHome(codexPlaces(root), TUGTOOL);
    expect(readlinkSync(join(root, "home", "sessions"))).toBe(join(root, "sessions"));
  });

  test("a home holding threads of its own beside the store is refused, not merged", () => {
    const instance = { root, home: join(root, "instances", "release", "home") };
    mkdirSync(join(root, "sessions"), { recursive: true });
    mkdirSync(join(instance.home, "sessions"), { recursive: true });
    expect(() => ensureCodexHome(instance, TUGTOOL)).toThrow(/holds Codex threads of its own/);
  });
});

describe("Tug's modes on Codex", () => {
  test("each mode is its row of the three settings", () => {
    expect(CODEX_MODES).toEqual({
      default: { approvalPolicy: "untrusted", sandbox: "danger-full-access", approvalsReviewer: "user" },
      acceptEdits: { approvalPolicy: "untrusted", sandbox: "danger-full-access", approvalsReviewer: "user" },
      plan: { approvalPolicy: "on-request", sandbox: "read-only", approvalsReviewer: "user" },
      auto: { approvalPolicy: "untrusted", sandbox: "danger-full-access", approvalsReviewer: "user" },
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
  /** The recorded `hooks/list` answer, naming Tug's hook where the capture named its own. */
  function hooksListAnswer(trustStatus: "trusted" | "untrusted" = "untrusted") {
    const recorded = recordedProbeResult("pre-tool-use-hook", "D", "hooks/list");
    const hook = recorded.data[0].hooks[0];
    return {
      data: [{ ...recorded.data[0], hooks: [{ ...hook, command: hookCommand(TUGTOOL), trustStatus }] }],
    };
  }
  const RECORDED_HOOK = recordedProbeResult("pre-tool-use-hook", "D", "hooks/list").data[0].hooks[0];
  const RECORDED_VERSION = /\/(\d+\.\d+\.\d+)/.exec(recordedResult("initialize").userAgent)![1]!;

  /**
   * A Codex that reports the hook untrusted until a process is replaced, as
   * the real one does once the config names the hash.
   */
  function codexThatLearnsTrust(): ScriptedTransport {
    const transport = new ScriptedTransport();
    transport.answers.set("hooks/list", () =>
      hooksListAnswer(transport.requests("initialize").length > 1 ? "trusted" : "untrusted"),
    );
    return transport;
  }

  /**
   * How many processes read the hook before the thread opened: one when it
   * was trusted, two when the trust had first to be written. The process the
   * new thread is then handed to is not one of them.
   */
  function processesBeforeThread(transport: ScriptedTransport): number {
    const opened = transport.sent.findIndex((msg) => msg.method === "thread/start");
    return transport.sent.slice(0, opened).filter((msg) => msg.method === "initialize").length;
  }

  /** A Codex of another version: the recorded handshake under a different user agent. */
  function asVersion(transport: ScriptedTransport, version: string): ScriptedTransport {
    transport.answers.set("initialize", () => ({
      ...recordedResult("initialize"),
      userAgent: `tug/${version} (Mac OS 27.0.1; arm64)`,
    }));
    return transport;
  }

  /** A handshake expected to fail: what it threw, what it emitted, what it sent. */
  async function refusedEngine(options: { transport: ScriptedTransport; tugtool?: string | null }) {
    const frames: OutboundMessage[] = [];
    const engine = new CodexEngine({
      projectDir: "/work/project",
      sessionId: "tug-session-1",
      sessionMode: "new",
      accessToken: "a-token",
      emit: (msg) => frames.push(msg),
      openTransport: () => options.transport,
      pluginDir: "/nonexistent-tug-plugin",
      journalPath: null,
      sessionsDbPath: null,
      codexRoot: root,
      tugtool: options.tugtool === undefined ? TUGTOOL : options.tugtool,
    });
    let thrown: unknown = null;
    try {
      await engine.handshake(1);
    } catch (err) {
      thrown = err;
    }
    const said = frames.find((frame) => frame.type === "error");
    return { thrown, said, transport: options.transport };
  }

  test("the hooks file names the resolved tugtool over every tool", () => {
    const { home, hookCommand: command } = ensureCodexHome(codexPlaces(root), TUGTOOL);
    expect(command).toBe(`${TUGTOOL} hook pre-tool-use`);
    expect(JSON.parse(readFileSync(join(home, "hooks.json"), "utf8"))).toEqual({
      hooks: {
        PreToolUse: [
          { matcher: "*", hooks: [{ type: "command", command: `${TUGTOOL} hook pre-tool-use`, timeout: 90 }] },
        ],
      },
    });
  });

  test("with no tugtool there is no hook to run, so no session starts and the card is told why", async () => {
    const { thrown, said, transport } = await refusedEngine({
      transport: new ScriptedTransport(),
      tugtool: null,
    });
    expect(thrown).toBeInstanceOf(Error);
    expect(said).toMatchObject({ type: "error", message: expect.stringContaining("tugtool was not found") });
    expect(transport.sent).toEqual([]);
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
      transport: codexThatLearnsTrust(),
    });
    // Asked once to learn the hash, and once more of the process that read it.
    expect(transport.requests("hooks/list")).toEqual([
      expect.objectContaining({ params: { cwds: ["/work/project"] } }),
      expect.objectContaining({ params: { cwds: ["/work/project"] } }),
    ]);
    const config = readFileSync(join(root, "home", "config.toml"), "utf8");
    expect(config).toContain(
      `[hooks.state.${JSON.stringify(RECORDED_HOOK.key)}]\ntrusted_hash = ${JSON.stringify(RECORDED_HOOK.currentHash)}\n`,
    );
    // The process that read the untrusted hook is replaced before the thread opens.
    expect(processesBeforeThread(transport)).toBe(2);
    expect(transport.requests("thread/start")).toHaveLength(1);
    expect(engine).toBeDefined();
  });

  test("a second launch with the same cache asks nothing", async () => {
    await openedEngine({ codexRoot: root, tugtool: TUGTOOL, transport: codexThatLearnsTrust() });
    expect(readHookTrust(join(root, "home"), codexHooksJson(TUGTOOL))?.codexVersion).toBe(RECORDED_VERSION);
    const again = await openedEngine({
      codexRoot: root,
      tugtool: TUGTOOL,
      transport: codexThatLearnsTrust(),
    });
    expect(again.transport.requests("hooks/list")).toHaveLength(0);
    expect(processesBeforeThread(again.transport)).toBe(1);
    expect(readFileSync(join(root, "home", "config.toml"), "utf8")).toContain("trusted_hash");
  });

  test("a hook Codex already trusts is recorded without a restart", async () => {
    const { transport } = await openedEngine({
      codexRoot: root,
      tugtool: TUGTOOL,
      transport: scriptedWithHooks(hooksListAnswer("trusted")),
    });
    expect(transport.requests("hooks/list")).toHaveLength(1);
    expect(processesBeforeThread(transport)).toBe(1);
  });

  test("a different tugtool is trusted afresh", async () => {
    await openedEngine({ codexRoot: root, tugtool: TUGTOOL, transport: codexThatLearnsTrust() });
    const moved = ensureCodexHome(codexPlaces(root), "/elsewhere/tugtool");
    expect(moved.recorded).toBeNull();
    expect(readFileSync(join(root, "home", "config.toml"), "utf8")).not.toContain("trusted_hash");
  });

  test("the record vouches only for the same hook under the same Codex version", () => {
    const recorded = { definition: "a hook", codexVersion: "0.179.0", key: "k", hash: "h" };
    expect(trustVouched(recorded, "a hook", "0.179.0")).toBe(true);
    expect(trustVouched(recorded, "a hook", "0.180.0")).toBe(false);
    expect(trustVouched(recorded, "another hook", "0.179.0")).toBe(false);
    // A Codex that names no version is always asked, and so is a record that kept none.
    expect(trustVouched(recorded, "a hook", null)).toBe(false);
    expect(trustVouched({ ...recorded, codexVersion: null }, "a hook", null)).toBe(false);
    expect(trustVouched(null, "a hook", "0.179.0")).toBe(false);
  });

  test("a hook whose definition changed under the same command is trusted afresh", () => {
    // Codex hashes the matcher and the settings too, so a hash recorded for
    // another definition is one it no longer trusts.
    const { home, hookDefinition } = ensureCodexHome(codexPlaces(root), TUGTOOL);
    const earlier = hookDefinition.replace('"matcher": "*"', '"matcher": "Bash"');
    expect(earlier).not.toBe(hookDefinition);
    recordHookTrust(home, earlier, { key: "k", hash: "sha256:earlier" }, "0.179.0");
    const again = ensureCodexHome(codexPlaces(root), TUGTOOL);
    expect(again.recorded).toBeNull();
    expect(readFileSync(join(home, "config.toml"), "utf8")).not.toContain("trusted_hash");
  });

  test("a record that names only a command vouches for nothing", () => {
    const { home } = ensureCodexHome(codexPlaces(root), TUGTOOL);
    writeFileSync(
      join(home, "tug-hook-trust.json"),
      JSON.stringify({ command: hookCommand(TUGTOOL), codexVersion: "0.179.0", key: "k", hash: "h" }),
    );
    expect(ensureCodexHome(codexPlaces(root), TUGTOOL).recorded).toBeNull();
  });

  test("a tugtool path a shell would split is quoted into one word, and a plain one is left as it is", () => {
    expect(hookCommand(TUGTOOL)).toBe(`${TUGTOOL} hook pre-tool-use`);
    for (const path of ["/Volumes/My Apps/Tug.app/tugtool", "/Users/o'neil/$HOME/`x`/tugtool"]) {
      const shell = Bun.spawnSync(["/bin/sh", "-c", `printf '%s\\n' ${hookCommand(path)}`], {
        env: { PATH: "/usr/bin:/bin", HOME: root },
      });
      expect(shell.stdout.toString()).toBe(`${path}\nhook\npre-tool-use\n`);
    }
  });

  test("a Codex of another version is asked again, and its new hash replaces the recorded one", async () => {
    await openedEngine({ codexRoot: root, tugtool: TUGTOOL, transport: codexThatLearnsTrust() });
    // The upgraded Codex hashes the same hook differently, so the hash on
    // record no longer trusts it.
    const upgraded = asVersion(new ScriptedTransport(), "0.180.0");
    const rehashed = (trustStatus: "trusted" | "untrusted") => {
      const answer = hooksListAnswer(trustStatus);
      return { data: [{ ...answer.data[0], hooks: [{ ...answer.data[0]!.hooks[0], currentHash: "sha256:rehashed" }] }] };
    };
    upgraded.answers.set("hooks/list", () =>
      rehashed(upgraded.requests("initialize").length > 1 ? "trusted" : "untrusted"),
    );
    await openedEngine({ codexRoot: root, tugtool: TUGTOOL, transport: upgraded });
    expect(upgraded.requests("hooks/list")).toHaveLength(2);
    expect(processesBeforeThread(upgraded)).toBe(2);
    expect(readFileSync(join(root, "home", "config.toml"), "utf8")).toContain('trusted_hash = "sha256:rehashed"');
    expect(readHookTrust(join(root, "home"), codexHooksJson(TUGTOOL))).toMatchObject({
      codexVersion: "0.180.0",
      hash: "sha256:rehashed",
    });
  });

  test("a hook still untrusted after the restart starts no session, and the card is told why", async () => {
    const { thrown, said, transport } = await refusedEngine({ transport: scriptedWithHooks(hooksListAnswer()) });
    expect(thrown).toBeInstanceOf(Error);
    expect(said).toMatchObject({
      type: "error",
      message: expect.stringContaining("Codex does not trust Tug's PreToolUse hook"),
    });
    expect(transport.requests("thread/start")).toHaveLength(0);
    expect(transport.requests("turn/start")).toHaveLength(0);
  });

  test("a hook Codex does not list starts no session", async () => {
    const { said, transport } = await refusedEngine({ transport: scriptedWithHooks({ data: [] }) });
    expect(said).toMatchObject({
      type: "error",
      message: expect.stringContaining("Codex did not list Tug's PreToolUse hook"),
    });
    expect(transport.requests("thread/start")).toHaveLength(0);
  });

  test("a hooks/list that fails starts no session", async () => {
    const transport = new ScriptedTransport();
    transport.refuse.add("hooks/list");
    const { said } = await refusedEngine({ transport });
    expect(said).toMatchObject({
      type: "error",
      message: expect.stringContaining("Codex could not list its hooks"),
    });
    expect(transport.requests("thread/start")).toHaveLength(0);
  });
});

function scriptedWithHooks(answer: unknown): ScriptedTransport {
  const transport = new ScriptedTransport();
  transport.answers.set("hooks/list", () => answer);
  return transport;
}
