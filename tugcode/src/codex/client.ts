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
import { existsSync } from "node:fs";

import { CODEX_TOKEN_ENV } from "./home.ts";

/** A JSON value off the wire, narrowed where it is read. */
export type Json = any;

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

/**
 * What a request handler returns when it will answer later, with
 * {@link CodexClient.respond}: an approval waits on a person.
 */
export const DEFERRED: unique symbol = Symbol("codex.deferred");

export class CodexClient {
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { method: string; resolve: (value: Json) => void; reject: (err: Error) => void }
  >();
  private isClosed = false;

  /** Called with every notification, in arrival order. */
  onNotification: (method: string, params: Json) => void = () => {};

  /**
   * Called with every request the server makes. Its result is the answer,
   * {@link DEFERRED} says the answer comes later, and `undefined` says there
   * is none: the server is told the method is not one this client takes.
   */
  onRequest: (method: string, params: Json, id: number | string) => Json | typeof DEFERRED | undefined = () =>
    undefined;

  /** Called once when the server goes away, after every pending request has failed. */
  onClosed: () => void = () => {};

  constructor(private readonly transport: Transport) {
    transport.onLine = (line) => this.receive(line);
    transport.onClose = () => this.closed();
  }

  /** Whether the server has gone away. */
  get closedNow(): boolean {
    return this.isClosed;
  }

  /** Ask the server for something and wait for its answer. */
  request(method: string, params: Json = {}): Promise<Json> {
    if (this.isClosed) return Promise.reject(new CodexClosedError(method));
    const id = this.nextId++;
    return new Promise<Json>((resolve, reject) => {
      this.pending.set(id, { method, resolve, reject });
      this.write({ id, method, params });
    });
  }

  /** Tell the server something that takes no answer. */
  notify(method: string, params?: Json): void {
    if (this.isClosed) return;
    this.write(params === undefined ? { method } : { method, params });
  }

  /** Answer a request the server made, for a handler that could not answer at once. */
  respond(id: number | string, result: Json): void {
    if (this.isClosed) return;
    this.write({ id, result });
  }

  /** End the channel. */
  close(graceMs: number): Promise<void> {
    return this.transport.close(graceMs);
  }

  private write(msg: Json): void {
    this.transport.send(JSON.stringify(msg));
  }

  private receive(line: string): void {
    const text = line.trim();
    if (text.length === 0) return;
    let msg: Json;
    try {
      msg = JSON.parse(text);
    } catch {
      // Not a message: a stray line on stdout is dropped, never fatal.
      return;
    }
    if (msg === null || typeof msg !== "object") return;
    if (typeof msg.method === "string" && msg.id !== undefined) {
      const result = this.onRequest(msg.method, msg.params, msg.id);
      if (result === DEFERRED) return;
      if (result === undefined) this.refuse(msg.id, `tug does not answer ${msg.method}`);
      else this.write({ id: msg.id, result });
      return;
    }
    if (typeof msg.method === "string") {
      this.onNotification(msg.method, msg.params);
      return;
    }
    const waiter = this.pending.get(msg.id);
    if (waiter === undefined) return;
    this.pending.delete(msg.id);
    if (msg.error !== undefined && msg.error !== null) {
      const code = typeof msg.error.code === "number" ? msg.error.code : null;
      waiter.reject(new CodexRequestError(waiter.method, code, String(msg.error.message ?? "refused")));
    } else {
      waiter.resolve(msg.result);
    }
  }

  /** Refuse a server request this client has no handler for. */
  refuse(id: number | string, message: string): void {
    if (this.isClosed) return;
    this.write({ id, error: { code: METHOD_NOT_FOUND, message } });
  }

  private closed(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    for (const { method, reject } of this.pending.values()) reject(new CodexClosedError(method));
    this.pending.clear();
    this.onClosed();
  }
}

/**
 * Resolve the `codex` executable: the user's PATH first, then Homebrew's two
 * prefixes, the same order tugcast's readiness check takes. `null` when none
 * is found.
 */
export function resolveCodexPath(): string | null {
  const onPath = Bun.which("codex");
  if (onPath) return onPath;
  for (const candidate of ["/opt/homebrew/bin/codex", "/usr/local/bin/codex"]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** The variables tugcast hands tugcode a credential in. Neither reaches Codex. */
export const TUG_OPENAI_ENV_VARS = ["TUG_OPENAI_ACCESS_TOKEN", "TUG_OPENAI_TOKEN_EXPIRES_AT"] as const;

/**
 * The environment a Codex process runs under: tugcode's own, minus the
 * variables its credential arrived in, plus the token under the name Codex
 * reads and the home Tug wrote for it.
 */
export function codexSpawnEnv(
  base: Record<string, string | undefined>,
  accessToken: string,
  home: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined) continue;
    if ((TUG_OPENAI_ENV_VARS as readonly string[]).includes(key)) continue;
    env[key] = value;
  }
  env[CODEX_TOKEN_ENV] = accessToken;
  env.CODEX_HOME = home;
  return env;
}

/** The arguments of the launch: the app-server on its standard streams. */
export const CODEX_APP_SERVER_ARGS: readonly string[] = ["app-server", "--listen", "stdio://"];

export interface CodexSpawnOptions {
  codexPath: string;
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
  const child = spawn(opts.codexPath, [...CODEX_APP_SERVER_ARGS], {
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
      const timer = setTimeout(() => {
        if (!exited) child.kill("SIGTERM");
      }, graceMs);
      await gone;
      clearTimeout(timer);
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
