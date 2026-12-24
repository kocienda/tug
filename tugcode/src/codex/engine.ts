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
import { existsSync, readFileSync, realpathSync } from "node:fs";

import { CODEX_ENGINE_FEATURES, IPC_VERSION, appendLiveOutput } from "@tugproto/outbound";
import type { CommandLifecycle, ControlRequestForward, OutboundMessage, SessionCapabilities } from "@tugproto/outbound";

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
  SessionStageSpec,
  ToolApproval,
  UserMessage,
} from "../types.ts";
import {
  type SkillLimits,
  askTugtool,
  editsWithin,
  isPlainRead,
  mayPatch,
  noAskText,
  onlyReads,
  shellScript,
  turnLimitsPath,
  writeTurnLimits,
} from "./access.ts";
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
  bundledTugtool,
  codexCredentialArgs,
  codexPlaces,
  ensureCodexHome,
  readHookTrust,
  recordHookTrust,
  resolveTugtool,
  trustVouched,
} from "./home.ts";
import { type HookCall, HookDoor } from "./hook-door.ts";
import { CodexJournal, carryJournal } from "./journal-writer.ts";
import {
  JUDGE_EFFORT,
  JUDGE_MODEL,
  JUDGE_TIME_LIMIT_MS,
  type JudgeRequest,
  type JudgedCall,
  type Verdict,
  blockedNotice,
  blockedText,
  judgeCall,
  patchUses,
} from "./judge.ts";
import {
  type CodexAccount,
  CodexMapper,
  capabilityModels,
  defaultModel,
  commandText,
  QUESTION_TOOL,
  questionsOf,
  type ToolUse,
  withoutKey,
} from "./mapping.ts";
import {
  DEFAULT_CODEX_MODE,
  EDIT_ACCEPTING_MODES,
  READ_ACCEPTING_MODES,
  codexModeName,
  codexModeRow,
  turnModeParams,
} from "./modes.ts";
import { SessionRecord } from "./record.ts";
import {
  type CodexSkill,
  codexPluginDir,
  codexSkillsRoot,
  readCodexSkills,
  skillCall,
  skillCommands,
} from "./skills.ts";
import { readModelWindows } from "./windows.ts";
import {
  type CommandExecutionApprovalDecision,
  type CommandExecutionRequestApprovalParams,
  type HooksListResponse,
  type InitializeResponse,
  type ItemNotification,
  type ModelListResponse,
  type RequestId,
  type ResponseMessageItem,
  type ServerRequestResult,
  type Thread,
  type ThreadConfig,
  type ThreadOpenedResponse,
  type ThreadPolicyParams,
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

/**
 * The session-scoped allow the permission dialog offers beside "Allow once".
 * It names no rule: Codex decides what the session's allowance covers, and
 * the entry coming back in an answer is only the sign that it was chosen.
 */
const SESSION_ALLOW = { type: "addRules", behavior: "allow", destination: "session", rules: [] };

/**
 * How many blocks in a row bring a call to the user. By then Codex is set on
 * something the judge will not have, and only the user can say who is right.
 */
const BLOCKS_BEFORE_ASKING = 3;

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
  /** The tool use the question is drawn as, and the questions it holds. */
  toolUseId: string;
  questions: ForwardedQuestion[];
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
  /**
   * The thread the session is already on. A resume names the segment being
   * resumed; a session opened new names one once it has had a thread, when
   * its process is started again after a crash.
   */
  resumeThreadId?: string;
  /**
   * The conversation this session forks from when a card changes its project
   * directory (`--relocate-from`, `--relocate-from-dir`). Read only until the
   * session has a thread of its own.
   */
  relocation?: { parentClaudeId: string; parentProjectDir: string };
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
   * one place that needs it is the one that is handed it, and `env` is the
   * environment the process would run under, or `null` with no home to run in.
   */
  openTransport?: (accessToken: string, env: Record<string, string> | null) => Transport;
  /** The plugin directory the developer instructions are read from. Codex's skill folder is beside it. */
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
  /**
   * Whether the hook approves a command on Claude Code. Absent, the hook's
   * own `tugtool` is asked, and an engine with no hook approves none.
   */
  hookApproves?: (command: string, cwd: string) => Promise<boolean>;
  /** Who judges a call in Auto. Absent, a model on the session's own account (test hook). */
  judge?: (request: JudgeRequest, signal: AbortSignal) => Promise<Verdict>;
  /**
   * Each model's context window, by name. Absent, the installed `codex` is
   * asked, and an engine with none to ask knows of no window.
   */
  modelWindows?: () => Promise<ReadonlyMap<string, number>>;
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

/** The thread a fork is made from, and the project directory its journal is filed under. */
interface ForkParent {
  threadId: string;
  projectDir: string;
}

/** A thread open on a process whose environment names it. */
interface OpenedSession {
  client: CodexClient;
  init: InitializeResponse;
  /** What Codex lists, or `null` when it was not asked. */
  models: ModelListResponse | null;
  thread: Thread & { id: string };
  /** The model Codex opened the thread on. */
  model: string | null;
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
  private mapper: CodexMapper;
  private client: CodexClient | null = null;
  /** The credential a process is started with. A plan's is dropped once the session is open: its Codex asks for its own. */
  private accessToken: string;
  private threadId: string | null = null;
  /** The arc the session is a stage of, which its process carries as `TUG_ARC`. */
  private arc: string | null = null;
  /** The tokens at which Codex compacts the thread by itself, or `null` for its own default. */
  private compactLimit: number | null = null;
  /** The window the card was last told of, for the thread it is on. */
  private windowTold: number | null = null;
  /**
   * Held while one session is being replaced by the next, from the end of the
   * old process to the thread open on the new one. A message that arrives
   * behind the command waits on it, so it reaches the session it is for.
   */
  private replacing: Promise<void> | null = null;
  /** The models and what they can do, as the handshake read them. */
  private models: SessionCapabilities["models"] = [];
  /** A handover that arrived before the thread opened, injected once it does. */
  private pendingHandover: EngineHandover | null = null;
  /** The handover's injection, which the next turn waits behind. */
  private handoverDone: Promise<void> | null = null;
  private model: string | null = null;
  /**
   * What Codex runs on when no model is named: the one it opened a new thread
   * on, or the one it lists as its default when this session's was resumed.
   */
  private defaultModel: string | null = null;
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
  /** Tug's skills, once Codex has been pointed at them. */
  private skills: CodexSkill[] = [];
  /** What the turn in flight is held to, when one of Tug's skills opened it. */
  private limits: SkillLimits | null = null;
  /** Where the hook reads those limits, or `null` for an engine with no hook. */
  private limitsPath: string | null = null;
  private hookApproves: ((command: string, cwd: string) => Promise<boolean>) | null = null;
  /** Commands Codex asked about that `tugtool` is still being asked about. */
  private readonly deciding = new Set<RequestId>();
  /** Where the hook asks about each call, or `null` for an engine with no hook. */
  private door: HookDoor | null = null;
  /** What the user has said on this thread and what it has done, for the judge. */
  private record = new SessionRecord();
  /** The user's part of a message that answers questions, whose text holds the model's questions too. */
  private readonly answered = new WeakMap<UserMessage, string>();
  /** Each judgment that is out, by what calls it off. */
  private readonly judging = new Set<AbortController>();
  /** Calls the judge allowed whose approval request has not come yet, by id. */
  private readonly allowed = new Set<string>();
  /** Calls the judge blocked that the user is to settle instead: why, by id. */
  private readonly contested = new Map<string, string>();
  /** How many calls the judge has blocked in this turn since one was last allowed. */
  private blocksInARow = 0;
  private readonly approvals = new Map<string, PendingApproval>();
  /** The questions not yet answered, in the order they were asked. */
  private questions: PendingQuestion[] = [];
  private readonly after: After;
  private readonly deadlines: CodexDeadlines;
  /** What cancels each armed watchdog. */
  private readonly watchdogs = new Map<Watchdog, () => void>();

  constructor(private readonly opts: CodexEngineOptions) {
    this.emit = opts.emit ?? writeLine;
    this.after = opts.after ?? realAfter;
    this.deadlines = { ...CODEX_DEADLINES, ...opts.deadlines };
    this.accessToken = opts.accessToken;
    this.mapper = this.newMapper();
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
      if (token.length === 0) throw new Error("the session has no OpenAI credential");
      // Codex lists what it knows of, not what a key may call. Asked beside
      // the handshake, so the answer is usually here before it is needed.
      const allowed =
        this.mapper.account === "key" && this.opts.keyModels !== undefined
          ? this.opts.keyModels(token).catch(() => null)
          : null;
      // A session opened new that is started again after a crash names the
      // thread it had, and goes back to it rather than opening or forking
      // another.
      const resume =
        this.opts.resumeThreadId ?? (this.opts.sessionMode === "resume" ? this.opts.sessionId : null);
      const relocation = resume === null ? this.opts.relocation : undefined;
      const parent: ForkParent | null =
        relocation === undefined
          ? null
          : { threadId: relocation.parentClaudeId, projectDir: relocation.parentProjectDir };
      const opened = await this.openSession(resume, true, parent);
      if (this.mapper.account !== "key") this.accessToken = "";
      this.model = opened.model;
      // A fork opens on its parent's model, which the card may have chosen.
      this.defaultModel =
        (resume === null && parent === null ? opened.model : null) ?? defaultModel(opened.models?.data);
      this.seat(opened);
      this.models = capabilityModels(opened.models?.data, await allowed);

      // The engine is named before the capabilities, so the deck files the
      // model list under Codex's catalog rather than Claude's.
      this.emitMetadata();
      this.emitCapabilities();
      // Announced before the init, as Claude's is, so tugcast has the edge
      // to record when the id it names arrives.
      if (parent !== null) {
        this.emit({
          type: "session_segment",
          kind: "relocate",
          parentSessionId: parent.threadId,
          newSessionId: opened.thread.id,
          ipc_version: IPC_VERSION,
        });
      }
      this.emit({ type: "session_init", session_id: opened.thread.id, ipc_version: IPC_VERSION });
      this.emitMetadata();
    } catch (err) {
      // The handshake is the one failure with nothing to fall back on: say
      // which and let the caller end the process.
      this.openFailed(err);
      throw err;
    }
  }

  /** A session that could not be opened. A Codex that hung is not left running behind the failure. */
  private openFailed(err: unknown): void {
    this.dead = true;
    this.closeDoor();
    if (this.client !== null) void this.retire(this.client, HUNG_GRACE_MS);
    this.emit(errorFrame("codex_spawn_failed", `Codex could not be started: ${describe(err)}`, false));
  }

  /**
   * Open a thread, resumed, forked or new, on a process whose environment
   * carries the thread's own id. The hook, every command and the skills read
   * that id as `TUG_SESSION_ID`, and it is the one the ledger has a row for.
   *
   * Codex names a new thread only once it is open, by which time the process
   * and its environment exist. So a new thread is opened by one process, put
   * on disk by naming it, and resumed by a second that has the id from birth.
   * A fork is a new thread too, and begins with its parent's history on both
   * sides: Codex's, which the model reads, and Tug's journal, which the card
   * does.
   *
   * `listModels` asks Codex for its models too, which a session replaced in
   * place already has.
   */
  private async openSession(
    resume: string | null,
    listModels: boolean,
    parent: ForkParent | null = null,
  ): Promise<OpenedSession> {
    const home = this.prepareHome();
    if (home !== null) {
      this.limitsPath = turnLimitsPath(home.home, this.opts.sessionId);
      this.openDoor();
    }
    this.hookApproves =
      this.opts.hookApproves ??
      (home === null ? null : (command, cwd) => askTugtool(home.tugtool, command, cwd));
    // A process that died mid-turn left its turn's limits behind.
    this.holdTo(null);

    const named = resume ?? this.opts.sessionId;
    let { client, init } = await this.connect(home, named);
    const models = listModels ? await client.request("model/list", {}) : null;
    // Before the thread, so its first turn already knows them.
    this.skills = await this.registerSkills(client);
    let opened = parent === null ? await this.openThread(client, resume) : await this.forkThread(client, parent);
    const id = threadIdOf(opened);
    if (home !== null && id !== named) {
      await client.request("thread/name/set", { threadId: id, name: CLIENT_INFO.title });
      await this.restart(client);
      ({ client, init } = await this.connect(home, id));
      this.skills = await this.registerSkills(client);
      opened = await this.resumeThread(client, id, parent === null);
      if (threadIdOf(opened) !== id) throw new Error("codex resumed another thread");
    }
    if (parent !== null) this.carryHistory(parent, id);
    return {
      client,
      init,
      models,
      thread: { ...opened.thread, id },
      model: typeof opened.model === "string" ? opened.model : null,
    };
  }

  /**
   * Start a process for `session` and shake its hand. A hook Codex has not
   * been told to trust does not run, and a session whose hook does not run
   * writes files nothing gates or attributes, so no thread opens until Codex
   * itself has said the hook is trusted. The record stands in for asking only
   * for the same hook under the same Codex version. Otherwise the trust is
   * read from Codex, written into the config, read by a fresh process, and
   * asked for again.
   */
  private async connect(
    home: CodexHome | null,
    session: string,
  ): Promise<{ client: CodexClient; init: InitializeResponse }> {
    let client = this.start(home, session);
    let init = await this.initialize(client);
    if (home === null) return { client, init };
    const recorded = readHookTrust(home.home, home.hookDefinition);
    if (trustVouched(recorded, home.hookDefinition, versionOf(undefined, init))) return { client, init };
    if (!(await this.hookTrusted(client, home, init))) {
      await this.restart(client);
      client = this.start(home, session);
      init = await this.initialize(client);
      if (!(await this.hookTrusted(client, home, init))) {
        throw new Error("Codex does not trust Tug's PreToolUse hook, so the session was not started");
      }
    }
    return { client, init };
  }

  /** Make an opened thread the one the engine runs. */
  private seat(opened: OpenedSession): void {
    const { client, thread, init } = opened;
    this.threadId = thread.id;
    // Before a handover, whose turns are the user's words too.
    this.record = this.recordOf(thread.id);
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
    this.mapper.model = this.currentModel() ?? "";
    this.version = versionOf(thread, init);
  }

  private newMapper(): CodexMapper {
    const mapper = new CodexMapper();
    mapper.account = this.opts.account ?? "plan";
    return mapper;
  }

  private emitCapabilities(): void {
    this.emit({
      type: "session_capabilities",
      models: this.models,
      commands: skillCommands(this.skills),
      agents: [],
      available_output_styles: [],
      output_style: "",
      account: null,
      effort: this.effort,
      version: this.version,
      // What differs from Claude Code is in `tuglaws/engine-divergences.md`.
      features: [...CODEX_ENGINE_FEATURES],
      ipc_version: IPC_VERSION,
    });
  }

  // ---- A new session in place --------------------------------------------

  /**
   * Replace the session: with a fresh one, the wheel seating a stage or a
   * plain `/new`, or with a fork of the one the card is on. Codex has no
   * counterpart to Claude Code's `--continue`, so a continue does nothing
   * here.
   */
  async handleSessionCommand(command: "fork" | "continue" | "new", stage?: SessionStageSpec): Promise<void> {
    if (command === "continue") {
      console.error("[codex] a session cannot continue on Codex; the command was dropped");
      return;
    }
    while (this.replacing !== null) await this.replacing;
    if (this.shuttingDown) return;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.replacing = gate;
    try {
      await (command === "fork" ? this.forkSession() : this.newSession(stage));
    } finally {
      this.replacing = null;
      release();
    }
  }

  /**
   * End the thread's process and open a new thread on another, announced as
   * Claude's rotation is (`SessionManager.newSession`): the segment, then the
   * `session_init` that seats it. With no stage the arc is cleared, because
   * it belongs to an arc and not to a card.
   */
  private async newSession(stage?: SessionStageSpec): Promise<void> {
    const parentSessionId = this.threadId ?? this.opts.sessionId;
    await this.endThread();
    this.arc = stage?.arc ?? null;
    if (stage?.effort !== undefined) this.effort = stage.effort.length > 0 ? stage.effort : null;

    let opened: OpenedSession;
    try {
      this.compactLimit = await this.compactLimitFor(stage?.autocompact_pct);
      opened = await this.openSession(null, false);
    } catch (err) {
      // The session is over, and the next message says so to `main.ts`. A
      // quiesce that closed the process under it has nothing to report.
      if (!this.shuttingDown) this.openFailed(err);
      return;
    }
    // The model is the card's and outlives the thread.
    this.model ??= opened.model;
    this.defaultModel = opened.model ?? this.defaultModel;
    this.seat(opened);
    this.emit({
      type: "session_segment",
      kind: stage !== undefined ? "rotation" : "new",
      parentSessionId,
      newSessionId: opened.thread.id,
      ...(stage !== undefined
        ? {
            stage: stage.name,
            model: this.model ?? "",
            ...(stage.document !== undefined ? { document: stage.document } : {}),
            ...(this.arc !== null ? { arc: this.arc } : {}),
            ...(stage.steps !== undefined ? { steps: stage.steps } : {}),
            ...(stage.prompt !== undefined ? { prompt: stage.prompt } : {}),
            ...(stage.submission_id !== undefined ? { submission_id: stage.submission_id } : {}),
          }
        : {}),
      ipc_version: IPC_VERSION,
    });
    this.emit({ type: "session_init", session_id: opened.thread.id, ipc_version: IPC_VERSION });
    this.emitMetadata();
    this.emitCapabilities();
  }

  /**
   * End the thread's process and go on in a fork of the thread, announced as
   * a new session in place is. What the card was set to stays: the arc, the
   * model, the effort and the mode. A thread that has had no turn holds
   * nothing to carry, and Codex may keep nothing of it to fork, so its fork
   * is a thread opened new.
   */
  private async forkSession(): Promise<void> {
    const parentSessionId = this.threadId ?? this.opts.resumeThreadId ?? this.opts.sessionId;
    await this.endThread();
    const parent = this.hasJournal(parentSessionId)
      ? { threadId: parentSessionId, projectDir: this.opts.projectDir }
      : null;
    let opened: OpenedSession;
    try {
      opened = await this.openSession(null, false, parent);
    } catch (err) {
      if (!this.shuttingDown) this.openFailed(err);
      return;
    }
    this.model ??= opened.model;
    this.seat(opened);
    this.emit({
      type: "session_segment",
      kind: "fork",
      parentSessionId,
      newSessionId: opened.thread.id,
      ipc_version: IPC_VERSION,
    });
    this.emit({ type: "session_init", session_id: opened.thread.id, ipc_version: IPC_VERSION });
    this.emitMetadata();
    this.emitCapabilities();
  }

  /**
   * A stage's own compaction line, which it is given as a percent of the
   * window, in the tokens Codex takes. A window nobody can name leaves
   * Codex's default standing: a guess that fell short would compact the
   * stage before it is asked to yield.
   */
  private async compactLimitFor(percent: number | undefined): Promise<number | null> {
    if (percent === undefined) return null;
    const model = this.currentModel() ?? this.defaultModel;
    const window = model === null ? undefined : (await this.modelWindows()).get(model);
    if (window === undefined) {
      console.error(`[codex] no window is known for ${model ?? "the model"}; Codex's own compaction line stands`);
      return null;
    }
    return Math.floor((window * percent) / 100);
  }

  private async modelWindows(): Promise<ReadonlyMap<string, number>> {
    if (this.opts.modelWindows !== undefined) return this.opts.modelWindows();
    const codexPath = this.opts.codexPath ?? null;
    if (codexPath === null || this.opts.openTransport !== undefined) return new Map();
    return readModelWindows(codexPath, codexPlaces(this.opts.codexRoot).home);
  }

  /**
   * End the thread and its process, and forget what belonged to them. A turn
   * still running is ended as a recovery cancel, since retiring it was
   * deliberate, unless the user had already asked it to stop.
   */
  private async endThread(): Promise<void> {
    const client = this.client;
    this.client = null;
    const stopping = this.interruptPending || this.watchdogs.has("interrupt");
    this.disarmAll();
    this.closeQuestions(() => true);
    if (this.turn !== null && !this.turn.done) {
      const cancelled = this.mapper.cancelTurn(`codex-turn-${this.threadId ?? this.opts.sessionId}`);
      this.live(stopping ? cancelled : ({ ...cancelled, is_recovery: true } as OutboundMessage));
    }
    // A replay on the wire still owes the card the turn's end.
    if (!this.holdLive) this.turn = null;
    this.discardHeld();
    this.turnRequested = false;
    this.interruptPending = false;
    this.dropUndecided();
    this.handoverDone = null;
    this.modelOverride = null;
    this.windowTold = null;
    this.mapper = this.newMapper();
    this.journal?.close();
    this.journal = null;
    if (client !== null) await this.retire(client, DEFAULT_SHUTDOWN_GRACE_MS);
    // After the process, so what was still running stayed held to them.
    this.holdTo(null);
    // A Codex that had died is replaced like any other.
    this.dead = false;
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
        : resolveTugtool(this.pluginDir());
    if (tugtool === null) {
      throw new Error(
        "tugtool was not found, so Tug's PreToolUse hook cannot run and the session was not started",
      );
    }
    return ensureCodexHome(codexPlaces(root), tugtool, bundledTugtool(this.pluginDir()));
  }

  private pluginDir(): string {
    return this.opts.pluginDir ?? resolvePluginDir();
  }

  /**
   * Point Codex at Tug's skills, and return the ones the session offers.
   * Nothing is written to the project or to Codex's home. A Codex that
   * refuses the folder has none of them, so none is offered.
   */
  private async registerSkills(client: CodexClient): Promise<CodexSkill[]> {
    const dir = codexPluginDir(this.pluginDir());
    const skills = readCodexSkills(dir);
    if (skills.length === 0) return [];
    try {
      await client.request("skills/extraRoots/set", { extraRoots: [codexSkillsRoot(dir)] });
    } catch (err) {
      if (!(err instanceof CodexRequestError)) throw err;
      console.error(`[codex] Codex refused Tug's skill folder: ${describe(err)}`);
      return [];
    }
    return skills;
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
  private start(home: CodexHome | null, session: string): CodexClient {
    if (this.shuttingDown) throw new Error("the session is ending");
    const token = this.accessToken;
    const env =
      home === null
        ? null
        : codexSpawnEnv(
            process.env,
            this.mapper.account === "key" ? token : null,
            home.home,
            codexPluginDir(this.pluginDir()),
            { limits: turnLimitsPath(home.home, this.opts.sessionId), door: this.door?.path ?? null },
            { id: session, arc: this.arc },
          );
    const transport =
      this.opts.openTransport !== undefined ? this.opts.openTransport(token, env) : this.spawn(home, env);
    const client = new CodexClient(transport, { after: this.after, deadlineMs: this.deadlines.requestMs });
    client.onNotification = (method, params) => this.onNotification(method, params);
    client.onRequest = (method, params, id) => this.onServerRequest(method, params, id);
    client.onClosed = () => this.onClosed();
    this.client = client;
    return client;
  }

  private spawn(home: CodexHome | null, env: Record<string, string> | null): Transport {
    const codexPath = this.opts.codexPath ?? null;
    if (codexPath === null) throw new Error("codex is not installed");
    if (home === null || env === null) throw new Error("Codex has no home to run in");
    return spawnCodexTransport({
      codexPath,
      cwd: this.opts.projectDir,
      configArgs: codexCredentialArgs(this.mapper.account, home.tugtool),
      env,
      onStderr: (line) => console.error(`[codex] ${withoutKey(line)}`),
    });
  }

  private async openThread(client: CodexClient, resume: string | null): Promise<ThreadOpenedResponse> {
    if (resume !== null) {
      const turnless = !this.hasJournal(resume);
      try {
        return await this.resumeThread(client, resume, turnless);
      } catch (err) {
        // Codex may keep nothing of a thread that has had no turn, which then
        // cannot be resumed. Tug's journal has nothing of it either, and a new
        // thread loses nothing. A thread with a journal is a conversation
        // Codex has lost, which is a failure to report.
        if (!(err instanceof CodexRequestError) || !turnless) throw err;
        console.error(`[codex] thread ${resume} has had no turns; starting a new one`);
      }
    }
    return client.request("thread/start", {
      cwd: this.opts.projectDir,
      ...this.threadPolicy(),
      ...this.threadConfig(),
      ...this.instructions(),
    });
  }

  /**
   * Resume a thread. Codex writes a thread's instructions to disk with its
   * first turn, so one that has had none is given them again.
   */
  private resumeThread(client: CodexClient, threadId: string, turnless: boolean): Promise<ThreadOpenedResponse> {
    return client.request("thread/resume", {
      threadId,
      cwd: this.opts.projectDir,
      ...this.threadPolicy(),
      ...this.threadConfig(),
      ...(turnless ? this.instructions() : {}),
    });
  }

  /**
   * Fork a thread. Codex carries the parent's instructions with its history,
   * so none are given: a second copy would only fill the window.
   */
  private forkThread(client: CodexClient, parent: ForkParent): Promise<ThreadOpenedResponse> {
    return client.request("thread/fork", {
      threadId: parent.threadId,
      cwd: this.opts.projectDir,
      excludeTurns: true,
      ...this.threadPolicy(),
      ...this.threadConfig(),
    });
  }

  /**
   * Begin a fork's journal with its parent's. A journal that cannot be
   * carried costs the card its history and not the conversation, which Codex
   * holds, so the session goes on.
   */
  private carryHistory(parent: ForkParent, threadId: string): void {
    const from = this.journalFile(parent.threadId, parent.projectDir);
    const to = this.journalFile(threadId);
    if (from === null || to === null || from.path === to.path) return;
    try {
      carryJournal(from.path, { ...to, sessionId: threadId });
    } catch (err) {
      console.error(`[codex] the history of ${parent.threadId} was not carried into its fork: ${describe(err)}`);
    }
  }

  private threadPolicy(): ThreadPolicyParams {
    const row = codexModeRow(this.permissionMode);
    return {
      approvalPolicy: row.approvalPolicy,
      sandbox: row.sandbox,
      approvalsReviewer: row.approvalsReviewer,
    };
  }

  /** Given to the thread and not written to Codex's home, which every session of the instance shares. */
  private threadConfig(): { config?: ThreadConfig } {
    return this.compactLimit === null ? {} : { config: { model_auto_compact_token_limit: this.compactLimit } };
  }

  private instructions(): { developerInstructions?: string } {
    const text = readPluginPrompts(codexPluginDir(this.pluginDir()), CODEX_PROMPT_FILES).join("\n\n");
    return text.length > 0 ? { developerInstructions: text } : {};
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
  private journalFile(threadId: string, inProject = this.opts.projectDir): { path: string; cwd: string } | null {
    if (this.opts.journalPath === null) return null;
    // The directory is named for the resolved project path, as replay looks it up.
    let projectDir = inProject;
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
    // A message that opens the question dialog is drawn as that and not as prose.
    const asked = method === "item/completed" && this.askQuestions(notificationParams(method, params));
    // While the turn is still open, since a turn that is over takes no result.
    if (method === "turn/completed") this.closeQuestionsOf(notificationParams(method, params).turn);
    if (!asked) for (const frame of this.mapper.notification(method, params)) this.live(frame);
    this.tellWindow();
    if (method === "turn/started") this.disarm("turn-start");
    if (method === "thread/status/changed") this.threadStatus(notificationParams(method, params));
    if (method === "turn/started" && this.interruptPending) this.sendInterrupt();
    if (method === "turn/started") this.steerHeld();
    if (method === "item/completed") this.record.finished(notificationParams(method, params).item);
    if (method === "serverRequest/resolved") {
      // Codex settled a request without the user, as a stop does.
      const settled = notificationParams(method, params).requestId;
      if (settled !== undefined) this.deciding.delete(settled);
      for (const [requestId, pending] of this.approvals) {
        if (pending.serverId === settled) this.approvals.delete(requestId);
      }
      if (settled !== undefined) this.closeQuestions((q) => q.blocking?.serverId === settled);
    }
    if (method === "turn/completed") {
      this.turnRequested = false;
      this.interruptPending = false;
      this.disarmAll();
      // A turn that ended took its unanswered approvals with it.
      this.dropUndecided();
      this.holdTo(null);
      this.runNextHeld();
    }
  }

  /**
   * Tell the card the model's window when Codex first reports it, and again
   * when it changes. The wheel measures a stage against it. Codex does not
   * say what fills the context, so the frame has no categories.
   */
  private tellWindow(): void {
    const window = this.mapper.contextWindow;
    if (window === null || window <= 0 || window === this.windowTold) return;
    this.windowTold = window;
    this.live({
      type: "context_breakdown",
      tug_session_id: this.opts.sessionId,
      context_max: window,
      categories: [],
      ipc_version: IPC_VERSION,
    });
  }

  // ---- What a turn may do ------------------------------------------------

  /**
   * Hold the turn about to run to a skill's limits, or to none. They belong
   * to the whole turn: a message steered into it changes nothing.
   */
  private holdTo(limits: SkillLimits | null): void {
    this.limits = limits;
    if (this.limitsPath === null) return;
    try {
      writeTurnLimits(this.limitsPath, limits);
    } catch (err) {
      // The turn runs with the card's mode alone to hold it.
      console.error(`[codex] the turn's limits were not written: ${describe(err)}`);
    }
  }

  /**
   * Answer a command's approval. What the skill may do, and a plain read, are
   * accepted here, and so is a call the judge allowed; a line the hook
   * approves on Claude Code is accepted once `tugtool` has said so; the rest
   * is the user's.
   */
  private approveCommand(
    params: CommandExecutionRequestApprovalParams,
    id: RequestId,
  ): ServerRequestResult | typeof DEFERRED {
    const command = typeof params.command === "string" ? params.command : "";
    const contested = this.takeContested(params.itemId);
    if (
      contested === undefined &&
      (this.takeVerdict(params.itemId) ||
        this.limits?.may.includes("run-commands") ||
        (READ_ACCEPTING_MODES.has(codexModeName(this.permissionMode)) && isPlainRead(command)))
    ) {
      return { decision: "accept" };
    }
    const forward = () =>
      this.forwardApproval(
        id,
        "command",
        { ...params, reason: contested ?? params.reason },
        {
          name: "Bash",
          input: {
            command: commandText(params),
            ...(typeof params.reason === "string" ? { description: params.reason } : {}),
          },
        },
      );
    const line = shellScript(command);
    if (contested !== undefined || this.hookApproves === null || line === null) {
      forward();
      return DEFERRED;
    }
    const cwd = typeof params.cwd === "string" ? params.cwd : this.opts.projectDir;
    const client = this.client;
    this.deciding.add(id);
    void this.hookApproves(line, cwd)
      .catch(() => false)
      .then((approved) => {
        // Codex may have settled it, or the turn ended, while it was asked.
        if (this.client !== client || !this.deciding.delete(id) || this.dead) return;
        if (approved) client?.respond(id, { decision: "accept" });
        else forward();
      });
    return DEFERRED;
  }

  // ---- The judge in Auto -------------------------------------------------

  /** Listen for the hook. With nobody to ask it refuses nothing, and the user is asked instead. */
  private openDoor(): void {
    try {
      if (this.door === null) this.door = new HookDoor((call, gone) => this.onHookCall(call, gone));
      else this.door.open();
    } catch (err) {
      console.error(`[codex] the hook cannot reach the session, so Auto asks the user: ${describe(err)}`);
    }
  }

  private closeDoor(): void {
    this.door?.close();
    this.door = null;
  }

  /**
   * The hook reports a call Codex is about to make, and waits. The answer is
   * why it is refused, or `null` to let it go on to Codex's own question.
   *
   * Only Auto refuses anything here, and only what the judge blocks. A call
   * the judge allowed is noted, and the approval request that follows it is
   * accepted on the strength of that, once. What the judge could not settle,
   * or blocked after blocking the calls before it, is let on to that request
   * and put to the user.
   */
  private async onHookCall({ id, threadId, call, approved }: HookCall, gone: AbortSignal): Promise<string | null> {
    if (threadId !== this.threadId) return null;
    const earlier = this.record.earlier();
    // Codex asks once for each id. A second asker is owed no verdict.
    if (!this.record.made(id, call)) return null;
    if (!this.inAuto() || approved || this.takenAsIs(call)) return null;
    if (this.turn === null || this.turn.done) return null;

    const stop = new AbortController();
    const callOff = () => stop.abort();
    this.judging.add(stop);
    gone.addEventListener("abort", callOff);
    if (gone.aborted) callOff();
    let verdict: Verdict;
    try {
      verdict = await this.judge({ userMessages: [...this.record.userMessages], earlier, call }, stop.signal);
    } finally {
      this.judging.delete(stop);
      gone.removeEventListener("abort", callOff);
    }
    // The turn ended, or the user changed the mode, while it was judged.
    if (stop.signal.aborted || !this.inAuto()) return null;
    switch (verdict.verdict) {
      case "allow":
        this.blocksInARow = 0;
        this.allowed.add(id);
        return null;
      case "block":
        if (++this.blocksInARow >= BLOCKS_BEFORE_ASKING) {
          this.contested.set(id, verdict.reason);
          return null;
        }
        this.record.ended(id, "blocked");
        this.showBlocked(id, call, verdict.reason);
        return blockedText(verdict.reason);
      case "none":
        console.error(`[codex] a call was not judged, so the user is asked: ${verdict.why}`);
        return null;
    }
  }

  /** Say in the transcript that a call was blocked, and why. */
  private showBlocked(id: string, call: JudgedCall, reason: string): void {
    const uses =
      call.tool === "apply_patch" ? patchUses(call) : [{ id, name: "Bash", input: { command: call.command } }];
    for (const frame of this.mapper.blockedCall(id, uses, blockedNotice(reason))) this.live(frame);
  }

  private inAuto(): boolean {
    return codexModeName(this.permissionMode) === "auto";
  }

  /** Whether Tug accepts a call in Auto with nobody judging it. */
  private takenAsIs(call: JudgedCall): boolean {
    if (call.tool !== "apply_patch") {
      return (this.limits?.may.includes("run-commands") ?? false) || onlyReads(call.command);
    }
    const uses = patchUses(call);
    return mayPatch(this.limits, uses) || editsWithin(this.opts.projectDir, uses);
  }

  private judge(request: JudgeRequest, signal: AbortSignal): Promise<Verdict> {
    if (this.opts.judge !== undefined) return this.opts.judge(request, signal);
    if (this.client === null) return Promise.resolve({ verdict: "none", why: "codex is not running" });
    return judgeCall(this.client, request, {
      model: JUDGE_MODEL,
      effort: JUDGE_EFFORT,
      timeLimitMs: JUDGE_TIME_LIMIT_MS,
      after: this.after,
      signal,
    });
  }

  /** Whether the judge allowed the call an approval request is for. It answers one request and is gone. */
  private takeVerdict(itemId: unknown): boolean {
    return typeof itemId === "string" && this.allowed.delete(itemId) && this.inAuto();
  }

  /** The judge's reason, when the call an approval request is for is one the user is to settle. */
  private takeContested(itemId: unknown): string | undefined {
    if (typeof itemId !== "string") return undefined;
    const reason = this.contested.get(itemId);
    this.contested.delete(itemId);
    return this.inAuto() ? reason : undefined;
  }

  /** Forget what was still to be decided for a turn that is over. */
  private dropUndecided(): void {
    this.approvals.clear();
    this.deciding.clear();
    this.allowed.clear();
    this.contested.clear();
    this.blocksInARow = 0;
    for (const stop of this.judging) stop.abort();
  }

  /** What a thread holds from before this process, read from its journal. */
  private recordOf(threadId: string): SessionRecord {
    const record = new SessionRecord();
    const at = this.journalFile(threadId);
    if (at === null || !existsSync(at.path)) return record;
    try {
      record.read(readFileSync(at.path, "utf8"));
    } catch (err) {
      // The judge then knows less of what was asked for, and blocks more.
      console.error(`[codex] the journal could not be read for the judge: ${describe(err)}`);
    }
    return record;
  }

  // ---- Approvals and questions -------------------------------------------

  /**
   * A request from Codex. An approval Tug does not answer itself, or a
   * question, is put to the user and answered when they answer; anything else
   * is refused by the client.
   */
  private onServerRequest(
    method: string,
    wire: unknown,
    id: RequestId,
  ): ServerRequestResult | typeof DEFERRED | undefined {
    if (method === "item/commandExecution/requestApproval") {
      return this.approveCommand(serverRequestParams(method, wire), id);
    }
    if (method === "item/fileChange/requestApproval") {
      const params = serverRequestParams(method, wire);
      const itemId = typeof params.itemId === "string" ? params.itemId : "";
      // Codex asks about a patch whole, naming the item; the dialog is given
      // every file the item changes.
      const uses = this.mapper.toolUsesFor(itemId);
      const contested = this.takeContested(params.itemId);
      if (
        contested === undefined &&
        (this.takeVerdict(params.itemId) ||
          mayPatch(this.limits, uses) ||
          (EDIT_ACCEPTING_MODES.has(this.permissionMode) && editsWithin(this.opts.projectDir, uses)))
      ) {
        return { decision: "accept" };
      }
      const first = uses[0] ?? { id: itemId, name: "Edit", input: { file_path: "" } };
      this.forwardApproval(id, "patch", { ...params, itemId: first.id, reason: contested ?? params.reason }, first, uses);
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
      if (this.limits?.mustNot.includes("ask-user")) {
        const answers = [noAskText(this.limits.skill)];
        return { answers: Object.fromEntries(questions.map((q) => [q.id, { answers }])) };
      }
      const requestId = `codex-question-${id}`;
      this.openQuestion({
        requestId,
        turnId: this.mapper.activeTurnId,
        titles: questions.map((q) => q.title),
        // The journal outlives the process whose request ids these are, so
        // one is a tool use's id only beside its turn's. It serves too when
        // one call asks more than once, since each question has its own block.
        toolUseId:
          typeof params.itemId === "string" && !this.drew(params.itemId)
            ? params.itemId
            : `${this.mapper.activeTurnId ?? "codex"}:${requestId}`,
        questions: questions.map((q) => ({
          question: q.title,
          ...(q.header !== undefined ? { header: q.header } : {}),
          multiSelect: false,
          options: q.options,
        })),
        blocking: { serverId: id, ids: questions.map((q) => q.id) },
      });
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
    // Codex offered a way to. In Auto neither may: Codex would stop asking,
    // and a later call the judge could not settle would run unasked.
    const scoped =
      !this.inAuto() &&
      (kind === "patch" ||
        offeredDecision(offered, "acceptForSession") !== undefined ||
        offeredDecision(offered, "acceptWithExecpolicyAmendment") !== undefined);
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

  /**
   * Put a question to the user: the tool use the card draws it in, then the
   * question itself under the same id, which is what opens the dialog there.
   */
  private openQuestion(question: PendingQuestion): void {
    const input = { questions: question.questions };
    this.questions.push(question);
    for (const frame of this.mapper.questionAsked(question.toolUseId, input)) this.live(frame);
    this.live(forwardOf(question));
  }

  /**
   * Tell a card that has just read the history back of the questions still
   * open from turns that are over. The turn in flight tells of its own.
   */
  private offerOpenQuestions(): void {
    const turn = this.turn;
    const told = turn === null || turn.done ? [] : turn.frames;
    for (const question of this.questions) {
      const carried = told.some((f) => f.type === "control_request_forward" && f.request_id === question.requestId);
      if (!carried) this.emit(forwardOf(question));
    }
  }

  /**
   * Close the questions `ended` picks, which nobody will answer now. The card
   * is given a result for each, which takes the dialog down and leaves the
   * question standing as unanswered.
   */
  private closeQuestions(ended: (question: PendingQuestion) => boolean): void {
    const closed = this.questions.filter(ended);
    if (closed.length === 0) return;
    this.questions = this.questions.filter((q) => !closed.includes(q));
    for (const question of closed) {
      this.forget(question.requestId);
      if (question.turnId === null) continue;
      for (const frame of this.mapper.questionClosed(question.toolUseId, { questions: question.questions })) {
        this.live(frame);
      }
    }
  }

  /**
   * Close the questions the turn in flight takes with it as it ends. A stop
   * takes all it asked. Any other end takes those Codex was waiting on; one
   * asked by message is kept, and its answer opens the next turn.
   */
  private closeQuestionsOf(turn: { status?: unknown } | undefined): void {
    const ending = this.mapper.activeTurnId;
    const stopped = turn?.status === "interrupted";
    this.closeQuestions((q) => q.turnId === ending && (stopped || q.blocking !== null));
  }

  /**
   * An agent message that asks something opens the question dialog. `false`
   * when it opened none, so its words are the model's prose like any other's.
   */
  private askQuestions(params: ItemNotification): boolean {
    const item = params.item;
    if (item === undefined || !isAgentMessage(item) || typeof item.id !== "string") return false;
    const questions = questionsOf(item);
    if (questions.length === 0) return false;
    if (this.limits?.mustNot.includes("ask-user")) {
      this.answerNobody(noAskText(this.limits.skill));
      return false;
    }
    const requestId = `codex-question-${item.id}`;
    this.openQuestion({
      requestId,
      turnId: this.mapper.activeTurnId,
      titles: questions.map((q) => q.title),
      toolUseId: item.id,
      questions: questions.map((q) => ({
        question: q.title,
        multiSelect: false,
        options: q.options.map((label) => ({ label })),
      })),
      blocking: null,
    });
    return true;
  }

  /**
   * Answer a question no person will see, into the turn that asked it. A turn
   * that ended first asked nobody and is owed no answer.
   */
  private answerNobody(text: string): void {
    const turnId = this.mapper.activeTurnId;
    if (this.client === null || this.threadId === null || turnId === null) return;
    this.client
      .request("turn/steer", {
        threadId: this.threadId,
        expectedTurnId: turnId,
        input: [{ type: "text", text, text_elements: [] }],
      })
      .catch((err) => console.error(`[codex] a skill's question went unanswered: ${describe(err)}`));
  }

  handleToolApproval(msg: ToolApproval): void {
    const pending = this.approvals.get(msg.request_id);
    if (pending === undefined || this.client === null) return;
    this.approvals.delete(msg.request_id);
    this.forget(msg.request_id);
    // The user's yes is an allowed call, and ends a run of blocks as one does.
    if (msg.decision === "allow") this.blocksInARow = 0;
    this.client.respond(pending.serverId, { decision: approvalDecision(pending, msg) });
  }

  handleQuestionAnswer(msg: QuestionAnswer): void {
    const pending = this.questions.find((q) => q.requestId === msg.request_id);
    const client = this.client;
    if (pending === undefined || client === null) return;
    if (msg.dismissed === true) {
      // One Codex waits on is got out of by a stop, and never by silence.
      if (pending.blocking === null) this.closeQuestions((q) => q === pending);
      return;
    }
    this.questions = this.questions.filter((q) => q !== pending);
    this.forget(msg.request_id);
    const text = answerText(pending.titles, msg);
    if (pending.turnId !== null) {
      const said = msg.answers === undefined ? { response: msg.response ?? "" } : { answers: msg.answers };
      const result = { questions: pending.questions, ...said };
      for (const frame of this.mapper.questionAnswered(pending.toolUseId, result, text)) this.live(frame);
    }

    if (pending.blocking !== null) {
      const answers: Record<string, { answers: string[] }> = {};
      pending.blocking.ids.forEach((id, n) => {
        const chosen = msg.answers?.[pending.titles[n]!] ?? msg.response ?? "";
        this.record.said(chosen);
        answers[id] = { answers: [chosen] };
      });
      client.respond(pending.blocking.serverId, { answers });
      return;
    }

    // The answers alone: the questions are the model's words.
    const chosen = msg.answers === undefined ? text : Object.values(msg.answers).join("\n");
    const input: UserInput[] = [{ type: "text", text, text_elements: [] }];
    const turnId = this.mapper.activeTurnId;
    if (this.threadId === null) return;
    if (turnId === null) {
      this.sendAnswerAsMessage(text, chosen);
      return;
    }
    client.request("turn/steer", { threadId: this.threadId, expectedTurnId: turnId, input }).then(
      () => this.record.said(chosen),
      (err) => {
        if (this.dead || this.client !== client) return;
        // The turn ended as the answer was on its way, or takes no message.
        console.error(`[codex] an answer was not taken into the turn: ${describe(err)}`);
        this.sendAnswerAsMessage(text, chosen);
      },
    );
  }

  /**
   * Send an answer as a message of its own, for when no turn is running to
   * take it: it opens the next one. The card did not send that message, so it
   * is told of the turn first, or it would draw none of it.
   */
  private sendAnswerAsMessage(text: string, chosen: string): void {
    const submissionId = randomUUID();
    const content = [{ type: "text" as const, text }];
    const answer: UserMessage = { type: "user_message", content, submission_id: submissionId };
    if (chosen !== text) this.answered.set(answer, chosen);
    if (!this.turnInFlight()) {
      this.emit({ type: "follow_on_started", submissionId, content: [...content], ipc_version: IPC_VERSION });
    }
    this.submitUserMessage(answer);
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

  /** Whether the turn in flight has a tool use of this id already. */
  private drew(toolUseId: string): boolean {
    return this.turn?.frames.some((f) => f.type === "tool_use" && f.tool_use_id === toolUseId) === true;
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
    this.dropUndecided();
    this.closeQuestions(() => true);
    this.closeDoor();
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
    this.dropUndecided();
    this.holdTo(null);
    this.closeQuestions(() => true);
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
    this.holdTo(null);
    if (this.turn !== null) this.turn.done = true;
    if (this.interruptPending) {
      this.interruptPending = false;
      this.emitInterruptNoop("no_turn");
    }
    this.runNextHeld();
  }

  // ---- Turns -------------------------------------------------------------

  submitUserMessage(msg: UserMessage): UserMessageOutcome | Promise<UserMessageOutcome> {
    if (this.replacing !== null) return this.replacing.then(() => this.submitUserMessage(msg));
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
    if (this.door !== null) this.openDoor();
    const text = messageText(msg).trim();
    const compacting = isCompaction(msg);
    const answered = this.answered.get(msg);
    if (!compacting) this.record.said(answered ?? msg.content);
    const skill = skillCall(msg.content, this.skills)?.skill;
    this.holdTo(skill === undefined ? null : { skill: skill.command, may: skill.may, mustNot: skill.mustNot });
    if (this.journal !== null) {
      this.journal.model = model ?? "";
      try {
        // A compaction is a command with no reply, and is recorded as one.
        if (compacting) this.journal.command("compact", text.slice("/compact".length).trim(), msg.submission_id);
        else this.journal.userTurn(msg.content, this.permissionMode, msg.submission_id, answered);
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
        if (this.dead || this.client !== client) return;
        this.mapper.manualCompact = false;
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
      input: turnInput(msg, this.skills),
      ...(model !== null ? { model } : {}),
      ...(this.effort !== null ? { effort: this.effort } : {}),
      ...turnModeParams(this.permissionMode),
    };
    const startTurn = () => {
      if (this.client === client) this.armTurnStart();
      return client.request("turn/start", start);
    };
    (handover === null ? startTurn() : handover.then(startTurn))
      .catch((err) => {
        // A server that went away has already said so, once, and one that
        // was replaced took its turn with it.
        if (this.dead || this.client !== client) return;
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
   * A command opens a turn of its own and is never words for a turn already
   * running, so `/compact` and Tug's skills wait for the turn to end, and
   * what was sent after one waits behind it.
   */
  private steerHeld(): void {
    const client = this.client;
    const turnId = this.mapper.activeTurnId;
    if (this.dead || client === null || this.threadId === null || turnId === null) return;
    for (const [uuid, entry] of this.held) {
      if (entry.steering) continue;
      if (isCompaction(entry.msg) || skillCall(entry.msg.content, this.skills) !== null) return;
      entry.steering = true;
      client
        .request("turn/steer", {
          threadId: this.threadId,
          expectedTurnId: turnId,
          input: turnInput(entry.msg, this.skills),
          clientUserMessageId: uuid,
        })
        .then(
          () => {
            if (this.held.get(uuid) !== entry) return;
            this.held.delete(uuid);
            const answered = this.answered.get(entry.msg);
            this.record.said(answered ?? entry.msg.content);
            try {
              this.journal?.steered(entry.msg.content, uuid, answered);
            } catch (err) {
              console.error(`[codex] journal write failed: ${describe(err)}`);
            }
            this.emitLifecycle(uuid, "started");
          },
          (err) => {
            if (this.dead || this.client !== client) return;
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
    for (const turn of msg.turns ?? []) if (turn.role === "user") this.record.said(turn.text);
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

  /**
   * `default` is Tug's word for the engine's own default, sent when an arc
   * hands the card back or a stage names no model. Codex would take it for a
   * model's name, so it is never passed on.
   */
  handleModelChange(model: string): void {
    this.model = model === "default" ? this.defaultModel : model;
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
      relocation: () => this.opts.relocation ?? null,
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
    this.offerOpenQuestions();
  }

  async runReplay(
    window?: ReplayWindow,
    lineage?: ReplayLineageEntry[],
    relocation?: ReplayRelocationOrigin,
    askId?: string,
  ): Promise<void> {
    await this.replay.runReplay(window, lineage, relocation, askId);
    this.offerOpenQuestions();
  }

  cancelReplay(): void {
    this.replay.cancelReplay();
  }

  // ---- Shutdown ----------------------------------------------------------

  async shutdown(opts?: { graceMs?: number }): Promise<void> {
    this.shuttingDown = true;
    this.disarmAll();
    this.dropUndecided();
    this.replay.closeSessionsDb();
    this.journal?.close();
    const client = this.client;
    if (client === null || client.closedNow) {
      this.closeDoor();
      return;
    }
    await client.close(opts?.graceMs ?? DEFAULT_SHUTDOWN_GRACE_MS);
    // Last, so a turn still running to its end is held to them.
    this.holdTo(null);
    this.closeDoor();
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

/** The id of the thread Codex opened, which it always names. */
function threadIdOf(opened: ThreadOpenedResponse): string {
  const id = opened?.thread?.id;
  if (typeof id !== "string" || id.length === 0) throw new Error("codex opened no thread");
  return id;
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

/** The frame that opens a question's dialog, and says whether the turn waits on it. */
function forwardOf(question: PendingQuestion): ControlRequestForward {
  return {
    type: "control_request_forward",
    request_id: question.requestId,
    tool_name: QUESTION_TOOL,
    input: { questions: question.questions },
    tool_use_id: question.toolUseId,
    is_question: true,
    ...(question.blocking === null ? { holds_turn: false } : {}),
    ipc_version: IPC_VERSION,
  };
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

/**
 * What a user message carries, as a turn's input. One opening with a skill's
 * command is that skill and then its arguments.
 */
function turnInput(msg: UserMessage, skills: readonly CodexSkill[]): UserInput[] {
  const input: UserInput[] = [];
  const call = skillCall(msg.content, skills);
  if (call !== null) input.push({ type: "skill", name: call.skill.command, path: call.skill.path });
  for (const block of call?.rest ?? msg.content) {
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
