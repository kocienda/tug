/**
 * tugplug-lint over a small plugin of its own: each kind of violation is
 * refused, in the source and in what is rendered from it, and the English words
 * that are also tool names are left alone.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Exception, lintPlugin, namesTool, toolNames } from "../tugplug-lint";

const scratch = mkdtempSync(join(tmpdir(), "tugplug-lint-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let count = 0;
/** Lint a plugin holding clean engines and `files`, and return the failures. */
function lint(files: Record<string, string>, exceptions: Exception[] = []): string[] {
  const dir = join(scratch, String(count++), "tugplug");
  const all = {
    "engines/claude/engine.json": JSON.stringify({
      values: { "plugin-dir": "${CLAUDE_PLUGIN_ROOT}" },
      abilities: { read: ["Read"], "run-commands": ["Bash"] },
    }),
    "engines/codex/engine.json": JSON.stringify({
      values: { "plugin-dir": "$TUG_CODEX_PLUGIN_DIR" },
      abilities: { read: ["cat"], "run-commands": ["exec_command"] },
    }),
    "engines/claude/hooks/hooks.json": '{"command": "${CLAUDE_PLUGIN_ROOT}/hooks/h.sh", "matcher": "Bash"}',
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return lintPlugin(dir, exceptions);
}
/** Each failure's place and rule, without its explanation. */
const at = (failures: string[]) => failures.map((f) => /^(.*?\]) /.exec(f)?.[1] ?? f);

describe("tugplug-lint", () => {
  test("this checkout's plugin passes", () => {
    expect(lintPlugin()).toEqual([]);
  });

  test("Claude's own directory and the repo guidance may name Claude's things", () => {
    const guidance = "Claude Code's Bash tool, at ${CLAUDE_PLUGIN_ROOT}, and `just ci`.\n";
    expect(lint({ "AGENTS.md": guidance, "CLAUDE.md": guidance })).toEqual([]);
    expect(lint({ "doctrine/AGENTS.md": guidance })).not.toEqual([]);
  });

  test("a CLAUDE_ variable, a tool name and the engine's name are each refused", () => {
    const failures = lint({ "a.md": "Fine.\nIt is at ${CLAUDE_PLUGIN_ROOT}/x.\nRun it with Bash.\nOnly claude does this.\n" });
    expect(at(failures)).toEqual(["a.md:2: [engine-variable]", "a.md:3: [engine-tool]", "a.md:4: [engine-name]"]);
  });

  test("a file Finder left among the engines is not an engine", () => {
    expect(lint({ "engines/.DS_Store": "" })).toEqual([]);
  });

  test("a user's CLAUDE.md is a file, not the engine", () => {
    expect(lint({ "a.md": "The project's `CLAUDE.md` says so.\n" })).toEqual([]);
  });

  test("an exception excuses its own text and nothing beside it", () => {
    const exceptions = [{ file: "a.md", text: "Claude Code's limit", why: "whose limit it is" }];
    expect(lint({ "a.md": "This is Claude Code's limit.\n" }, exceptions)).toEqual([]);
    expect(at(lint({ "a.md": "This is Claude Code's limit, and Claude's.\n" }, exceptions))).toEqual(["a.md:1: [engine-name]"]);
  });

  test("an exception whose text is gone is itself a failure", () => {
    expect(at(lint({ "a.md": "Nothing.\n" }, [{ file: "a.md", text: "Claude", why: "was needed" }]))).toEqual([
      "a.md: [stale-exception]",
    ]);
  });

  test("a standalone violation is reported once, at its source line", () => {
    expect(at(lint({ "a.md": "See tuglaws/x.md.\n" }))).toEqual(["a.md:1: [tuglaws]"]);
  });

  test("a standalone violation only the rendering has is refused", () => {
    const engine = JSON.stringify({ values: { "plugin-dir": "tuglaws" }, abilities: {} });
    expect(at(lint({ "engines/claude/engine.json": engine, "a.md": "See {{plugin-dir}}/x.md.\n" }))).toEqual([
      "produced tugplug/a.md:1: [tuglaws]",
    ]);
    expect(at(lint({ "engines/codex/engine.json": engine, "doctrine/a.md": "See {{plugin-dir}}/x.md.\n" }))).toEqual([
      "produced tugplug-codex/doctrine/a.md:1: [tuglaws]",
    ]);
  });

  test("a plugin that does not render fails rather than passing half checked", () => {
    expect(lint({ "a.md": "Use {{tool:fly}}.\n" }).join()).toContain("does not render");
  });

  test("the tool names come from the engine's table and the captured claude", () => {
    const names = toolNames();
    for (const name of ["Bash", "Grep", "MultiEdit", "TaskStop", "Workflow", "apply_patch"]) expect(names).toContain(name);
    expect(names).not.toContain("grep");
    expect(names.filter((n) => n.startsWith("mcp__"))).toEqual([]);
  });
});

describe("a tool name that is also an English word", () => {
  const named = [
    ["Open it with `Read` first.", "Read"],
    ["Call `Write(path)`.", "Write"],
    ["Use the Edit tool.", "Edit"],
    ["Glob/Read to map it.", "Read"],
    ["{{tool:search}}/Read to map it.", "Read"],
    ["Use Read to open it.", "Read"],
    ["A shell write is not an Edit.", "Edit"],
    ["Edit's input names the file.", "Edit"],
    ["Start a Task for it.", "Task"],
  ] as const;
  for (const [line, tool] of named) test(`names the tool: ${line}`, () => expect(namesTool(line, tool)).toBe(true));

  const english = [
    ["Read the brief.", "Read"],
    ["First. Write it down.", "Write"],
    ["**Edit only the plan.**", "Edit"],
    ["| Kind | Write | Read |", "Write"],
    ["description: Write the brief", "Write"],
    ["leaves `/brief Write the brief` there", "Write"],
    ["- Read the step's Tasks / References.", "Task"],
  ] as const;
  for (const [line, tool] of english) test(`is only English: ${line}`, () => expect(namesTool(line, tool)).toBe(false));
});
