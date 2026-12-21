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

import { realpathSync } from "node:fs";

import { IPC_VERSION } from "@tugproto/outbound";
import type { OutboundMessage } from "@tugproto/outbound";

import type { ActiveTurn } from "../active-turn.ts";
import { claudeHomeFromEnv, type ClaudeHome } from "../claude-home.ts";
import type { SessionEngine, UserMessageOutcome } from "../engine.ts";
import { defaultJsonlReader, jsonlPathFor, type JsonlReadResult } from "../journal.ts";
import { ReplayRunner, type ReplayHost } from "../replay-runner.ts";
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
  CodexClient,
  DEFERRED,
  codexSpawnEnv,
  resolveCodexPath,
  spawnCodexTransport,
  type Json,
  type Transport,
} from "./client.ts";
import { type CodexHome, codexRoot, ensureCodexHome, recordHookTrust, resolveTugtool } from "./home.ts";
import { CodexJournal } from "./journal-writer.ts";
import { CodexMapper, capabilityModels, commandText, questionsOf } from "./mapping.ts";
import { DEFAULT_CODEX_MODE, codexModeRow, turnModeParams } from "./modes.ts";

/** How Tug names itself to the app-server. */
const CLIENT_INFO = { name: "tug", title: "Tug", version: "1" };

/** How long a shutdown waits for Codex to finish before stopping it. */
const DEFAULT_SHUTDOWN_GRACE_MS = 2000;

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
  offered: Json[];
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
function offeredDecision(offered: Json[], name: string): Json | undefined {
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
  /** The ChatGPT plan token. Given to the child by environment and kept nowhere else. */
  accessToken: string;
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
  /** Claude Code's home, for the Claude histories a mixed lineage holds. */
  claudeHome?: ClaudeHome;
  /** How a history is read from disk (test hook). */
  jsonlReader?: (path: string) => Promise<JsonlReadResult>;
  /** tugcast's `sessions.db`, or `null` to open none (test hook). */
  sessionsDbPath?: string | null;
  /**
   * The root Codex's home is written under. Absent, it is Tug's own when the
   * engine spawns `codex` and none when a test supplies the transport, so a
   * test writes nothing it did not ask for.
   */
  codexRoot?: string;
  /**
   * The `tugtool` the hook runs, or `null` for none. Absent, it is resolved
   * from `PATH`, the plugin's bundle and `$TUG_BUNDLE_PATH`.
   */
  tugtool?: string | null;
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
  private readonly approvals = new Map<string, PendingApproval>();
  private question: PendingQuestion | null = null;

  constructor(private readonly opts: CodexEngineOptions) {
    this.emit = opts.emit ?? writeLine;
    this.accessToken = opts.accessToken;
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
      if (token === null || token.length === 0) throw new Error("the session has no ChatGPT sign-in");
      // The token is held for this handshake's spawns. A later process is a new tugcode.
      this.accessToken = null;
      const home = this.prepareHome();
      let client = this.start(token, home);
      let init = await this.initialize(client);
      // A hook Codex has not been told to trust does not run. The trust is
      // read from Codex itself, written into the config, and read by a fresh
      // process, all before the thread opens; a later launch reads it from
      // the cache and asks nothing.
      if (home !== null && home.hookCommand !== null && !home.hookTrusted) {
        if (await this.trustHook(client, home, home.hookCommand)) {
          await this.restart(client);
          client = this.start(token, home);
          init = await this.initialize(client);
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
      this.model = typeof opened.model === "string" ? opened.model : null;
      this.mapper.model = this.currentModel() ?? "";
      this.version = versionOf(thread, init);

      // The engine is named before the capabilities, so the deck files the
      // model list under Codex's catalog rather than Claude's.
      this.emitMetadata();
      this.emit({
        type: "session_capabilities",
        models: capabilityModels(models?.data),
        commands: [],
        agents: [],
        available_output_styles: [],
        output_style: "",
        account: null,
        effort: this.effort,
        version: this.version,
        // Codex claims none of the Claude-only surfaces
        // (`tuglaws/engine-divergences.md`).
        features: [],
        ipc_version: IPC_VERSION,
      });
      this.emit({ type: "session_init", session_id: thread.id, ipc_version: IPC_VERSION });
      this.emitMetadata();
    } catch (err) {
      // The handshake is the one failure with nothing to fall back on: say
      // which and let the caller end the process.
      this.dead = true;
      this.emit(errorFrame("codex_spawn_failed", `Codex could not be started: ${describe(err)}`, false));
      throw err;
    }
  }

  /**
   * Write Codex's home for this launch, or `null` for a test that supplied
   * its own transport and no root.
   */
  private prepareHome(): CodexHome | null {
    const root =
      this.opts.codexRoot ?? (this.opts.openTransport === undefined ? codexRoot() : undefined);
    if (root === undefined) return null;
    const tugtool =
      this.opts.tugtool !== undefined
        ? this.opts.tugtool
        : resolveTugtool(this.opts.pluginDir ?? resolvePluginDir());
    if (tugtool === null) {
      console.error("[codex] tugtool was not found; this session runs without Tug's PreToolUse hook");
    }
    return ensureCodexHome(root, tugtool);
  }

  private async initialize(client: CodexClient): Promise<Json> {
    const init = await client.request("initialize", {
      clientInfo: CLIENT_INFO,
      capabilities: { experimentalApi: true, requestAttestation: false },
    });
    client.notify("initialized");
    return init;
  }

  /**
   * Read the hook's key and hash from Codex and record them as trusted.
   * Returns whether the running process must be replaced to read the trust:
   * true when Codex reported the hook untrusted. A hook Codex did not list,
   * or a `hooks/list` that failed, leaves the session running without it.
   */
  private async trustHook(client: CodexClient, home: CodexHome, command: string): Promise<boolean> {
    let listed: Json;
    try {
      listed = await client.request("hooks/list", { cwds: [this.opts.projectDir] });
    } catch (err) {
      console.error(`[codex] hooks/list failed; Tug's hook will not run: ${describe(err)}`);
      return false;
    }
    const hooks: Json[] = (Array.isArray(listed?.data) ? listed.data : []).flatMap((entry: Json) =>
      Array.isArray(entry?.hooks) ? entry.hooks : [],
    );
    const ours = hooks.find((hook) => hook?.command === command);
    if (
      ours === undefined ||
      typeof ours.key !== "string" ||
      typeof ours.currentHash !== "string"
    ) {
      console.error("[codex] Codex did not list Tug's hook; it will not run");
      return false;
    }
    recordHookTrust(home.home, command, { key: ours.key, hash: ours.currentHash });
    return ours.trustStatus !== "trusted";
  }

  /** End a process the handshake is replacing, without reading its exit as a death. */
  private async restart(client: CodexClient): Promise<void> {
    client.onClosed = () => {};
    client.onNotification = () => {};
    client.onRequest = () => undefined;
    await client.close(DEFAULT_SHUTDOWN_GRACE_MS);
  }

  /** Start the app-server in `home`, and wire its traffic to the mapper. */
  private start(token: string, home: CodexHome | null): CodexClient {
    const transport =
      this.opts.openTransport !== undefined
        ? this.opts.openTransport(token)
        : this.spawn(token, home);
    const client = new CodexClient(transport);
    client.onNotification = (method, params) => this.onNotification(method, params);
    client.onRequest = (method, params, id) => this.onServerRequest(method, params, id);
    client.onClosed = () => this.onClosed();
    this.client = client;
    return client;
  }

  private spawn(token: string, home: CodexHome | null): Transport {
    const codexPath = resolveCodexPath();
    if (codexPath === null) throw new Error("codex is not installed");
    const homeDir = home?.home ?? ensureCodexHome().home;
    return spawnCodexTransport({
      codexPath,
      cwd: this.opts.projectDir,
      // `TUG_SESSION_ID` rides tugcode's own environment into Codex's, so
      // the hook keys what it records on the session as it does under Claude.
      env: codexSpawnEnv(process.env, token, homeDir),
      onStderr: (line) => console.error(`[codex] ${line}`),
    });
  }

  private openThread(client: CodexClient): Promise<Json> {
    const row = codexModeRow(this.permissionMode);
    const policy = {
      approvalPolicy: row.approvalPolicy,
      sandbox: row.sandbox,
      approvalsReviewer: row.approvalsReviewer,
    };
    if (this.opts.sessionMode === "resume") {
      const threadId = this.opts.resumeThreadId ?? this.opts.sessionId;
      return client.request("thread/resume", { threadId, cwd: this.opts.projectDir, ...policy });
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
      jsonlPathFor(this.engineName, this.claudeHome(), projectDir, threadId);
    return new CodexJournal({ path, sessionId: threadId, cwd: projectDir });
  }

  private claudeHome(): ClaudeHome {
    return this.opts.claudeHome ?? claudeHomeFromEnv();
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
      ...(this.threadId !== null ? { session_id: this.threadId } : {}),
      ...(model !== null ? { model } : {}),
      ...(this.version !== null ? { version: this.version } : {}),
      permissionMode: this.permissionMode,
      ipc_version: IPC_VERSION,
    });
  }

  // ---- Traffic -----------------------------------------------------------

  private onNotification(method: string, params: Json): void {
    if (method === "turn/started" && (this.turn === null || this.turn.done)) {
      // A turn Codex began by itself, such as its own compaction.
      this.turn = { content: [], submissionId: undefined, frames: [], done: false };
    }
    for (const frame of this.mapper.notification(method, params)) this.live(frame);
    if (method === "turn/started" && this.interruptPending) this.sendInterrupt();
    if (method === "item/completed") this.askQuestions(params);
    if (method === "serverRequest/resolved") {
      // Codex settled a request without the user, as a stop does.
      for (const [requestId, pending] of this.approvals) {
        if (pending.serverId === params?.requestId) this.approvals.delete(requestId);
      }
    }
    if (method === "turn/completed") {
      this.turnRequested = false;
      this.interruptPending = false;
      // A turn that ended took its unanswered approvals with it. A question
      // is kept: its answer, if it still comes, opens the next turn.
      this.approvals.clear();
    }
  }

  // ---- Approvals and questions -------------------------------------------

  /**
   * A request from Codex. An approval or a question is put to the user and
   * answered when they answer; anything else is refused by the client.
   */
  private onServerRequest(method: string, params: Json, id: number | string): typeof DEFERRED | undefined {
    if (method === "item/commandExecution/requestApproval") {
      this.forwardApproval(id, "command", params, {
        name: "Bash",
        input: {
          command: commandText(params),
          ...(typeof params?.reason === "string" ? { description: params.reason } : {}),
        },
      });
      return DEFERRED;
    }
    if (method === "item/fileChange/requestApproval") {
      const itemId = typeof params?.itemId === "string" ? params.itemId : "";
      const use = this.mapper.toolUseFor(itemId) ?? {
        name: "Edit",
        input: { file_path: "", old_string: "", new_string: "" },
      };
      this.forwardApproval(id, "patch", params, use);
      return DEFERRED;
    }
    if (method === "item/tool/requestUserInput") {
      const asked: Json[] = Array.isArray(params?.questions) ? params.questions : [];
      const questions = asked
        .map((q) => ({
          id: typeof q?.id === "string" ? q.id : "",
          title: typeof q?.question === "string" ? q.question : "",
          header: typeof q?.header === "string" ? q.header : undefined,
          options: (Array.isArray(q?.options) ? q.options : []).map((o: Json) => ({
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
        typeof params?.itemId === "string" ? params.itemId : undefined,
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
    params: Json,
    use: { name: string; input: object },
  ): void {
    const requestId = `codex-approval-${serverId}`;
    const offered: Json[] = Array.isArray(params?.availableDecisions) ? params.availableDecisions : [];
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
      ...(typeof params?.reason === "string" ? { decision_reason: params.reason } : {}),
      ...(scoped ? { permission_suggestions: [SESSION_ALLOW] } : {}),
      ...(typeof params?.itemId === "string" ? { tool_use_id: params.itemId } : {}),
      is_question: false,
      ipc_version: IPC_VERSION,
    });
  }

  private forwardQuestion(requestId: string, itemId: string | undefined, questions: Json[]): void {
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
  private askQuestions(params: Json): void {
    const item = params?.item;
    if (item?.type !== "agentMessage" || typeof item.id !== "string") return;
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
      const answers: Record<string, Json> = {};
      pending.blocking.ids.forEach((id, n) => {
        const chosen = msg.answers?.[pending.titles[n]!] ?? msg.response ?? "";
        answers[id] = { answers: [chosen] };
      });
      client.respond(pending.blocking.serverId, { answers });
      return;
    }

    const text = answerText(pending.titles, msg);
    const input = [{ type: "text", text, text_elements: [] }];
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
    this.emit(errorFrame("codex_protocol_error", "Codex exited while the session was open.", false));
  }

  // ---- Turns -------------------------------------------------------------

  submitUserMessage(msg: UserMessage): UserMessageOutcome {
    const client = this.client;
    if (this.dead || client === null || this.threadId === null) return "exhausted";

    const model = this.currentModel();
    this.mapper.model = model ?? "";
    this.turnRequested = true;
    this.interruptPending = false;
    this.turn = { content: msg.content, submissionId: msg.submission_id, frames: [], done: false };
    if (this.journal !== null) {
      this.journal.model = model ?? "";
      try {
        this.journal.userTurn(msg.content, this.permissionMode, msg.submission_id);
      } catch (err) {
        console.error(`[codex] journal write failed: ${describe(err)}`);
      }
    }

    if (COMPACT_COMMAND.test(messageText(msg).trim())) {
      // Claude Code takes `/compact` as a command of its own. Codex has a
      // request for it, whose compaction arrives as a turn like any other.
      this.mapper.manualCompact = true;
      client.request("thread/compact/start", { threadId: this.threadId }).catch((err) => {
        this.turnRequested = false;
        this.mapper.manualCompact = false;
        if (this.dead) return;
        this.emit(errorFrame("codex_protocol_error", `Codex refused to compact: ${describe(err)}`, true));
      });
      return "taken";
    }

    // A handover being injected lands first, so the turn reads it.
    const handover = this.handoverDone;
    this.handoverDone = null;
    const start = {
      threadId: this.threadId,
      input: turnInput(msg),
      ...(model !== null ? { model } : {}),
      ...(this.effort !== null ? { effort: this.effort } : {}),
      ...turnModeParams(this.permissionMode),
    };
    const startTurn = () => client.request("turn/start", start);
    (handover === null ? startTurn() : handover.then(startTurn))
      .catch((err) => {
        this.turnRequested = false;
        // A server that went away has already said so, once.
        if (this.dead) return;
        this.emit(errorFrame("codex_protocol_error", `Codex refused the turn: ${describe(err)}`, true));
      });
    return "taken";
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
    if (items.length === 0) return;
    this.handoverDone = client
      .request("thread/inject_items", { threadId, items })
      .then(
        () => undefined,
        (err) => {
          // A thread without the earlier turns is a worse switch, not a
          // broken session.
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
      claudeHome: () => this.claudeHome(),
      engine: () => this.engineName,
      readJsonl: (path) => (this.opts.jsonlReader ?? defaultJsonlReader)(path),
      relocation: () => null,
      claudeProcess: () => null,
      activeTurn: () => this.inflightTurn(),
      stderrClassification: () => null,
      emitInflightTurnFromActiveTurn: () => this.emitTurnSnapshot(),
      resetSubagentTailersForReplay: () => {},
    };
  }

  /**
   * The turn in flight as the replay runner reads one: whether it has
   * ended, and a switch that holds its live frames back while the replay is
   * on the wire. The runner asks nothing else of it.
   */
  private inflightTurn(): ActiveTurn | null {
    const turn = this.turn;
    if (turn === null || turn.done) return null;
    const handle = { gotResult: false, interrupted: false };
    Object.defineProperty(handle, "suppressEmit", {
      get: () => this.holdLive,
      set: (value: boolean) => {
        this.holdLive = value;
      },
    });
    return handle as unknown as ActiveTurn;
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
export function handoverItems(msg: EngineHandover): Json[] {
  const items: Json[] = [];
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

/**
 * The decision Codex is given for an answered approval. A session-scoped
 * allow takes `acceptForSession` where it is offered and otherwise the
 * amendment Codex proposed, as it proposed it; a deny takes `decline`, or
 * `cancel` where a command was not offered `decline`, which also ends the turn.
 */
function approvalDecision(pending: PendingApproval, msg: ToolApproval): Json {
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
function turnInput(msg: UserMessage): Json[] {
  const input: Json[] = [];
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
function versionOf(thread: Json, init: Json): string | null {
  if (typeof thread?.cliVersion === "string" && thread.cliVersion.length > 0) return thread.cliVersion;
  const agent = typeof init?.userAgent === "string" ? init.userAgent : "";
  const match = /\/(\d+\.\d+\.\d+)/.exec(agent);
  return match !== null ? match[1]! : null;
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
