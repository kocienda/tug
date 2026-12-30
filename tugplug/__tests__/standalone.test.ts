/**
 * standalone.test.ts — the plugin works from a bundle alone.
 *
 * A user's machine has Tug.app and nothing of ours: no source checkout, no
 * tuglaws/, no AGENTS.md or CLAUDE.md, no .tugtool/, no ~/.claude, no jq, no ~/.local/bin
 * symlinks. This drives the real hook script and the real `tugtool arc` verbs
 * under exactly those conditions — a bundle-shaped directory holding the built
 * tugtool and this plugin, a scratch git project, an empty PATH, and a fresh
 * HOME — so a dependence on this checkout fails here before it fails there.
 *
 * `just test-standalone` builds tugtool first; run bare, the test says what to
 * build rather than passing vacuously.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildClaudeArgs, PLUGIN_PROMPT_FILES, readPluginPrompts } from "../../tugcode/src/session.ts";
import { CODEX_PROMPT_FILES } from "../../tugcode/src/spawn-config.ts";
import { writePlugin } from "../../scripts/tugplug-render.ts";

const ROOT = join(import.meta.dir, "../..");
const PLUGIN_SRC = join(ROOT, "tugplug");
const TUGTOOL_BUILT = join(ROOT, "tugrust/target/debug/tugtool");

/** What a machine with only the OS on it offers. */
const BARE_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";

let lab = "";
let bundle = "";
let pluginRoot = "";
let codexRoot = "";
let project = "";
let home = "";
let dataDir = "";

function env(extra: Record<string, string> = {}): Record<string, string> {
  return {
    PATH: BARE_PATH,
    HOME: home,
    TUG_DATA_DIR: dataDir,
    CLAUDE_PLUGIN_ROOT: pluginRoot,
    GIT_AUTHOR_NAME: "standalone",
    GIT_AUTHOR_EMAIL: "standalone@example.invalid",
    GIT_COMMITTER_NAME: "standalone",
    GIT_COMMITTER_EMAIL: "standalone@example.invalid",
    ...extra,
  };
}

function run(cmd: string[], opts: { cwd?: string; env?: Record<string, string>; stdin?: string } = {}) {
  const proc = Bun.spawnSync(cmd, {
    cwd: opts.cwd ?? project,
    env: opts.env ?? env(),
    stdin: opts.stdin !== undefined ? new TextEncoder().encode(opts.stdin) : undefined,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: proc.exitCode,
    out: new TextDecoder().decode(proc.stdout),
    err: new TextDecoder().decode(proc.stderr),
  };
}

/** The hook exactly as Claude Code runs it: `sh <script>` with the payload on stdin. */
function hook(payload: unknown, extra: Record<string, string> = {}) {
  const r = run(["sh", join(pluginRoot, "hooks/pre-tool-use.sh")], {
    env: env(extra),
    stdin: JSON.stringify(payload),
  });
  expect(r.code).toBe(0);
  return r.out.trim() === "" ? null : JSON.parse(r.out);
}

/** tugtool as a session finds it once the app has seeded PATH with the bundle. */
function tugtool(args: string[], extra: Record<string, string> = {}) {
  return run([join(bundle, "Contents/MacOS/tugtool"), ...args], {
    env: env({ PATH: `${join(bundle, "Contents/MacOS")}:${BARE_PATH}`, ...extra }),
  });
}

beforeAll(() => {
  if (!existsSync(TUGTOOL_BUILT)) {
    throw new Error(`no built tugtool at ${TUGTOOL_BUILT} — run \`cd tugrust && cargo build -p tugtool\` (or \`just test-standalone\`)`);
  }
  lab = mkdtempSync(join(tmpdir(), "tug-standalone-"));
  home = join(lab, "home");
  mkdirSync(home);
  dataDir = join(lab, "data");
  mkdirSync(dataDir);

  // A bundle-shaped directory: the binary where the app puts it, and the plugin
  // where tugcode resolves it (Contents/Resources/tugplug). The plugin is
  // produced from its source, as a real bundle's is.
  bundle = join(lab, "Tug.app");
  mkdirSync(join(bundle, "Contents/MacOS"), { recursive: true });
  mkdirSync(join(bundle, "Contents/Resources"), { recursive: true });
  symlinkSync(TUGTOOL_BUILT, join(bundle, "Contents/MacOS/tugtool"));
  pluginRoot = join(bundle, "Contents/Resources/tugplug");
  writePlugin(pluginRoot, PLUGIN_SRC);
  codexRoot = join(bundle, "Contents/Resources/tugplug-codex");
  writePlugin(codexRoot, PLUGIN_SRC);

  // A user's project: a git checkout with none of our files in it.
  project = join(lab, "proj");
  mkdirSync(join(project, "src"), { recursive: true });
  writeFileSync(join(project, "src/app.txt"), "hello\n");
  for (const cmd of [
    ["git", "init", "-q", "-b", "main"],
    ["git", "add", "."],
    ["git", "commit", "-q", "-m", "init"],
  ]) {
    const r = run(cmd);
    if (r.code !== 0) throw new Error(`${cmd.join(" ")}: ${r.err}`);
  }
});

afterAll(() => {
  if (lab !== "" && existsSync(lab)) rmSync(lab, { recursive: true, force: true });
});

describe("the lab is what a user's machine is", () => {
  test("the project carries none of this repository's files", () => {
    for (const ours of ["tuglaws", "AGENTS.md", "CLAUDE.md", ".tugtool", ".claude", "justfile"]) {
      expect(existsSync(join(project, ours))).toBe(false);
    }
    expect(existsSync(join(home, ".claude"))).toBe(false);
  });

  test("the bare PATH offers no tug tool", () => {
    const r = run(["sh", "-c", "command -v tugtool; command -v tugcode; exit 0"]);
    expect(r.out.trim()).toBe("");
  });
});

describe("the hook script, from the bundle alone", () => {
  test("finds tugtool beside the plugin when PATH has nothing", () => {
    const decision = hook({ tool_name: "Skill", tool_input: { skill: "tugplug:arc" } });
    expect(decision?.hookSpecificOutput?.permissionDecision).toBe("allow");
  });

  test("allows the model-invocable skills", () => {
    for (const skill of ["tugplug:brief", "tugplug:cycle", "tugplug:viz"]) {
      const decision = hook({ tool_name: "Skill", tool_input: { skill } });
      expect(decision?.hookSpecificOutput?.permissionDecision).toBe("allow");
    }
  });

  test("finds tugtool through TUG_BUNDLE_PATH when the plugin root is elsewhere", () => {
    const elsewhere = join(lab, "elsewhere-plugin");
    if (!existsSync(elsewhere)) cpSync(pluginRoot, elsewhere, { recursive: true });
    const r = run(["sh", join(elsewhere, "hooks/pre-tool-use.sh")], {
      env: env({ CLAUDE_PLUGIN_ROOT: elsewhere, TUG_BUNDLE_PATH: bundle }),
      stdin: JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls -la" } }),
    });
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out).hookSpecificOutput.permissionDecision).toBe("allow");
  });

  test("denies an unreadable repo write and steers at the edit program", () => {
    const decision = hook({
      tool_name: "Bash",
      tool_input: { command: "python3 - <<'PY'\nimport pathlib\npathlib.Path('src/app.txt').write_text('x')\nPY" },
      cwd: project,
    });
    expect(decision.hookSpecificOutput.permissionDecision).toBe("deny");
    expect(decision.hookSpecificOutput.permissionDecisionReason).toContain("tugtool file edit");
  });

  test("has no opinion on an ordinary command", () => {
    expect(hook({ tool_name: "Bash", tool_input: { command: "cargo tree" }, cwd: project })).toBeNull();
  });

  /**
   * The wrap is the plugin's one rewrite, and it has to hold on a user's
   * machine: the rewritten command names the bundle's own tugtool by path,
   * because the model's shell may have no tugtool on its PATH at all.
   */
  test("allows a typed test runner and rewrites it to run inside tugtool test run, in one answer", () => {
    const decision = hook({
      tool_name: "Bash",
      tool_input: { command: "cargo nextest run -p app", description: "Run the crate's tests" },
      cwd: project,
      tool_use_id: "toolu_01standalone",
    });
    const specific = decision.hookSpecificOutput;
    // A changed input arrives decided: auto mode refuses a call whose input
    // a hook changed after its classifier reviewed it.
    expect(specific.permissionDecision).toBe("allow");
    expect(specific.updatedInput.description).toBe("Run the crate's tests");
    const command: string = specific.updatedInput.command;
    // The call's id is never in the command: the wrap opens it.
    expect(command.startsWith(`${join(bundle, "Contents/MacOS/tugtool")} test run --suite rust --kind nextest `)).toBe(true);
    expect(command.endsWith(" -- cargo nextest run -p app")).toBe(true);
  });

  /**
   * A filter on the output is the shape sessions type most, and the wrap
   * holds there too: the prefix lands before the runner and the pipe and
   * the filter stand as typed, since the panel's reports never go down it.
   */
  test("wraps a runner at the head of a pipeline and leaves the filter as typed", () => {
    const decision = hook({
      tool_name: "Bash",
      tool_input: { command: "cargo nextest run 2>&1 | tail -5" },
      cwd: project,
      tool_use_id: "toolu_01pipe",
    });
    const command: string = decision.hookSpecificOutput.updatedInput.command;
    expect(decision.hookSpecificOutput.permissionDecision).toBe("allow");
    expect(command.startsWith(`${join(bundle, "Contents/MacOS/tugtool")} test run `)).toBe(true);
    expect(command.endsWith(" -- cargo nextest run 2>&1 | tail -5")).toBe(true);
  });

  /**
   * The contract auto mode holds the hook to: a call with no runner in it
   * comes back with no `updatedInput`, whatever its id, so what the
   * classifier reviewed is what runs. The id is kept in a call record under
   * the data dir instead, which costs the command nothing.
   */
  test("never changes the input of a call with no runner in it", () => {
    for (const command of ["cargo tree", "cd src; sed -n 1,5p a.rs | head -3", "just check"]) {
      const decision = hook({ tool_name: "Bash", tool_input: { command }, cwd: project, tool_use_id: "toolu_01plain" });
      expect(decision).toBeNull();
    }
    // A runner beside other work is wrapped and left for Claude Code to judge.
    const mixed = hook({
      tool_name: "Bash",
      tool_input: { command: "npm install && cargo nextest run" },
      cwd: project,
      tool_use_id: "toolu_01mixed",
    });
    expect(mixed.hookSpecificOutput.permissionDecision).toBeUndefined();
    expect(mixed.hookSpecificOutput.updatedInput.command.startsWith("npm install && ")).toBe(true);
  });

  /**
   * A probe runs the command after its `--`, so that is the command the
   * ladder applies to, in place; and `tugtool` at the head is the prefix the
   * hook always approved, so the call is allowed and rewritten in one answer.
   */
  test("rewrites a probe at its inner command, and allows the tugtool prefix as it always did", () => {
    const decision = hook({
      tool_name: "Bash",
      tool_input: { command: "tugtool file probe --patch p.diff -- cargo nextest run -p app" },
      cwd: project,
      tool_use_id: "toolu_01probe",
    });
    const specific = decision.hookSpecificOutput;
    expect(specific.permissionDecision).toBe("allow");
    const command: string = specific.updatedInput.command;
    expect(command.startsWith("tugtool file probe --patch p.diff -- ")).toBe(true);
    expect(command).toContain(`${join(bundle, "Contents/MacOS/tugtool")} test run --suite rust --kind nextest `);
    expect(command.endsWith(" -- cargo nextest run -p app")).toBe(true);
  });

  /**
   * A line the hook cannot read — a here-document, a `$(…)`, a backtick —
   * is left alone, unless a runner is in it: then the run would sit dark
   * for its whole length, and the call is refused with the split that
   * fixes it. The edit program followed by the test run is the shape this
   * exists for, and `tugtool` at its head is an approved prefix that does
   * not outrank the refusal.
   */
  test("refuses a runner behind a here-document, naming the split", () => {
    const decision = hook({
      tool_name: "Bash",
      tool_input: { command: "tugtool file edit <<'EOF'\nfile src/a.rs\n  replace \"x\" with \"y\"\nEOF\ncargo nextest run -p app" },
      cwd: project,
      tool_use_id: "toolu_01dark",
    });
    const specific = decision.hookSpecificOutput;
    expect(specific.permissionDecision).toBe("deny");
    expect(specific.updatedInput).toBeUndefined();
    const reason: string = specific.permissionDecisionReason;
    expect(reason.startsWith("`cargo nextest run` would run dark here")).toBe(true);
    expect(reason).toContain("a here-document");
    expect(reason).toContain("own Bash call");
  });

  test("refuses a runner inside a command substitution, and leaves a heredoc with no runner alone", () => {
    const decision = hook({ tool_name: "Bash", tool_input: { command: "x=$(cargo nextest run 2>&1)" }, cwd: project });
    expect(decision.hookSpecificOutput.permissionDecision).toBe("deny");
    expect(decision.hookSpecificOutput.permissionDecisionReason).toContain("a command substitution");
    expect(
      hook({ tool_name: "Bash", tool_input: { command: "cat > /tmp/notes.md <<'EOF'\ncargo nextest run\nEOF" }, cwd: project, tool_use_id: "toolu_01quiet" }),
    ).toBeNull();
  });

  test("says so, visibly, when no tugtool can be found at all", () => {
    const elsewhere = join(lab, "elsewhere-plugin");
    if (!existsSync(elsewhere)) cpSync(pluginRoot, elsewhere, { recursive: true });
    const r = run(["sh", join(elsewhere, "hooks/pre-tool-use.sh")], {
      env: env({ CLAUDE_PLUGIN_ROOT: elsewhere }),
      stdin: JSON.stringify({ tool_name: "Bash", tool_input: { command: "ls" } }),
    });
    expect(r.code).toBe(0);
    const out = JSON.parse(r.out);
    expect(out.systemMessage).toContain("tugtool was not found");
    expect(out.hookSpecificOutput).toBeUndefined();
  });

  test("hooks.json routes every matcher at that one script, and nothing else ships in hooks/", () => {
    const manifest = JSON.parse(readFileSync(join(pluginRoot, "hooks/hooks.json"), "utf8"));
    const commands = manifest.hooks.PreToolUse.flatMap((m: { hooks: { command: string }[] }) =>
      m.hooks.map((h) => h.command),
    );
    expect(new Set(commands)).toEqual(new Set(["${CLAUDE_PLUGIN_ROOT}/hooks/pre-tool-use.sh"]));
    expect(readdirSync(join(pluginRoot, "hooks")).sort()).toEqual(["hooks.json", "pre-tool-use.sh"]);
  });
});

/**
 * A project may declare its own runners in `.tugtool/config.toml`, and the
 * hook reads them from the call's `cwd`. The declaring project is a second
 * scratch checkout, so the shared one keeps carrying no `.tugtool/`.
 */
describe("the hook, on a project that declares its runners", () => {
  let declaring = "";

  beforeAll(() => {
    declaring = join(lab, "declaring");
    mkdirSync(join(declaring, ".tugtool"), { recursive: true });
    writeFileSync(
      join(declaring, ".tugtool/config.toml"),
      [
        "[[tugtool.report.runner]]",
        'match = "make check"',
        'kind  = "cargo-test"',
        'suite = "checks"',
        "",
        "[[tugtool.report.runner]]",
        'match = "just app-test"',
        'unit  = "file"',
        "",
        "[[tugtool.report.runner]]",
        'match = "make lint"',
        'kind  = "lines"',
        `item  = "^(?P<status>PASS|FAIL): (?P<name>[^ ']+)"`,
        "",
      ].join("\n"),
    );
    const r = run(["git", "init", "-q", "-b", "main"], { cwd: declaring });
    if (r.code !== 0) throw new Error(`git init: ${r.err}`);
  });

  test("wraps a declared kind row under its declared suite", () => {
    const decision = hook({
      tool_name: "Bash",
      tool_input: { command: "make check" },
      cwd: declaring,
      tool_use_id: "toolu_01declared",
    });
    const command: string = decision.hookSpecificOutput.updatedInput.command;
    expect(decision.hookSpecificOutput.permissionDecision).toBe("allow");
    expect(command.startsWith(`${join(bundle, "Contents/MacOS/tugtool")} test run --suite checks --kind cargo-test `)).toBe(true);
    expect(command.endsWith(" -- make check")).toBe(true);
  });

  test("carries a declared lines row's regex single-quoted", () => {
    const decision = hook({
      tool_name: "Bash",
      tool_input: { command: "make lint" },
      cwd: declaring,
      tool_use_id: "toolu_01lines",
    });
    const command: string = decision.hookSpecificOutput.updatedInput.command;
    expect(command).toContain(
      ` test run --suite lint --kind lines --item '^(?P<status>PASS|FAIL): (?P<name>[^ '\\'']+)' --label 'make lint' `,
    );
    expect(command.endsWith(" -- make lint")).toBe(true);
  });

  test("leaves a declared unit row exactly as typed", () => {
    const decision = hook({
      tool_name: "Bash",
      tool_input: { command: "just app-test at0707.test.ts" },
      cwd: declaring,
      tool_use_id: "toolu_01unit",
    });
    expect(decision).toBeNull();
  });

  test("the same command on the project that declares nothing is not wrapped or changed", () => {
    const decision = hook({ tool_name: "Bash", tool_input: { command: "just app-test" }, cwd: project, tool_use_id: "toolu_01x" });
    expect(decision).toBeNull();
  });

  test("refuses a declared runner behind a here-document as the project's own", () => {
    const decision = hook({
      tool_name: "Bash",
      tool_input: { command: "cat <<EOF\nhi\nEOF\njust app-test at0707.test.ts" },
      cwd: declaring,
      tool_use_id: "toolu_01darkdeclared",
    });
    expect(decision.hookSpecificOutput.permissionDecision).toBe("deny");
    const reason: string = decision.hookSpecificOutput.permissionDecisionReason;
    expect(reason.startsWith("`just app-test` would run dark here")).toBe(true);
    expect(reason).toContain("a runner this project declares");
  });

  /**
   * A row the hook would accept and then not honour is refused at load, and
   * `tugtool report runners` is where the refusal is shown; the hook itself
   * falls back to the built-ins rather than fail the call it was asked about.
   */
  test("a runner row that cannot be honoured is refused by name", () => {
    const refusing = join(lab, "refusing");
    mkdirSync(join(refusing, ".tugtool"), { recursive: true });
    writeFileSync(
      join(refusing, ".tugtool/config.toml"),
      [
        "[[tugtool.report.runner]]",
        'match = "just check"',
        'kind  = "junit"',
        `item  = "^(?P<status>ok) (?P<name>\\\\S+)"`,
        "",
      ].join("\n"),
    );
    const init = run(["git", "init", "-q", "-b", "main"], { cwd: refusing });
    if (init.code !== 0) throw new Error(`git init: ${init.err}`);
    const r = run([join(bundle, "Contents/MacOS/tugtool"), "report", "runners"], {
      cwd: refusing,
      env: env({ PATH: `${join(bundle, "Contents/MacOS")}:${BARE_PATH}` }),
    });
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('runner "just check" is kind "junit" and declares item');
    expect(r.err).toContain('belong to kind "lines"');
    const decision = hook({ tool_name: "Bash", tool_input: { command: "just check" }, cwd: refusing, tool_use_id: "toolu_01refused" });
    expect(decision).toBeNull();
  });
});

describe("what a session must know rides the system prompt, from the bundle alone", () => {
  test("every prompt file ships at its engine's root", () => {
    expect(PLUGIN_PROMPT_FILES).toContain("file-editing.md");
    for (const file of PLUGIN_PROMPT_FILES) {
      expect(statSync(join(pluginRoot, file)).size).toBeGreaterThan(0);
    }
    for (const file of CODEX_PROMPT_FILES) {
      expect(statSync(join(codexRoot, file)).size).toBeGreaterThan(0);
    }
  });

  test("a spawn on the scratch project carries every prompt file, in the list's order", () => {
    const args = buildClaudeArgs({
      pluginDir: pluginRoot,
      model: "claude-opus-4-6",
      permissionMode: "acceptEdits",
      sessionId: null,
      pluginPrompts: readPluginPrompts(pluginRoot),
    });
    expect(args.filter((a) => a === "--append-system-prompt").length).toBe(1);
    const value = args[args.indexOf("--append-system-prompt") + 1];
    const at = [
      "# The work grammar",
      "# Editing project files",
      "# Writing prose the Session card renders",
      "# What a tool call reports",
      "# AskUserQuestion — shape and affordances",
    ].map((heading) => value.indexOf(heading));
    expect(at[0]).toBeGreaterThan(0);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(value).toContain("tugtool file edit <<'EDIT'");
    // Nothing the project lacks is named to it.
    expect(value).not.toContain("tuglaws/");
  });
});

describe("the arc verbs on a project that declares nothing", () => {
  test("create → config → documents → verify → discard, with no .tugtool/", () => {
    const created = tugtool(["--json", "arc", "create", "smoke"]);
    expect(created.code, created.err).toBe(0);
    const worktree = JSON.parse(created.out).data.worktree as string;
    expect(existsSync(worktree)).toBe(true);

    const config = tugtool(["--json", "arc", "config"]);
    expect(config.code, config.err).toBe(0);
    const data = JSON.parse(config.out).data;
    expect(data.build).toBeNull();
    expect(data.surfaces).toEqual([]);
    expect(data.post_create).toEqual([]);

    const documents = tugtool(["arc", "documents", "smoke", "--ensure"]);
    expect(documents.code, documents.err).toBe(0);
    expect(existsSync(join(project, ".tug/arcs/smoke"))).toBe(true);

    const verify = tugtool(["arc", "verify", "smoke"], { });
    expect(verify.code, verify.err).toBe(0);

    const discard = tugtool(["arc", "discard", "smoke"]);
    expect(discard.code, discard.err).toBe(0);
    expect(existsSync(worktree)).toBe(false);
  });

  test("the ledgers landed under the scratch data dir, not the author's", () => {
    expect(readdirSync(dataDir).length).toBeGreaterThan(0);
  });

  test("brief dir answers with the project's own briefs/ and no setting", () => {
    const dir = tugtool(["brief", "dir"]);
    expect(dir.code, dir.err).toBe(0);
    // The verb resolves the project from its own cwd, which macOS reports
    // through /private/var; the scratch project's path is the /var symlink.
    expect(dir.out.trim()).toBe(join(realpathSync(project), "briefs"));

    const json = tugtool(["--json", "brief", "dir"]);
    expect(json.code, json.err).toBe(0);
    expect(JSON.parse(json.out).data.source).toBe("default");
  });

  test("the brief skill's commit lands from the bundle alone, with no session", () => {
    // The skill's last act: `tugtool commit --paths <brief>`. A user's
    // project has no CLAUDE.md granting anything and no TUG_SESSION_ID in
    // the environment; the hook approves the command by its prefix and the
    // verb commits an explicit path without a ledger to consult. The user's
    // own inflight edit beside it must stay out of the commit.
    const decision = hook({ tool_name: "Bash", tool_input: { command: "tugtool commit --paths briefs/smoke-brief.md --message x" } });
    expect(decision?.hookSpecificOutput?.permissionDecision).toBe("allow");

    mkdirSync(join(project, "briefs"), { recursive: true });
    writeFileSync(join(project, "briefs/smoke-brief.md"), "# Smoke\n");
    writeFileSync(join(project, "src/app.txt"), "hello, inflight\n");

    const commit = tugtool(["commit", "--paths", "briefs/smoke-brief.md", "--message", "briefs(smoke): Add brief for smoke"]);
    expect(commit.code, commit.err).toBe(0);

    const subject = run(["git", "log", "-1", "--format=%s"]);
    expect(subject.out.trim()).toBe("briefs(smoke): Add brief for smoke");
    const landed = run(["git", "show", "--name-only", "--format=", "HEAD"]);
    expect(landed.out.trim()).toBe("briefs/smoke-brief.md");
    const dirty = run(["git", "status", "--porcelain"]);
    expect(dirty.out.trim()).toBe("M src/app.txt");
  });
});

/** tugtool's `--json` envelope's `data`, asserting the call succeeded. */
function data(args: string[], extra: Record<string, string> = {}, stdin?: string) {
  const r = stdin === undefined
    ? tugtool(["--json", ...args], extra)
    : run([join(bundle, "Contents/MacOS/tugtool"), "--json", ...args], {
        env: env({ PATH: `${join(bundle, "Contents/MacOS")}:${BARE_PATH}`, ...extra }),
        stdin,
      });
  expect(r.code, `tugtool ${args.join(" ")}: ${r.err}`).toBe(0);
  return JSON.parse(r.out).data;
}

describe("the cycle verbs the brief skill and the door call, from the bundle alone", () => {
  // A session the cycle records as its writer, as a live card supplies one.
  const writer = { TUG_SESSION_ID: "sess-standalone" };
  const SKETCH = "# Sketch\n\nMake dockets carry many briefs.\n\nA docket is a list of briefs.\n\n- Each brief is an entry\n\nSource: session sess-standalone, turns 1–2\n";

  test("the brief skill: a free sketch, its cycle, and entries with stated waits", () => {
    // The sketch goes to the store on stdin, and nothing lands in the project.
    const sketch = data(["sketch", "record"], writer, SKETCH);
    expect(sketch.minted).toBe(true);
    const grown = data(["sketch", "record", "--id", sketch.id], writer, SKETCH.replace("1–2", "1–4"));
    expect(grown.id).toBe(sketch.id);
    expect(grown.version).toBe(2);
    expect(run(["git", "status", "--porcelain", ".tug"]).out.trim()).toBe("");

    // The sketch is on no cycle yet, so the skill creates one.
    expect(data(["cycle", "find", "--sketch", sketch.id], writer)).toBeNull();
    const cycle = data(["cycle", "create", "--name", "Dockets of many briefs"], writer);
    expect(data(["cycle", "add-sketch", cycle.id, sketch.id], writer).letter).toBe("A");
    expect(data(["cycle", "add-entry", cycle.id, "--brief", "briefs/smoke-brief.md", "--from", "A"], writer).n).toBe(1);

    // A second brief, written in another session, finds the cycle through
    // the sketch it comes from and states its wait.
    const elsewhere = { TUG_SESSION_ID: "sess-elsewhere" };
    expect(data(["cycle", "find", "--sketch", sketch.id], elsewhere)).toEqual({ id: cycle.id, letter: "A" });
    expect(data(["cycle", "add-sketch", cycle.id, sketch.id], elsewhere).letter).toBe("A");
    const second = data(
      ["cycle", "add-entry", cycle.id, "--brief", "briefs/second-brief.md", "--from", "A", "--wait", "1", "--note", "after the spike"],
      elsewhere,
    );
    expect(second.n).toBe(2);
    expect(tugtool(["cycle", "list", "--mine"], writer).code, "no cycle is found by the session").not.toBe(0);

    // A rename by hand keeps the id.
    expect(data(["cycle", "rename", cycle.id, "--name", "Dockets"], writer)).toEqual({ id: cycle.id, name: "Dockets" });

    // So does setting its emblem and tint, which `cycle show` then reports.
    expect(data(["cycle", "emblem", cycle.id, "crane", "--tint", "5"], writer)).toEqual({ id: cycle.id, emblem: "crane", tint: 5 });
    const looked = data(["cycle", "show", cycle.id], writer);
    expect([looked.emblem, looked.tint]).toEqual(["crane", 5]);
    expect(tugtool(["cycle", "emblem", cycle.id, "nonesuch"], writer).code, "an id not among the hundred is refused").not.toBe(0);
  });

  test("the brief skill: a gate that is a question holds its brief until it is answered", () => {
    const { id } = data(["cycle", "find", "--brief", "briefs/smoke-brief.md"], writer);
    const third = data(["cycle", "add-entry", id, "--brief", "briefs/third-brief.md", "--from", "A"], writer).n;
    const spike = data(
      ["spike", "record", "Is the list fast enough?", "--cycle", id, "--from", "A", "--code", "list-bench", "--option", "Yes"],
      writer,
    );
    type Shown = { entries: { n: number; state: string }[] };
    const states = () => new Map((data(["cycle", "show", id], writer) as Shown).entries.map((e) => [e.n, e.state]));
    const asked = Math.max(...states().keys());
    data(["cycle", "wait", id, String(third), String(asked)], writer);
    expect(states().get(third)).toBe("waiting");
    data(["spike", "choose", spike.id, "1"], writer);
    expect(states().get(asked)).toBe("done");
    expect(states().get(third)).toBe("ready");
  });

  test("the door: a handed-in brief's entry found and attached, and a cycle of one", () => {
    const found = data(["cycle", "find", "--brief", "briefs/smoke-brief.md"], writer);
    const cycle = { id: found.id as string };
    expect(found.n).toBe(1);
    expect(data(["cycle", "find", "--brief", join(realpathSync(project), "briefs/smoke-brief.md")], writer)).toEqual(found);
    expect(data(["cycle", "find", "--brief", "briefs/none-brief.md"], writer)).toBeNull();

    // `arc run` writes the arc's opening to the arc log before the door
    // attaches; the server is not here, so the line is written as it would.
    const projects = join(dataDir, "Tug/projects");
    const state = readdirSync(projects)
      .map((p) => join(projects, p))
      .find((p) => existsSync(join(p, "cycles", cycle.id)));
    expect(state, "the cycle's project state dir").toBeDefined();
    appendFileSync(join(state!, "arc-log.md"), "2026-11-25T00:00:00.000Z  dockets  arc-start  .tug/arcs/dockets/brief.md\n");
    appendFileSync(join(state!, "arc-log.md"), "2026-11-25T00:00:01.000Z  plex  arc-start  .tug/arcs/plex/brief.md\n");

    expect(data(["cycle", "attach", found.id, String(found.n), "dockets"], writer).arc.name).toBe("dockets");

    // A bare idea: the arc's own sketch, recorded through the arc, is sketch A
    // of a cycle of one, and entry 1 is the arc's own brief.
    mkdirSync(join(project, ".tug/arcs/plex"), { recursive: true });
    writeFileSync(join(project, ".tug/arcs/plex/sketch.md"), "# Sketch\n\nSet the words in IBM Plex.\n\nSource: session sess-standalone, turns 3–4\n");
    const arcSketch = data(["sketch", "record", "plex"], writer);
    const one = data(["cycle", "create", "--name", "IBM Plex typeface"], writer);
    expect(data(["cycle", "add-sketch", one.id, arcSketch.id], writer).letter).toBe("A");
    expect(data(["cycle", "add-entry", one.id, "--brief", ".tug/arcs/plex/brief.md", "--from", "A"], writer).n).toBe(1);
    expect(data(["cycle", "attach", one.id, "1", "plex"], writer).arc.name).toBe("plex");

    // Both arcs read as running on their cycles, from anywhere.
    const shown = data(["cycle", "show", cycle.id], writer);
    expect(shown.entries[0].arc.name).toBe("dockets");
    expect(shown.entries[0].state).toBe("running");
    expect(shown.sketches.length, "the door adds no second sketch to a found entry").toBe(1);
    expect(data(["cycle", "show", one.id], writer).entries[0].state).toBe("running");
  });
});

describe("brief, cycle, explain and viz are the skills a model may reach for", () => {
  test("only skills/brief, skills/cycle, skills/explain and skills/viz carry no disable-model-invocation", () => {
    const skills = join(pluginRoot, "skills");
    const invocable: string[] = [];
    for (const skill of readdirSync(skills).filter((s) => statSync(join(skills, s)).isDirectory())) {
      const skillMd = join(skills, skill, "SKILL.md");
      if (!existsSync(skillMd)) continue;
      const front = readFileSync(skillMd, "utf8").split("---")[1] ?? "";
      if (!/^disable-model-invocation:\s*true$/m.test(front)) invocable.push(skill);
    }
    // The exceptions are few and deliberate: a model reaching for a door would
    // start work nobody asked for, while a brief is a document written where
    // the user said to write one, as are the briefs of a cycle, written only
    // after the user agrees to their list; a chart is a figure in the
    // transcript that starts nothing and writes no file, as is an explanation,
    // which writes a file only when the request asks to keep it.
    expect(invocable.sort()).toEqual(["brief", "cycle", "explain", "viz"]);
  });
});

/**
 * Codex's folder ships beside Claude Code's plugin. Codex fills in no path of
 * its own, so its skills name the folder by a variable the session sets, and
 * every path they give has to be there once the variable is read.
 */
describe("Codex's skill folder, from the bundle alone", () => {
  const codexFile = (path: string) => readFileSync(join(codexRoot, path), "utf8");

  test("holds the same skills as Claude Code's plugin, each with its policy and its entry", () => {
    const skills = readdirSync(join(pluginRoot, "skills")).sort();
    expect(readdirSync(join(codexRoot, "skills")).sort()).toEqual(skills);
    const entries = JSON.parse(codexFile("skills.json")) as { name: string; startedBy: string }[];
    expect(entries.map((entry) => entry.name).sort()).toEqual(skills);
    for (const { name, startedBy } of entries) {
      expect(codexFile(`skills/${name}/agents/openai.yaml`)).toContain(`allow_implicit_invocation: ${startedBy !== "user"}\n`);
    }
    const invocable = entries.filter((entry) => entry.startedBy !== "user").map((entry) => entry.name);
    expect(invocable.sort()).toEqual(["brief", "cycle", "explain", "viz"]);
  });

  test("every path its text gives is in the bundle, and none is written for Claude Code", () => {
    const texts = readdirSync(codexRoot, { recursive: true, encoding: "utf8" }).filter((path) => path.endsWith(".md"));
    const named = new Set<string>();
    for (const path of texts) {
      const text = codexFile(path);
      expect(text).not.toContain("CLAUDE_PLUGIN_ROOT");
      expect(text).not.toContain("{{");
      for (const [, rest] of text.matchAll(/\$TUG_CODEX_PLUGIN_DIR(\/[^`\s]+)/g)) named.add(rest);
    }
    expect([...named]).toContain("/doctrine/arc-work-doctrine.md");
    expect([...named]).toContain("/../../MacOS/tugtool");
    expect([...named].filter((path) => !existsSync(join(codexRoot, path)))).toEqual([]);
  });
});

/**
 * The arc doctrine, the devise skeleton and the plan review rubric ship in the
 * bundle, and the arc skills read them there. The prompt test above asserts the
 * system prompt names no `tuglaws/`, but the skills are not in the system
 * prompt — so this reads them, and the documents they read, from the bundle's
 * own copy and asserts the same absence.
 */
describe("the arc skills and their doctrine need no tuglaws/", () => {
  const ARC_SKILLS = ["arc", "arc-devise", "arc-review", "arc-implement", "arc-audit"];
  const DOCTRINE = [
    "doctrine/arc-work-doctrine.md",
    "skills/arc-devise/devise-skeleton.md",
    "skills/arc-review/plan-review-rubric.md",
  ];

  test("every doctrine document ships in the bundle", () => {
    for (const rel of DOCTRINE) {
      expect(statSync(join(pluginRoot, rel)).size).toBeGreaterThan(0);
    }
  });

  test("no arc skill and no doctrine document names tuglaws/", () => {
    const files = [...ARC_SKILLS.map((s) => `skills/${s}/SKILL.md`), ...DOCTRINE];
    const naming = files.filter((rel) => readFileSync(join(pluginRoot, rel), "utf8").includes("tuglaws/"));
    expect(naming).toEqual([]);
  });

  test("every arc skill reads the doctrine through the plugin root", () => {
    for (const skill of ARC_SKILLS) {
      const text = readFileSync(join(pluginRoot, "skills", skill, "SKILL.md"), "utf8");
      expect(text).toContain("${CLAUDE_PLUGIN_ROOT}/doctrine/arc-work-doctrine.md");
    }
  });
});

/**
 * Every `tugtool <ns> [verb]` a skill names, from both places a skill names one.
 *
 * The scanner used to be one pattern requiring a literal backtick immediately
 * before `tugtool`, which meant it never reached a fenced code block — and a
 * fenced block is where a skill writes the usage lines a reader will type. It
 * was blind to every skill's fenced usage. The skill that exposed it carried
 * a dozen fenced `tugtool <ns> <verb>` lines and a single inline mention that
 * named no verb, so the guard resolved none of its verbs.
 *
 * So two passes over the same text. The inline pass keeps the backtick, which
 * is what makes it safe in prose: an unbackticked "tugtool executes it" would
 * otherwise be read as a namespace. The fenced pass drops it and anchors at a
 * line's start inside a fence instead, because a usage line in a code block is
 * never backticked and always begins with the command.
 */
function usages(text: string): RegExpMatchArray[] {
  const found = [...text.matchAll(/`tugtool ([a-z-]+)(?: ([a-z-]+))?/g)];
  for (const fence of text.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)) {
    found.push(...fence[1].matchAll(/^[ \t]*tugtool ([a-z-]+)(?: ([a-z-]+))?/gm));
  }
  return found;
}

describe("every verb a skill names is one the shipped binary has", () => {
  // A namespace absent from this list has its verbs skipped rather than
  // checked, which is the quieter half of the blindness the scanner had: the
  // mention matches, `help.has(ns)` is false, and nothing is resolved. So the
  // list carries every namespace a skill names a verb under.
  const namespaces = ["arc", "plan", "brief", "draft", "file", "host", "hook", "changes", "session", "apptest", "cycle", "sketch"] as const;

  test("tugtool <namespace> <verb> mentions resolve against --help", () => {
    const help = new Map<string, string>();
    for (const ns of namespaces) {
      help.set(ns, tugtool([ns, "--help"]).out);
    }
    const top = tugtool(["--help"]).out;
    const missing: string[] = [];
    const skills = join(pluginRoot, "skills");
    for (const skill of readdirSync(skills).filter((s) => statSync(join(skills, s)).isDirectory())) {
      // A directory under skills/ that carries no SKILL.md is a resource the
      // skills ship beside them, not a skill.
      const skillMd = join(skills, skill, "SKILL.md");
      if (!existsSync(skillMd)) continue;
      const text = readFileSync(skillMd, "utf8");
      for (const m of usages(text)) {
        const [, ns, verb] = m;
        if (!top.includes(`  ${ns}`)) {
          missing.push(`${skill}: tugtool ${ns}`);
          continue;
        }
        if (verb && help.has(ns) && !help.get(ns)!.includes(`  ${verb}`)) {
          missing.push(`${skill}: tugtool ${ns} ${verb}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  /**
   * And the guard has eyes: a scan that matched nothing would pass the test
   * above for the same reason a scan that matched everything would, which is
   * how the fenced blindness survived so long unnoticed.
   *
   * So the claim is the scan's own reach rather than any one namespace's
   * completeness: at least one `tugtool <ns> <verb>` in the shipped skills is
   * reachable ONLY through the fenced pass. The inline pass is re-derived here
   * rather than factored out of {@link usages}, because a shared helper would
   * go blind with it and this test would go quiet at the same moment.
   */
  test("the scan reaches a fenced block, not only inline prose", () => {
    const skills = join(pluginRoot, "skills");
    const fencedOnly: string[] = [];
    for (const skill of readdirSync(skills).filter((s) => statSync(join(skills, s)).isDirectory())) {
      const skillMd = join(skills, skill, "SKILL.md");
      if (!existsSync(skillMd)) continue;
      const text = readFileSync(skillMd, "utf8");
      const inline = new Set(
        [...text.matchAll(/`tugtool ([a-z-]+)(?: ([a-z-]+))?/g)]
          .filter((m) => m[2])
          .map((m) => `${m[1]} ${m[2]}`),
      );
      for (const m of usages(text)) {
        if (m[2] && !inline.has(`${m[1]} ${m[2]}`)) fencedOnly.push(`${skill}: ${m[1]} ${m[2]}`);
      }
    }
    expect(fencedOnly.length, "the fenced pass reaches a verb the inline pass cannot").toBeGreaterThan(0);
  });

  /**
   * The seat fallback lives in the two stages that work in a worktree, and
   * nowhere else. The dispatch makes the seat before it names it; the stage
   * skills keep the idempotent `arc create` as the repair they say out loud,
   * because the plugin ships beside the tugcast that composes the line and a
   * stage that can fix a missing seat in one verb is cheaper than an arc that
   * stops for it. A door names no such verb: it writes documents and hands
   * the arc to the wheel, and a door that created a worktree would be the
   * shape this test exists to keep out.
   */
  test("the stage skills carry the seat fallback and the door does not", () => {
    const skills = join(pluginRoot, "skills");
    const names = (skill: string): boolean =>
      readFileSync(join(skills, skill, "SKILL.md"), "utf8").includes("tugtool arc create");
    expect(names("arc-implement"), "arc-implement keeps the fallback").toBe(true);
    expect(names("arc-audit"), "arc-audit keeps the fallback").toBe(true);
    expect(names("arc"), "the door makes no seat").toBe(false);
  });
});
