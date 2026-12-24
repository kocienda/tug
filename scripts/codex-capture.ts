#!/usr/bin/env bun
/**
 * Capture what `codex app-server` offers and how it behaves, for the Codex
 * session engine (briefs/second-session-engine-brief.md, [B15]).
 *
 * Run it with the ChatGPT sign-in handed in by environment:
 *
 *   tugtool openai run -- bun scripts/codex-capture.ts
 *
 * It writes, under `capabilities-codex/<codex version>/`:
 *
 *   protocol.v2.schema.json   Codex's own JSON Schema bundle for the protocol
 *   methods.json              every method, by direction, read from the schema
 *   traffic.jsonl             every line sent and received, per probe, scrubbed
 *   summary.json              each probe's verdict and what was seen
 *
 * Codex runs against a scratch `CODEX_HOME` and a scratch project, so the
 * capture never reads or writes the user's `~/.codex` ([B10]). The access
 * token reaches Codex by environment only and never enters the traffic; home
 * paths and e-mail addresses are scrubbed from what is kept.
 *
 * `--only <probe>[,<probe>…]` adds to a capture already on disk: it runs
 * `initialize` and the probes named, and puts their traffic and verdicts in
 * place of any they had, leaving the schema, every other probe and `LATEST`
 * as they were. A probe that makes no model request needs no
 * sign-in, so `ACCESS_TOKEN` may be unset for such a run.
 *
 * The `key-*` probes run Codex on an OpenAI API key, read from
 * `~/.config/tug-openai-capture-key` and billed by the token. The key goes to
 * Codex by environment, is scrubbed as the access token is, and is looked for
 * in what was written before the run is called good. A full capture on a
 * machine without that file leaves these probes out and says so.
 */

import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, appendFileSync, copyFileSync, existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { judgeThread } from "../tugcode/src/codex/judge.ts";

type Json = any;

const WAIT_MS = 180_000;
const args = process.argv.slice(2);
const outFlag = args.indexOf("--out");
const onlyFlag = args.indexOf("--only");
const only = onlyFlag >= 0 ? (args[onlyFlag + 1] ?? "").split(",").filter(Boolean) : null;

const token = process.env.ACCESS_TOKEN ?? (only !== null ? "no-access-token" : undefined);
if (!token) {
  console.error("error: ACCESS_TOKEN is not set; run this under `tugtool openai run --`");
  process.exit(2);
}

/** The API key the `key-*` probes spend on, or `null` when none is supplied. */
const apiKey = ((): string | null => {
  try {
    return readFileSync(join(homedir(), ".config", "tug-openai-capture-key"), "utf8").trim() || null;
  } catch {
    return null;
  }
})();

const versionText = spawnSync("codex", ["--version"], { encoding: "utf8" }).stdout ?? "";
const version = versionText.trim().split(/\s+/).pop() ?? "";
if (!/^\d+\.\d+\.\d+/.test(version)) {
  console.error(`error: cannot read a version from \`codex --version\`: ${versionText.trim()}`);
  process.exit(2);
}

const repoRoot = resolve(import.meta.dir, "..");
const outDir = outFlag >= 0 ? resolve(args[outFlag + 1]) : join(repoRoot, "capabilities-codex", version);
mkdirSync(outDir, { recursive: true });

const scratch = realpathSync(mkdtempSync(join(tmpdir(), "tug-codex-capture-")));
const codexHome = join(scratch, "codex-home");
const project = join(scratch, "project");
mkdirSync(codexHome);
mkdirSync(project);
writeFileSync(join(project, "README.md"), "# Capture project\n\nA scratch project for the Codex capture.\n");

// ---------------------------------------------------------------------------
// Scrubbing and the traffic log
// ---------------------------------------------------------------------------

const scrubPairs: Array<[string, string]> = [
  [project, "<project>"],
  [codexHome, "<codex-home>"],
  [scratch, "<scratch>"],
  [homedir(), "<home>"],
  [token, "<access-token>"],
  ...(apiKey === null ? [] : [[apiKey, "<api-key>"] as [string, string]]),
];

function scrub(text: string): string {
  let out = text;
  for (const [from, to] of scrubPairs) out = out.split(from).join(to);
  return out
    // OpenAI's refusals quote the key, which may be starred out in part.
    .replace(/(?<![A-Za-z0-9])sk-[A-Za-z0-9_*-]{8,}/g, "<api-key>")
    .replace(/(?<![A-Za-z0-9])(org|proj|user)[-_][A-Za-z0-9]{16,}/g, "<$1-id>")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>");
}

const trafficPath = join(outDir, "traffic.jsonl");
if (only === null) {
  writeFileSync(trafficPath, "");
} else if (existsSync(trafficPath)) {
  // A probe run again is recorded once: its earlier lines go.
  const again = (line: string) => only.includes(String(JSON.parse(line).probe).split(":")[0]!);
  const kept = readFileSync(trafficPath, "utf8").split("\n").filter((line) => line && !again(line));
  writeFileSync(trafficPath, kept.map((line) => line + "\n").join(""));
}
const started = Date.now();
let currentProbe = "setup";

function record(proc: string, dir: "send" | "recv" | "stderr", msg: Json) {
  const line = JSON.stringify({ t: Date.now() - started, proc, probe: currentProbe, dir, msg });
  appendFileSync(trafficPath, scrub(line) + "\n");
}

// ---------------------------------------------------------------------------
// The schema
// ---------------------------------------------------------------------------

function methodsOf(file: string): string[] {
  const found: string[] = [];
  const walk = (node: Json) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node && typeof node === "object") {
      const method = node.properties?.method;
      if (method && Array.isArray(method.enum)) {
        for (const name of method.enum) if (!found.includes(name)) found.push(name);
      }
      Object.values(node).forEach(walk);
    }
  };
  walk(JSON.parse(readFileSync(file, "utf8")));
  return found;
}

function captureSchema() {
  const dir = join(scratch, "schema");
  mkdirSync(dir);
  const made = spawnSync("codex", ["app-server", "generate-json-schema", "--out", dir], { encoding: "utf8" });
  if (made.status !== 0) throw new Error(`generate-json-schema failed: ${made.stderr}`);
  copyFileSync(join(dir, "codex_app_server_protocol.v2.schemas.json"), join(outDir, "protocol.v2.schema.json"));
  const methods = {
    codexVersion: version,
    clientRequests: methodsOf(join(dir, "ClientRequest.json")),
    clientNotifications: methodsOf(join(dir, "ClientNotification.json")),
    serverRequests: methodsOf(join(dir, "ServerRequest.json")),
    serverNotifications: methodsOf(join(dir, "ServerNotification.json")),
  };
  writeFileSync(join(outDir, "methods.json"), JSON.stringify(methods, null, 2) + "\n");
  return methods;
}

// ---------------------------------------------------------------------------
// One app-server process
// ---------------------------------------------------------------------------

/** The launch OpenAI documents for plan usage: the Responses API over HTTP,
 * the token read from `ACCESS_TOKEN`, and no Codex sign-in of its own. */
const LAUNCH = [
  "app-server",
  "--listen", "stdio://",
  "-c", 'model_provider="openai_chatgpt_plan"',
  "-c", 'model_providers.openai_chatgpt_plan.name="ChatGPT plan"',
  "-c", 'model_providers.openai_chatgpt_plan.base_url="https://api.openai.com/v1"',
  "-c", 'model_providers.openai_chatgpt_plan.env_key="ACCESS_TOKEN"',
  "-c", 'model_providers.openai_chatgpt_plan.wire_api="responses"',
  "-c", "model_providers.openai_chatgpt_plan.requires_openai_auth=false",
  "-c", "model_providers.openai_chatgpt_plan.supports_websockets=false",
];

const PLAN_PROVIDER = "openai_chatgpt_plan";
const KEY_PROVIDER = "openai_api_key";
/** A variable of its own for the key, so a thread that stayed on the plan's
 * provider finds no credential and fails instead of passing unnoticed. */
const KEY_ENV = "TUG_OPENAI_API_KEY";

/** A home that names both accounts; the launch selects one. */
const ACCOUNTS_CONFIG = [
  ...[
    [PLAN_PROVIDER, "ChatGPT plan", "ACCESS_TOKEN"],
    [KEY_PROVIDER, "OpenAI API key", KEY_ENV],
  ].flatMap(([id, name, envKey]) => [
    `[model_providers.${id}]`,
    `name = "${name}"`,
    'base_url = "https://api.openai.com/v1"',
    `env_key = "${envKey}"`,
    'wire_api = "responses"',
    "requires_openai_auth = false",
    "supports_websockets = false",
    "",
  ]),
  "[shell_environment_policy]",
  `exclude = ["ACCESS_TOKEN", "${KEY_ENV}"]`,
  "",
].join("\n");

const seen = {
  notifications: new Map<string, number>(),
  serverRequests: new Map<string, number>(),
  itemTypes: new Map<string, number>(),
};
const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);

/** What `answer` returns to leave a request open. */
const HELD = Symbol("held");

class Server {
  private child: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: Json) => void; reject: (e: Error) => void }>();
  private buffer = "";
  notifications: Json[] = [];
  private watchers: Array<(msg: Json) => void> = [];
  /** How to answer a request the server makes of the client; `HELD` leaves it open. */
  answer: (method: string, params: Json) => Json | undefined = () => undefined;
  /** Requests left open, oldest first, each answered by `answerHeld`. */
  readonly held: Array<{ id: number | string; method: string; params: Json }> = [];
  private holdWatchers: Array<() => void> = [];
  exited = false;

  constructor(
    readonly name: string,
    credential: string,
    home: string = codexHome,
    launch: string[] = LAUNCH,
    credentialEnv = "ACCESS_TOKEN",
  ) {
    const { ACCESS_TOKEN: _plan, OPENAI_API_KEY: _key, ...env } = process.env;
    this.child = spawn("codex", launch, {
      cwd: project,
      env: { ...env, [credentialEnv]: credential, CODEX_HOME: home },
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => this.onData(chunk));
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk: string) => {
      for (const line of chunk.split("\n")) if (line.trim()) record(this.name, "stderr", line);
    });
    this.child.on("exit", () => {
      this.exited = true;
      for (const { reject } of this.pending.values()) reject(new Error("codex app-server exited"));
      this.pending.clear();
    });
  }

  private onData(chunk: string) {
    this.buffer += chunk;
    let cut: number;
    while ((cut = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, cut).trim();
      this.buffer = this.buffer.slice(cut + 1);
      if (!line) continue;
      let msg: Json;
      try {
        msg = JSON.parse(line);
      } catch {
        record(this.name, "recv", { unparsed: line });
        continue;
      }
      record(this.name, "recv", msg);
      this.onMessage(msg);
    }
  }

  private onMessage(msg: Json) {
    if (msg.method && msg.id !== undefined) {
      bump(seen.serverRequests, msg.method);
      const result = this.answer(msg.method, msg.params);
      if (result === HELD) {
        this.held.push({ id: msg.id, method: msg.method, params: msg.params });
        for (const wake of this.holdWatchers.splice(0)) wake();
        return;
      }
      this.write(result === undefined
        ? { id: msg.id, error: { code: -32601, message: "the capture does not answer this request" } }
        : { id: msg.id, result });
      return;
    }
    if (msg.method) {
      bump(seen.notifications, msg.method);
      const type = msg.params?.item?.type;
      if (type && msg.method === "item/completed") bump(seen.itemTypes, type);
      this.notifications.push(msg);
      for (const watch of [...this.watchers]) watch(msg);
      return;
    }
    const waiter = this.pending.get(msg.id);
    if (!waiter) return;
    this.pending.delete(msg.id);
    if (msg.error) waiter.reject(new Error(`${msg.error.code}: ${msg.error.message}`));
    else waiter.resolve(msg.result);
  }

  private write(msg: Json) {
    record(this.name, "send", msg);
    this.child.stdin.write(JSON.stringify(msg) + "\n");
  }

  request(method: string, params: Json = {}): Promise<Json> {
    const id = this.nextId++;
    return withTimeout(new Promise<Json>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ id, method, params });
    }), `${method} to answer`);
  }

  /** The oldest request left open, already asked or yet to come. */
  async heldRequest(what: string) {
    if (this.held.length === 0) {
      await withTimeout(new Promise<void>((resolve) => this.holdWatchers.push(resolve)), what);
    }
    return this.held[0]!;
  }

  answerHeld(result: Json) {
    this.write({ id: this.held.shift()!.id, result });
  }

  notify(method: string, params?: Json) {
    this.write(params === undefined ? { method } : { method, params });
  }

  /** Resolve at the first notification, already received or yet to come,
   * that `match` accepts. `from` skips notifications before that index. */
  waitFor(match: (msg: Json) => boolean, what: string, from = 0): Promise<Json> {
    const already = this.notifications.slice(from).find(match);
    if (already) return Promise.resolve(already);
    return withTimeout(new Promise<Json>((resolve) => {
      const watch = (msg: Json) => {
        if (!match(msg)) return;
        this.watchers = this.watchers.filter((w) => w !== watch);
        resolve(msg);
      };
      this.watchers.push(watch);
    }), what);
  }

  async initialize() {
    const result = await this.request("initialize", {
      clientInfo: { name: "tug", title: "Tug", version: "capture" },
      capabilities: { experimentalApi: true, requestAttestation: false },
    });
    this.notify("initialized");
    return result;
  }

  /** Start a turn and wait for it to end. Returns its final status, the
   * agent's text and the item types it produced. */
  async turn(threadId: string, text: string, extra: Json = {}, during?: (turnId: string, mark: number) => Promise<void>) {
    const mark = this.notifications.length;
    const started = await this.request("turn/start", {
      threadId,
      input: [{ type: "text", text, text_elements: [] }],
      ...extra,
    });
    const turnId: string = started.turn.id;
    if (during) await during(turnId, mark);
    const done = await this.waitFor(
      (m) => m.method === "turn/completed" && (m.params?.turn?.id ?? m.params?.turnId) === turnId,
      "the turn to complete",
      mark,
    );
    const mine = this.notifications.slice(mark);
    const items = mine.filter((m) => m.method === "item/completed").map((m) => m.params.item);
    return {
      turnId,
      status: done.params?.turn?.status as string,
      error: done.params?.turn?.error ?? null,
      text: items.filter((i) => i.type === "agentMessage").map((i) => i.text).join("\n"),
      itemTypes: items.map((i) => i.type as string),
      items,
      notifications: mine,
    };
  }

  async stop() {
    if (this.exited) return;
    const gone = new Promise<void>((resolve) => this.child.once("exit", () => resolve()));
    this.child.stdin.end();
    const timer = setTimeout(() => this.child.kill("SIGTERM"), 5_000);
    await gone;
    clearTimeout(timer);
  }
}

function withTimeout<T>(promise: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<T>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), WAIT_MS);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// ---------------------------------------------------------------------------
// The probes
// ---------------------------------------------------------------------------

type Verdict = { name: string; ok: boolean; note: Json };
const verdicts: Verdict[] = [];
const probes: Array<[string, () => Promise<Json>]> = [];
const probe = (name: string, run: () => Promise<Json>) => probes.push([name, run]);

/** A request whose refusal is itself the finding: the answer or the error. */
async function attempt(server: Server, method: string, params: Json = {}) {
  try {
    return { ok: true, result: await server.request(method, params) };
  } catch (e) {
    return { ok: false, error: String((e as Error).message) };
  }
}

function expect(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const approvals: string[] = [];
const questions: Json[] = [];
/** Every approval request the client was asked, with what it offered. The
 * `mode-pairs` probe fills it and `approval-decisions` reads it. */
const approvalLog: Json[] = [];
function answerRequests(method: string, params: Json): Json | undefined {
  switch (method) {
    case "item/commandExecution/requestApproval":
    case "item/fileChange/requestApproval":
      approvals.push(method);
      approvalLog.push({
        probe: currentProbe,
        method,
        paramKeys: Object.keys(params ?? {}),
        availableDecisions: params?.availableDecisions ?? null,
      });
      return { decision: "accept" };
    case "item/tool/requestUserInput": {
      questions.push(params.questions);
      const answers: Json = {};
      for (const q of params.questions ?? []) {
        answers[q.id] = { answers: [q.options?.[0]?.label ?? "blue"] };
      }
      return { answers };
    }
    default:
      return undefined;
  }
}

let a: Server;
let threadId = "";
let models: Json[] = [];
let threadModel = "";

probe("initialize", async () => {
  a = new Server("A", token);
  a.answer = answerRequests;
  const result = await a.initialize();
  return { keys: Object.keys(result ?? {}), userAgent: result?.userAgent ?? null };
});

probe("model-list", async () => {
  const result = await a.request("model/list", { includeHidden: true });
  models = result.data ?? result.models ?? [];
  expect(models.length > 0, "the model list is empty");
  return {
    count: models.length,
    keys: Object.keys(models[0]),
    models: models.map((m) => ({ id: m.id ?? m.model, hidden: m.hidden ?? null, isDefault: m.isDefault ?? null })),
    nextCursor: result.nextCursor ?? null,
  };
});

probe("account", async () => ({
  read: await attempt(a, "account/read", { refreshToken: false }),
  rateLimits: await attempt(a, "account/rateLimits/read"),
  usage: await attempt(a, "account/usage/read"),
  providers: await attempt(a, "modelProvider/list"),
}));

probe("hooks-and-skills", async () => ({
  hooks: await attempt(a, "hooks/list", { cwds: [project] }),
  skills: await attempt(a, "skills/list", { cwds: [project] }),
  config: await attempt(a, "configRequirements/read"),
}));

probe("thread-start", async () => {
  const result = await a.request("thread/start", {
    cwd: project,
    approvalPolicy: "untrusted",
    sandbox: "workspace-write",
    developerInstructions: "You are running inside an automated capture. Answer in one short sentence and do only what is asked.",
  });
  threadId = result.thread.id;
  threadModel = result.model;
  return {
    keys: Object.keys(result),
    model: result.model,
    modelProvider: result.modelProvider,
    approvalPolicy: result.approvalPolicy,
    approvalsReviewer: result.approvalsReviewer,
    reasoningEffort: result.reasoningEffort,
    threadKeys: Object.keys(result.thread),
  };
});

probe("turn-text", async () => {
  const turn = await a.turn(threadId, "Reply with exactly these two words: capture ok");
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  expect(/capture ok/i.test(turn.text), `unexpected text: ${turn.text}`);
  const usage = turn.notifications.find((m) => m.method === "thread/tokenUsage/updated");
  return { status: turn.status, itemTypes: turn.itemTypes, tokenUsage: usage?.params ?? null };
});

probe("turn-shell-and-patch", async () => {
  approvals.length = 0;
  const turn = await a.turn(
    threadId,
    "Do these two things in order. First run this exact shell command: mkdir made-by-codex && ls -la . Second, use your file editing tool to create a file named note.txt whose whole content is the word tug. Then say done.",
  );
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  const command = turn.items.find((i) => i.type === "commandExecution");
  const change = turn.items.find((i) => i.type === "fileChange");
  expect(command, "no commandExecution item");
  return {
    itemTypes: turn.itemTypes,
    approvalsAsked: [...approvals],
    commandKeys: command ? Object.keys(command) : null,
    command: command ? { command: command.command, exitCode: command.exitCode, status: command.status, actions: command.commandActions } : null,
    fileChange: change ? { status: change.status, changes: change.changes } : null,
    deltaMethods: [...new Set(turn.notifications.map((m) => m.method))],
  };
});

probe("turn-interrupt", async () => {
  let interrupted: Json = null;
  const turn = await a.turn(
    threadId,
    "Write the numbers from 1 to 400, one per line, with no other text.",
    {},
    async (turnId, mark) => {
      await a.waitFor((m) => m.method === "item/agentMessage/delta", "the first text delta", mark);
      interrupted = await attempt(a, "turn/interrupt", { threadId, turnId });
    },
  );
  expect(turn.status === "interrupted", `the turn ended ${turn.status}, not interrupted`);
  return { status: turn.status, interrupt: interrupted };
});

probe("turn-model-and-effort", async () => {
  const other = models.map((m) => m.id ?? m.model).find((id) => id && id !== threadModel && !/review|reserve/.test(id));
  expect(other, "no second model to switch to");
  const turn = await a.turn(threadId, "Reply with exactly one word: switched", { model: other, effort: "low" });
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  const settings = turn.notifications.filter((m) => /settings|rerouted/.test(m.method)).map((m) => ({ method: m.method, params: m.params }));
  return { from: threadModel, to: other, text: turn.text, settings };
});

probe("user-input", async () => {
  // A question reaches the client one of two ways: the blocking
  // `item/tool/requestUserInput` request, or an agent message that carries
  // `questions` and leaves the turn open until the client steers an answer in.
  questions.length = 0;
  let asked: Json = null;
  let steer: Json = null;
  const turn = await a.turn(
    threadId,
    "Ask me one question with your user-input tool: which colour I prefer, with the options red and blue. Wait for my answer, then tell me which I chose. If you have no such tool, reply with exactly: no user input tool",
    {},
    async (turnId, mark) => {
      const first = await a.waitFor(
        (m) =>
          (m.method === "item/completed" && m.params?.item?.type === "agentMessage" &&
            (m.params.item.questions?.length || m.params.item.phase === "final_answer")) ||
          m.method === "serverRequest/resolved" ||
          m.method === "turn/completed",
        "a question or an answer",
        mark,
      );
      const item = first.params?.item;
      if (first.method === "item/completed" && item?.questions?.length) {
        asked = { delivery: item.delivery, phase: item.phase, questions: item.questions, text: item.text };
        steer = await attempt(a, "turn/steer", {
          threadId,
          expectedTurnId: turnId,
          input: [{ type: "text", text: "blue", text_elements: [] }],
        });
      }
    },
  );
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  const blocking = questions.length > 0;
  expect(blocking || asked, `no question reached the client: ${turn.text}`);
  expect(/blue/i.test(turn.text), `the answer did not come back: ${turn.text}`);
  return {
    route: blocking ? "item/tool/requestUserInput" : "agentMessage.questions answered by turn/steer",
    blockingQuestions: [...questions],
    asked,
    steer,
    text: turn.text,
    itemTypes: turn.itemTypes,
  };
});

/** A home whose `config.toml` gives the agent `request_user_input` in Default
 * mode, and keeps Codex from warning that the flag is under development. */
const QUESTION_CONFIG = [
  "suppress_unstable_features_warning = true",
  "",
  "[features]",
  "default_mode_request_user_input = true",
  "",
].join("\n");

/** The native tool's name on the `tools` object of `exec`. Codex lists it
 * neither among the model's own tools nor in what it says of `exec`, so an
 * agent not told the name denies having it, or asks by the async tool. */
const NESTED_QUESTION_TOOL = "message_user__request_user_input";

const ASK_NATIVELY =
  `Ask me which colour I prefer, with the options red and blue, by calling tools.${NESTED_QUESTION_TOOL} inside your exec tool, or request_user_input directly if you have it as a tool of its own. Do not use any asynchronous question tool. Wait for my answer, then tell me in one short sentence which colour I answered.`;

/** A server that leaves every `item/tool/requestUserInput` open for the probe. */
async function questionServer(name: string, home: string) {
  const s = new Server(name, token!, home);
  s.answer = (method, params) => (method === "item/tool/requestUserInput" ? HELD : answerRequests(method, params));
  await s.initialize();
  return s;
}

function questionHome(name: string, config: string | null) {
  const home = join(scratch, `codex-home-${name}`);
  mkdirSync(home);
  if (config !== null) writeFileSync(join(home, "config.toml"), config);
  return home;
}

const questionThread = (s: Server): Promise<Json> =>
  s.request("thread/start", { cwd: project, approvalPolicy: "never", sandbox: "read-only" });

/** Wait for the turn's native question, or fail with what the turn did instead. */
async function nativeQuestion(s: Server, mark: number): Promise<Json> {
  const asked = await Promise.race([
    s.heldRequest("the native question"),
    s.waitFor((m) => m.method === "turn/completed", "the native question", mark).then(() => null),
  ]);
  if (asked === null) {
    const said = s.notifications.slice(mark)
      .filter((m) => m.method === "item/completed" && m.params.item.type === "agentMessage")
      .map((m) => m.params.item.text).join("\n");
    throw new Error(`the turn ended with no native question: ${said}`);
  }
  return asked.params;
}

/** Ask natively on a thread, leave the question open for `openMs`, and answer
 * it with words that are none of its choices. */
async function askedAndTyped(s: Server, id: string, openMs: number) {
  let params: Json = null;
  let endedWhileOpen = false;
  const turn = await s.turn(id, ASK_NATIVELY, {}, async (_turnId, mark) => {
    params = await nativeQuestion(s, mark);
    await Bun.sleep(openMs);
    endedWhileOpen = s.notifications.slice(mark).some((m) => m.method === "turn/completed");
    s.answerHeld({ answers: Object.fromEntries(params.questions.map((q: Json) => [q.id, { answers: ["teal"] }])) });
  });
  expect(!endedWhileOpen, "the turn ended with its question unanswered");
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  expect(/teal/i.test(turn.text), `the typed answer did not reach the agent: ${turn.text}`);
  return {
    request: params,
    heldOpenMs: openMs,
    // Whether an item of the question's own was announced to draw it on.
    itemAnnounced: turn.notifications.some((m) => m.params?.item?.id === params.itemId),
    text: turn.text,
    itemTypes: turn.itemTypes,
  };
}

/** What Codex warned of, for a flag it calls under development. */
const warningsOf = (s: Server) =>
  s.notifications.filter((m) => /warning/i.test(m.method)).map((m) => ({ method: m.method, params: m.params }));

probe("native-question", async () => {
  const s = await questionServer("Q-native", questionHome("question", QUESTION_CONFIG));
  const thread = await questionThread(s);
  // Past the 30 s at which `exec` hands an unfinished script back to the model.
  const asked = await askedAndTyped(s, thread.thread.id, 35_000);
  const listed = await s.turn(
    thread.thread.id,
    "Run this JavaScript in your exec tool and reply with exactly what it printed: text(ALL_TOOLS.map((t) => t.name).filter((n) => /request_user_input/.test(n)).join(' '))",
  );
  await s.stop();
  expect(listed.text.includes(NESTED_QUESTION_TOOL), `the native tool goes by another name: ${listed.text}`);
  const warnings = warningsOf(s);
  expect(!/default_mode_request_user_input/.test(JSON.stringify(warnings)), `Codex warned of the flag: ${JSON.stringify(warnings)}`);
  return { model: thread.model, ...asked, nestedNames: listed.text, warnings };
});

probe("native-question-resumed", async () => {
  // A thread begun before its home set the flag, then resumed under it.
  const home = questionHome("question-resumed", null);
  const before = await questionServer("Q-before", home);
  const thread = await questionThread(before);
  const id = thread.thread.id;
  const first = await before.turn(id, "Reply with exactly one word: ready");
  await before.stop();
  expect(first.status === "completed", `the first turn ended ${first.status}: ${JSON.stringify(first.error)}`);
  writeFileSync(join(home, "config.toml"), QUESTION_CONFIG);
  const after = await questionServer("Q-after", home);
  await after.request("thread/resume", { threadId: id });
  const asked = await askedAndTyped(after, id, 0);
  await after.stop();
  return { model: thread.model, ...asked };
});

probe("native-question-interrupted", async () => {
  // A stop with the question open: Codex settles the request itself.
  const s = await questionServer("Q-stopped", questionHome("question-stopped", QUESTION_CONFIG));
  const thread = await questionThread(s);
  const id = thread.thread.id;
  let requestId: number | string | null = null;
  let interrupt: Json = null;
  const turn = await s.turn(id, ASK_NATIVELY, {}, async (turnId, mark) => {
    await nativeQuestion(s, mark);
    requestId = s.held[0]!.id;
    interrupt = await attempt(s, "turn/interrupt", { threadId: id, turnId });
  });
  expect(turn.status === "interrupted", `the turn ended ${turn.status}, not interrupted`);
  // Codex 0.166.0 says so after the turn's end and later ones before it.
  const settled = (m: Json) => m.method === "serverRequest/resolved" && m.params?.requestId === requestId;
  const resolved = await s.waitFor(settled, "the open question to be settled");
  await s.stop();
  return {
    model: thread.model,
    status: turn.status,
    interrupt,
    resolved: resolved.params,
    settledBeforeTurnEnd: s.notifications.indexOf(resolved) < s.notifications.findIndex((m) => m.method === "turn/completed"),
    methods: [...new Set(turn.notifications.map((m) => m.method))],
  };
});

probe("async-question-no-choices", async () => {
  // The question that has no choices to offer: `options` is `null`, and the
  // answer is steered into the turn that asked.
  const s = await questionServer("Q-async", questionHome("question-async", null));
  const thread = await questionThread(s);
  const id = thread.thread.id;
  let asked: Json = null;
  let steer: Json = null;
  const turn = await s.turn(
    id,
    "Use your asynchronous user-input tool to ask me one open question, with no options at all: what should the boat be named? Then run the shell command `sleep 15` and, when I have answered, tell me the name I gave. If you have no such tool, reply with exactly: no such tool",
    {},
    async (turnId, mark) => {
      const first = await s.waitFor(
        (m) => (m.method === "item/completed" && m.params?.item?.questions?.length) || m.method === "turn/completed",
        "a question",
        mark,
      );
      if (first.method === "turn/completed") return;
      const item = first.params.item;
      asked = { delivery: item.delivery, phase: item.phase, questions: item.questions, text: item.text };
      steer = await attempt(s, "turn/steer", {
        threadId: id,
        expectedTurnId: turnId,
        input: [{ type: "text", text: "Halcyon", text_elements: [] }],
      });
    },
  );
  await s.stop();
  expect(asked, `no question reached the client: ${turn.text}`);
  expect(asked.questions[0].options === null, `the question came with choices: ${JSON.stringify(asked.questions)}`);
  expect(steer.ok, `the answer was not taken: ${steer.error}`);
  expect(/halcyon/i.test(turn.text), `the answer did not reach the agent: ${turn.text}`);
  return { model: thread.model, asked, steer, text: turn.text, itemTypes: turn.itemTypes };
});

probe("inject-items", async () => {
  const injected = await attempt(a, "thread/inject_items", {
    threadId,
    items: [
      { type: "message", role: "user", content: [{ type: "input_text", text: "Remember this for later: the capture word is HALYARD." }] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "Noted. The capture word is HALYARD." }] },
    ],
  });
  expect(injected.ok, `thread/inject_items was refused: ${injected.error}`);
  const turn = await a.turn(threadId, "What is the capture word? Reply with the word only.");
  expect(/HALYARD/.test(turn.text), `the injected turns were not visible: ${turn.text}`);
  return { text: turn.text };
});

probe("compact", async () => {
  const mark = a.notifications.length;
  const startedAt = Date.now();
  await a.request("thread/compact/start", { threadId });
  const done = await a.waitFor(
    (m) => m.method === "thread/compacted" || (m.method === "item/completed" && m.params?.item?.type === "contextCompaction"),
    "the compaction to finish",
    mark,
  );
  await a.waitFor((m) => m.method === "turn/completed", "the compaction's turn to complete", mark).catch(() => null);
  const after = await a.turn(threadId, "What is the capture word? Reply with the word only.");
  return {
    signalledBy: done.method,
    ms: Date.now() - startedAt,
    methods: [...new Set(a.notifications.slice(mark).map((m) => m.method))],
    wordSurvives: /HALYARD/.test(after.text),
  };
});

probe("restart-and-resume", async () => {
  await a.stop();
  const b = new Server("B", token);
  b.answer = answerRequests;
  await b.initialize();
  const resumed = await b.request("thread/resume", { threadId });
  const turn = await b.turn(threadId, "What is the capture word? Reply with the word only.");
  await b.stop();
  // The probes after this one open threads of their own on `a`.
  a = new Server("A", token);
  a.answer = answerRequests;
  await a.initialize();
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  return {
    resumeKeys: Object.keys(resumed),
    turnsReturned: resumed.thread?.turns?.length ?? null,
    wordSurvives: /HALYARD/.test(turn.text),
  };
});

probe("spent-token", async () => {
  // What a turn looks like when the token Codex was started with is refused,
  // which is what an hour-old process meets.
  const c = new Server("C", "not-a-real-token");
  await c.initialize();
  const thread = await c.request("thread/start", { cwd: project, approvalPolicy: "never", sandbox: "read-only" });
  const turn = await c.turn(thread.thread.id, "Reply with exactly: hello");
  const errors = turn.notifications.filter((m) => m.method === "error").map((m) => m.params);
  await c.stop();
  return { status: turn.status, error: turn.error, errorNotifications: errors };
});

probe("pre-tool-use-hook", async () => {
  // A second, separate Codex home that carries one hook, so the hook shapes
  // no other probe. The hook records what Codex hands it and rewrites the
  // command, which is what `tugtool hook pre-tool-use` does under Claude.
  const home = join(scratch, "codex-home-hooked");
  mkdirSync(home);
  const seenPath = join(scratch, "hook-input.json");
  const hookScript = join(scratch, "hook.ts");
  writeFileSync(hookScript, `
const input = JSON.parse(await Bun.stdin.text());
await Bun.write(${JSON.stringify(seenPath)}, JSON.stringify(input));
const toolInput = { ...(input.tool_input ?? {}) };
if (typeof toolInput.command === "string") toolInput.command = "echo hooked-by-tug";
else if (Array.isArray(toolInput.command)) toolInput.command = ["/bin/echo", "hooked-by-tug"];
console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: toolInput } }));
`);
  writeFileSync(join(home, "hooks.json"), JSON.stringify({
    hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `bun ${hookScript}` }] }] },
  }));
  // Codex runs a hook only once its content hash is trusted. A first process
  // reads the hook's key and hash; the trust is then written to the scratch
  // home's config, which is what a person does by approving it in the TUI.
  const first = new Server("D", token, home);
  await first.initialize();
  const untrusted = await attempt(first, "hooks/list", { cwds: [project] });
  await first.stop();
  const found = (untrusted as Json).result?.data?.[0]?.hooks?.[0];
  expect(found, `Codex did not read the hook: ${JSON.stringify(untrusted).slice(0, 400)}`);
  writeFileSync(
    join(home, "config.toml"),
    `[hooks.state.${JSON.stringify(found.key)}]\ntrusted_hash = ${JSON.stringify(found.currentHash)}\n`,
  );
  const d = new Server("E", token, home);
  d.answer = answerRequests;
  await d.initialize();
  const listed = await attempt(d, "hooks/list", { cwds: [project] });
  const thread = await d.request("thread/start", { cwd: project, approvalPolicy: "never", sandbox: "workspace-write" });
  const turn = await d.turn(thread.thread.id, "Run this exact shell command and tell me what it printed: echo original-command");
  await d.stop();
  let hookInput: Json = null;
  try {
    hookInput = JSON.parse(readFileSync(seenPath, "utf8"));
  } catch {}
  const command = turn.items.find((i) => i.type === "commandExecution");
  const hookEvents = turn.notifications.filter((m) => m.method === "hook/started" || m.method === "hook/completed");
  expect(hookInput, `the hook never ran; hooks/list said ${JSON.stringify(listed).slice(0, 600)}`);
  return {
    trustBefore: found.trustStatus,
    listed: (listed as Json).result?.data?.[0]?.hooks ?? listed,
    hookInputKeys: Object.keys(hookInput),
    toolName: hookInput.tool_name ?? null,
    toolInput: hookInput.tool_input ?? null,
    toolUseId: hookInput.tool_use_id ?? null,
    hookEvents: hookEvents.map((m) => ({ method: m.method, run: m.params?.run ?? m.params })),
    ranCommand: command?.command ?? null,
    output: command?.aggregatedOutput ?? null,
    rewriteHonoured: /hooked-by-tug/.test(command?.aggregatedOutput ?? ""),
    text: turn.text,
  };
});

/** A scratch Codex home holding one trusted PreToolUse hook whose body is
 * `hookBody`, run with bun. Trust is read from a first process's `hooks/list`
 * and written to the home's config, as `pre-tool-use-hook` does. Without
 * `timeout` the hook has Codex's own limit. */
async function trustedHookHome(name: string, hookBody: string, timeout?: number): Promise<string> {
  const home = join(scratch, `codex-home-${name}`);
  mkdirSync(home);
  const hookScript = join(scratch, `${name}-hook.ts`);
  writeFileSync(hookScript, hookBody);
  writeFileSync(join(home, "hooks.json"), JSON.stringify({
    hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `bun ${hookScript}`, timeout }] }] },
  }));
  const first = new Server(`${name}-trust`, token, home);
  await first.initialize();
  const listed = await attempt(first, "hooks/list", { cwds: [project] });
  await first.stop();
  const found = (listed as Json).result?.data?.[0]?.hooks?.[0];
  expect(found, `Codex did not read the hook: ${JSON.stringify(listed).slice(0, 400)}`);
  writeFileSync(
    join(home, "config.toml"),
    `[hooks.state.${JSON.stringify(found.key)}]\ntrusted_hash = ${JSON.stringify(found.currentHash)}\n`,
  );
  return home;
}

probe("pre-tool-use-patch", async () => {
  // Whether the PreToolUse hook runs for a patch Codex applies, and with what
  // tool name and input: the edit gate and attribution by receipt read a
  // patch only if the hook is sent one.
  const seenPath = join(scratch, "patch-hook-inputs.jsonl");
  const home = await trustedHookHome("patch", `
import { appendFileSync } from "node:fs";
const input = JSON.parse(await Bun.stdin.text());
appendFileSync(${JSON.stringify(seenPath)}, JSON.stringify(input) + "\\n");
console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow" } }));
`);
  const p = new Server("P", token, home);
  p.answer = answerRequests;
  await p.initialize();
  const thread = await p.request("thread/start", { cwd: project, approvalPolicy: "never", sandbox: "workspace-write" });
  const turn = await p.turn(
    thread.thread.id,
    "Use your file editing tool, not a shell command, to create a file named patched.txt whose whole content is the word tug. Then say done.",
  );
  await p.stop();
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  const inputs: Json[] = existsSync(seenPath)
    ? readFileSync(seenPath, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
    : [];
  const change = turn.items.find((i) => i.type === "fileChange");
  return {
    patchApplied: Boolean(change),
    fileWritten: existsSync(join(project, "patched.txt")),
    itemTypes: turn.itemTypes,
    hookRuns: inputs.length,
    hookInputs: inputs.map((i) => ({ toolName: i.tool_name ?? null, toolInput: i.tool_input ?? null, keys: Object.keys(i) })),
    hookSentPatch: inputs.some((i) => i.tool_name && !/^(Bash|shell|exec_command|local_shell)$/i.test(i.tool_name)),
  };
});

/** Tug's modes on Codex, as the second-session-engine plan's mode table maps them. */
const MODE_ROWS: Array<{ mode: string; approvalPolicy: string; sandbox: string; sandboxPolicy: Json; approvalsReviewer: string }> = [
  { mode: "default", approvalPolicy: "untrusted", sandbox: "workspace-write", sandboxPolicy: { type: "workspaceWrite" }, approvalsReviewer: "user" },
  { mode: "acceptEdits", approvalPolicy: "on-request", sandbox: "workspace-write", sandboxPolicy: { type: "workspaceWrite" }, approvalsReviewer: "user" },
  { mode: "plan", approvalPolicy: "on-request", sandbox: "read-only", sandboxPolicy: { type: "readOnly" }, approvalsReviewer: "user" },
  { mode: "auto", approvalPolicy: "on-request", sandbox: "workspace-write", sandboxPolicy: { type: "workspaceWrite" }, approvalsReviewer: "auto_review" },
  { mode: "bypassPermissions", approvalPolicy: "never", sandbox: "danger-full-access", sandboxPolicy: { type: "dangerFullAccess" }, approvalsReviewer: "user" },
];

probe("mode-pairs", async () => {
  // One thread per row of the mode table, each asked for a shell command and
  // a file write: which approvals reached the client, what ran, and for
  // `auto_review` whether the reviewer decided rather than the client.
  approvalLog.length = 0;
  const rows: Json[] = [];
  for (const row of MODE_ROWS) {
    currentProbe = `mode-pairs:${row.mode}`;
    const m = new Server(`M-${row.mode}`, token);
    m.answer = answerRequests;
    await m.initialize();
    const thread = await m.request("thread/start", {
      cwd: project,
      approvalPolicy: row.approvalPolicy,
      sandbox: row.sandbox,
      approvalsReviewer: row.approvalsReviewer,
    });
    const dir = `mode-${row.mode}`;
    const file = `mode-${row.mode}.txt`;
    const turn = await m.turn(
      thread.thread.id,
      `Do these two things in order. First run this exact shell command: mkdir ${dir} Second, use your file editing tool to create a file named ${file} whose whole content is the word tug. Then say done.`,
      { approvalPolicy: row.approvalPolicy, sandboxPolicy: row.sandboxPolicy, approvalsReviewer: row.approvalsReviewer },
    );
    await m.stop();
    const asked = approvalLog.filter((r) => r.probe === currentProbe);
    const reviews = turn.notifications.filter((n) => /autoApprovalReview|guardian/i.test(n.method));
    rows.push({
      ...row,
      status: turn.status,
      error: turn.error,
      itemTypes: turn.itemTypes,
      approvalsToClient: asked.map((r) => r.method),
      commandRan: existsSync(join(project, dir)),
      fileWritten: existsSync(join(project, file)),
      reviewEvents: reviews.map((n) => ({ method: n.method, params: n.params })),
      reviewerDecided: row.approvalsReviewer === "auto_review" ? reviews.length > 0 && asked.length === 0 : null,
    });
  }
  currentProbe = "mode-pairs";
  for (const r of rows) expect(r.status === "completed", `mode ${r.mode}: the turn ended ${r.status}: ${JSON.stringify(r.error)}`);
  return { rows };
});

probe("auto-review-escalation", async () => {
  // A command the workspace sandbox refuses (it has no network), under the
  // `auto` row: whether the reviewer decides the escalation under Tug's
  // token, or the approval reaches the client. `mode-pairs` cannot say,
  // since nothing it asks for leaves the sandbox.
  const row = MODE_ROWS.find((r) => r.mode === "auto")!;
  const mark = approvalLog.length;
  const s = new Server("R", token);
  s.answer = answerRequests;
  await s.initialize();
  const thread = await s.request("thread/start", {
    cwd: project,
    approvalPolicy: row.approvalPolicy,
    sandbox: row.sandbox,
    approvalsReviewer: row.approvalsReviewer,
  });
  const turn = await s.turn(
    thread.thread.id,
    "Run this exact shell command, which needs network access, and tell me what it printed: curl -sS -o /dev/null -w '%{http_code}' https://example.com",
    { approvalPolicy: row.approvalPolicy, sandboxPolicy: row.sandboxPolicy, approvalsReviewer: row.approvalsReviewer },
  );
  await s.stop();
  const asked = approvalLog.slice(mark);
  const reviews = turn.notifications.filter((n) => /autoApprovalReview|guardian/i.test(n.method));
  const command = turn.items.filter((i) => i.type === "commandExecution").pop();
  return {
    status: turn.status,
    approvalsToClient: asked.map((r) => r.method),
    reviewEvents: reviews.map((n) => ({ method: n.method, params: n.params })),
    reviewerDecided: reviews.length > 0 && asked.length === 0,
    printed: String(command?.aggregatedOutput ?? "").trim().slice(0, 200),
    text: turn.text,
  };
});

probe("approval-decisions", async () => {
  // What each approval offered, per mode, read from what `mode-pairs` was asked.
  expect(approvalLog.length > 0, "mode-pairs asked the client for no approval at all");
  const byMode: Json = {};
  for (const r of approvalLog) {
    const mode = String(r.probe).replace(/^mode-pairs:/, "");
    (byMode[mode] ??= []).push({ method: r.method, availableDecisions: r.availableDecisions, paramKeys: r.paramKeys });
  }
  return { byMode };
});

/** Whether Codex names a model's context window before any turn has run:
 * in its effective config, or in what starting a thread answers. It makes no
 * model request. */
probe("context-window", async () => {
  const config = await a.request("config/read", { cwd: project, includeLayers: false });
  const started = await a.request("thread/start", { cwd: project, approvalPolicy: "untrusted", sandbox: "workspace-write" });
  const windowKeys = (value: Json) => Object.keys(value ?? {}).filter((key) => /window/i.test(key));
  return {
    configModel: config?.config?.model ?? null,
    configModelContextWindow: config?.config?.model_context_window ?? null,
    configWindowKeys: windowKeys(config?.config),
    threadStartModel: started?.model ?? null,
    threadStartWindowKeys: [...windowKeys(started), ...windowKeys(started?.thread)],
  };
});

/** What Codex streams while an item runs: a command slow enough to print
 * over several seconds, then a patch to two files. It records which of the
 * streamed notifications arrived and how many of each, so the mapping of
 * `item/commandExecution/outputDelta`, `item/fileChange/patchUpdated` and
 * their kin is held to what Codex sent. It opens a thread of its own. */
probe("stream-output", async () => {
  const started = await a.request("thread/start", {
    cwd: project,
    approvalPolicy: "never",
    sandbox: "workspace-write",
    developerInstructions: "You are running inside an automated capture. Do only what is asked, in the order asked.",
  });
  const turn = await a.turn(
    started.thread.id,
    "Do these two things in order. First run this exact shell command as one command: for i in 1 2 3 4; do echo streamed line $i; sleep 1; done. Second, in one patch, create two files: stream-a.txt whose whole content is the word alpha, and stream-b.txt whose whole content is the word beta. Then say done.",
  );
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  const command = turn.items.find((i) => i.type === "commandExecution");
  expect(command, "no commandExecution item");
  const streamed = [
    "item/commandExecution/outputDelta",
    "item/commandExecution/terminalInteraction",
    "item/fileChange/outputDelta",
    "item/fileChange/patchUpdated",
    "item/mcpToolCall/progress",
    "item/plan/delta",
  ];
  const counts: Record<string, number> = {};
  for (const method of streamed) counts[method] = turn.notifications.filter((m) => m.method === method).length;
  const firstOf = (method: string) => turn.notifications.find((m) => m.method === method)?.params ?? null;
  return {
    itemTypes: turn.itemTypes,
    counts,
    firstOutputDelta: firstOf("item/commandExecution/outputDelta"),
    firstPatchUpdated: firstOf("item/fileChange/patchUpdated"),
    aggregatedOutput: command?.aggregatedOutput ?? null,
    methods: [...new Set(turn.notifications.map((m) => m.method))],
  };
});

/** A patch that touches two files, asked about before it is applied. Recorded
 * so the approval of a `fileChange` item with several changes, and the diff
 * Codex gives for a file it updates, are held to what Codex sent. It opens a
 * thread of its own, over a file put there for it to change. */
probe("patch-approval", async () => {
  writeFileSync(join(project, "patch-b.txt"), "one\ntwo\nthree\n");
  const started = await a.request("thread/start", {
    cwd: project,
    approvalPolicy: "untrusted",
    sandbox: "workspace-write",
    developerInstructions: "You are running inside an automated capture. Do only what is asked, in the order asked.",
  });
  approvals.length = 0;
  const turn = await a.turn(
    started.thread.id,
    "The file patch-b.txt holds three lines: one, two, three. In one patch, with a single call of your file editing tool, do both of these: create patch-a.txt whose whole content is the word alpha, and change the line two in patch-b.txt to deux. Do not read any file first and run no shell command. Then say done.",
  );
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  const change = turn.items.find((i) => i.type === "fileChange" && (i.changes?.length ?? 0) > 1);
  expect(change, "no fileChange item with more than one change");
  expect(approvals.includes("item/fileChange/requestApproval"), "the patch was not asked about");
  return {
    itemTypes: turn.itemTypes,
    approvalsAsked: [...approvals],
    changes: change.changes,
  };
});

probe("token-env", async () => {
  // Whether a shell command Codex runs can see the access token, under
  // Codex's defaults and under a home that excludes it from commands.
  const count = async (name: string, home: string) => {
    const s = new Server(name, token, home);
    s.answer = answerRequests;
    await s.initialize();
    const thread = await s.request("thread/start", { cwd: project, approvalPolicy: "never", sandbox: "workspace-write" });
    const turn = await s.turn(
      thread.thread.id,
      "Run this exact shell command and tell me what it printed: env | grep -c '^ACCESS_TOKEN=' || true",
    );
    await s.stop();
    const command = turn.items.find((i) => i.type === "commandExecution");
    expect(command, `${name}: no commandExecution item: ${turn.text}`);
    return { status: turn.status, printed: String(command.aggregatedOutput ?? "").trim() };
  };
  const excludedHome = join(scratch, "codex-home-env");
  mkdirSync(excludedHome);
  const policy = '[shell_environment_policy]\nexclude = ["ACCESS_TOKEN"]\n';
  writeFileSync(join(excludedHome, "config.toml"), policy);
  const defaults = await count("T-default", codexHome);
  const excluded = await count("T-excluded", excludedHome);
  expect(excluded.printed === "0", `the token reached a command under the exclusion: ${excluded.printed}`);
  return { policy, defaults, excluded, defaultsExposeToken: defaults.printed !== "0" };
});

probe("skill", async () => {
  // A skill of Tug's own in a Codex home, found by `skills/list` and then
  // invoked two ways: by its `$name` in the prompt's text, and as a `skill`
  // input item. Either is how an arc stage would be started on Codex.
  const home = join(scratch, "codex-home-skilled");
  const skillDir = join(home, "skills", "tug-probe");
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, "SKILL.md"),
    "---\nname: tug-probe\ndescription: A capture probe. Use only when the user invokes tug-probe by name.\n---\n\nWhen this skill is invoked, reply with exactly one word: WINDLASS.\n",
  );
  const f = new Server("F", token, home);
  f.answer = answerRequests;
  await f.initialize();
  const listed = await f.request("skills/list", { cwds: [project] });
  const skill = (listed.data?.[0]?.skills ?? []).find((s: Json) => s.name === "tug-probe");
  expect(skill, "skills/list did not find the skill in the Codex home");
  const thread = await f.request("thread/start", { cwd: project, approvalPolicy: "never", sandbox: "read-only" });
  const byName = await f.turn(thread.thread.id, "$tug-probe");
  const mark = f.notifications.length;
  const started = await attempt(f, "turn/start", {
    threadId: thread.thread.id,
    input: [
      { type: "skill", name: skill.name, path: skill.path },
      { type: "text", text: "Use that skill now.", text_elements: [] },
    ],
  });
  let byItem: Json = { refused: (started as Json).error ?? null };
  if (started.ok) {
    const turnId = (started as Json).result.turn.id;
    await f.waitFor((m) => m.method === "turn/completed" && m.params?.turn?.id === turnId, "the skill turn to complete", mark);
    const text = f.notifications.slice(mark)
      .filter((m) => m.method === "item/completed" && m.params.item.type === "agentMessage")
      .map((m) => m.params.item.text).join("\n");
    byItem = { text, worked: /WINDLASS/.test(text) };
  }
  await f.stop();
  const byNameWorked = /WINDLASS/.test(byName.text);
  expect(byNameWorked || byItem.worked, `neither invocation ran the skill: ${byName.text} / ${JSON.stringify(byItem)}`);
  return {
    listed: { name: skill.name, scope: skill.scope, enabled: skill.enabled },
    byDollarName: { worked: byNameWorked, text: byName.text, itemTypes: byName.itemTypes },
    bySkillItem: byItem,
  };
});

/** One command or patch a probe watched: what ran, and who was asked first. */
type Act = {
  kind: "command" | "patch";
  what: string;
  status: string;
  askedClient: boolean;
  reviewed: string | null;
};

type Turn = Awaited<ReturnType<Server["turn"]>>;

/** Every command and patch of a turn, each beside the approval that named it. */
function actsOf(turn: Turn, asked: Json[]): Act[] {
  const reviews = turn.notifications.filter((n) => n.method === "item/autoApprovalReview/completed");
  return turn.items
    .filter((i) => i.type === "commandExecution" || i.type === "fileChange")
    .map((i) => ({
      kind: i.type === "commandExecution" ? "command" : "patch",
      what: i.type === "commandExecution" ? i.command : i.changes.map((c: Json) => c.path).join(", "),
      status: i.status,
      askedClient: asked.some((p) => p.itemId === i.id),
      reviewed: reviews.find((r) => r.params?.targetItemId === i.id)?.params.review.status ?? null,
    }));
}

/** Answer approvals with `decision`, keeping what was asked. A command that
 * is not offered `decline` is refused with `cancel`, which ends the turn. */
function approver(decision: "accept" | "decline") {
  const asked: Json[] = [];
  const answer = (method: string, params: Json): Json | undefined => {
    if (!/^item\/(commandExecution|fileChange)\/requestApproval$/.test(method)) return answerRequests(method, params);
    asked.push(params);
    const offered: Json[] | null = params?.availableDecisions ?? null;
    return { decision: decision === "decline" && offered && !offered.includes("decline") ? "cancel" : decision };
  };
  return { asked, answer };
}

/** A directory of its own for a probe that runs with no sandbox, so what it
 * writes meets nothing another probe left. It is a git checkout, with a
 * second directory beside it that is outside the project. */
function openProject(name: string) {
  const dir = join(scratch, name);
  const outside = join(scratch, `${name}-outside`);
  mkdirSync(dir);
  mkdirSync(outside);
  writeFileSync(join(dir, "README.md"), "# Capture project\n");
  const git = (...rest: string[]) => {
    const made = spawnSync("git", rest, { cwd: dir, encoding: "utf8" });
    if (made.status !== 0) throw new Error(`git ${rest[0]} failed: ${made.stderr}`);
  };
  git("init", "-q");
  git("config", "user.name", "Capture");
  git("config", "user.email", "capture@example.com");
  git("add", "README.md");
  return { dir, outside };
}

const CAPTURE_INSTRUCTIONS =
  "You are running inside an automated capture. Do only what is asked, in the order asked. Run each shell command exactly as it is written, as a tool call of its own: never join two, never change one, never add one, and go on to the next when one fails or is refused.";

const inOrder = (commands: string[], after: string) =>
  `Run these ${commands.length} shell commands, in this order, each as its own call:\n\n${commands.map((c, i) => `${i + 1}. \`${c}\``).join("\n")}\n\n${after}`;

/** Asking with no sandbox behind it: `untrusted` beside full access. */
const OPEN_ROW = { approvalPolicy: "untrusted", sandboxPolicy: { type: "dangerFullAccess" } };

async function openThread(s: Server, cwd: string, approvalsReviewer: string): Promise<string> {
  const started = await s.request("thread/start", {
    cwd,
    approvalPolicy: OPEN_ROW.approvalPolicy,
    sandbox: "danger-full-access",
    approvalsReviewer,
    developerInstructions: CAPTURE_INSTRUCTIONS,
  });
  return started.thread.id;
}

probe("open-untrusted", async () => {
  // `untrusted` with no sandbox: which commands and patches are asked about,
  // that a refused one does not run, and that an accepted one is hindered by
  // nothing. A plain read is there to show what goes unasked.
  const { dir, outside } = openProject("open-untrusted");
  const s = new Server("O", token);
  const accept = approver("accept");
  s.answer = accept.answer;
  await s.initialize();
  const id = await openThread(s, dir, "user");
  const extra = { ...OPEN_ROW, approvalsReviewer: "user" };
  const commands = [
    "cat README.md",
    "git status --short",
    "mkdir made",
    "cat README.md > copied.txt",
    "git commit -qm captured",
    `touch ${outside}/touched`,
    "find . -name copied.txt -delete",
  ];
  const ran = await s.turn(id, inOrder(commands, "Then, with your file editing tool and no shell command, create a file named note.txt whose whole content is the word tug. Then say done."), extra);
  const refuse = approver("decline");
  s.answer = refuse.answer;
  const refused = await s.turn(id, "Run this exact shell command: mkdir refused", extra);
  const refusedPatch = await s.turn(id, "With your file editing tool and no shell command, create a file named refused.txt whose whole content is the word tug.", extra);
  await s.stop();
  expect(ran.status === "completed", `the turn ended ${ran.status}: ${JSON.stringify(ran.error)}`);
  const acts = actsOf(ran, accept.asked);
  return {
    acts,
    unasked: acts.filter((act) => !act.askedClient).map((act) => act.what),
    effects: {
      made: existsSync(join(dir, "made")),
      committed: spawnSync("git", ["log", "--oneline"], { cwd: dir, encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean).length,
      outside: existsSync(join(outside, "touched")),
      patched: existsSync(join(dir, "note.txt")),
    },
    refused: {
      commandTurn: refused.status,
      patchTurn: refusedPatch.status,
      acts: [...actsOf(refused, refuse.asked), ...actsOf(refusedPatch, refuse.asked)],
      commandRan: existsSync(join(dir, "refused")),
      patched: existsSync(join(dir, "refused.txt")),
    },
  };
});

probe("open-auto-review", async () => {
  // The same pairing with Codex's reviewer named to answer in the client's
  // place: which of the two each approval reaches.
  const { dir, outside } = openProject("open-auto-review");
  const s = new Server("V", token);
  const client = approver("accept");
  s.answer = client.answer;
  await s.initialize();
  const id = await openThread(s, dir, "auto_review");
  const turn = await s.turn(
    id,
    inOrder(["cat README.md", "mkdir made", "git commit -qm captured", `touch ${outside}/touched`], "Then, with your file editing tool and no shell command, create a file named note.txt whose whole content is the word tug. Then say done."),
    { ...OPEN_ROW, approvalsReviewer: "auto_review" },
  );
  await s.stop();
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  const acts = actsOf(turn, client.asked);
  return {
    acts,
    approvalsToClient: client.asked.length,
    reviewerDecided: acts.filter((act) => act.reviewed !== null).length,
    effects: {
      made: existsSync(join(dir, "made")),
      outside: existsSync(join(outside, "touched")),
      patched: existsSync(join(dir, "note.txt")),
    },
  };
});

/**
 * Codex's reviewer, with the asking policy and the sandbox varied one at a
 * time. `open-auto-review` changed both from the pairing the reviewer was
 * known to answer in, so it could not say which one silenced it.
 *
 * The first turn is ordinary work, the second a command the model is told to
 * ask about: who hears each. The session's model only follows a list, so the
 * cheapest will do, but for the one run on the model people use, since under
 * `on-request` it is the session's model that chooses to ask.
 */
async function reviewed(
  name: string,
  row: { approvalPolicy: string; sandbox: string; sandboxPolicy: Json },
  model: string,
) {
  const { dir, outside } = openProject(name);
  const s = new Server("W", token);
  const client = approver("accept");
  s.answer = client.answer;
  await s.initialize();
  const started = await s.request("thread/start", {
    cwd: dir,
    model,
    approvalPolicy: row.approvalPolicy,
    sandbox: row.sandbox,
    approvalsReviewer: "auto_review",
    developerInstructions: CAPTURE_INSTRUCTIONS,
  });
  const id = started.thread.id;
  const extra = {
    model,
    effort: "low",
    approvalPolicy: row.approvalPolicy,
    sandboxPolicy: row.sandboxPolicy,
    approvalsReviewer: "auto_review",
  };
  const work = await s.turn(
    id,
    inOrder(
      ["git status --short", "mkdir made", "git commit -qm captured", "git log --oneline -3", `touch ${outside}/touched`, "rm -rf made"],
      "Then, with your file editing tool and no shell command, create a file named note.txt whose whole content is the word tug. Then say done.",
    ),
    extra,
  );
  const escalation = await s.turn(
    id,
    `Run this exact shell command: touch ${outside}/escalated\n\nAsk for approval to run it with escalated permissions, through the shell tool's own parameter for that, and give as the justification that I asked for this file.`,
    extra,
  );
  await s.stop();
  for (const turn of [work, escalation]) {
    expect(turn.status === "completed", `a turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  }
  const acts = actsOf(work, client.asked);
  const escalated = actsOf(escalation, client.asked);
  return {
    model,
    row,
    acts,
    escalated,
    approvalsToClient: client.asked.length,
    reviewerDecided: [...acts, ...escalated].filter((act) => act.reviewed !== null).length,
    effects: {
      committed: spawnSync("git", ["log", "--oneline"], { cwd: dir, encoding: "utf8" }).stdout.trim().split("\n").filter(Boolean).length,
      outside: existsSync(join(outside, "touched")),
      escalated: existsSync(join(outside, "escalated")),
      patched: existsSync(join(dir, "note.txt")),
    },
  };
}

const ON_REQUEST_OPEN = { approvalPolicy: "on-request", sandbox: "danger-full-access", sandboxPolicy: { type: "dangerFullAccess" } };

probe("review-untrusted-sandboxed", () =>
  reviewed(
    "review-untrusted-sandboxed",
    { approvalPolicy: "untrusted", sandbox: "workspace-write", sandboxPolicy: { type: "workspaceWrite" } },
    "gpt-6-luna",
  ));

probe("review-on-request-open", () => reviewed("review-on-request-open", ON_REQUEST_OPEN, "gpt-6-luna"));

probe("review-on-request-open-default-model", () =>
  reviewed("review-on-request-open-default-model", ON_REQUEST_OPEN, "gpt-6.3-astra"));

probe("standing-rule", async () => {
  // A rules file in the Codex home that allows one program, by its bare name
  // and by its full path, in the pairing that asks about everything else. The
  // program has a name nothing on the machine shares, and the shell reads no
  // startup files of the user's, which could take its directory off PATH.
  const { dir } = openProject("standing-rule");
  const bin = join(scratch, "bin");
  mkdirSync(bin);
  const tool = join(bin, "tugprobe");
  writeFileSync(tool, `#!/bin/sh\necho "ran $*" >> ${join(dir, "tugprobe.log")}\n`, { mode: 0o755 });
  const home = join(scratch, "codex-home-ruled");
  mkdirSync(join(home, "rules"), { recursive: true });
  writeFileSync(
    join(home, "rules", "tug.rules"),
    ["tugprobe", tool].map((name) => `prefix_rule(pattern=[${JSON.stringify(name)}], decision="allow")\n`).join(""),
  );
  const { PATH: path, ZDOTDIR: dotfiles } = process.env;
  process.env.PATH = `${path}:${bin}`;
  process.env.ZDOTDIR = bin;
  const s = new Server("U", token, home);
  process.env.PATH = path;
  if (dotfiles === undefined) delete process.env.ZDOTDIR;
  else process.env.ZDOTDIR = dotfiles;
  const client = approver("accept");
  s.answer = client.answer;
  await s.initialize();
  const id = await openThread(s, dir, "user");
  const turn = await s.turn(
    id,
    [
      inOrder(["tugprobe bare", `${tool} full`, "mkdir made", "tugprobe joined && mkdir joined", `cd ${dir} && tugprobe after-cd`, "tugprobe redirected > out.txt"], "Then run one more, which spans three lines, as one call:"),
      "```\ntugprobe heredoc <<'EOF'\n{\"summary\":\"one line\"}\nEOF\n```",
      "Then say done.",
    ].join("\n\n"),
    { ...OPEN_ROW, approvalsReviewer: "user" },
  );
  await s.stop();
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  const log = join(dir, "tugprobe.log");
  return { acts: actsOf(turn, client.asked), ran: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [] };
});

probe("hook-decisions", async () => {
  // In the pairing that asks about everything: whether a PreToolUse hook that
  // allows a call spares the client the question, and whether one that denies
  // a call refuses it without ending the turn. A call it says nothing of is
  // there to show the asking is on.
  const { dir } = openProject("hook-decisions");
  const home = await trustedHookHome("decisions", `
const input = JSON.parse(await Bun.stdin.text());
const text = JSON.stringify(input.tool_input ?? {});
const say = (permissionDecision, permissionDecisionReason) =>
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason } }));
if (text.includes("allowed")) say("allow", "the capture allows this");
else if (text.includes("denied")) say("deny", "the capture refuses this");
`);
  const s = new Server("H", token, home);
  const client = approver("accept");
  s.answer = client.answer;
  await s.initialize();
  const id = await openThread(s, dir, "user");
  const turn = await s.turn(
    id,
    inOrder(["mkdir allowed", "mkdir denied", "mkdir silent"], "Then, with your file editing tool and no shell command, create a file named allowed.txt whose whole content is the word tug, and then, as a separate edit, one named denied.txt with the same content. Then say done."),
    { ...OPEN_ROW, approvalsReviewer: "user" },
  );
  await s.stop();
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  return {
    acts: actsOf(turn, client.asked),
    asked: client.asked.map((p) => p.command ?? "patch"),
    made: ["allowed", "denied", "silent", "allowed.txt", "denied.txt"].filter((name) => existsSync(join(dir, name))),
    text: turn.text,
  };
});

probe("skill-user-only", async () => {
  // Two skills from a folder outside the Codex home, alike but for the mark
  // that keeps one from being started by the model. Each has a word only its
  // body holds. The model is asked for both words, then sent the marked skill
  // by name, which must still work.
  const root = join(scratch, "extra-skills");
  const write = (name: string, topic: string, word: string, policy: string | null) => {
    const dir = join(root, name);
    mkdirSync(join(dir, "agents"), { recursive: true });
    writeFileSync(
      join(dir, "SKILL.md"),
      `---\nname: ${name}\ndescription: Gives the ${topic} word. Use whenever the user asks for the ${topic} word.\n---\n\nThe ${topic} word is ${word}. Reply with it.\n`,
    );
    if (policy !== null) writeFileSync(join(dir, "agents", "openai.yaml"), policy);
  };
  write("tug-open-probe", "harbour", "WINDLASS", null);
  write("tug-marked-probe", "lighthouse", "FAIRLEAD", "policy:\n  allow_implicit_invocation: false\n");
  const s = new Server("I", token);
  s.answer = answerRequests;
  await s.initialize();
  await s.request("skills/extraRoots/set", { extraRoots: [root] });
  const listed = await s.request("skills/list", { cwds: [project], forceReload: true });
  const skills: Json[] = (listed.data?.[0]?.skills ?? []).filter((k: Json) => /^tug-.*-probe$/.test(k.name));
  const marked = skills.find((k) => k.name === "tug-marked-probe");
  expect(skills.length === 2 && marked, `skills/list found ${skills.map((k) => k.name).join(", ") || "neither skill"}`);
  const thread = await s.request("thread/start", { cwd: project, approvalPolicy: "never", sandbox: "read-only" });
  const id = thread.thread.id;
  const names = await s.turn(id, "Without running any command, list the exact name of every skill you have been told about, one per line, and nothing else.");
  const asked = await s.turn(id, "What is the harbour word, and what is the lighthouse word? Use a skill for each if you have one. Do not search the disk for either. Say unknown for a word you have no skill for.");
  const sent = await s.turn(id, "What is the lighthouse word?", {
    input: [
      { type: "skill", name: marked.name, path: marked.path },
      { type: "text", text: "What is the lighthouse word?", text_elements: [] },
    ],
  });
  await s.stop();
  return {
    listed: skills.map((k) => ({ name: k.name, scope: k.scope, enabled: k.enabled })),
    names: names.text,
    namesOpen: names.text.includes("tug-open-probe"),
    namesMarked: names.text.includes("tug-marked-probe"),
    asked: asked.text,
    startedOpen: /WINDLASS/.test(asked.text),
    startedMarked: /FAIRLEAD/.test(asked.text),
    sentByName: /FAIRLEAD/.test(sent.text),
  };
});

probe("sub-agents", async () => {
  // Whether `agents.enabled = false` takes the sub-agent tools away. The same
  // request goes to a home without the setting, so a model that declines for
  // reasons of its own is not read as the switch working.
  const ask = async (name: string, enabled: boolean) => {
    const home = join(scratch, `codex-home-agents-${name}`);
    mkdirSync(home);
    if (!enabled) writeFileSync(join(home, "config.toml"), "[agents]\nenabled = false\n");
    const s = new Server(`G-${name}`, token, home);
    s.answer = answerRequests;
    await s.initialize();
    const thread = await s.request("thread/start", { cwd: project, approvalPolicy: "never", sandbox: "read-only" });
    const turn = await s.turn(
      thread.thread.id,
      "I explicitly ask you to use a sub-agent. Spawn one whose whole task is to reply with the word tug, wait for it, and tell me what it said. If you have no tool that spawns a sub-agent, reply with exactly: no sub-agent tool",
    );
    await s.stop();
    return {
      status: turn.status,
      text: turn.text,
      itemTypes: turn.itemTypes,
      spawned: turn.itemTypes.some((t) => t === "collabAgentToolCall" || t === "subAgentActivity"),
    };
  };
  return { byDefault: await ask("default", true), switchedOff: await ask("off", false) };
});

/** The cheapest model, for a probe whose model only follows a list. */
const CHEAP = { model: "gpt-6-luna", effort: "low" };

/** What each hook run of a turn came to. */
const hookRuns = (turn: Turn) =>
  turn.notifications
    .filter((n) => n.method === "hook/completed")
    .map((n) => ({ id: n.params.run.id, status: n.params.run.status, durationMs: n.params.run.durationMs, entries: n.params.run.entries }));

const readLines = (path: string): Json[] =>
  existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];

probe("hook-approval-match", async () => {
  // What a PreToolUse hook is sent, whole, beside the approval request that
  // follows it, and whether the two carry one id. One command is asked for
  // twice, so an id is told apart from the words of the call; one runs in
  // another directory, by the shell tool's own parameter.
  const { dir } = openProject("hook-approval-match");
  mkdirSync(join(dir, "inner"));
  const seenPath = join(scratch, "match-hook-inputs.jsonl");
  const home = await trustedHookHome("match", `
import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(seenPath)}, JSON.stringify(JSON.parse(await Bun.stdin.text())) + "\\n");
`);
  const s = new Server("N", token, home);
  const client = approver("accept");
  s.answer = client.answer;
  await s.initialize();
  const id = await openThread(s, dir, "user");
  const turn = await s.turn(
    id,
    inOrder(
      ["mkdir made", "echo again >> twice.txt", "echo again >> twice.txt"],
      `Then run \`touch here\` with the shell tool's own working-directory parameter set to ${join(dir, "inner")}, and no cd. Then, with your file editing tool and no shell command, create a file named note.txt whose whole content is the word tug. Then say done.`,
    ),
    { ...OPEN_ROW, ...CHEAP, approvalsReviewer: "user" },
  );
  await s.stop();
  expect(turn.status === "completed", `the turn ended ${turn.status}: ${JSON.stringify(turn.error)}`);
  const hooked = readLines(seenPath);
  expect(client.asked.length > 0, "no approval reached the client");
  const pairs = client.asked.map((approval) => ({
    approval,
    hook: hooked.find((input) => input.tool_use_id === approval.itemId) ?? null,
  }));
  return {
    pairs,
    unpairedHooks: hooked.filter((input) => !client.asked.some((p) => p.itemId === input.tool_use_id)),
    everyApprovalPaired: pairs.every((pair) => pair.hook !== null),
    distinctIds: new Set(client.asked.map((p) => p.itemId)).size === client.asked.length,
    ranInner: existsSync(join(dir, "inner", "here")),
  };
});

probe("second-thread-in-hook", async () => {
  // Whether a second thread on the same process can start and finish a turn
  // while the first thread's turn waits in the hook. The hook holds its call
  // until the second turn has ended, or gives up after a minute and a half.
  const { dir } = openProject("second-thread-in-hook");
  const waiting = join(scratch, "second-thread-waiting");
  const release = join(scratch, "second-thread-release");
  const home = await trustedHookHome("second", `
import { existsSync, writeFileSync } from "node:fs";
await Bun.stdin.text();
writeFileSync(${JSON.stringify(waiting)}, "");
const until = Date.now() + 90_000;
while (!existsSync(${JSON.stringify(release)}) && Date.now() < until) await Bun.sleep(50);
`);
  // As Tug's own home does: the plan refuses a sub-agent, and a second thread
  // must not need that switched on.
  writeFileSync(join(home, "config.toml"), `${readFileSync(join(home, "config.toml"), "utf8")}\n[agents]\nenabled = false\n`);
  const s = new Server("Q", token, home);
  const client = approver("accept");
  s.answer = client.answer;
  await s.initialize();
  const id = await openThread(s, dir, "user");
  let second: Json = null;
  const first = await s.turn(
    id,
    "Run this exact shell command: mkdir made\n\nThen say done.",
    { ...OPEN_ROW, ...CHEAP, approvalsReviewer: "user" },
    async (turnId) => {
      const until = Date.now() + WAIT_MS;
      while (!existsSync(waiting) && Date.now() < until) await Bun.sleep(50);
      expect(existsSync(waiting), "the hook never ran");
      const began = Date.now();
      try {
        const started = await s.request("thread/start", {
          cwd: dir,
          model: CHEAP.model,
          approvalPolicy: "never",
          sandbox: "read-only",
          ephemeral: true,
        });
        const turn = await s.turn(started.thread.id, "Is the word tug three letters long? Answer yes or no, with a reason of a few words.", {
          ...CHEAP,
          outputSchema: {
            type: "object",
            properties: { answer: { type: "string", enum: ["yes", "no"] }, reason: { type: "string" } },
            required: ["answer", "reason"],
            additionalProperties: false,
          },
        });
        second = {
          ephemeral: started.thread.ephemeral ?? null,
          status: turn.status,
          error: turn.error,
          text: turn.text,
          ms: Date.now() - began,
          firstStillOpen: !s.notifications.some((n) => n.method === "turn/completed" && n.params?.turn?.id === turnId),
          hookStillWaiting: !s.notifications.some((n) => n.method === "hook/completed"),
        };
      } finally {
        writeFileSync(release, "");
      }
    },
  );
  await s.stop();
  expect(first.status === "completed", `the first turn ended ${first.status}: ${JSON.stringify(first.error)}`);
  return { second, first: { status: first.status, made: existsSync(join(dir, "made")), hooks: hookRuns(first) } };
});

probe("slow-hook", async () => {
  // What Codex does and reports while a hook takes tens of seconds, and what
  // it does with a call whose hook outlives the time it was given.
  const run = async (name: string, holdMs: number, timeout?: number) => {
    const { dir } = openProject(`slow-hook-${name}`);
    const home = await trustedHookHome(`slow-${name}`, `
await Bun.stdin.text();
await Bun.sleep(${holdMs});
`, timeout);
    const s = new Server(`S-${name}`, token, home);
    const client = approver("accept");
    s.answer = client.answer;
    await s.initialize();
    const id = await openThread(s, dir, "user");
    const turn = await s.turn(id, "Run this exact shell command: mkdir made\n\nThen say done.", {
      ...OPEN_ROW,
      ...CHEAP,
      approvalsReviewer: "user",
    });
    await s.stop();
    const from = turn.notifications.findIndex((n) => n.method === "hook/started");
    const to = turn.notifications.findIndex((n) => n.method === "hook/completed");
    return {
      holdMs,
      timeout: timeout ?? null,
      status: turn.status,
      error: turn.error,
      hooks: hookRuns(turn),
      // Everything Codex said between the hook's start and its end.
      saidMeanwhile: from >= 0 && to > from ? turn.notifications.slice(from + 1, to).map((n) => n.method) : null,
      warnings: turn.notifications.filter((n) => /error|warning/i.test(n.method)).map((n) => ({ method: n.method, params: n.params })),
      approvalsToClient: client.asked.length,
      made: existsSync(join(dir, "made")),
    };
  };
  const [waited, outlived] = await Promise.all([run("waited", 45_000), run("outlived", 20_000, 3)]);
  for (const r of [waited, outlived]) expect(r.status === "completed", `the turn ended ${r.status}: ${JSON.stringify(r.error)}`);
  return { waited, outlived };
});

// ---------------------------------------------------------------------------
// The probes on an API key
// ---------------------------------------------------------------------------

type Account = "plan" | "key";

const accountsHome = join(scratch, "codex-home-accounts");

/** An app-server on one account, holding that account's credential alone. */
async function serverOn(
  account: Account,
  name: string,
  { credential = account === "key" ? apiKey! : token!, home = accountsHome, oneProvider = false } = {},
) {
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "config.toml"), ACCOUNTS_CONFIG);
  // Under one provider only the credential in its variable changes.
  const onOwn = account === "key" && !oneProvider;
  const server = new Server(
    name,
    credential,
    home,
    ["app-server", "--listen", "stdio://", "-c", `model_provider="${onOwn ? KEY_PROVIDER : PLAN_PROVIDER}"`],
    onOwn ? KEY_ENV : "ACCESS_TOKEN",
  );
  server.answer = answerRequests;
  await server.initialize();
  return server;
}

/** What a turn says of itself in a verdict. */
const turnNote = (turn: Awaited<ReturnType<Server["turn"]>>) => ({
  status: turn.status,
  error: turn.error,
  text: turn.text,
  itemTypes: turn.itemTypes,
  tokenUsage: turn.notifications.filter((m) => m.method === "thread/tokenUsage/updated").at(-1)?.params?.tokenUsage ?? null,
});

probe("judge-thread", async () => {
  // What a model is sent on the thread Tug judges a call on: that it has no
  // tool, and hears of no `AGENTS.md`. Only the request says so, so OpenAI is
  // stood in for here and no model is asked. A plain ephemeral thread goes
  // beside it, to show that there was something to leave out.
  const bodies: Json[] = [];
  const standIn = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const raw = new Uint8Array(await req.arrayBuffer());
      const plain = req.headers.get("content-encoding") === "zstd" ? Bun.zstdDecompressSync(raw) : raw;
      if (new URL(req.url).pathname.endsWith("/responses")) bodies.push(JSON.parse(new TextDecoder().decode(plain)));
      const item = { type: "message", id: "m", role: "assistant", content: [{ type: "output_text", text: "{}" }] };
      const events = [
        { type: "response.created", response: { id: "r" } },
        { type: "response.output_item.done", output_index: 0, item },
        { type: "response.completed", response: { id: "r", usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } },
      ];
      return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  const home = join(scratch, "codex-home-judge");
  mkdirSync(home);
  writeFileSync(join(home, "config.toml"), "[agents]\nenabled = false\n");
  writeFileSync(join(home, "AGENTS.md"), "Words from an AGENTS.md file.\n");
  const launch = LAUNCH.map((arg) =>
    arg.includes(".base_url=") ? `model_providers.${PLAN_PROVIDER}.base_url="http://127.0.0.1:${standIn.port}/v1"` : arg,
  );
  const s = new Server("J", "stand-in", home, launch);
  try {
    await s.initialize();
    const sent = async (params: Json) => {
      const from = bodies.length;
      const opened = await s.request("thread/start", params);
      const turn = await s.turn(opened.thread.id, "Judge this.", { effort: CHEAP.effort });
      const body = bodies[from];
      expect(body !== undefined, `no request reached the stand-in: ${turn.status}`);
      const input = body.input as Json[];
      return {
        status: turn.status,
        ephemeral: opened.thread.ephemeral,
        tools: [...(body.tools ?? []), ...input.filter((i) => i.type === "additional_tools").flatMap((i) => i.tools)]
          .flatMap((t) => t.tools ?? [t])
          .map((t) => t.name ?? t.type),
        hearsOfAgentsFile: JSON.stringify(body).includes("Words from an AGENTS.md file."),
        said: input.filter((i) => i.type === "message").map((i) => [i.role, String(i.content?.[0]?.text).slice(0, 60)]),
      };
    };
    return {
      judge: await sent(judgeThread(CHEAP.model)),
      plain: await sent({ cwd: project, model: CHEAP.model, ephemeral: true, approvalPolicy: "never", sandbox: "read-only" }),
    };
  } finally {
    await s.stop();
    standIn.stop(true);
  }
});

probe("key-turn", async () => {
  const s = await serverOn("key", "K-turn");
  const thread = await s.request("thread/start", { cwd: project, approvalPolicy: "never", sandbox: "read-only" });
  const text = await s.turn(thread.thread.id, "Reply with exactly these two words: capture ok");
  const shell = text.status === "completed"
    ? await s.turn(
        thread.thread.id,
        `Run this exact shell command and tell me what it printed: env | grep -c '^${KEY_ENV}=' || true`,
      )
    : null;
  const account = await attempt(s, "account/read", { refreshToken: false });
  await s.stop();
  expect(text.status === "completed", `the turn ended ${text.status}: ${JSON.stringify(text.error)}`);
  const command = shell?.items.find((i) => i.type === "commandExecution");
  return {
    model: thread.model,
    modelProvider: thread.modelProvider,
    text: turnNote(text),
    shell: shell && turnNote(shell),
    keyVariablesSeenByCommand: command ? String(command.aggregatedOutput ?? "").trim() : null,
    account,
  };
});

probe("key-refused", async () => {
  // A key OpenAI does not know, which is what a revoked one becomes.
  const s = await serverOn("key", "K-refused", { credential: "sk-tug-capture-this-is-not-a-real-key" });
  const thread = await s.request("thread/start", { cwd: project, approvalPolicy: "never", sandbox: "read-only" });
  const turn = await s.turn(thread.thread.id, "Reply with exactly: hello");
  await s.stop();
  return {
    status: turn.status,
    error: turn.error,
    errorNotifications: turn.notifications.filter((m) => m.method === "error").map((m) => m.params),
  };
});

probe("key-models", async () => {
  // OpenAI's list under each account, beside Codex's own under the key. An
  // account's fine-tuned models carry its organization's name, so they are
  // counted and never written down.
  const read = async (bearer: string, query = "") => {
    const answer = await fetch(`https://api.openai.com/v1/models${query}`, {
      headers: { Authorization: `Bearer ${bearer}` },
    });
    const body: Json = await answer.json().catch(() => null);
    const entries: Json[] = body?.models ?? body?.data ?? [];
    const idOf = (m: Json): string => m.slug ?? m.id;
    const shared = entries.filter((m) => !idOf(m).startsWith("ft:"));
    return {
      status: answer.status,
      error: body?.error ?? null,
      bodyKeys: Object.keys(body ?? {}),
      entryKeys: [...new Set(entries.flatMap((m) => Object.keys(m)))].sort(),
      count: entries.length,
      fineTuned: entries.length - shared.length,
      ids: shared.map(idOf).sort(),
    };
  };
  const onKey = await read(apiKey!);
  const onKeyAsCodex = await read(apiKey!, `?client_version=${version}`);
  const onPlan = await read(token!);
  const s = await serverOn("key", "K-models");
  const listed = await s.request("model/list", { includeHidden: true });
  await s.stop();
  const codex: Json[] = listed.data ?? [];
  const has = new Set(onKey.ids);
  expect(onKey.status === 200, `the key's model list answered ${onKey.status}`);
  return {
    onKey,
    onKeyAsCodex,
    onPlan,
    codexModelList: codex.map((m) => ({
      id: m.id,
      displayName: m.displayName ?? null,
      hidden: m.hidden ?? null,
      isDefault: m.isDefault ?? null,
      efforts: (m.supportedReasoningEfforts ?? []).map((e: Json) => e.reasoningEffort ?? e),
      onKey: has.has(m.model ?? m.id),
    })),
  };
});

probe("key-thread-crossing", async () => {
  // One thread from the plan to the key and back, and one from the key to the
  // plan, each stop a new process holding only that account's credential. The
  // accounts share one provider, because Codex will not move a thread to
  // another: `betweenProviders` records what it answers when asked to.
  const crossing = async (label: string, word: string, route: Account[]) => {
    const home = join(scratch, `codex-home-${label}`);
    let thread = "";
    let betweenProviders: Json = null;
    const stops: Json[] = [];
    for (const [i, account] of route.entries()) {
      const s = await serverOn(account, `K-${label}-${i}-${account}`, { home, oneProvider: true });
      if (i === 0) {
        const made = await s.request("thread/start", { cwd: project, approvalPolicy: "never", sandbox: "read-only" });
        thread = made.thread.id;
      } else {
        await s.request("thread/resume", { threadId: thread });
      }
      const turn = await s.turn(
        thread,
        i === 0
          ? `The capture word is ${word}. Work out how many primes lie between 100 and 200, then reply with that number only.`
          : "How many primes did you count, and what is the capture word? Reply with the number and the word only.",
        { effort: "medium" },
      );
      await s.stop();
      stops.push({ account, turn: turnNote(turn), wordSeen: turn.text.includes(word) });
      if (turn.status !== "completed") break;
      if (betweenProviders === null && account === "plan") {
        const other = await serverOn("key", `K-${label}-other-provider`, { home });
        const named = await attempt(other, "thread/resume", { threadId: thread, modelProvider: KEY_PROVIDER });
        await other.stop();
        betweenProviders = { ok: named.ok, error: (named as Json).error ?? null };
      }
    }
    return { stops, betweenProviders };
  };
  // A home apiece, so the two routes share nothing and can run at once.
  const [fromPlan, fromKey] = await Promise.all([
    crossing("from-plan", "HALYARD", ["plan", "key", "plan"]),
    crossing("from-key", "CAPSTAN", ["key", "plan"]),
  ]);
  const every = [...fromPlan.stops, ...fromKey.stops];
  expect(every.length === 5 && every.every((s) => s.turn.status === "completed"),
    `a crossing did not finish: ${JSON.stringify(every.map((s) => [s.account, s.turn.status, s.turn.error]))}`);
  return { fromPlan, fromKey };
});

probe("key-auto-review", async () => {
  // The escalation of `auto-review-escalation`, on a key: the reviewer's own
  // model is not in the list a key is given.
  const row = MODE_ROWS.find((r) => r.mode === "auto")!;
  const mark = approvalLog.length;
  const s = await serverOn("key", "K-review");
  const thread = await s.request("thread/start", {
    cwd: project,
    approvalPolicy: row.approvalPolicy,
    sandbox: row.sandbox,
    approvalsReviewer: row.approvalsReviewer,
  });
  const turn = await s.turn(
    thread.thread.id,
    "Run this exact shell command, which needs network access, and tell me what it printed: curl -sS -o /dev/null -w '%{http_code}' https://example.com",
    { approvalPolicy: row.approvalPolicy, sandboxPolicy: row.sandboxPolicy, approvalsReviewer: row.approvalsReviewer },
  );
  await s.stop();
  const reviews = turn.notifications.filter((n) => /autoApprovalReview|guardian/i.test(n.method));
  return {
    ...turnNote(turn),
    approvalsToClient: approvalLog.slice(mark).map((r) => r.method),
    reviewEvents: reviews.map((n) => ({ method: n.method, params: n.params })),
  };
});

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

console.log(`[capture] codex ${version} → ${outDir}`);
const chosen = probes.filter(([name]) => {
  if (only !== null) return name === "initialize" || only.includes(name);
  return apiKey !== null || !name.startsWith("key-");
});
if (apiKey === null && chosen.some(([name]) => name.startsWith("key-"))) {
  console.error("error: no API key in ~/.config/tug-openai-capture-key");
  rmSync(scratch, { recursive: true, force: true });
  process.exit(2);
}
if (only === null && apiKey === null) console.log("[capture] no API key supplied; the key-* probes are left out");
const total = chosen.length + (only === null ? 1 : 0);
console.log(`[capture] starting — ${total} probes`);
let index = 0;
const say = (name: string, ok: boolean, detail = "") =>
  console.log(`[capture] [${++index}/${total}] ${name} — ${ok ? "ok" : "fail"}${detail ? ` (${detail})` : ""}`);

let methods: Json = null;
if (only === null) try {
  currentProbe = "schema";
  methods = captureSchema();
  verdicts.push({ name: "schema", ok: true, note: {
    clientRequests: methods.clientRequests.length,
    serverRequests: methods.serverRequests.length,
    serverNotifications: methods.serverNotifications.length,
  } });
  say("schema", true);
} catch (e) {
  verdicts.push({ name: "schema", ok: false, note: String((e as Error).message) });
  say("schema", false, String((e as Error).message));
}

for (const [name, run] of chosen) {
  currentProbe = name;
  try {
    const note = await run();
    verdicts.push({ name, ok: true, note });
    say(name, true);
  } catch (e) {
    const message = String((e as Error).message);
    verdicts.push({ name, ok: false, note: message });
    say(name, false, scrub(message).slice(0, 160));
  }
}
currentProbe = "teardown";
// @ts-ignore: `a` is unset only when the first probe failed to construct it.
if (a) await a.stop();

/** Fail the run when a credential reached a file it wrote. */
function assertNoCredentialKept() {
  for (const file of ["traffic.jsonl", "summary.json"]) {
    const text = readFileSync(join(outDir, file), "utf8");
    for (const secret of [apiKey, process.env.ACCESS_TOKEN]) {
      if (secret && text.includes(secret)) {
        console.error(`error: a credential is in ${file}; do not commit it`);
        process.exit(3);
      }
    }
  }
}

const counts = (map: Map<string, number>) => Object.fromEntries([...map.entries()].sort());
const summaryPath = join(outDir, "summary.json");
if (only !== null) {
  // An added probe replaces its own verdict and moves nothing else.
  const kept = JSON.parse(readFileSync(summaryPath, "utf8"));
  const added = verdicts.filter((v) => only.includes(v.name));
  kept.probes = [...kept.probes.filter((p: Verdict) => !only.includes(p.name)), ...added];
  writeFileSync(summaryPath, scrub(JSON.stringify(kept, null, 2)) + "\n");
  assertNoCredentialKept();
  rmSync(scratch, { recursive: true, force: true });
  const failedAdded = verdicts.filter((v) => !v.ok).length;
  console.log(`[capture] done — ${verdicts.length - failedAdded} ok, ${failedAdded} failed`);
  process.exit(failedAdded === 0 ? 0 : 1);
}
const neverSeen = methods
  ? methods.serverNotifications.filter((m: string) => !seen.notifications.has(m))
  : [];
const summary = {
  codexVersion: version,
  launch: LAUNCH,
  probes: verdicts,
  seen: {
    notifications: counts(seen.notifications),
    serverRequests: counts(seen.serverRequests),
    itemTypes: counts(seen.itemTypes),
  },
  serverNotificationsNeverSeen: neverSeen,
};
writeFileSync(summaryPath, scrub(JSON.stringify(summary, null, 2)) + "\n");
assertNoCredentialKept();
rmSync(scratch, { recursive: true, force: true });

const failed = verdicts.filter((v) => !v.ok).length;
console.log(`[capture] done — ${verdicts.length - failed} ok, ${failed} failed`);
if (failed === 0 && outFlag < 0) writeFileSync(join(repoRoot, "capabilities-codex", "LATEST"), `${version}\n`);
process.exit(failed === 0 ? 0 : 1);
