// What Tug answers of Codex's questions without the user, and what it holds a
// turn to when one of Tug's commands opened it. With no sandbox these answers
// are all that stands between a turn and the machine, so what is asked about
// is asserted as closely as what is not.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import { writePlugin } from "../../../scripts/tugplug-render.ts";
import { isPlainRead, shellScript, turnLimitsPath } from "../codex/access.ts";
import { hookCommand } from "../codex/home.ts";
import type { UserMessage } from "../types.ts";
import {
  type Json,
  ScriptedTransport,
  openedEngine,
  recordedInbound,
  recordedProbeResult,
  settle,
} from "./codex-fixture.ts";

let root: string;
let pluginDir: string;
let project: string;

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "tug-codex-limits-")));
  pluginDir = join(root, "tugplug");
  project = join(root, "project");
  mkdirSync(join(project, ".git"), { recursive: true });
  mkdirSync(join(root, "outside"));
  symlinkSync(join(root, "outside"), join(project, "link"));
  writePlugin(join(root, "tugplug-codex"));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const say = (text: string) => ({ type: "user_message", content: [{ type: "text", text }] }) as UserMessage;
const zsh = (script: string) => `/bin/zsh -lc '${script.replaceAll("'", "'\\''")}'`;
const dialogs = (frames: OutboundMessage[]) => frames.filter((f) => f.type === "control_request_forward");

type Change = [kind: "add" | "update" | "delete", path: string, moved?: string];

/**
 * A session in `mode` with a turn open on `words`. `command` and `patch` have
 * Codex ask about one and say what came of it: `accept`, `asked` for a dialog
 * the user is shown, or `nothing` yet.
 */
async function turn(mode: string, words: string, options: Parameters<typeof openedEngine>[0] = {}) {
  const opened = await openedEngine({ pluginDir, projectDir: project, initialPermissionMode: mode, ...options });
  const { engine, transport, frames } = opened;
  let turns = 0;
  let asks = 0;
  const open = async (text: string) => {
    engine.submitUserMessage(say(text));
    await settle();
    transport.push("turn/started", { turn: { id: `turn-${++turns}` } });
  };
  const end = async () => {
    transport.push("turn/completed", { turn: { id: `turn-${turns}`, status: "completed" } });
    await settle();
  };
  const ask = async (method: string, params: Json): Promise<string> => {
    const id = 1000 + ++asks;
    const before = dialogs(frames).length;
    transport.ask(id, method, params);
    await settle();
    if (dialogs(frames).length > before) return "asked";
    return transport.answerTo(id)?.result?.decision ?? "nothing";
  };
  const command = (script: string, type = "unknown") =>
    ask("item/commandExecution/requestApproval", {
      itemId: "cmd",
      command: zsh(script),
      commandActions: [{ type, command: script }],
      cwd: project,
      availableDecisions: ["accept", "cancel"],
    });
  const patch = (...changes: Change[]) => {
    const itemId = `patch-${asks}`;
    transport.push("item/started", {
      item: {
        id: itemId,
        type: "fileChange",
        status: "inProgress",
        changes: changes.map(([type, path, move_path]) => ({ path, diff: "", kind: { type, move_path } })),
      },
    });
    return ask("item/fileChange/requestApproval", { itemId });
  };
  await open(words);
  return { ...opened, open, end, command, patch };
}

describe("a plain read", () => {
  const read = (script: string) => isPlainRead(zsh(script));

  test("is a line whose every command only reads", () => {
    for (const script of [
      "cat README.md",
      "sed -n 1,40p src/a.ts",
      "sed -n '1,$p' 'a file.ts'",
      "rg -n \"foo|bar\" src -g '*.zip' | head -20",
      "rg --files --hidden src",
      "grep -rn --include='*.ts' foo . | wc -l",
      "find . -maxdepth 2 -name '*.md' -not -path './x/*'",
      "cd src && ls -la; cat a.ts",
      "cat src/*.ts",
      "pwd; ls; git log -25 --oneline; which tugtool || true; uname -a",
      "git status --short",
      "git diff --stat main..HEAD -- src",
      "git log -3 --format='%h %B' 59f0395a | head -5",
      "git show HEAD:README.md",
      "git rev-parse --show-toplevel",
      "git branch --show-current",
      "git stash list",
      "git ls-files --others --exclude-standard",
      "sysctl hw.ncpu hw.memsize",
      "sysctl -n hw.ncpu",
      "sed -n '1,4p;9,12p' a.ts",
      "ls x 2>/dev/null || true",
      "rg foo src 2>&1 | sort | uniq -c",
    ]) {
      expect([script, read(script)]).toEqual([script, true]);
    }
  });

  test("is nothing that could write or run, whatever Codex calls it", () => {
    for (const script of [
      "find . -name copied.txt -delete",
      "find . -exec rm {} +",
      "find . -fprint out",
      "find . -okdir rm x",
      "find *",
      "rg --pre ./x foo",
      "rg --pre=./x foo",
      "rg -nz foo",
      "rg --hostname-bin ./x foo",
      "grep --filter='*:sh' foo",
      "sed -i s/a/b/ f",
      "sed -n 'w out' f",
      "sed -n 1p -i f",
      "cat a > b",
      "cat < a",
      "cat $(rm a)",
      "cat `rm a`",
      'cat "$(rm a)"',
      "cat a & rm b",
      "cat a\nrm b",
      "cat a || rm b",
      "cat a; ./cat b",
      "X=1 cat a",
      "sort -o a a",
      "constructor a",
      "git commit -m x",
      "git",
      "git push",
      "git diff --output=f",
      "git log --outpu f",
      "git diff --ext-diff",
      "git -c core.fsmonitor=./x status",
      "git -C ../other status",
      "git --git-dir=x log",
      "cd ../other && git status",
      "git branch new",
      "git branch -D old",
      "git remote add o u",
      "git stash",
      "git stash drop",
      "git worktree add x",
      "git status && git add a",
      "git log > f",
      "sysctl -w kern.x=1",
      "sysctl kern.x=1",
      "sort -uo a a",
      "sort --compress-program=./x a",
      "uniq a b",
      "cat a 2>err",
      "cat a >/dev/nullx",
      "cat a >&3",
      "cat a 2>&1 > f",
      "cat a &>/dev/null",
      "sed -n '1,4p;w out' f",
      "",
    ]) {
      expect([script, read(script)]).toEqual([script, false]);
    }
    // A report that is not one shell and one line is not read past.
    expect(isPlainRead("/bin/zsh -lc 'cat a' x")).toBe(false);
    expect(isPlainRead("python -lc 'cat a'")).toBe(false);
  });

  test("the recording's reads are accepted, and its find that deletes is not", () => {
    const asked = recordedInbound("open-untrusted").filter((m) => m.method.startsWith("item/commandExecution/request"));
    // The capture's scratch directory is written `<scratch>`, which no shell reads as a word.
    const accepted = asked.filter((m) => isPlainRead(m.params.command));
    expect(accepted.map((m) => m.params.commandActions[0].command)).toEqual(["cat README.md", "git status --short"]);
  });

  test("the line is read out of either quoting Codex reports", () => {
    const heredoc = recordedInbound("standing-rule").find((m) => String(m.params?.command).includes("heredoc"));
    expect(shellScript(heredoc!.params.command)).toBe(heredoc!.params.commandActions[0].command);
    expect(shellScript(zsh("echo 'it'"))).toBe("echo 'it'");
  });
});

describe("what each mode answers with no command of Tug's running", () => {
  for (const [mode, read, edit] of [
    ["default", "accept", "asked"],
    ["acceptEdits", "accept", "accept"],
    ["plan", "asked", "asked"],
    ["auto", "accept", "accept"],
    ["dontAsk", "accept", "asked"],
  ] as const) {
    test(mode, async () => {
      const { command, patch } = await turn(mode, "hello");
      expect(await command("cat README.md", "read")).toBe(read);
      expect(await command("find . -delete", "search")).toBe("asked");
      expect(await command("mkdir made")).toBe("asked");
      expect(await patch(["add", join(project, "new/a.txt")], ["update", "b.txt"])).toBe(edit);
    });
  }

  test("a mode that takes edits asks about one outside the project or in git's directory", async () => {
    const { patch } = await turn("acceptEdits", "hello");
    expect(await patch(["update", join(project, "a.txt")], ["update", join(root, "outside/a.txt")])).toBe("asked");
    expect(await patch(["update", "a.txt", "../b.txt"])).toBe("asked");
    expect(await patch(["add", "link/a.txt"])).toBe("asked");
    expect(await patch(["add", ".git/hooks/pre-commit"])).toBe("asked");
    expect(await patch(["update", ""])).toBe("asked");
  });
});

describe("a command the hook approves on Claude Code", () => {
  test("is accepted once tugtool says so, and the user is asked about the rest", async () => {
    const lines: Array<[string, string]> = [];
    const { command } = await turn("default", "hello", {
      hookApproves: async (line, cwd) => {
        lines.push([line, cwd]);
        if (line === "broken") throw new Error("no tugtool");
        return line.startsWith("tugtool ");
      },
    });
    const commit = "tugtool arc commit demo <<'EOF'\n{\"summary\":\"x\"}\nEOF";
    expect(await command(commit)).toBe("accept");
    expect(await command("mkdir made")).toBe("asked");
    expect(await command("broken")).toBe("asked");
    expect(lines).toEqual([
      [commit, project],
      ["mkdir made", project],
      ["broken", project],
    ]);
  });

  test("asks nobody when the turn ended first", async () => {
    let decide: (approved: boolean) => void = () => {};
    const { command, transport, frames, end } = await turn("default", "hello", {
      hookApproves: () => new Promise((resolve) => (decide = resolve)),
    });
    expect(await command("mkdir made")).toBe("nothing");
    await end();
    const sent = transport.sent.length;
    decide(false);
    await settle();
    expect(dialogs(frames)).toEqual([]);
    expect(transport.sent).toHaveLength(sent);
  });
});

/** An agent message that puts a question to the user, as Codex asks one. */
const question = {
  item: { id: "ask", type: "agentMessage", text: "Which?", questions: [{ title: "Which?", options: ["a", "b"] }] },
};

describe("a turn a Tug command opened", () => {
  test("does unasked what the skill may do, until the turn ends", async () => {
    const { command, patch, end, open } = await turn("default", "/tugplug:arc-implement demo implement Step 1");
    expect(await command("git commit -m x")).toBe("accept");
    expect(await patch(["add", "/elsewhere/a.txt"], ["update", "b.txt"])).toBe("accept");
    await end();
    await open("and now?");
    expect(await command("git commit -m x")).toBe("asked");
    expect(await patch(["update", "b.txt"])).toBe("asked");
  });

  test("keeps its limits when a message is steered into it", async () => {
    const { engine, transport, command } = await turn("default", "/tugplug:arc-implement demo implement Step 1");
    engine.submitUserMessage(say("also fix the typo"));
    await settle();
    expect(transport.requests("turn/steer")).toHaveLength(1);
    expect(await command("git commit -m x")).toBe("accept");
  });

  test("is asked about what the skill's own words leave out", async () => {
    // `brief` may write and must not edit; `viz` may do neither; `draft` says nothing.
    const brief = await turn("default", "/tugplug:brief this");
    expect(await brief.patch(["add", "briefs/a.md"])).toBe("accept");
    expect(await brief.patch(["add", "briefs/a.md"], ["update", "b.md"])).toBe("asked");
    const viz = await turn("default", "/tugplug:viz this");
    expect(await viz.command("wc -l a")).toBe("accept");
    expect(await viz.patch(["add", "a.txt"])).toBe("asked");
    const draft = await turn("default", "/tugplug:draft");
    expect(await draft.command("mkdir made")).toBe("asked");
  });

  test("a question it may not ask is answered into the turn, and no dialog opens", async () => {
    const { transport, frames } = await turn("default", "/tugplug:arc-implement demo implement Step 1");
    transport.push("item/completed", question);
    await settle();
    expect(dialogs(frames)).toEqual([]);
    // No dialog stands in for its words, so they are said as any others are.
    expect(frames.filter((f) => f.type === "assistant_text").map((f) => (f as Json).text)).toEqual(["Which?"]);
    const [steer] = transport.requests("turn/steer");
    expect(steer.params.input[0].text).toContain("tugplug:arc-implement");
    expect(steer.params.input[0].text).toContain("may not ask");

    transport.ask(7, "item/tool/requestUserInput", {
      questions: [{ id: "q1", question: "Which?", options: [{ label: "a" }] }],
    });
    await settle();
    expect(dialogs(frames)).toEqual([]);
    expect(transport.answerTo(7)?.result.answers.q1.answers[0]).toContain("may not ask");
  });

  test("a question it may ask opens the dialog", async () => {
    const { transport, frames } = await turn("default", "/tugplug:brief this");
    transport.push("item/completed", question);
    await settle();
    expect(dialogs(frames)).toHaveLength(1);
  });
});

describe("the limits the hook reads", () => {
  const TUGTOOL = "/Applications/Tug.app/Contents/MacOS/tugtool";

  /** A Codex that already trusts Tug's hook, so an engine with a real home opens. */
  function trusting(): ScriptedTransport {
    const recorded = recordedProbeResult("pre-tool-use-hook", "D", "hooks/list");
    const hook = { ...recorded.data[0].hooks[0], command: hookCommand(TUGTOOL), trustStatus: "trusted" };
    const transport = new ScriptedTransport();
    transport.answers.set("hooks/list", () => ({ data: [{ ...recorded.data[0], hooks: [hook] }] }));
    return transport;
  }

  test("are on file before the command's turn starts, and gone when it ends", async () => {
    const codexRoot = join(root, "codex");
    const path = turnLimitsPath(join(codexRoot, "home"), "tug-session-1");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '{"skill":"tugplug:brief","mustNot":["edit"]}\n');

    const transport = trusting();
    let atStart: Json = null;
    transport.answers.set("turn/start", () => {
      atStart = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
      return { turn: { id: "turn-scripted", status: "inProgress" } };
    });
    const { open, end } = await turn("default", "hello", {
      codexRoot,
      tugtool: TUGTOOL,
      transport,
      hookApproves: async () => false,
    });
    // What a dead process left behind holds nobody.
    expect(atStart).toBeNull();
    await end();

    await open("/tugplug:arc-review demo");
    expect(atStart).toEqual({ skill: "tugplug:arc-review", mustNot: ["start-subagent", "write", "ask-user"] });
    expect(existsSync(path)).toBe(true);
    await end();
    expect(existsSync(path)).toBe(false);
  });
});
