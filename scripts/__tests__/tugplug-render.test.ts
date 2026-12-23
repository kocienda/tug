/**
 * tugplug-render over fixtures: a definition becomes Claude Code's `SKILL.md`
 * and Codex's, and everything outside the format is refused with its file and
 * line.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  comparePlugins,
  type Engine,
  type PluginFile,
  type Problem,
  readEngine,
  RenderError,
  renderCodexSkill,
  renderPlugin,
  renderSkill,
  renderText,
  writePlugin,
} from "../tugplug-render";

const ENGINE: Engine = {
  values: { "plugin-dir": "${ROOT}" },
  abilities: { read: ["Read"], write: ["Write"], search: ["Glob", "Grep"], "search-text": ["Grep"], "ask-user": ["Ask"] },
};
/** One tool does the work of two, which Claude Code's never does. */
const CODEX: Engine = {
  values: { "plugin-dir": "$DIR" },
  abilities: { read: ["cat"], write: ["patch_it"], edit: ["patch_it"], search: ["find", "grep"], "ask-user": ["ask_it"] },
};
const FILE = "tugplug/skills/sample/SKILL.md";

/** Lines 1 to 4 are fixed, so an extra setting is on line 5. */
const define = (...extra: string[]) =>
  ["---", "name: sample", 'description: Say "hi": then stop', "started-by: user", ...extra, "---", "", "Body.", ""].join("\n");

function skill(text: string, engine = ENGINE) {
  const problems: Problem[] = [];
  const out = renderSkill(FILE, text, engine, problems);
  return { out, faults: problems.map((p) => `${p.file}:${p.line}: ${p.message}`) };
}

function prose(text: string, engine = ENGINE) {
  const problems: Problem[] = [];
  const out = renderText("doc.md", text, engine, problems);
  return { out, faults: problems.map((p) => `${p.line}: ${p.message}`) };
}

const labs: string[] = [];
function lab(): string {
  const dir = mkdtempSync(join(tmpdir(), "tugplug-render-"));
  labs.push(dir);
  return dir;
}
afterAll(() => {
  for (const dir of labs) rmSync(dir, { recursive: true, force: true });
});

function put(root: string, path: string, text: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

/** A source with one skill, one document, a script, and what does not ship. */
function source(): string {
  const root = join(lab(), "source", "tugplug");
  put(root, "engines/claude/engine.json", JSON.stringify(ENGINE));
  put(root, "engines/claude/.claude-plugin/plugin.json", "{}");
  put(root, "engines/codex/engine.json", JSON.stringify(CODEX));
  put(root, "engines/codex/.codex-plugin/plugin.json", "{}");
  put(root, "skills/sample/SKILL.md", define("may: read"));
  put(root, "doctrine/rules.md", "Look with {{tool:search}}/{{tool:read}}.\n");
  put(root, "guide.md", "Use `{{tool:read}}`.\n");
  put(root, "CLAUDE.md", "Write `{{anything}}`.\n");
  put(root, "engines/claude/hooks/run.sh", "echo '{{not-prose}}'\n");
  chmodSync(join(root, "engines/claude/hooks/run.sh"), 0o755);
  put(root, "__tests__/a.test.ts", "");
  return root;
}

describe("a skill's settings", () => {
  test("come out in Claude's order, abilities in the order given", () => {
    const { out, faults } = skill(define("must-not: ask-user, write", "may: search, read", "stage: true", 'argument-hint: "[x]"'));
    expect(faults).toEqual([]);
    expect(out).toBe(
      [
        "---",
        "name: sample",
        'description: Say "hi": then stop',
        'argument-hint: "[x]"',
        "disable-model-invocation: true",
        "allowed-tools: Glob, Grep, Read",
        "disallowed-tools: Ask, Write",
        "---",
        "",
        "Body.",
        "",
      ].join("\n"),
    );
  });

  test("a skill the model may start, with no abilities named, says neither", () => {
    const { out, faults } = skill(define().replace("started-by: user", "started-by: user-or-model"));
    expect(faults).toEqual([]);
    expect(out).toBe('---\nname: sample\ndescription: Say "hi": then stop\n---\n\nBody.\n');
  });

  const refused: [string, string, string][] = [
    ["an unknown setting", define("allowed-tools: Read"), ":5: unknown setting `allowed-tools`"],
    ["a line that is no setting", define("may:"), ":5: not a setting"],
    ["a setting given twice", define("name: sample"), ":5: `name` is set twice"],
    ["an unknown ability", define("may: read, fly"), ":5: unknown ability `fly`"],
    ["an ability the engine has no tool for", define("must-not: use-web"), ":5: the engine has no tool for `use-web`"],
    ["an ability allowed and refused", define("may: read", "must-not: read"), ":6: `read` is both allowed and refused"],
    ["a tool allowed and refused by two names", define("may: search", "must-not: search-text"), ":6: `search-text` is both"],
    ["a stage that is neither true nor false", define("stage: yes"), ":5: `stage` is `true` or `false`"],
    ["an unknown starter", define().replace(": user", ": anyone"), ":4: `started-by` is"],
    ["a name that is not the directory's", define().replace(": sample", ": other"), ":2: `name` is `other`"],
    ["a missing setting", define().replace("started-by: user\n", ""), ":1: missing setting `started-by`"],
    ["no settings at all", "Body.\n", ":1: a skill opens with its settings"],
    ["a placeholder fault in the text", define().replace("Body.", "{{nope}}"), ":7: unknown placeholder `{{nope}}`"],
  ];
  for (const [what, text, fault] of refused) {
    test(`refuses ${what}`, () => {
      expect(skill(text).faults.some((f) => f.startsWith(`${FILE}${fault}`))).toBe(true);
    });
  }
});

describe("a skill on Codex", () => {
  const codex = (text: string) => {
    const problems: Problem[] = [];
    return { ...renderCodexSkill(FILE, text, CODEX, problems), faults: problems.map((p) => p.message) };
  };

  test("is its name and description in strict YAML, and who may start it in a file of its own", () => {
    const { skill, policy, faults } = codex(define("may: read"));
    expect(faults).toEqual([]);
    expect(skill).toBe('---\nname: "sample"\ndescription: "Say \\"hi\\": then stop"\n---\n\nBody.\n');
    expect(policy).toBe("policy:\n  allow_implicit_invocation: false\n");
    expect(codex(define().replace(": user", ": user-or-model")).policy).toContain("allow_implicit_invocation: true");
  });

  test("hands what Codex has no setting for to Tug, in Tug's words", () => {
    const { entry } = codex(define("may: search, edit", "must-not: ask-user, write", "stage: true", 'argument-hint: "[x]"'));
    expect(entry).toEqual({
      name: "sample",
      description: 'Say "hi": then stop',
      argumentHint: "[x]",
      startedBy: "user",
      stage: true,
      may: ["search", "edit"],
      mustNot: ["ask-user", "write"],
    });
    expect(codex(define()).entry).toMatchObject({ argumentHint: null, stage: false, may: [], mustNot: [] });
  });

  test("may allow one ability and refuse another that share a tool, and never the same one", () => {
    expect(codex(define("may: edit", "must-not: write")).faults).toEqual([]);
    expect(codex(define("may: edit", "must-not: edit")).faults).toEqual(["`edit` is both allowed and refused"]);
  });
});

describe("placeholders", () => {
  test("take the engine's words, a pair of tools joined by a slash", () => {
    const { out, faults } = prose("{{plugin-dir}}/a with `{{tool:read}}`\n{{tool:search}}/{{tool:read}} {a} ]}}");
    expect(faults).toEqual([]);
    expect(out).toBe("${ROOT}/a with `Read`\nGlob/Grep/Read {a} ]}}");
  });

  test("a list of tools names one that serves twice once", () => {
    expect(prose("{{tool:write}}/{{tool:edit}}/{{tool:read}} or `{{tool:edit}}`", CODEX).out).toBe("patch_it/cat or `patch_it`");
    expect(prose("**`{{tool:edit}}`, `{{tool:write}}`, `{{tool:read}}`**", CODEX).out).toBe("**`patch_it`, `cat`**");
  });

  test("a fault inside a list of tools is still named", () => {
    expect(prose("{{tool:read}}/{{tool:fly}}/{{tool:use-web}}").faults).toEqual([
      "1: unknown ability in `{{tool:fly}}`",
      "1: the engine has no tool for `{{tool:use-web}}`",
    ]);
  });

  test("each fault is named on its own line", () => {
    const { faults } = prose("ok\n{{nope}} {{tool:fly}}\n{{tool:use-web}}\n{{open", ENGINE);
    expect(faults).toEqual([
      "2: unknown placeholder `{{nope}}`",
      "2: unknown ability in `{{tool:fly}}`",
      "3: the engine has no tool for `{{tool:use-web}}`",
      "4: `{{` opens a placeholder that is not closed on its line",
    ]);
  });

  test("a value the engine lacks is refused", () => {
    expect(prose("{{plugin-dir}}", { ...ENGINE, values: {} }).faults).toEqual([
      "1: the engine has no value for `{{plugin-dir}}`",
    ]);
  });
});

test("an engine's table names only Tug's abilities and placeholders", () => {
  const dir = lab();
  put(dir, "engine.json", '{\n "values": {"home": "x"},\n "abilities": {\n  "fly": ["Fly"]\n }\n}');
  expect(() => readEngine(dir)).toThrow(/engine\.json:4: unknown ability `fly`\n.*engine\.json:2: unknown placeholder `home`/);
});

test("an ability with no tool behind it is refused, not rendered as nothing", () => {
  const dir = lab();
  put(dir, "engine.json", '{\n "values": {},\n "abilities": {\n  "read": []\n }\n}');
  expect(() => readEngine(dir)).toThrow(/engine\.json:4: `read` names no tool/);
});

describe("the whole plugin", () => {
  test("renders prose and skills, adds the engine's own files, and leaves out what does not ship", () => {
    const files = renderPlugin(source());
    expect([...files.keys()].sort()).toEqual([
      ".claude-plugin/plugin.json",
      "CLAUDE.md",
      "doctrine/rules.md",
      "guide.md",
      "hooks/run.sh",
      "skills/sample/SKILL.md",
    ]);
    expect(files.get("guide.md")?.bytes.toString()).toBe("Use `Read`.\n");
    expect(files.get("CLAUDE.md")?.bytes.toString()).toBe("Write `{{anything}}`.\n");
    expect(files.get("hooks/run.sh")?.bytes.toString()).toBe("echo '{{not-prose}}'\n");
  });

  test("Codex's holds the skills, the documents and prompt files in its own words, and what Tug applies", () => {
    const files = renderPlugin(source(), "codex");
    expect([...files.keys()].sort()).toEqual([
      ".codex-plugin/plugin.json",
      "doctrine/rules.md",
      "guide.md",
      "skills.json",
      "skills/sample/SKILL.md",
      "skills/sample/agents/openai.yaml",
    ]);
    expect(files.get("doctrine/rules.md")?.bytes.toString()).toBe("Look with find/grep/cat.\n");
    expect(files.get("guide.md")?.bytes.toString()).toBe("Use `cat`.\n");
    expect(JSON.parse(files.get("skills.json")!.bytes.toString())).toMatchObject([{ name: "sample", may: ["read"] }]);
  });

  test("the directory's name says which engine's is written, and one never replaces the other's", () => {
    const root = source();
    const at = lab();
    writePlugin(join(at, "tugplug"), root);
    writePlugin(join(at, "tugplug-codex"), root);
    expect(existsSync(join(at, "tugplug/hooks/run.sh"))).toBe(true);
    expect(existsSync(join(at, "tugplug-codex/skills.json"))).toBe(true);
    const wrong = join(lab(), "tugplug-codex");
    put(wrong, ".claude-plugin/plugin.json", "{}");
    expect(() => writePlugin(wrong, root)).toThrow(/not a produced plugin/);
  });

  test("an engine's file may not stand in for one of the source's", () => {
    const root = source();
    put(root, "engines/claude/guide.md", "mine\n");
    expect(() => renderPlugin(root)).toThrow("tugplug/engines/claude/guide.md:1: `guide.md` is also in tugplug/");
  });

  test("is written whole: modes kept, a stale file gone", () => {
    const root = source();
    const out = join(lab(), "Resources", "tugplug");
    writePlugin(out, root);
    expect(statSync(join(out, "hooks/run.sh")).mode & 0o777).toBe(0o755);
    rmSync(join(root, "guide.md"));
    writePlugin(out, root);
    expect(existsSync(join(out, "guide.md"))).toBe(false);
  });

  test("an unchanged rendering is left untouched, a damaged one replaced", () => {
    const root = source();
    const out = join(lab(), "tugplug");
    writePlugin(out, root);
    const first = statSync(out).ino;
    writePlugin(out, root);
    expect(statSync(out).ino).toBe(first);
    put(out, "extra.md", "left over");
    writePlugin(out, root);
    expect(existsSync(join(out, "extra.md"))).toBe(false);
  });

  test("processes replacing one stale rendering at once all succeed", async () => {
    const root = source();
    const out = join(lab(), "tugplug");
    const script = `import { writePlugin } from ${JSON.stringify(join(import.meta.dir, "../tugplug-render"))};
      for (let i = 0; i < 40; i++) writePlugin(${JSON.stringify(out)}, process.argv[1 + (i % 2)]);`;
    const other = source();
    put(other, "guide.md", "Another edition.\n");
    const runs = Array.from({ length: 6 }, () => Bun.spawn(["bun", "-e", script, root, other], { stderr: "pipe" }));
    const errors = await Promise.all(runs.map((run) => new Response(run.stderr).text()));
    expect(errors.join("")).toBe("");
    expect([...renderPlugin(root).keys()].every((path) => existsSync(join(out, path)))).toBe(true);
  });

  test("a fault leaves the earlier rendering in place", () => {
    const root = source();
    const out = join(lab(), "tugplug");
    writePlugin(out, root);
    put(root, "guide.md", "{{nope}}");
    expect(() => writePlugin(out, root)).toThrow(RenderError);
    expect(readFileSync(join(out, "guide.md"), "utf8")).toBe("Use `Read`.\n");
  });

  test("is never written over the source, another directory, or under another name", () => {
    const root = source();
    const other = join(lab(), "tugplug");
    put(other, "keep.txt", "mine");
    expect(() => writePlugin(root, root)).toThrow(/source/);
    expect(() => writePlugin(source(), root)).toThrow(/source/);
    expect(() => writePlugin(other, root)).toThrow(/not a produced plugin/);
    expect(() => writePlugin(join(lab(), "plugin"), root)).toThrow(/must be named tugplug/);
    expect(readFileSync(join(other, "keep.txt"), "utf8")).toBe("mine");
  });
});

test("a comparison names every kind of difference", () => {
  const file = (text: string, executable = false): PluginFile => ({ bytes: Buffer.from(text), executable });
  const was = new Map([["same", file("a")], ["gone", file("b")], ["edited", file("c")], ["mode", file("d", true)]]);
  const now = new Map([["same", file("a")], ["new", file("b")], ["edited", file("x")], ["mode", file("d")]]);
  expect(comparePlugins(was, now)).toEqual(["different: edited", "missing: gone", "mode: mode", "added: new"]);
});
