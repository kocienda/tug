// Tug's skills on a Codex session: the bundled folder is registered, its
// skills are the session's commands, and a message opening with one starts
// it, while the journal keeps what was sent. The folder is the one the app
// build makes, so what is asserted is what ships.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import { writePlugin } from "../../../scripts/tugplug-render.ts";
import { codexPluginDir, readCodexSkills, skillCall } from "../codex/skills.ts";
import { translateJsonlSession, wheelPromptLedger } from "../replay.ts";
import type { ContentBlock } from "../types.ts";
import { ScriptedTransport, openedEngine, recordedSent, settle } from "./codex-fixture.ts";

type Loose = Record<string, any>;

let root: string;
let pluginDir: string;
let folder: string;

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "tug-codex-skills-")));
  pluginDir = join(root, "tugplug");
  folder = join(root, "tugplug-codex");
  writePlugin(pluginDir);
  writePlugin(folder);
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

const text = (words: string): ContentBlock => ({ type: "text", text: words }) as ContentBlock;
const message = (words: string, submission_id?: string) => ({
  type: "user_message" as const,
  content: [text(words)],
  ...(submission_id !== undefined ? { submission_id } : {}),
});
const skillPath = (name: string) => join(folder, "skills", name, "SKILL.md");
const commandsOf = (frames: OutboundMessage[]) =>
  (frames.find((f) => f.type === "session_capabilities") as Loose).commands as Loose[];

describe("the handshake", () => {
  test("registers the bundled folder ahead of the thread and reports all eleven skills", async () => {
    const { transport, frames } = await openedEngine({ pluginDir });
    const methods = transport.sent.map((m) => m.method);
    expect(methods.indexOf("skills/extraRoots/set")).toBeGreaterThan(-1);
    expect(methods.indexOf("skills/extraRoots/set")).toBeLessThan(methods.indexOf("thread/start"));
    expect(transport.requests("skills/extraRoots/set")[0].params).toEqual({ extraRoots: [join(folder, "skills")] });

    const commands = commandsOf(frames);
    expect(commands.map((c) => c.name).sort()).toEqual(
      ["arc", "arc-audit", "arc-devise", "arc-implement", "arc-review", "brief", "cycle", "draft", "explain", "spike", "viz"].map(
        (name) => `tugplug:${name}`,
      ),
    );
    for (const command of commands) expect(command.description.length).toBeGreaterThan(0);
    expect(commands.some((c) => typeof c.argumentHint === "string")).toBe(true);
  });

  test("a resumed thread is given the skills too", async () => {
    const { transport, frames } = await openedEngine({ pluginDir, sessionMode: "resume", resumeThreadId: "thread-1" });
    expect(transport.requests("skills/extraRoots/set")).toHaveLength(1);
    expect(commandsOf(frames)).toHaveLength(11);
  });

  test("a session opens with no commands when the folder is missing or Codex refuses it", async () => {
    const missing = await openedEngine({ pluginDir: "/nonexistent/tugplug" });
    expect(missing.transport.requests("skills/extraRoots/set")).toHaveLength(0);
    expect(commandsOf(missing.frames)).toEqual([]);

    const transport = new ScriptedTransport();
    transport.refuse.add("skills/extraRoots/set");
    const refused = await openedEngine({ pluginDir, transport });
    expect(commandsOf(refused.frames)).toEqual([]);
    expect(refused.frames.some((f) => f.type === "session_init")).toBe(true);
    // Codex never learned the skill, so naming it would start nothing.
    refused.engine.submitUserMessage(message("/tugplug:brief this"));
    await settle();
    expect(transport.requests("turn/start")[0].params.input).toEqual([
      { type: "text", text: "/tugplug:brief this", text_elements: [] },
    ]);
  });

  test("only what a skill's file is there for is offered", () => {
    const dir = join(root, "partial");
    mkdirSync(join(dir, "skills", "here"), { recursive: true });
    writeFileSync(join(dir, "skills", "here", "SKILL.md"), "body");
    writeFileSync(join(dir, "skills.json"), JSON.stringify([{ name: "here" }, { name: "gone" }, {}, null]));
    expect(readCodexSkills(dir).map((s) => s.command)).toEqual(["tugplug:here"]);
  });
});

describe("a message opening with a skill's command", () => {
  test("starts the turn with the skill and its arguments, in the shape Codex ran", async () => {
    const { engine, transport } = await openedEngine({ pluginDir });
    engine.submitUserMessage(message("/tugplug:arc-implement search implement Step 2 and end the turn\n\nwhere: here"));
    await settle();
    const input = transport.requests("turn/start")[0].params.input;
    expect(input).toEqual([
      { type: "skill", name: "tugplug:arc-implement", path: skillPath("arc-implement") },
      { type: "text", text: "search implement Step 2 and end the turn\n\nwhere: here", text_elements: [] },
    ]);
    // The capture's probe sent a skill Codex then ran; the pieces have its keys.
    const ran = recordedSent("skill-user-only", "turn/start").at(-1)!.input as Loose[];
    expect(input.map((piece: Loose) => Object.keys(piece).sort())).toEqual(
      ran.map((piece) => Object.keys(piece).sort()),
    );
  });

  test("names the skill by its resolved path, since Codex starts nothing for one reached through a link", async () => {
    const link = join(root, "linked");
    symlinkSync(root, link);
    const { engine, transport } = await openedEngine({ pluginDir: join(link, "tugplug") });
    engine.submitUserMessage(message("/tugplug:brief this"));
    await settle();
    expect(transport.requests("skills/extraRoots/set")[0].params.extraRoots).toEqual([join(folder, "skills")]);
    expect(transport.requests("turn/start")[0].params.input[0].path).toBe(skillPath("brief"));
  });

  test("keeps what follows the command, images and all, and sends none when none follows", () => {
    const skills = readCodexSkills(codexPluginDir(pluginDir));
    const image = { type: "image", source: { type: "base64", media_type: "image/png", data: "AA==" } } as ContentBlock;
    const call = skillCall([text("/tugplug:viz "), image, text(" as bars")], skills);
    expect(call?.skill.command).toBe("tugplug:viz");
    expect(call?.rest).toEqual([image, text(" as bars")]);
    expect(skillCall([text("/tugplug:brief")], skills)?.rest).toEqual([]);
  });

  test("is words when the name is no skill of Tug's, or the command is not at the head", () => {
    const skills = readCodexSkills(codexPluginDir(pluginDir));
    for (const words of [
      "/tugplug:nope this",
      "/tugplug:briefs",
      "/brief this",
      "run /tugplug:brief for me",
      "tugplug:brief",
    ]) {
      expect(skillCall([text(words)], skills)).toBeNull();
    }
  });

  test("sent while a turn runs, waits for it to end and runs as its own, in its order", async () => {
    const { engine, transport, frames } = await openedEngine({ pluginDir });
    engine.submitUserMessage(message("first"));
    await settle();
    transport.push("turn/started", { turn: { id: "turn-1" } });
    const id = "22222222-2222-4222-8222-222222222222";
    engine.submitUserMessage(message("/tugplug:brief this", id));
    engine.submitUserMessage(message("third", "33333333-3333-4333-8333-333333333333"));
    await settle();
    expect(transport.requests("turn/steer")).toHaveLength(0);

    transport.push("turn/completed", { turn: { id: "turn-1", status: "completed" } });
    await settle();
    expect(transport.requests("turn/start")[1].params.input[0]).toEqual({
      type: "skill",
      name: "tugplug:brief",
      path: skillPath("brief"),
    });
    // The card is shown the message as it was sent.
    expect(frames.find((f) => f.type === "follow_on_started")).toMatchObject({
      submissionId: id,
      content: [{ type: "text", text: "/tugplug:brief this" }],
    });
  });

  test("is on file as it was sent, and a replay knows the wheel's from the user's", async () => {
    const path = join(root, "journal.jsonl");
    const { engine, transport } = await openedEngine({ pluginDir, journalPath: path });
    const wheel = "/tugplug:arc-implement search implement Step 2 and end the turn\n\nwhere: worktree /w";
    const say = async (words: string, turn: string) => {
      engine.submitUserMessage(message(words, `sub-${turn}`));
      await settle();
      transport.push("turn/started", { turn: { id: turn } });
      transport.push("turn/completed", { turn: { id: turn, status: "completed" } });
      await settle();
    };
    await say(wheel, "turn-1");
    await say("/tugplug:brief this", "turn-2");
    await engine.shutdown();

    const typed = readFileSync(path, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Loose)
      .filter((record) => record.permissionMode !== undefined);
    expect(typed.map((record) => record.message.content[0].text)).toEqual([wheel, "/tugplug:brief this"]);

    const openers: Loose[] = [];
    for await (const frame of translateJsonlSession(
      { kind: "ok", jsonl: readFileSync(path, "utf8"), claudeSessionId: "thread" },
      { disableYield: true, wheelPrompts: wheelPromptLedger([wheel]) },
    )) {
      if (frame.type === "add_user_message") openers.push(frame);
    }
    expect(openers.map((f) => f.content[0].text)).toEqual([wheel, "/tugplug:brief this"]);
    expect(openers.map((f) => f.origin ?? "user")).toEqual(["wheel", "user"]);
  });
});
