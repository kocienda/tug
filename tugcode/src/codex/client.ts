/**
 * client — the wire to one `codex app-server`.
 *
 * The app-server speaks newline-delimited JSON over its standard streams:
 * a request carries `id` and `method`, an answer carries the same `id` with
 * `result` or `error`, and a notification carries `method` alone. There is no
 * `jsonrpc` member. The server makes requests of the client too (an approval
 * is one), and each is answered by its id.
 *
 * {@link CodexClient} is the protocol and knows nothing of processes: it
 * reads and writes lines through a {@link Transport}, so a test feeds it the
 * lines a real server sent. {@link spawnCodexTransport} is the transport over
 * a real process.
 *
 * @module codex/client
 */

import { spawn } from "node:child_process";

import { TURN_LIMITS_ENV } from "./access.ts";
import { CODEX_TOKEN_ENV } from "./home.ts";
import { HOOK_DOOR_ENV } from "./hook-door.ts";
import { CODEX_PLUGIN_DIR_ENV } from "./skills.ts";
import {
  type ClientRequestMethod,
  type ClientRequests,
  type JsonObject,
  type JsonValue,
  type RequestId,
  type ServerRequestResult,
  isJsonObject,
  wireObject,
} from "./protocol.ts";

/** A line-oriented, two-way channel to an app-server. */
export interface Transport {
  /** Write one line. */
  send(line: string): void;
  /** Called with each line the server writes. Set once, before any arrives. */
  onLine: (line: string) => void;
  /** Called once, when the server can send no more. */
  onClose: () => void;
  /** End the channel: ask the server to finish, wait up to `graceMs`, then stop it. */
  close(graceMs: number): Promise<void>;
}

/** An answer the server refused, with its code. */
export class CodexRequestError extends Error {
  constructor(
    readonly method: string,
    readonly code: number | null,
    message: string,
  ) {
    super(`${method}: ${message}`);
    this.name = "CodexRequestError";
  }
}

/** The server went away with the request unanswered. */
export class CodexClosedError extends Error {
  constructor(method: string) {
    super(`${method}: codex app-server exited`);
    this.name = "CodexClosedError";
  }
}

/** The code a client answers with for a request it has no handler for. */
const METHOD_NOT_FOUND = -32601;

/** The server did not answer a request inside its deadline. */
export class CodexDeadlineError extends Error {
  constructor(
    readonly method: string,
    readonly deadlineMs: number,
  ) {
    super(`${method}: codex gave no answer in ${formatSeconds(deadlineMs)}`);
    this.name = "CodexDeadlineError";
  }
}

function formatSeconds(ms: number): string {
  return `${Number((ms / 1000).toFixed(1))} s`;
}

/**
 * How long any request waits for its answer. The recorded app-server answers
 * each of them in milliseconds; this is the horizon past which the process
 * is taken to be hung, the same one a Claude send is given.
 */
export const REQUEST_DEADLINE_MS = 30_000;

/**
 * Run `fn` once, `ms` from now, and return what cancels it. The clock every
 * deadline here is kept on, so a test can hold one and fire it by hand.
 */
export type After = (ms: number, fn: () => void) => () => void;

/** The real clock. A pending deadline never keeps the process alive. */
export const realAfter: After = (ms, fn) => {
  const handle = setTimeout(fn, ms);
  handle.unref?.();
  return () => clearTimeout(handle);
};

export interface CodexClientOptions {
  after?: After;
  /** The deadline of a request that names none. */
  deadlineMs?: number;
}

/**
 * What a request handler returns when it will answer later, with
 * {@link CodexClient.respond}: an approval waits on a person.
 */
export const DEFERRED: unique symbol = Symbol("codex.deferred");

/** Who hears of a thread that is not the session's. */
export interface ThreadListener {
  notification(method: string, params: JsonObject): void;
  /** The server went away. */
  closed(): void;
}

/** The thread a message is about, when it names one. */
function threadOf(params: unknown): string | undefined {
  if (!isJsonObject(params)) return undefined;
  if (typeof params.threadId === "string") return params.threadId;
  return isJsonObject(params.thread) && typeof params.thread.id === "string" ? params.thread.id : undefined;
}

export class CodexClient {
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { method: string; resolve: (value: unknown) => void; reject: (err: Error) => void; disarm: () => void }
  >();
  private isClosed = false;
  private readonly aside = new Map<string, ThreadListener>();
  private readonly after: After;
  private readonly deadlineMs: number;

  /** Called with every notification, in arrival order, its `params` as parsed. */
  onNotification: (method: string, params: unknown) => void = () => {};

  /**
   * Called with every request the server makes. Its result is the answer,
   * {@link DEFERRED} says the answer comes later, and `undefined` says there
   * is none: the server is told the method is not one this client takes.
   */
  onRequest: (
    method: string,
    params: unknown,
    id: RequestId,
  ) => ServerRequestResult | typeof DEFERRED | undefined = () => undefined;

  /** Called once when the server goes away, after every pending request has failed. */
  onClosed: () => void = () => {};

  constructor(
    private readonly transport: Transport,
    opts: CodexClientOptions = {},
  ) {
    this.after = opts.after ?? realAfter;
    this.deadlineMs = opts.deadlineMs ?? REQUEST_DEADLINE_MS;
    transport.onLine = (line) => this.receive(line);
    transport.onClose = () => this.closed();
  }

  /** Whether the server has gone away. */
  get closedNow(): boolean {
    return this.isClosed;
  }

  /**
   * Send everything about one thread to `listener` and none of it to
   * {@link onNotification} or {@link onRequest}, for as long as the process
   * lives: a thread that has ended can still be spoken of. A request made
   * for it is refused.
   */
  setAside(threadId: string, listener: ThreadListener): void {
    this.aside.set(threadId, listener);
  }

  /**
   * Ask the server for something and wait for its answer, no longer than the
   * deadline: past it the request fails with a {@link CodexDeadlineError}
   * and an answer that still comes is dropped. No request waits forever.
   */
  request<M extends ClientRequestMethod>(
    method: M,
    params: ClientRequests[M]["params"],
    deadlineMs: number = this.deadlineMs,
  ): Promise<ClientRequests[M]["result"]> {
    return this.send(method, params, deadlineMs, (result) => wireObject<ClientRequests[M]["result"]>(result));
  }

  /**
   * {@link request} for a method the engine has no types for: the answer is
   * handed back as it was parsed.
   */
  requestRaw(method: string, params: JsonObject = {}, deadlineMs: number = this.deadlineMs): Promise<unknown> {
    return this.send(method, params, deadlineMs, (result) => result);
  }

  private send<T>(method: string, params: object, deadlineMs: number, read: (result: unknown) => T): Promise<T> {
    if (this.isClosed) return Promise.reject(new CodexClosedError(method));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const disarm = this.after(deadlineMs, () => {
        if (!this.pending.delete(id)) return;
        reject(new CodexDeadlineError(method, deadlineMs));
      });
      this.pending.set(id, { method, resolve: (result) => resolve(read(result)), reject, disarm });
      this.write({ id, method, params });
    });
  }

  /** Tell the server something that takes no answer. */
  notify(method: string, params?: JsonValue): void {
    if (this.isClosed) return;
    this.write(params === undefined ? { method } : { method, params });
  }

  /** Answer a request the server made, for a handler that could not answer at once. */
  respond(id: RequestId, result: ServerRequestResult): void {
    if (this.isClosed) return;
    this.write({ id, result });
  }

  /** End the channel. */
  close(graceMs: number): Promise<void> {
    return this.transport.close(graceMs);
  }

  private write(msg: object): void {
    this.transport.send(JSON.stringify(msg));
  }

  private receive(line: string): void {
    const text = line.trim();
    if (text.length === 0) return;
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      // Not a message: a stray line on stdout is dropped, never fatal.
      return;
    }
    if (!isJsonObject(msg)) return;
    const id = typeof msg.id === "number" || typeof msg.id === "string" ? msg.id : undefined;
    const thread = typeof msg.method === "string" ? threadOf(msg.params) : undefined;
    const listener = thread === undefined ? undefined : this.aside.get(thread);
    if (typeof msg.method === "string" && id !== undefined) {
      if (listener !== undefined) {
        this.refuse(id, `tug answers nothing for thread ${thread}`);
        return;
      }
      const result = this.onRequest(msg.method, msg.params, id);
      if (result === DEFERRED) return;
      if (result === undefined) this.refuse(id, `tug does not answer ${msg.method}`);
      else this.write({ id, result });
      return;
    }
    if (typeof msg.method === "string") {
      if (listener !== undefined) {
        listener.notification(msg.method, isJsonObject(msg.params) ? msg.params : {});
        return;
      }
      this.onNotification(msg.method, msg.params);
      return;
    }
    if (typeof id !== "number") return;
    const waiter = this.pending.get(id);
    if (waiter === undefined) return;
    this.pending.delete(id);
    waiter.disarm();
    if (msg.error !== undefined && msg.error !== null) {
      const error = isJsonObject(msg.error) ? msg.error : {};
      const code = typeof error.code === "number" ? error.code : null;
      waiter.reject(new CodexRequestError(waiter.method, code, String(error.message ?? "refused")));
    } else {
      waiter.resolve(msg.result);
    }
  }

  /** Refuse a server request this client has no handler for. */
  refuse(id: RequestId, message: string): void {
    if (this.isClosed) return;
    this.write({ id, error: { code: METHOD_NOT_FOUND, message } });
  }

  private closed(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    for (const { method, reject, disarm } of this.pending.values()) {
      disarm();
      reject(new CodexClosedError(method));
    }
    this.pending.clear();
    const listeners = [...this.aside.values()];
    this.aside.clear();
    for (const listener of listeners) listener.closed();
    this.onClosed();
  }
}

/**
 * The variables tugcast hands tugcode a Codex session's credential and
 * executable in. None reaches Codex.
 */
export const TUG_OPENAI_ENV_VARS = [
  "TUG_OPENAI_ACCESS_TOKEN",
  "TUG_OPENAI_ACCOUNT",
  "TUG_OPENAI_TOKEN_EXPIRES_AT",
  "TUG_CODEX_PATH",
] as const;

/**
 * The environment a Codex process runs under: tugcode's own, minus the
 * variables its credential arrived in, plus the home Tug wrote for it and,
 * for an API key, the key under the name Codex reads. `null` is a plan, whose
 * token Codex asks for itself.
 *
 * `session` is what the hook and every command of the session read about
 * themselves, as `buildClaudeSpawnEnv` gives a Claude session: its id, which
 * is the thread's and never the card's, and the arc it is a stage of. No arc
 * clears the variable, whatever tugcode itself inherited.
 */
export function codexSpawnEnv(
  base: Record<string, string | undefined>,
  apiKey: string | null,
  home: string,
  pluginDir: string,
  hook: { limits: string; door: string | null },
  session: { id: string; arc: string | null },
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue;
    if ((TUG_OPENAI_ENV_VARS as readonly string[]).includes(key)) continue;
    env[key] = value;
  }
  if (apiKey !== null) env[CODEX_TOKEN_ENV] = apiKey;
  else delete env[CODEX_TOKEN_ENV];
  env.CODEX_HOME = home;
  env[CODEX_PLUGIN_DIR_ENV] = pluginDir;
  env[TURN_LIMITS_ENV] = hook.limits;
  if (hook.door !== null) env[HOOK_DOOR_ENV] = hook.door;
  else delete env[HOOK_DOOR_ENV];
  env.TUG_SESSION_ID = session.id;
  if (session.arc !== null) env.TUG_ARC = session.arc;
  else delete env.TUG_ARC;
  return env;
}

/** The arguments of the launch: the app-server on its standard streams. */
export const CODEX_APP_SERVER_ARGS: readonly string[] = ["app-server", "--listen", "stdio://"];

/**
 * How long a process told to terminate is given before it is killed. Short
 * enough that a quiesce, which closes with half its flush budget as the
 * grace, has killed a hung Codex with time left to drain what tugcode wrote.
 */
export const KILL_AFTER_TERM_MS = 500;

export interface CodexSpawnOptions {
  codexPath: string;
  /** Arguments that go ahead of the app-server's own. */
  configArgs: readonly string[];
  cwd: string;
  env: Record<string, string>;
  /** Called with each line Codex writes to stderr. */
  onStderr?: (line: string) => void;
}

/**
 * Start `codex app-server` and return the transport over its streams. Throws
 * when the process cannot be started.
 */
export function spawnCodexTransport(opts: CodexSpawnOptions): Transport {
  const child = spawn(opts.codexPath, [...opts.configArgs, ...CODEX_APP_SERVER_ARGS], {
    cwd: opts.cwd,
    env: opts.env,
    stdio: ["pipe", "pipe", "pipe"],
  });

  let exited = false;
  let closedReported = false;
  const exitWaiters: Array<() => void> = [];
  const transport: Transport = {
    send(line) {
      if (exited || child.stdin.destroyed) return;
      child.stdin.write(line + "\n");
    },
    onLine: () => {},
    onClose: () => {},
    async close(graceMs) {
      if (exited) return;
      const gone = new Promise<void>((resolve) => exitWaiters.push(resolve));
      child.stdin.end();
      // A process that does not leave on its own is told to, and one that
      // ignores that is killed: a hung Codex is the case this is called for.
      const term = setTimeout(() => {
        if (!exited) child.kill("SIGTERM");
      }, graceMs);
      const kill = setTimeout(() => {
        if (!exited) child.kill("SIGKILL");
      }, graceMs + KILL_AFTER_TERM_MS);
      await gone;
      clearTimeout(term);
      clearTimeout(kill);
    },
  };
  const reportClosed = () => {
    if (closedReported) return;
    closedReported = true;
    transport.onClose();
  };

  let buffer = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let cut: number;
    while ((cut = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, cut);
      buffer = buffer.slice(cut + 1);
      transport.onLine(line);
    }
  });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    if (opts.onStderr === undefined) return;
    for (const line of chunk.split("\n")) if (line.trim().length > 0) opts.onStderr(line);
  });
  // A write to a process that has gone is reported by its exit, not here.
  child.stdin.on("error", () => {});
  child.on("error", () => {
    exited = true;
    for (const done of exitWaiters.splice(0)) done();
    reportClosed();
  });
  child.on("exit", () => {
    exited = true;
    for (const done of exitWaiters.splice(0)) done();
    reportClosed();
  });
  return transport;
}
