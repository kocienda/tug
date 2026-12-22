/**
 * engine — a session run on OpenAI Codex.
 *
 * {@link CodexEngine} is the second {@link SessionEngine}: it starts one
 * `codex app-server`, opens or resumes a thread on it, and from then on is a
 * translator in both directions. What the card sends becomes app-server
 * requests, and what the app-server says becomes the frames a Session card
 * already reads (see `mapping.ts`).
 *
 * The token Codex spends arrives in the constructor and leaves only in the
 * child's environment. It is on no command line, in no frame and in no log.
 *
 * @module codex/engine
 */

import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";

import { IPC_VERSION, appendLiveOutput } from "@tugproto/outbound";
import type { CommandLifecycle, OutboundMessage } from "@tugproto/outbound";

import type { SessionEngine, UserMessageOutcome } from "../engine.ts";
import {
  defaultJsonlReader,
  historyRootsFromEnv,
  isSubmissionId,
  jsonlPathFor,
  type HistoryRoots,
  type JsonlReadResult,
} from "../journal.ts";
import { ReplayRunner, type InflightTurn, type ReplayHost } from "../replay-runner.ts";
import { errorFrame, writeLine } from "../ipc.ts";
import {
  CODEX_PROMPT_FILES,
  readPluginPrompts,
  resolvePluginDir,
  type EngineName,
} from "../spawn-config.ts";
import type {
  ContentBlock,
  EngineHandover,
  PermissionModeMessage,
  QuestionAnswer,
  ReplayLineageEntry,
  ReplayRelocationOrigin,
  ReplayWindow,
  ToolApproval,
  UserMessage,
} from "../types.ts";
import {
  type After,
  CodexClient,
  CodexDeadlineError,
  CodexRequestError,
  DEFERRED,
  REQUEST_DEADLINE_MS,
  codexSpawnEnv,
  realAfter,
  spawnCodexTransport,
  type Transport,
} from "./client.ts";
import {
  type CodexHome,
  codexCredentialArgs,
  codexPlaces,
  ensureCodexHome,
  recordHookTrust,
  resolveTugtool,
  trustVouched,
} from "./home.ts";
import { CodexJournal } from "./journal-writer.ts";
import {
  type CodexAccount,
  CodexMapper,
  capabilityModels,
  commandText,
  questionsOf,
  type ToolUse,
  withoutKey,
} from "./mapping.ts";
import { DEFAULT_CODEX_MODE, codexModeRow, turnModeParams } from "./modes.ts";
import {
  type CommandExecutionApprovalDecision,
  type HooksListResponse,
  type InitializeResponse,
  type ItemNotification,
  type RequestId,
  type ResponseMessageItem,
  type Thread,
  type ThreadOpenedResponse,
  type ThreadStatusChangedNotification,
  type UserInput,
  isAgentMessage,
  notificationParams,
  serverRequestParams,
} from "./protocol.ts";

/** How Tug names itself to the app-server. */
const CLIENT_INFO = { name: "tug", title: "Tug", version: "1" };

/** How long a shutdown waits for Codex to finish before stopping it. */
const DEFAULT_SHUTDOWN_GRACE_MS = 2000;

/** How long a Codex found hung is given to leave before it is stopped. */
const HUNG_GRACE_MS = 250;

/**
 * Codex's notices about its own configuration, which is Tug's to write.
 * They are logged and not shown (`tuglaws/engine-divergences.md`).
 */
const LOGGED_NOTICES: ReadonlySet<string> = new Set(["warning", "deprecationNotice", "configWarning"]);

/**
 * The horizons a Codex session is held to, so that none of its waits is
 * open-ended. The turn's three are the ones a Claude session has.
 */
export interface CodexDeadlines {
  /** Any one request's answer. */
  requestMs: number;
  /** From asking for a turn to Codex saying it began. */
  turnStartMs: number;
  /** From the thread going idle with a turn open to that turn's end. */
  resultMs: number;
  /** From asking a turn to stop to that turn's end. */
  interruptMs: number;
}

export const CODEX_DEADLINES: CodexDeadlines = {
  requestMs: REQUEST_DEADLINE_MS,
  turnStartMs: 30_000,
  resultMs: 12_000,
  interruptMs: 2_000,
};

/** The watchdogs a turn can have armed. */
type Watchdog = "turn-start" | "result" | "interrupt";

/** The words that ask for a compaction, alone or followed by more. */
const COMPACT_COMMAND = /^\/compact(?:\s|$)/;

/** The tool name the question dialog reads its input under. */
const QUESTION_TOOL = "AskUserQuestion";

/**
 * The session-scoped allow the permission dialog offers beside "Allow once".
 * It names no rule: Codex decides what the session's allowance covers, and
 * the entry coming back in an answer is only the sign that it was chosen.
 */
const SESSION_ALLOW = { type: "addRules", behavior: "allow", destination: "session", rules: [] };

/** An approval Codex is waiting on, by the id the dialog answers with. */
interface PendingApproval {
  serverId: number | string;
  kind: "command" | "patch";
  /** What Codex said it would take, as it said it. A patch request says nothing. */
  offered: CommandExecutionApprovalDecision[];
}

/** A message sent while a turn ran, and whether Codex is being asked to take it. */
interface HeldMessage {
  msg: UserMessage;
  /** A `turn/steer` for it is on the wire, so it can no longer be withdrawn. */
  steering: boolean;
}

/** One question as the deck's dialog is sent it. */
interface ForwardedQuestion {
  question: string;
  header?: string;
  multiSelect: boolean;
  options: Array<{ label: string; description?: string }>;
}

/** A question Codex is waiting on. */
interface PendingQuestion {
  requestId: string;
  /** The turn left open for the answer, which `turn/steer` must name. */
  turnId: string | null;
  titles: string[];
  /** Set when Codex asked by a request, which is answered in its own shape. */
  blocking: { serverId: number | string; ids: string[] } | null;
}

/** Whether Codex offered a decision: a word, or an object keyed by one. */
function offeredDecision(
  offered: CommandExecutionApprovalDecision[],
  name: string,
): CommandExecutionApprovalDecision | undefined {
  return offered.find(
    (d) => d === name || (d !== null && typeof d === "object" && Object.keys(d)[0] === name),
  );
}
export interface CodexEngineOptions {
  projectDir: string;
  /** Tug's id for the session, used until the thread names its own. */
  sessionId: string;
  sessionMode: "new" | "resume";
  /** The thread to resume: the id of the segment being resumed. */
  resumeThreadId?: string;
  initialPermissionMode?: string;
  initialEffort?: string;
  /** The account's credential, a plan token or an API key. A key is given to the child by environment; a plan's child asks `tugtool` for its own. */
  accessToken: string;
  /** Which account that is; the plan when absent. */
  account?: CodexAccount;
  /**
   * Ask OpenAI which models an API key can call, or `null` when it does not
   * say. Asked only on a key; absent, Codex's own list stands.
   */
  keyModels?: (key: string) => Promise<ReadonlySet<string> | null>;
  /**
   * The `codex` to run, as tugcast resolved it for its readiness check;
   * `null` when tugcast found none.
   */
  codexPath?: string | null;
  /** Where frames go. Production writes them to tugcast; a test collects them. */
  emit?: (msg: OutboundMessage) => void;
  /**
   * Start the app-server and return the channel to it. Production spawns
   * `codex`; a test answers from recorded traffic. The token is passed so the
   * one place that needs it is the one that is handed it.
   */
  openTransport?: (accessToken: string) => Transport;
  /** The plugin directory the developer instructions are read from. */
  pluginDir?: string;
  /**
   * Where the session's journal is written. Absent, it is the thread's own
   * file under the Codex root; `null` keeps no journal, for a test that is
   * not about one.
   */
  journalPath?: string | null;
  /** Where each engine's histories are, for the mixed lineage a replay reads (test hook). */
  historyRoots?: HistoryRoots;
  /** How a history is read from disk (test hook). */
  jsonlReader?: (path: string) => Promise<JsonlReadResult>;
  /** tugcast's `sessions.db`, or `null` to open none (test hook). */
  sessionsDbPath?: string | null;
  /**
   * A root that holds its own Codex home and thread files. Absent, the home
   * is the instance's own when the engine spawns `codex` and none when a test
   * supplies the transport, so a test writes nothing it did not ask for.
   */
  codexRoot?: string;
  /**
   * The `tugtool` the hook runs, or `null` for none found, which refuses the
   * session. Absent, it is resolved from `PATH`, the plugin's bundle and
   * `$TUG_BUNDLE_PATH`.
   */
  tugtool?: string | null;
  /** The clock the deadlines are kept on (test hook). */
  after?: After;
  /** Horizons that differ from {@link CODEX_DEADLINES} (test hook). */
  deadlines?: Partial<CodexDeadlines>;
}

/** The turn in flight, kept so a card that connects mid-turn can be shown it. */
interface OpenTurn {
  content: ContentBlock[];
  submissionId: string | undefined;
  /** What the turn has emitted, with each block's streamed text gathered into one frame. */
  frames: OutboundMessage[];
  done: boolean;
}

export class CodexEngine implements SessionEngine {
  /** The engine every history of this session's own is read and written as. */
  private readonly engineName: EngineName = "codex";
  private readonly emit: (msg: OutboundMessage) => void;
  private readonly replay: ReplayRunner;
  private journal: CodexJournal | null = null;
  private turn: OpenTurn | null = null;
  /** A replay is on the wire: live frames are kept for its snapshot and not sent. */
  private holdLive = false;
  private readonly mapper = new CodexMapper();
  private client: CodexClient | null = null;
  private accessToken: string | null;
  private threadId: string | null = null;
  /** A handover that arrived before the thread opened, injected once it does. */
  private pendingHandover: EngineHandover | null = null;
  /** The handover's injection, which the next turn waits behind. */
  private handoverDone: Promise<void> | null = null;
  private model: string | null = null;
  /** The model the card pinned for one turn, over the session's own. */
  private modelOverride: string | null = null;
  private effort: string | null;
  private permissionMode: string;
  private version: string | null = null;
  /** The app-server went away without being asked to. */
  private dead = false;
  private shuttingDown = false;
  /** An interrupt that arrived before the turn it is for had an id. */
  private interruptPending = false;
  /** A `turn/start` is on the wire and its turn has not ended. */
  private turnRequested = false;
  /**
   * Messages sent while a turn ran, in the order they came, each under the
   * id its lifecycle is reported by. One leaves when Codex takes it into the
   * running turn, when it opens a turn of its own, or when it is withdrawn.
   */
  private readonly held = new Map<string, HeldMessage>();
  private readonly approvals = new Map<string, PendingApproval>();
  private question: PendingQuestion | null = null;
  private readonly after: After;
  private readonly deadlines: CodexDeadlines;
  /** What cancels each armed watchdog. */
  private readonly watchdogs = new Map<Watchdog, () => void>();

  constructor(private readonly opts: CodexEngineOptions) {
    this.emit = opts.emit ?? writeLine;
    this.after = opts.after ?? realAfter;
    this.deadlines = { ...CODEX_DEADLINES, ...opts.deadlines };
    this.accessToken = opts.accessToken;
    this.mapper.account = opts.account ?? "plan";
    this.effort = opts.initialEffort ?? null;
    this.permissionMode = opts.initialPermissionMode ?? DEFAULT_CODEX_MODE;
    this.replay = new ReplayRunner(this.replayHost(), {
      ...(opts.sessionsDbPath !== undefined ? { sessionsDbPath: opts.sessionsDbPath } : {}),
    });
  }

  // ---- Handshake ---------------------------------------------------------

  async handshake(version: number): Promise<void> {
    this.emit({
      type: "protocol_ack",
      version,
      session_id: "pending",
      ipc_version: IPC_VERSION,
    });

    try {
      const token = this.accessToken;
      if (token === null || token.length === 0) throw new Error("the session has no OpenAI credential");
      // The token is held for this handshake's spawns. A later process is a new tugcode.
      this.accessToken = null;
      // Codex lists what it knows of, not what a key may call. Asked beside
      // the handshake, so the answer is usually here before it is needed.
      const allowed =
        this.mapper.account === "key" && this.opts.keyModels !== undefined
          ? this.opts.keyModels(token).catch(() => null)
          : null;
      const home = this.prepareHome();
      let client = this.start(token, home);
      let init = await this.initialize(client);
      // A hook Codex has not been told to trust does not run, and a session
      // whose hook does not run writes files nothing gates or attributes, so
      // no thread opens until Codex itself has said the hook is trusted. The
      // record stands in for asking only for the same hook under the same
      // Codex version. Otherwise the trust is read from Codex, written into
      // the config, read by a fresh process, and asked for again.
      if (home !== null && !trustVouched(home.recorded, home.hookDefinition, versionOf(undefined, init))) {
        if (!(await this.hookTrusted(client, home, init))) {
          await this.restart(client);
          client = this.start(token, home);
          init = await this.initialize(client);
          if (!(await this.hookTrusted(client, home, init))) {
            throw new Error("Codex does not trust Tug's PreToolUse hook, so the session was not started");
          }
        }
      }
      const models = await client.request("model/list", {});
      const opened = await this.openThread(client);

      const thread = opened?.thread;
      if (typeof thread?.id !== "string" || thread.id.length === 0) {
        throw new Error("codex opened no thread");
      }
      this.threadId = thread.id;
      if (this.pendingHandover !== null) {
        this.injectHandover(client, thread.id, this.pendingHandover);
        this.pendingHandover = null;
      }
      this.journal = this.openJournal(thread.id);
      try {
        // A thread resumed after a crash may hold a turn with no close.
        this.journal?.recover();
      } catch (err) {
        console.error(`[codex] journal recovery failed: ${describe(err)}`);
      }
      this.model = typeof opened.model === "string" ? opened.model : null;
      this.mapper.model = this.currentModel() ?? "";
      this.version = versionOf(thread, init);

      // The engine is named before the capabilities, so the deck files the
      // model list under Codex's catalog rather than Claude's.
      this.emitMetadata();
      this.emit({
        type: "session_capabilities",
        models: capabilityModels(models?.data, await allowed),
        commands: [],
        agents: [],
        available_output_styles: [],
        output_style: "",
        account: null,
        effort: this.effort,
        version: this.version,
        // Codex claims none of the Claude-only surfaces, and the one it
        // has that Claude Code lacks (`tuglaws/engine-divergences.md`).
        features: ["tool_output_stream"],
        ipc_version: IPC_VERSION,
      });
      this.emit({ type: "session_init", session_id: thread.id, ipc_version: IPC_VERSION });
      this.emitMetadata();
    } catch (err) {
      // The handshake is the one failure with nothing to fall back on: say
      // which and let the caller end the process. A Codex that hung is not
      // left running behind the failure.
      this.dead = true;
      if (this.client !== null) void this.retire(this.client, HUNG_GRACE_MS);
      this.emit(errorFrame("codex_spawn_failed", `Codex could not be started: ${describe(err)}`, false));
      throw err;
    }
  }

  /**
   * Write Codex's home for this launch, or `null` for a test that supplied
   * its own transport and no root.
   */
  private prepareHome(): CodexHome | null {
    const root = this.opts.codexRoot;
    if (root === undefined && this.opts.openTransport !== undefined) return null;
    const tugtool =
      this.opts.tugtool !== undefined
        ? this.opts.tugtool
        : resolveTugtool(this.opts.pluginDir ?? resolvePluginDir());
    if (tugtool === null) {
      throw new Error(
        "tugtool was not found, so Tug's PreToolUse hook cannot run and the session was not started",
      );
    }
    return ensureCodexHome(codexPlaces(root), tugtool);
  }

  private async initialize(client: CodexClient): Promise<InitializeResponse> {
    const init = await client.request("initialize", {
      clientInfo: CLIENT_INFO,
      capabilities: { experimentalApi: true, requestAttestation: false },
    });
    client.notify("initialized");
    return init;
  }

  /**
   * Read the hook's key and hash from Codex, record them as trusted, and
   * return whether the running process already trusts the hook. `false`
   * means the process must be replaced to read the trust just written. A
   * hook Codex did not list, or a `hooks/list` that failed, throws: there is
   * no session without the hook.
   */
  private async hookTrusted(client: CodexClient, home: CodexHome, init: InitializeResponse): Promise<boolean> {
    let listed: HooksListResponse;
    try {
      listed = await client.request("hooks/list", { cwds: [this.opts.projectDir] });
    } catch (err) {
      throw new Error(
        `Codex could not list its hooks (${describe(err)}), so Tug's PreToolUse hook cannot be trusted and the session was not started`,
      );
    }
    const hooks = (Array.isArray(listed.data) ? listed.data : []).flatMap((entry) =>
      Array.isArray(entry?.hooks) ? entry.hooks : [],
    );
    const ours = hooks.find((hook) => hook?.command === home.hookCommand);
    if (
      ours === undefined ||
      typeof ours.key !== "string" ||
      typeof ours.currentHash !== "string"
    ) {
      throw new Error("Codex did not list Tug's PreToolUse hook, so the session was not started");
    }
    recordHookTrust(
      home.home,
      home.hookDefinition,
      { key: ours.key, hash: ours.currentHash },
      versionOf(undefined, init),
    );
    return ours.trustStatus === "trusted";
  }

  /** End a process the handshake is replacing, without reading its exit as a death. */
  private restart(client: CodexClient): Promise<void> {
    return this.retire(client, DEFAULT_SHUTDOWN_GRACE_MS);
  }

  /** End a process whose exit is expected, and stop hearing from it. */
  private async retire(client: CodexClient, graceMs: number): Promise<void> {
    client.onClosed = () => {};
    client.onNotification = () => {};
    client.onRequest = () => undefined;
    await client.close(graceMs);
  }

  /** Start the app-server in `home`, and wire its traffic to the mapper. */
  private start(token: string, home: CodexHome | null): CodexClient {
    const transport =
      this.opts.openTransport !== undefined
        ? this.opts.openTransport(token)
        : this.spawn(token, home);
    const client = new CodexClient(transport, { after: this.after, deadlineMs: this.deadlines.requestMs });
    client.onNotification = (method, params) => this.onNotification(method, params);
    client.onRequest = (method, params, id) => this.onServerRequest(method, params, id);
    client.onClosed = () => this.onClosed();
    this.client = client;
    return client;
  }

  private spawn(token: string, home: CodexHome | null): Transport {
    const codexPath = this.opts.codexPath ?? null;
    if (codexPath === null) throw new Error("codex is not installed");
    if (home === null) throw new Error("Codex has no home to run in");
    return spawnCodexTransport({
      codexPath,
      cwd: this.opts.projectDir,
      // `TUG_SESSION_ID` rides tugcode's own environment into Codex's, so
      // the hook keys what it records on the session as it does under Claude.
      configArgs: codexCredentialArgs(this.mapper.account, home.tugtool),
      env: codexSpawnEnv(process.env, this.mapper.account === "key" ? token : null, home.home),
      onStderr: (line) => console.error(`[codex] ${withoutKey(line)}`),
    });
  }

  private async openThread(client: CodexClient): Promise<ThreadOpenedResponse> {
    const row = codexModeRow(this.permissionMode);
    const policy = {
      approvalPolicy: row.approvalPolicy,
      sandbox: row.sandbox,
      approvalsReviewer: row.approvalsReviewer,
    };
    if (this.opts.sessionMode === "resume") {
      const threadId = this.opts.resumeThreadId ?? this.opts.sessionId;
      try {
        return await client.request("thread/resume", { threadId, cwd: this.opts.projectDir, ...policy });
      } catch (err) {
        // Codex keeps nothing of a thread until its first turn, so one that
        // has had none cannot be resumed. Tug's journal has nothing of it
        // either, and a new thread loses nothing. A thread with a journal is
        // a conversation Codex has lost, which is a failure to report.
        if (!(err instanceof CodexRequestError) || this.hasJournal(threadId)) throw err;
        console.error(`[codex] thread ${threadId} has had no turns; starting a new one`);
      }
    }
    const instructions = readPluginPrompts(
      this.opts.pluginDir ?? resolvePluginDir(),
      CODEX_PROMPT_FILES,
    ).join("\n\n");
    return client.request("thread/start", {
      cwd: this.opts.projectDir,
      ...policy,
      ...(instructions.length > 0 ? { developerInstructions: instructions } : {}),
    });
  }

  /** The thread's journal: the file every reader of a session's history finds it by. */
  private openJournal(threadId: string): CodexJournal | null {
    const at = this.journalFile(threadId);
    return at === null ? null : new CodexJournal({ ...at, sessionId: threadId });
  }

  /** Whether Tug has any history of a thread. A session that keeps no journal cannot say it has none. */
  private hasJournal(threadId: string): boolean {
    const at = this.journalFile(threadId);
    return at === null || existsSync(at.path);
  }

  /** Where a thread's journal is, and the project directory it is filed under. */
  private journalFile(threadId: string): { path: string; cwd: string } | null {
    if (this.opts.journalPath === null) return null;
    // The directory is named for the resolved project path, as replay looks it up.
    let projectDir = this.opts.projectDir;
    try {
      projectDir = realpathSync(projectDir);
    } catch {
      // A path that does not resolve is used as given.
    }
    const path =
      this.opts.journalPath ??
      jsonlPathFor(this.engineName, this.historyRoots(), projectDir, threadId);
    return { path, cwd: projectDir };
  }

  private historyRoots(): HistoryRoots {
    return this.opts.historyRoots ?? historyRootsFromEnv();
  }

  private currentModel(): string | null {
    return this.modelOverride ?? this.model;
  }

  private emitMetadata(): void {
    const model = this.currentModel();
    this.emit({
      type: "system_metadata",
      cwd: this.opts.projectDir,
      engine: "codex",
      account: this.mapper.account,
      ...(this.threadId !== null ? { session_id: this.threadId } : {}),
      ...(model !== null ? { model } : {}),
      ...(this.version !== null ? { version: this.version } : {}),
      permissionMode: this.permissionMode,
      ipc_version: IPC_VERSION,
    });
  }

  // ---- Traffic -----------------------------------------------------------

  private onNotification(method: string, params: unknown): void {
    if (LOGGED_NOTICES.has(method)) console.error(`[codex] ${method}: ${withoutKey(JSON.stringify(params))}`);
    if (this.mapper.isStale(method, params)) return;
    if (method === "turn/started" && (this.turn === null || this.turn.done)) {
      // A turn Codex began by itself, such as its own compaction.
      this.turn = { content: [], submissionId: undefined, frames: [], done: false };
    }
    for (const frame of this.mapper.notification(method, params)) this.live(frame);
    if (method === "turn/started") this.disarm("turn-start");
    if (method === "thread/status/changed") this.threadStatus(notificationParams(method, params));
    if (method === "turn/started" && this.interruptPending) this.sendInterrupt();
    if (method === "turn/started") this.steerHeld();
    if (method === "item/completed") this.askQuestions(notificationParams(method, params));
    if (method === "serverRequest/resolved") {
      // Codex settled a request without the user, as a stop does.
      const settled = notificationParams(method, params).requestId;
      for (const [requestId, pending] of this.approvals) {
        if (pending.serverId === settled) this.approvals.delete(requestId);
      }
    }
    if (method === "turn/completed") {
      this.turnRequested = false;
      this.interruptPending = false;
      this.disarmAll();
      // A turn that ended took its unanswered approvals with it. A question
      // is kept: its answer, if it still comes, opens the next turn.
      this.approvals.clear();
      this.runNextHeld();
    }
  }

  // ---- Approvals and questions -------------------------------------------

  /**
   * A request from Codex. An approval or a question is put to the user and
   * answered when they answer; anything else is refused by the client.
   */
  private onServerRequest(method: string, wire: unknown, id: RequestId): typeof DEFERRED | undefined {
    if (method === "item/commandExecution/requestApproval") {
      const params = serverRequestParams(method, wire);
      this.forwardApproval(id, "command", params, {
        name: "Bash",
        input: {
          command: commandText(params),
          ...(typeof params.reason === "string" ? { description: params.reason } : {}),
        },
      });
      return DEFERRED;
    }
    if (method === "item/fileChange/requestApproval") {
      const params = serverRequestParams(method, wire);
      const itemId = typeof params.itemId === "string" ? params.itemId : "";
      // Codex asks about a patch whole, naming the item; the dialog is given
      // every file the item changes.
      const uses = this.mapper.toolUsesFor(itemId);
      const first = uses[0] ?? { id: itemId, name: "Edit", input: { file_path: "" } };
      this.forwardApproval(id, "patch", { ...params, itemId: first.id }, first, uses);
      return DEFERRED;
    }
    if (method === "item/tool/requestUserInput") {
      const params = serverRequestParams(method, wire);
      const asked = Array.isArray(params.questions) ? params.questions : [];
      const questions = asked
        .map((q) => ({
          id: typeof q?.id === "string" ? q.id : "",
          title: typeof q?.question === "string" ? q.question : "",
          header: typeof q?.header === "string" ? q.header : undefined,
          options: (Array.isArray(q?.options) ? q.options : []).map((o) => ({
            label: typeof o?.label === "string" ? o.label : "",
            ...(typeof o?.description === "string" ? { description: o.description } : {}),
          })),
        }))
        .filter((q) => q.title.length > 0);
      if (questions.length === 0) return undefined;
      const requestId = `codex-question-${id}`;
      this.question = {
        requestId,
        turnId: this.mapper.activeTurnId,
        titles: questions.map((q) => q.title),
        blocking: { serverId: id, ids: questions.map((q) => q.id) },
      };
      this.forwardQuestion(
        requestId,
        typeof params.itemId === "string" ? params.itemId : undefined,
        questions.map((q) => ({
          question: q.title,
          ...(q.header !== undefined ? { header: q.header } : {}),
          multiSelect: false,
          options: q.options,
        })),
      );
      return DEFERRED;
    }
    return undefined;
  }

  private forwardApproval(
    serverId: number | string,
    kind: "command" | "patch",
    params: { reason?: string | null; itemId?: string; availableDecisions?: CommandExecutionApprovalDecision[] },
    use: { name: string; input: object },
    changes: ToolUse[] = [],
  ): void {
    const requestId = `codex-approval-${serverId}`;
    const offered = Array.isArray(params.availableDecisions) ? params.availableDecisions : [];
    this.approvals.set(requestId, { serverId, kind, offered });
    const send = (msg: OutboundMessage) => this.live(msg);
    // A patch may always be allowed for the session; a command only when
    // Codex offered a way to.
    const scoped =
      kind === "patch" ||
      offeredDecision(offered, "acceptForSession") !== undefined ||
      offeredDecision(offered, "acceptWithExecpolicyAmendment") !== undefined;
    send({
      type: "control_request_forward",
      request_id: requestId,
      tool_name: use.name,
      input: use.input as Record<string, unknown>,
      ...(typeof params.reason === "string" ? { decision_reason: params.reason } : {}),
      ...(scoped ? { permission_suggestions: [SESSION_ALLOW] } : {}),
      ...(typeof params.itemId === "string" ? { tool_use_id: params.itemId } : {}),
      ...(changes.length > 0
        ? {
            changes: changes.map((c) => ({
              tool_name: c.name,
              tool_use_id: c.id,
              input: c.input as Record<string, unknown>,
            })),
          }
        : {}),
      is_question: false,
      ipc_version: IPC_VERSION,
    });
  }

  private forwardQuestion(requestId: string, itemId: string | undefined, questions: ForwardedQuestion[]): void {
    this.live({
      type: "control_request_forward",
      request_id: requestId,
      tool_name: QUESTION_TOOL,
      input: { questions },
      ...(itemId !== undefined ? { tool_use_id: itemId } : {}),
      is_question: true,
      ipc_version: IPC_VERSION,
    });
  }

  /** An agent message that asks something opens the question dialog. */
  private askQuestions(params: ItemNotification): void {
    const item = params.item;
    if (item === undefined || !isAgentMessage(item) || typeof item.id !== "string") return;
    const questions = questionsOf(item);
    if (questions.length === 0) return;
    const requestId = `codex-question-${item.id}`;
    this.question = {
      requestId,
      turnId: this.mapper.activeTurnId,
      titles: questions.map((q) => q.title),
      blocking: null,
    };
    this.forwardQuestion(
      requestId,
      item.id,
      questions.map((q) => ({
        question: q.title,
        multiSelect: false,
        options: q.options.map((label) => ({ label })),
      })),
    );
  }

  handleToolApproval(msg: ToolApproval): void {
    const pending = this.approvals.get(msg.request_id);
    if (pending === undefined || this.client === null) return;
    this.approvals.delete(msg.request_id);
    this.forget(msg.request_id);
    this.client.respond(pending.serverId, { decision: approvalDecision(pending, msg) });
  }

  handleQuestionAnswer(msg: QuestionAnswer): void {
    const pending = this.question;
    const client = this.client;
    if (pending === null || pending.requestId !== msg.request_id || client === null) return;
    this.question = null;
    this.forget(msg.request_id);

    if (pending.blocking !== null) {
      const answers: Record<string, { answers: string[] }> = {};
      pending.blocking.ids.forEach((id, n) => {
        const chosen = msg.answers?.[pending.titles[n]!] ?? msg.response ?? "";
        answers[id] = { answers: [chosen] };
      });
      client.respond(pending.blocking.serverId, { answers });
      return;
    }

    const text = answerText(pending.titles, msg);
    const input: UserInput[] = [{ type: "text", text, text_elements: [] }];
    const turnId = this.mapper.activeTurnId;
    if (this.threadId === null) return;
    if (turnId === null) {
      // The turn that asked is over, so the answer opens the next one.
      this.submitUserMessage({ type: "user_message", content: [{ type: "text", text }] } as UserMessage);
      return;
    }
    client.request("turn/steer", { threadId: this.threadId, expectedTurnId: turnId, input }).catch((err) => {
      if (this.dead) return;
      this.emit(errorFrame("codex_protocol_error", `Codex refused the answer: ${describe(err)}`, true));
    });
  }

  handlePermissionMode(msg: PermissionModeMessage): void {
    // Codex takes its three settings with each turn, so the mode is kept for
    // the next one and the card is told at once.
    this.permissionMode = msg.mode;
    this.emitMetadata();
  }

  /**
   * Send one frame of the turn in flight: it is journaled, kept for a card
   * that connects mid-turn, and written unless a replay holds the wire.
   */
  private live(frame: OutboundMessage): void {
    try {
      this.journal?.frame(frame);
    } catch (err) {
      // A journal that cannot be written costs the reload, never the turn.
      console.error(`[codex] journal write failed: ${describe(err)}`);
    }
    this.keep(frame);
    if (!this.holdLive) this.emit(frame);
  }

  private keep(frame: OutboundMessage): void {
    const turn = this.turn;
    if (turn === null) return;
    if (frame.type === "assistant_text" || frame.type === "thinking_text") {
      const at = turn.frames.findIndex(
        (f) => f.type === frame.type && f.msg_id === frame.msg_id && f.block_index === frame.block_index,
      );
      if (at >= 0) {
        const prev = turn.frames[at] as typeof frame;
        // Streamed text is gathered; the block's finished text replaces it.
        turn.frames[at] = frame.is_partial ? { ...prev, text: prev.text + frame.text } : frame;
        return;
      }
    }
    if (frame.type === "streaming_usage") {
      const at = turn.frames.findIndex((f) => f.type === "streaming_usage");
      if (at >= 0) {
        turn.frames[at] = frame;
        return;
      }
    }
    if (frame.type === "tool_use") {
      // A tool use told again, as a patch that changed is, replaces its first telling.
      const at = turn.frames.findIndex((f) => f.type === "tool_use" && f.tool_use_id === frame.tool_use_id);
      if (at >= 0) {
        turn.frames[at] = frame;
        return;
      }
    }
    if (frame.type === "tool_output_delta") {
      // Streamed output is gathered, one frame a call, no more of it than a
      // card draws: a command may print without end.
      const at = turn.frames.findIndex(
        (f) => f.type === "tool_output_delta" && f.tool_use_id === frame.tool_use_id,
      );
      if (at >= 0) {
        const prev = turn.frames[at] as typeof frame;
        turn.frames[at] = { ...prev, delta: appendLiveOutput(prev.delta, frame.delta) };
        return;
      }
      turn.frames.push({ ...frame, delta: appendLiveOutput("", frame.delta) });
      return;
    }
    if (frame.type === "tool_result") {
      // The call's whole output replaces what it streamed.
      turn.frames = turn.frames.filter(
        (f) => !(f.type === "tool_output_delta" && f.tool_use_id === frame.tool_use_id),
      );
    }
    turn.frames.push(frame);
    if (frame.type === "turn_complete" || frame.type === "turn_cancelled") turn.done = true;
  }

  /** Drop an answered dialog from what a connecting card is shown. */
  private forget(requestId: string): void {
    const turn = this.turn;
    if (turn === null) return;
    turn.frames = turn.frames.filter(
      (f) => !(f.type === "control_request_forward" && f.request_id === requestId),
    );
  }

  /** The turn as it stands: its prompt, then everything it has produced. */
  private emitTurnSnapshot(): void {
    const turn = this.turn;
    if (turn === null) return;
    if (turn.content.length > 0) {
      this.emit({
        type: "add_user_message",
        content: turn.content.slice(),
        ...(turn.submissionId !== undefined ? { submissionId: turn.submissionId } : {}),
        inflightSnapshot: true,
        ipc_version: IPC_VERSION,
      });
    }
    for (const frame of turn.frames) this.emit(frame);
  }

  private onClosed(): void {
    if (this.shuttingDown || this.dead) return;
    this.dead = true;
    this.disarmAll();
    this.discardHeld();
    this.emit(errorFrame("codex_protocol_error", "Codex exited while the session was open.", false));
  }

  // ---- Watchdogs ---------------------------------------------------------

  private arm(which: Watchdog, ms: number, fire: () => void): void {
    this.disarm(which);
    this.watchdogs.set(
      which,
      this.after(ms, () => {
        this.watchdogs.delete(which);
        fire();
      }),
    );
  }

  private disarm(which: Watchdog): void {
    this.watchdogs.get(which)?.();
    this.watchdogs.delete(which);
  }

  private disarmAll(): void {
    for (const cancel of this.watchdogs.values()) cancel();
    this.watchdogs.clear();
  }

  /**
   * A turn was asked for. Codex names it within milliseconds; one it has not
   * named by the horizon is one it will never run.
   */
  private armTurnStart(): void {
    const ms = this.deadlines.turnStartMs;
    this.arm("turn-start", ms, () => this.hung(`Codex did not start the turn within ${seconds(ms)}`));
  }

  /**
   * The thread's status, which is the one sign Codex gives that a turn is
   * over before it says so: the thread goes idle, and `turn/completed`
   * follows at once. A thread idle with its turn still open is the turn that
   * closed its reply and never reported its result.
   */
  private threadStatus(params: ThreadStatusChangedNotification): void {
    const status = params.status?.type;
    if ((status === "idle" || status === "systemError") && this.mapper.activeTurnId !== null) {
      const ms = this.deadlines.resultMs;
      this.arm("result", ms, () => this.hung(`Codex did not end the turn within ${seconds(ms)} of going idle`));
    } else {
      this.disarm("result");
    }
  }

  /**
   * End a Codex that has stopped answering, visibly. The open turn is closed
   * as cancelled, so a stop the user asked for always wins and no card is
   * left with a turn nothing will end; the session is then said to be over,
   * and the process is stopped. Idempotent: two watchdogs may fire for one
   * hang.
   */
  private hung(what: string): void {
    if (this.dead || this.shuttingDown) return;
    this.dead = true;
    this.disarmAll();
    this.turnRequested = false;
    this.interruptPending = false;
    this.approvals.clear();
    this.question = null;
    if (this.turn !== null && !this.turn.done) {
      this.live(this.mapper.cancelTurn(`codex-turn-${this.opts.sessionId}`));
    }
    this.discardHeld();
    this.emit(errorFrame("codex_protocol_error", `${what}, so it was stopped.`, false));
    if (this.client !== null) void this.retire(this.client, HUNG_GRACE_MS);
  }

  /**
   * A turn Codex refused: there is none to wait for, and a stop that was
   * waiting for it to be named has nothing to stop.
   */
  private turnRefused(): void {
    this.disarm("turn-start");
    this.turnRequested = false;
    if (this.turn !== null) this.turn.done = true;
    if (this.interruptPending) {
      this.interruptPending = false;
      this.emitInterruptNoop("no_turn");
    }
    this.runNextHeld();
  }

  // ---- Turns -------------------------------------------------------------

  submitUserMessage(msg: UserMessage): UserMessageOutcome {
    const client = this.client;
    if (this.dead || client === null || this.threadId === null) return "exhausted";
    if (this.turnInFlight()) {
      this.hold(msg);
      return "taken";
    }
    this.openTurn(client, this.threadId, msg);
    return "taken";
  }

  /**
   * Whether a message arriving now would land on a turn: one asked for, one
   * running, or one a held message is about to open.
   */
  private turnInFlight(): boolean {
    return this.turnRequested || this.mapper.activeTurnId !== null || this.held.size > 0;
  }

  /** Open a turn for a message. Only ever called with no turn in flight. */
  private openTurn(client: CodexClient, threadId: string, msg: UserMessage): void {
    const model = this.currentModel();
    this.mapper.model = model ?? "";
    this.turnRequested = true;
    this.interruptPending = false;
    this.turn = { content: msg.content, submissionId: msg.submission_id, frames: [], done: false };
    const text = messageText(msg).trim();
    const compacting = isCompaction(msg);
    if (this.journal !== null) {
      this.journal.model = model ?? "";
      try {
        // A compaction is a command with no reply, and is recorded as one.
        if (compacting) this.journal.command("compact", text.slice("/compact".length).trim(), msg.submission_id);
        else this.journal.userTurn(msg.content, this.permissionMode, msg.submission_id);
      } catch (err) {
        console.error(`[codex] journal write failed: ${describe(err)}`);
      }
    }

    if (compacting) {
      // Claude Code takes `/compact` as a command of its own. Codex has a
      // request for it, whose compaction arrives as a turn like any other.
      this.mapper.manualCompact = true;
      this.armTurnStart();
      client.request("thread/compact/start", { threadId }).catch((err) => {
        this.mapper.manualCompact = false;
        if (this.dead) return;
        if (err instanceof CodexDeadlineError) {
          this.hung(`Codex did not answer the compaction within ${seconds(err.deadlineMs)}`);
          return;
        }
        this.turnRefused();
        this.emit(errorFrame("codex_protocol_error", `Codex refused to compact: ${describe(err)}`, true));
      });
      return;
    }

    // A handover being injected lands first, so the turn reads it.
    const handover = this.handoverDone;
    this.handoverDone = null;
    const start = {
      threadId,
      input: turnInput(msg),
      ...(model !== null ? { model } : {}),
      ...(this.effort !== null ? { effort: this.effort } : {}),
      ...turnModeParams(this.permissionMode),
    };
    const startTurn = () => {
      this.armTurnStart();
      return client.request("turn/start", start);
    };
    (handover === null ? startTurn() : handover.then(startTurn))
      .catch((err) => {
        // A server that went away has already said so, once.
        if (this.dead) return;
        if (err instanceof CodexDeadlineError) {
          this.hung(`Codex did not answer the turn within ${seconds(err.deadlineMs)}`);
          return;
        }
        this.turnRefused();
        this.emit(errorFrame("codex_protocol_error", `Codex refused the turn: ${describe(err)}`, true));
      });
  }

  // ---- Messages sent mid-turn --------------------------------------------

  /**
   * Take a message that arrived while a turn was in flight. The turn is
   * never replaced: the message is held, said to be queued, and offered to
   * Codex for the running turn. What Codex does not take into that turn
   * runs as a turn of its own when that one ends.
   */
  private hold(msg: UserMessage): void {
    const uuid = isSubmissionId(msg.submission_id) ? msg.submission_id : randomUUID();
    this.held.set(uuid, { msg, steering: false });
    this.emitLifecycle(uuid, "queued");
    this.steerHeld();
  }

  /**
   * Offer every held message to the running turn, in order. A turn asked
   * for and not yet named cannot be steered, so they wait for its name.
   *
   * `/compact` is a request of its own and never words for the model, so it
   * waits for the turn to end, and what was sent after it waits behind it.
   */
  private steerHeld(): void {
    const client = this.client;
    const turnId = this.mapper.activeTurnId;
    if (this.dead || client === null || this.threadId === null || turnId === null) return;
    for (const [uuid, entry] of this.held) {
      if (entry.steering) continue;
      if (isCompaction(entry.msg)) return;
      entry.steering = true;
      client
        .request("turn/steer", {
          threadId: this.threadId,
          expectedTurnId: turnId,
          input: turnInput(entry.msg),
          clientUserMessageId: uuid,
        })
        .then(
          () => {
            if (this.held.get(uuid) !== entry) return;
            this.held.delete(uuid);
            try {
              this.journal?.steered(entry.msg.content, uuid);
            } catch (err) {
              console.error(`[codex] journal write failed: ${describe(err)}`);
            }
            this.emitLifecycle(uuid, "started");
          },
          (err) => {
            if (this.dead) return;
            if (err instanceof CodexDeadlineError) {
              this.hung(`Codex did not answer a message sent mid-turn within ${seconds(err.deadlineMs)}`);
              return;
            }
            // The turn ended first, or is one that takes no message, as a
            // compaction is. The message waits its turn.
            entry.steering = false;
            if (this.mapper.activeTurnId !== null && this.mapper.activeTurnId !== turnId) {
              this.steerHeld();
            } else {
              this.runNextHeld();
            }
          },
        );
    }
  }

  /**
   * With no turn left running, open one for the oldest held message Codex
   * is not still being asked about. The card is told the message was taken
   * in and then that it is a turn of its own, ahead of that turn's frames.
   */
  private runNextHeld(): void {
    const client = this.client;
    if (this.dead || client === null || this.threadId === null) return;
    if (this.turnRequested || this.mapper.activeTurnId !== null) return;
    for (const [uuid, entry] of this.held) {
      if (entry.steering) continue;
      this.held.delete(uuid);
      this.emitLifecycle(uuid, "started");
      const submissionId = isSubmissionId(entry.msg.submission_id) ? entry.msg.submission_id : undefined;
      this.emit({
        type: "follow_on_started",
        ...(submissionId !== undefined ? { submissionId } : {}),
        content: [...entry.msg.content],
        ipc_version: IPC_VERSION,
      });
      this.openTurn(client, this.threadId, entry.msg);
      return;
    }
  }

  /** Codex is gone, so nothing held will run: say so for each. */
  private discardHeld(): void {
    const dropped = [...this.held.keys()];
    this.held.clear();
    for (const uuid of dropped) this.emitLifecycle(uuid, "discarded");
  }

  /**
   * Withdraw a message sent mid-turn. Only one still waiting is withdrawn:
   * one Codex is being asked to take, or has taken, is reported by its own
   * `started`.
   */
  handleCancelAsyncMessage(submissionId: string): void {
    for (const [uuid, entry] of this.held) {
      if (uuid !== submissionId && entry.msg.submission_id !== submissionId) continue;
      if (entry.steering) return;
      this.held.delete(uuid);
      this.emitLifecycle(uuid, "cancelled");
      return;
    }
  }

  private emitLifecycle(submissionId: string, state: CommandLifecycle["state"]): void {
    this.emit({ type: "command_lifecycle", submissionId, state, ipc_version: IPC_VERSION });
  }

  /**
   * Give the thread the turns of the line it has not seen, after a switch, as
   * real history: `thread/inject_items` with user and assistant messages. A
   * handover that arrives before the thread is open waits for it.
   */
  handleHandover(msg: EngineHandover): void {
    const client = this.client;
    if (this.dead) return;
    if (client === null || this.threadId === null) {
      this.pendingHandover = msg;
      return;
    }
    this.injectHandover(client, this.threadId, msg);
  }

  private injectHandover(client: CodexClient, threadId: string, msg: EngineHandover): void {
    const items = handoverItems(msg);
    const taken = () => this.emit({ type: "handover_taken", ipc_version: IPC_VERSION });
    if (items.length === 0) {
      taken();
      return;
    }
    this.handoverDone = client
      .request("thread/inject_items", { threadId, items })
      .then(
        taken,
        (err) => {
          // A thread without the earlier turns is a worse switch, not a
          // broken session. Nothing is acknowledged, so the turns stay owed.
          console.error(`[codex] thread/inject_items failed; the earlier turns were not handed over: ${describe(err)}`);
        },
      );
  }

  handleInterrupt(_retract: boolean): void {
    if (this.dead || this.client === null) {
      this.emitInterruptNoop("no_process");
      return;
    }
    if (this.mapper.activeTurnId !== null) {
      this.sendInterrupt();
    } else if (this.turnRequested) {
      // The turn is asked for and not yet named: stop it the moment it is.
      this.interruptPending = true;
    } else {
      this.emitInterruptNoop("no_turn");
    }
  }

  private sendInterrupt(): void {
    const turnId = this.mapper.activeTurnId;
    if (this.client === null || this.threadId === null || turnId === null) return;
    this.interruptPending = false;
    // A healthy Codex ends the turn within milliseconds of being asked. One
    // that has not by the horizon is stopped, so the user's stop always wins.
    const ms = this.deadlines.interruptMs;
    this.arm("interrupt", ms, () => this.hung(`Codex did not stop the turn within ${seconds(ms)}`));
    this.client.request("turn/interrupt", { threadId: this.threadId, turnId }).catch(() => {
      // A turn that ended first has nothing left to stop.
    });
  }

  private emitInterruptNoop(reason: "no_process" | "no_turn"): void {
    this.emit({
      type: "interrupt_noop",
      tug_session_id: this.opts.sessionId,
      reason,
      ipc_version: IPC_VERSION,
    });
  }

  // ---- Model and effort --------------------------------------------------

  // Codex takes the model and the effort with each turn, so a change is kept
  // for the next `turn/start` and nothing is restarted.

  handleModelChange(model: string): void {
    this.model = model;
    this.emitMetadata();
  }

  handleModelOverride(model: string | null): void {
    this.modelOverride = model;
    this.emitMetadata();
  }

  async handleEffortChange(effort: string): Promise<void> {
    this.effort = effort.length > 0 ? effort : null;
    this.emitMetadata();
  }

  // ---- Reading back ------------------------------------------------------

  // Codex restores the model's context when a thread is resumed. The card is
  // restored from the journal, by the reader that serves every history
  // written to the transcript contract.

  private replayHost(): ReplayHost {
    return {
      sessionId: () => this.opts.sessionId,
      resumeSessionId: () => this.threadId ?? this.opts.resumeThreadId ?? null,
      projectDir: () => this.opts.projectDir,
      historyRoots: () => this.historyRoots(),
      engine: () => this.engineName,
      readJsonl: (path) => (this.opts.jsonlReader ?? defaultJsonlReader)(path),
      relocation: () => null,
      // Codex's process is its app-server, which outlives a replay; a replay
      // is read from the journal and never races it.
      liveProcess: () => null,
      activeTurn: () => this.inflightTurn(),
      exitClassification: () => null,
      emitInflightTurnFromActiveTurn: () => this.emitTurnSnapshot(),
    };
  }

  /**
   * The turn in flight as the replay runner reads one: whether it has
   * ended, and a switch that holds its live frames back while the replay is
   * on the wire. The runner asks nothing else of it.
   */
  private inflightTurn(): InflightTurn | null {
    const turn = this.turn;
    if (turn === null || turn.done) return null;
    const held = {
      get: () => this.holdLive,
      set: (value: boolean) => {
        this.holdLive = value;
      },
    };
    return {
      gotResult: false,
      interrupted: false,
      get suppressEmit() {
        return held.get();
      },
      set suppressEmit(value: boolean) {
        held.set(value);
      },
    };
  }

  requestInflight(): void {
    if (this.replay.replayActive) return;
    this.emit({ type: "replay_started", inflight_only: true, ipc_version: IPC_VERSION });
    this.emitTurnSnapshot();
    this.emit({ type: "replay_complete", count: 0, ipc_version: IPC_VERSION });
  }

  runReplay(
    window?: ReplayWindow,
    lineage?: ReplayLineageEntry[],
    relocation?: ReplayRelocationOrigin,
    askId?: string,
  ): Promise<void> {
    return this.replay.runReplay(window, lineage, relocation, askId);
  }

  cancelReplay(): void {
    this.replay.cancelReplay();
  }

  // ---- Shutdown ----------------------------------------------------------

  async shutdown(opts?: { graceMs?: number }): Promise<void> {
    this.shuttingDown = true;
    this.disarmAll();
    this.replay.closeSessionsDb();
    this.journal?.close();
    const client = this.client;
    if (client === null || client.closedNow) return;
    await client.close(opts?.graceMs ?? DEFAULT_SHUTDOWN_GRACE_MS);
  }
}

/**
 * The Responses items a handover is injected as: each user turn an
 * `input_text` message, each assistant turn an `output_text` one, and a
 * summary one user message.
 */
export function handoverItems(msg: EngineHandover): ResponseMessageItem[] {
  const items: ResponseMessageItem[] = [];
  if (typeof msg.summary === "string" && msg.summary.trim().length > 0) {
    items.push({
      type: "message",
      role: "user",
      content: [{ type: "input_text", text: `Earlier in this session, on another engine (summarised):\n\n${msg.summary}` }],
    });
  }
  for (const turn of msg.turns ?? []) {
    if (turn.text.length === 0) continue;
    items.push(
      turn.role === "assistant"
        ? { type: "message", role: "assistant", content: [{ type: "output_text", text: turn.text }] }
        : { type: "message", role: "user", content: [{ type: "input_text", text: turn.text }] },
    );
  }
  return items;
}

/** The words of a user message, without its images. */
function messageText(msg: UserMessage): string {
  return msg.content
    .map((block) => (block.type === "text" ? block.text : ""))
    .join("");
}

/** Whether a message is the `/compact` command. */
function isCompaction(msg: UserMessage): boolean {
  return COMPACT_COMMAND.test(messageText(msg).trim());
}

/**
 * The decision Codex is given for an answered approval. A session-scoped
 * allow takes `acceptForSession` where it is offered and otherwise the
 * amendment Codex proposed, as it proposed it; a deny takes `decline`, or
 * `cancel` where a command was not offered `decline`, which also ends the turn.
 */
function approvalDecision(pending: PendingApproval, msg: ToolApproval): CommandExecutionApprovalDecision {
  if (msg.decision === "allow") {
    const scoped = Array.isArray(msg.updatedPermissions) && msg.updatedPermissions.length > 0;
    if (!scoped) return "accept";
    if (pending.kind === "patch") return "acceptForSession";
    return (
      offeredDecision(pending.offered, "acceptForSession") ??
      offeredDecision(pending.offered, "acceptWithExecpolicyAmendment") ??
      "accept"
    );
  }
  if (pending.kind === "patch") return "decline";
  return offeredDecision(pending.offered, "decline") !== undefined ? "decline" : "cancel";
}

/** The user's answer as the words Codex is sent: the choice, or their own reply. */
function answerText(titles: string[], msg: QuestionAnswer): string {
  if (msg.answers === undefined) return msg.response ?? "";
  if (titles.length === 1) return msg.answers[titles[0]!] ?? "";
  return titles
    .filter((title) => msg.answers![title] !== undefined)
    .map((title) => `${title}: ${msg.answers![title]}`)
    .join("\n");
}

/** What a user message carries, as a turn's input. */
function turnInput(msg: UserMessage): UserInput[] {
  const input: UserInput[] = [];
  for (const block of msg.content) {
    if (block.type === "text") {
      input.push({ type: "text", text: block.text, text_elements: [] });
    } else if (block.type === "image") {
      input.push({
        type: "image",
        url: `data:${block.source.media_type};base64,${block.source.data}`,
      });
    }
  }
  return input;
}

/**
 * The Codex version a session runs on: the thread names it, and before that
 * the app-server's user agent (`tug/0.179.0 (…)`) carries it.
 */
function versionOf(thread: Thread | undefined, init: InitializeResponse): string | null {
  if (typeof thread?.cliVersion === "string" && thread.cliVersion.length > 0) return thread.cliVersion;
  const agent = typeof init?.userAgent === "string" ? init.userAgent : "";
  const match = /\/(\d+\.\d+\.\d+)/.exec(agent);
  return match !== null ? match[1]! : null;
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function seconds(ms: number): string {
  return `${Number((ms / 1000).toFixed(1))} s`;
}
