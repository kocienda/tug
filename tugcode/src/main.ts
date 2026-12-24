#!/usr/bin/env bun
// Tugcode: Claude Code bridge — stream-json IPC between Claude Code and tugcast

import {
  drainPendingWrites,
  errorFrame,
  readLine,
  writeLine,
  writeLineAndExit,
} from "./ipc.ts";
import { isProtocolInit, isUserMessage } from "./types.ts";
import { dispatchInbound } from "./inbound-dispatch.ts";
import type { SessionEngine } from "./engine.ts";
import { SessionManager, resolvePluginDir } from "./session.ts";
import { isPermissionMode, type PermissionMode } from "./permissions.ts";
import { type EngineName, parseEffortArg, parseEngineArg } from "./spawn-config.ts";
import {
  loadTranscript,
  StubReplayEngine,
  stubTranscriptForSession,
} from "./stub-replay.ts";
import { readClaudeCodeSettings } from "./claude-code-settings.ts";
import { ContextBreakdownEmitter } from "./context-breakdown.ts";
import { initTokenizer } from "./tokenizer.ts";
import { claudeHomeFromEnv } from "./claude-home.ts";
import { CodexEngine } from "./codex/engine.ts";
import { fetchKeyModels } from "./codex/key-models.ts";
import { join } from "node:path";
import {
  realpathSync,
  readFileSync,
  readdirSync,
  statSync,
  writeSync,
} from "node:fs";
import { computeDeadEntryIndices, segmentJsonlOrigins } from "./replay.ts";
import { parseJsonlEntry } from "./replay.ts";

// Process-start wall clock for the boot-latency split. Captured at
// module evaluation — before arg parsing, settings reads, or the
// protocol handshake — so `perf.boot` measures everything the user
// waits on between subprocess exec and "ready to serve verbs".
const PROCESS_STARTED_AT = Date.now();

// Redirect console.log/warn/error to stderr to keep stdout clean for JSON-lines
const originalError = console.error;

console.log = (...args: unknown[]) => {
  originalError("[tugcode]", ...args);
};
console.warn = (...args: unknown[]) => {
  originalError("[tugcode WARN]", ...args);
};
console.error = (...args: unknown[]) => {
  originalError("[tugcode ERROR]", ...args);
};

// Parse CLI arguments
let projectDir: string = process.cwd();
// `--session-id <uuid>` is the one identifier for this session:
// claude's own session id (either claimed via `--session-id` for a
// fresh spawn or matched via `--resume` for a resume), the tugbank
// sessions-record key, and the id tugcast routes CODE_OUTPUT under.
// Default to a freshly minted UUID so SessionManager always has a stable
// identifier; `--session-id <id>` from the args loop below overrides it
// when tugcast supplies one.
let sessionId: string = crypto.randomUUID();
// `--session-mode new|resume` picks between a fresh spawn (claude
// claims `sessionId` as its own id) and resuming an existing
// conversation. Absent / unknown values fall through to "new".
let sessionMode: "new" | "resume" = "new";
// `--resume-session <id>` is the persisted claude session id — the
// canonical key for the on-disk JSONL at
// `~/.claude/projects/<encoded-dir>/<id>.jsonl`. When tugcast has a
// persisted record for this card with `claude_session_id != null`,
// it passes the id through this flag so resume mode forwards
// `--resume <id>` to claude using the *claude* id rather than the
// tug session id (which only matches when no fork has occurred).
//
// Absent in two cases:
//   - Fresh spawns (`--session-mode new`): no resume id needed.
//   - Resume spawns whose claude id was never captured (a previous
//     session crashed pre-`session_init`, or an older tugbank record
//     written before persistence was added). In both cases
//     `SessionManager` falls back to using `sessionId` for the
//     claude `--resume <id>` flag — the legacy path that works for
//     un-forked sessions.
let resumeSessionId: string | undefined;
// `--permission-mode <mode>` is the deck-wide / per-card default permission
// mode tugdeck resolved at spawn time and tugcast forwarded ([agent_bridge.rs]
// `build_tugcode_command`). Seeds the SessionManager's PermissionManager
// before the first spawn so claude starts in the right mode — no post-spawn
// `permission_mode` frame racing the first turn. Validated against the known
// modes below; an unknown / absent value leaves the manager at its baseline.
let permissionMode: PermissionMode | undefined;
// `--effort <level>` is the card's seed reasoning effort, resolved by tugdeck
// at spawn time and forwarded by tugcast. Seeds the SessionManager's effort
// before the first spawn, so claude is born at it: applied after spawn, the
// level costs a respawn, and on a new card that respawn landed over its first
// prompt.
let effort: string | undefined;
// `--engine <name>` is the engine this session runs on, named by tugcast
// from the segment's ledger entry. Absent means Claude, so an older harness
// still runs; a name this build does not know is refused in `main()` with an
// error frame before anything else happens.
let engineArg: string | undefined;
// `--relocate-from <claude id>` and `--relocate-from-dir <dir>` name the
// conversation a directory change forks from: tugcast passes both when a card
// moved into this session's directory, and SessionManager forks
// `--resume <id> --fork-session --session-id <sessionId>` until the fork's
// JSONL exists. Honored only as a pair, and only in new mode.
let relocateFrom: string | undefined;
let relocateFromDir: string | undefined;
// `--crash-respawn` says the tugcode before this one died: tugcast passes it
// on every spawn after its loop's first. A resume of a segment claude never
// wrote to disk is then re-created under its own id rather than refused.
let crashRespawn = false;
// `--granted-dir <path>`, repeated: the folders this session already holds,
// read by tugcast off the session's ledger row, in grant order. Each becomes
// an `--add-dir` on the claude spawn, so a resume across launches keeps them.
const grantedDirectories: string[] = [];
// `--stub-transcript=<path>` (or `--stub-transcript <path>`) routes
// the IPC loop through the deterministic replay engine in
// `stub-replay.ts` instead of spawning claude. Test-only;
// production tugcode never sees this flag.
let stubTranscriptPath: string | undefined;
const args = Bun.argv.slice(2); // Skip bun and script path

// `tugcode segment <file-or-dir>` — the real-corpus contract's tugcode
// side (`tuglaws/turn-metric.md` S03, #step-7). Emits tugcode's ordered
// per-turn origin list for each session JSONL as a JSON map
// `{ "<basename>": ["user" | "assistant", …] }` on stdout, then exits.
// A batch entrypoint (no live session) so the Rust engine's contract test
// can diff the two segmentations over the whole local corpus in one spawn.
if (args[0] === "segment") {
  const target = args[1];
  if (target === undefined) {
    originalError("usage: tugcode segment <file-or-dir>");
    process.exit(2);
  }
  const out: Record<string, Array<"user" | "assistant">> = {};
  const segmentOne = (path: string): void => {
    const base = path.split("/").pop() ?? path;
    try {
      out[base] = segmentJsonlOrigins(readFileSync(path, "utf8"));
    } catch (err) {
      originalError(`tugcode segment: skip ${path}: ${String(err)}`);
    }
  };
  const st = statSync(target);
  if (st.isDirectory()) {
    for (const name of readdirSync(target)) {
      if (name.endsWith(".jsonl")) segmentOne(join(target, name));
    }
  } else {
    segmentOne(target);
  }
  // Synchronous write to fd 1: `process.stdout.write` is async/buffered on
  // a pipe, and the immediately-following `process.exit` can truncate it
  // (the Rust contract test captures this over a pipe). `writeSync` flushes
  // before we exit.
  writeSync(1, JSON.stringify(out));
  process.exit(0);
}

// `tugcode dead <file-or-dir>` — the tugcode side of the dead-branch
// parity contract, the sibling of `segment` above. Emits the dead-entry
// index set for each session JSONL as `{ "<basename>": [index, …] }` on
// stdout, ascending, so the Rust `dead_branch` port can be diffed against
// this walk over the whole local corpus in one spawn.
if (args[0] === "dead") {
  const target = args[1];
  if (target === undefined) {
    originalError("usage: tugcode dead <file-or-dir>");
    process.exit(2);
  }
  const out: Record<string, number[]> = {};
  const deadOne = (path: string): void => {
    const base = path.split("/").pop() ?? path;
    try {
      const parsed = readFileSync(path, "utf8")
        .split("\n")
        .map((line) => {
          if (line.trim().length === 0) return null;
          return parseJsonlEntry(line);
        });
      out[base] = [...computeDeadEntryIndices(parsed)].sort((a, b) => a - b);
    } catch (err) {
      originalError(`tugcode dead: skip ${path}: ${String(err)}`);
    }
  };
  const st = statSync(target);
  if (st.isDirectory()) {
    for (const name of readdirSync(target)) {
      if (name.endsWith(".jsonl")) deadOne(join(target, name));
    }
  } else {
    deadOne(target);
  }
  writeSync(1, JSON.stringify(out));
  process.exit(0);
}

for (let i = 0; i < args.length; i++) {
  if (args[i] === "--dir" && i + 1 < args.length) {
    projectDir = args[i + 1];
    i++;
  } else if (args[i] === "--session-id" && i + 1 < args.length) {
    sessionId = args[i + 1];
    i++;
  } else if (args[i] === "--session-mode" && i + 1 < args.length) {
    const raw = args[i + 1];
    sessionMode = raw === "resume" ? "resume" : "new";
    i++;
  } else if (args[i] === "--engine" && i + 1 < args.length) {
    engineArg = args[i + 1];
    i++;
  } else if (args[i] === "--resume-session" && i + 1 < args.length) {
    resumeSessionId = args[i + 1];
    i++;
  } else if (args[i] === "--relocate-from" && i + 1 < args.length) {
    relocateFrom = args[i + 1];
    i++;
  } else if (args[i] === "--relocate-from-dir" && i + 1 < args.length) {
    relocateFromDir = args[i + 1];
    i++;
  } else if (args[i] === "--crash-respawn") {
    crashRespawn = true;
  } else if (args[i] === "--granted-dir" && i + 1 < args.length) {
    grantedDirectories.push(args[i + 1]);
    i++;
  } else if (args[i] === "--permission-mode" && i + 1 < args.length) {
    const raw = args[i + 1];
    // Ignore an unknown value (future / corrupt client) rather than seed the
    // session with a bogus mode; the manager keeps its "default" baseline.
    if (isPermissionMode(raw)) permissionMode = raw;
    i++;
  } else if (args[i] === "--effort" && i + 1 < args.length) {
    effort = parseEffortArg(args[i + 1]);
    i++;
  } else if (args[i].startsWith("--stub-transcript=")) {
    stubTranscriptPath = args[i].slice("--stub-transcript=".length);
  } else if (args[i] === "--stub-transcript" && i + 1 < args.length) {
    stubTranscriptPath = args[i + 1];
    i++;
  }
}

// Canonicalize the project dir to claude's resolved-cwd form ONCE, here, so
// every cwd-derived consumer reads one value: the context-breakdown emitter,
// the spawn-time `system_metadata` cwd ([#step-12a]), the JSONL replay path,
// and claude's own cwd (it's spawned in this dir). The user may reach a
// project via symlink (e.g. `/u/src/tugtool` → `/Users/<u>/Mounts/u/src/tugtool`);
// claude names its `~/.claude/projects/<encoded-cwd>/…` dirs after the
// resolved form, and Bun's `realpathSync` yields exactly that form (matching
// claude). Best-effort: a path that doesn't resolve (test fixture) keeps the
// raw value.
try {
  projectDir = realpathSync(projectDir);
} catch {
  // Unresolvable (deleted dir, test fixture) — keep the raw path.
}

// A session tugcast spawned can be stubbed only through the environment,
// since tugcast passes no `--stub-transcript`; see `STUB_TRANSCRIPT_DIR_ENV`.
stubTranscriptPath ??= stubTranscriptForSession(process.env, sessionId);

let relocation: { parentClaudeId: string; parentProjectDir: string } | undefined;
if (relocateFrom !== undefined || relocateFromDir !== undefined) {
  if (relocateFrom && relocateFromDir && sessionMode === "new") {
    relocation = { parentClaudeId: relocateFrom, parentProjectDir: relocateFromDir };
  } else {
    console.warn(
      `Ignoring relocation flags (relocateFrom: ${relocateFrom ?? "absent"}, relocateFromDir: ${relocateFromDir ?? "absent"}, sessionMode: ${sessionMode}): both are required, in new mode`,
    );
  }
}

const engineName = parseEngineArg(engineArg);

console.log(
  `Starting tugcode (projectDir: ${projectDir}, sessionId: ${sessionId}, engine: ${engineName ?? engineArg}, sessionMode: ${sessionMode}${resumeSessionId ? `, resumeSessionId: ${resumeSessionId}` : ""}${relocation ? `, relocateFrom: ${relocation.parentClaudeId} in ${relocation.parentProjectDir}` : ""}${permissionMode ? `, permissionMode: ${permissionMode}` : ""}${stubTranscriptPath ? `, stubTranscript: ${stubTranscriptPath}` : ""})`,
);

// The engine running this session. The stub-replay engine is made at
// startup from its transcript; every other engine at the handshake, by
// `makeEngine`. Null until one exists, and a verb that arrives then is dropped.
let engine: SessionEngine | null = null;

/**
 * The engine a session on `name` runs on, made at the handshake. One arm per
 * engine: the switch is exhaustive over `EngineName`, so a name added to
 * `ENGINE_NAMES` without an arm here fails `tsc` rather than running on
 * another engine's code.
 */
async function makeEngine(name: EngineName): Promise<SessionEngine> {
  switch (name) {
    case "claude": {
      // Claude's engine is built from the user's Claude Code settings, read
      // once at session start. They come from `~/.claude/settings.json` and
      // degrade to documented defaults on a missing / malformed file — the
      // emitter is production-resilient. See claude-code-settings.ts for the
      // exact fallback policy.
      const claudeCodeSettings = await readClaudeCodeSettings();
      const contextBreakdownEmitter = new ContextBreakdownEmitter({
        sessionId,
        claudeHome: claudeHomeFromEnv(),
        cwd: projectDir,
        // The effective plugin dir — mirrors `SessionManager.getPluginDir()`:
        // the universal, app-level bundled tugplug (never the project source).
        // Its `agents/` and `skills/` fold into the breakdown.
        pluginDir: resolvePluginDir(),
        settings: claudeCodeSettings,
      });
      return new SessionManager(projectDir, sessionId, sessionMode, resumeSessionId, {
        contextBreakdownEmitter,
        initialPermissionMode: permissionMode,
        initialEffort: effort,
        relocation,
        crashRespawn,
        grantedDirectories,
        bootStartedAt: PROCESS_STARTED_AT,
        engine: name,
      });
    }
    case "codex": {
      // The token arrives in the environment and nowhere else. It is read
      // once and removed, so nothing tugcode starts but Codex inherits it.
      const accessToken = process.env.TUG_OPENAI_ACCESS_TOKEN ?? "";
      delete process.env.TUG_OPENAI_ACCESS_TOKEN;
      // tugcast resolves `codex` once, for its readiness check and for this.
      const codexPath = process.env.TUG_CODEX_PATH ?? null;
      return new CodexEngine({
        projectDir,
        sessionId,
        sessionMode,
        resumeThreadId: resumeSessionId,
        relocation,
        initialPermissionMode: permissionMode,
        initialEffort: effort,
        accessToken,
        account: process.env.TUG_OPENAI_ACCOUNT === "key" ? "key" : "plan",
        keyModels: fetchKeyModels,
        codexPath: codexPath !== null && codexPath.length > 0 ? codexPath : null,
      });
    }
    default: {
      const unhandled: never = name;
      throw new Error(`no engine factory for ${String(unhandled)}`);
    }
  }
}

/**
 * The `tug-quiesce` flush budget: how long tugcode gives itself to end
 * the claude subprocess, close its ledger handles, and get its last IPC
 * frames onto the pipe before exiting anyway. Mirror of
 * `tugcore::quiesce::FLUSH_BUDGET_MS` — the Rust test
 * `quiesce_constants_are_mirrored` fails the build if this drifts.
 *
 * The budget is enforced by tugcode on itself so a hung flush costs the
 * the shutdown supervisor nothing: it exits on its own terms well inside the
 * supervisor's drain deadline, and never has to be SIGKILLed.
 */
const QUIESCE_FLUSH_BUDGET_MS = 2000;

/** Set once quiesce has begun, so a second signal can't restart it. */
let quiescing = false;

/**
 * The exit code quiesce will use. Latched to the first non-zero code any
 * quiesce request carries — a fatal error arriving while a code-0 quiesce
 * is already in flight must not be laundered into a clean exit.
 */
let quiesceExitCode = 0;

/**
 * Run `work` with a hard time bound. Resolves `true` when it finished,
 * `false` when the budget ran out first. The timer is unref'd so it can
 * never be the thing keeping the process alive.
 */
async function withBudget(
  work: () => Promise<void>,
  budgetMs: number,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), budgetMs);
    (timer as { unref?: () => void }).unref?.();
  });
  const done = work().then(
    () => true,
    (err) => {
      console.error("Shutdown error:", err);
      return true;
    },
  );
  const finished = await Promise.race([done, expired]);
  if (timer !== undefined) clearTimeout(timer);
  return finished;
}

/**
 * The quiesce path — the single shutdown route for every way tugcode is
 * asked to stop (SIGTERM, SIGHUP, stdin EOF, a fatal main-loop error).
 *
 * Ends the claude subprocess, closes the read-only sessions.db handle,
 * and — the part a bare `process.exit` used to skip — drains the
 * serialized stdout queue, so the last frames tugcode emitted (a turn's
 * terminal frame, its telemetry) reach tugcast instead of dying in a
 * half-written pipe.
 */
async function quiesce(reason: string, code = 0): Promise<void> {
  if (code !== 0 && quiesceExitCode === 0) quiesceExitCode = code;
  if (quiescing) return;
  quiescing = true;
  console.log(`${reason}, shutting down`);
  const flushed = await withBudget(async () => {
    // Claude gets half the budget as its EOF grace: killAndCleanup's
    // escalation ladder can spend up to ~1.5× the grace before SIGKILL
    // guarantees an exit, and the stdout drain below needs the rest.
    // Passing the full budget down would starve the drain — the very
    // frames this path exists to protect — whenever claude is slow.
    await engine?.shutdown({ graceMs: QUIESCE_FLUSH_BUDGET_MS / 2 });
    await drainPendingWrites();
  }, QUIESCE_FLUSH_BUDGET_MS);
  if (!flushed) {
    console.error(
      `quiesce: flush budget (${QUIESCE_FLUSH_BUDGET_MS}ms) expired after ${reason}; exiting anyway`,
    );
  }
  process.exit(quiesceExitCode);
}

// Graceful signal handlers, all routed through the same quiesce path.
// SIGTERM is the supervisor's quiesce request (tugcast signals its
// process group at shutdown). The orphaned-parent case is covered by
// the stdin-EOF path (the for-await loop below exits when the pipe
// closes); SIGHUP is belt-and-suspenders for anything that still
// delivers it, and SIGINT covers a dev-terminal Ctrl-C on the group so
// even a hand-run tugcode flushes before it dies.
process.on("SIGTERM", () => void quiesce("SIGTERM received"));
process.on("SIGHUP", () => void quiesce("SIGHUP received"));
process.on("SIGINT", () => void quiesce("SIGINT received"));

// A rejected promise nobody re-chained (an EPIPE on the write tail after
// tugcast died first, for one) must still exit through quiesce — the
// default handler would kill the process with everything unflushed.
process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection:", err);
  void quiesce("unhandled rejection", 1);
});

// IPC loop. When stdin closes (parent hangup / pipe EOF), the for-await
// loop exits naturally. We then run the same shutdown path as SIGTERM so
// the live claude subprocess doesn't keep Bun's event loop alive and
// leave tugcode running as an orphan.
async function main() {
  // A session on an engine this build does not know is never run, and never
  // run on Claude in its place: say so and stop before the handshake.
  if (engineName === null) {
    await writeLineAndExit(
      errorFrame(
        "unknown_engine",
        `this session runs on the engine \`${engineArg}\`, which this build of tugcode does not know`,
        false,
      ),
      1,
    );
    return; // unreachable in production; guard for tests that stub process.exit
  }

  // Build the Claude tokenizer (embedded tiktoken wasm) before any session
  // handling so the synchronous `countTokens` in the context breakdown /
  // skills inventory has its encoder ready. See `tokenizer.ts` for why this
  // is an explicit init rather than an import-time side effect.
  await initTokenizer();

  // Stub-replay mode: load the transcript up front so a malformed
  // file fails fast (before the harness has issued protocol_init).
  // The engine doesn't emit anything until protocol_init arrives.
  if (stubTranscriptPath !== undefined) {
    try {
      const transcript = loadTranscript(stubTranscriptPath);
      engine = new StubReplayEngine({
        transcript,
        sessionId,
        emit: (msg) => writeLine(msg),
      });
    } catch (err) {
      // writeLineAndExit awaits Bun.write before process.exit so
      // the error frame actually lands in tugcode's stdout pipe.
      // A bare writeLine + process.exit races the async write
      // against the exit and silently drops the frame.
      await writeLineAndExit(
        errorFrame(
          "stub_transcript_load",
          `${err instanceof Error ? err.message : String(err)}`,
          false,
        ),
        1,
      );
      return; // unreachable in production; guard for tests that stub process.exit
    }
  }

  for await (const msg of readLine()) {
    if (isProtocolInit(msg)) {
      // Protocol handshake
      if (msg.version !== 1) {
        // Use writeLineAndExit so the error frame is flushed to
        // stdout before the process exits. With writeLine being
        // serialized through a promise chain, a plain
        // `writeLine(...); process.exit(1)` would race the queued
        // microtask against the exit and silently drop the frame.
        await writeLineAndExit(
          errorFrame(
            "protocol_version_unsupported",
            `Unsupported protocol version: ${msg.version}`,
            false,
          ),
          1,
        );
        return; // unreachable in production; guard for tests that stub process.exit
      }

      // The session's engine is made here, at the handshake. A stub engine
      // was made at startup and is already here.
      if (engine === null) {
        engine = await makeEngine(engineName);
      }
      await engine.handshake(msg.version);
    } else if (isUserMessage(msg)) {
      if (engine === null) {
        console.error("User message received before session initialized");
        continue;
      }
      // An engine that can take no more has emitted its own error, after any
      // turn still streaming; quiesce drains it onto the pipe instead of
      // racing a bare exit against it.
      if ((await engine.submitUserMessage(msg)) === "exhausted") {
        await quiesce("the engine has no more turns", 1);
      }
    } else {
      // Every other inbound verb dispatches through the registry
      // ([#step-13c1]). Unknown verbs can't reach here — `isInboundMessage`
      // gated `readLine`, and protocol_init / user_message are handled above.
      dispatchInbound(msg, {
        engine,
        sessionId,
        projectDir,
        writeLine,
      });
    }
  }
}

main()
  .then(async () => {
    // stdin closed. Kill the claude subprocess (which would otherwise
    // hold the event loop open on its stdout pipe) and exit.
    await quiesce("stdin closed");
  })
  .catch(async (err) => {
    console.error("Fatal error in main loop:", err);
    await quiesce("fatal error in main loop", 1);
  });
