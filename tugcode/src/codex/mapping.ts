/**
 * mapping — Codex's app-server traffic as the frames a Session card reads.
 *
 * The deck, tugcast's attribution and the session digest all read one frame
 * vocabulary, written for Claude Code. Rather than teach each of them a
 * second, the Codex engine speaks the first: a Codex turn is a message whose
 * `msg_id` is the turn id, each thing the turn produces is a content block
 * counted in arrival order, a command is a `Bash` tool use, and a patch is a
 * `Write` or an `Edit`, and an image the model looked at is a `Read`.
 *
 * {@link CodexMapper} holds only what that translation needs to remember
 * between messages, does no IO, and returns the frames for each notification,
 * so a recorded session can be fed through it line by line.
 *
 * @module codex/mapping
 */

import { IPC_VERSION } from "@tugproto/outbound";
import type { CapabilityModel, OutboundMessage } from "@tugproto/outbound";

import {
  type AgentMessageItem,
  type CommandAction,
  type ErrorNotification,
  type FileChangePatchUpdatedNotification,
  type FileUpdateChange,
  type ItemNotification,
  type McpToolCallProgressNotification,
  type Model,
  type TextDeltaNotification,
  type ThreadItem,
  type ThreadTokenUsageUpdatedNotification,
  type TurnNotification,
  isAgentMessage,
  isCommandExecution,
  isFileChange,
  isImageView,
  isJsonObject,
  notificationParams,
  wireObject,
} from "./protocol.ts";

/** The item types that are not tool calls: the turn's own prose, and its input. */
const NON_TOOL_ITEMS: ReadonlySet<string> = new Set([
  "userMessage",
  "agentMessage",
  "reasoning",
  // A compaction is a boundary in the session, not something the model ran.
  "contextCompaction",
]);

/** The tool a question is drawn as: Claude Code's, which the deck's dialog reads. */
export const QUESTION_TOOL = "AskUserQuestion";

/** `Reconnecting... 2/5`: Codex's own count of a retry. */
const RETRY_COUNT = /(\d+)\s*\/\s*(\d+)\s*$/;

/** A shell wrapper Codex puts round the command it was asked to run. */
const SHELL_WRAPPER = /^(?:\/\S+\/)?(?:zsh|bash|sh)\s+-l?c\s+([\s\S]+)$/;

/** An item with the two fields every frame for it is keyed by. */
type IdentifiedItem = ThreadItem & { id: string; type: string };

function identified(item: ThreadItem | undefined): item is IdentifiedItem {
  return isJsonObject(item) && typeof item.id === "string" && typeof item.type === "string";
}

/** Undo one level of shell quoting, as far as Codex's own wrapper applies it. */
function unquote(text: string): string {
  const t = text.trim();
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) {
    return t.slice(1, -1).replaceAll("'\\''", "'");
  }
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1).replace(/\\(["\\$`])/g, "$1");
  }
  return t;
}

/**
 * The command a `commandExecution` item ran, as the person would have typed
 * it. Codex reports `/bin/zsh -lc '<command>'`; its own parse of the command
 * is taken when it is the whole of it, and otherwise the wrapper is removed.
 */
export function commandText(item: { command?: string | null; commandActions?: CommandAction[] | null }): string {
  const actions = Array.isArray(item.commandActions) ? item.commandActions : [];
  if (actions.length === 1 && typeof actions[0]?.command === "string" && actions[0].command.length > 0) {
    return actions[0].command;
  }
  const raw = typeof item.command === "string" ? item.command : "";
  const wrapped = SHELL_WRAPPER.exec(raw);
  return wrapped !== null ? unquote(wrapped[1]!) : raw;
}

/** One thing Codex asks the user, as an agent message carries it. */
export interface CodexQuestion {
  title: string;
  options: string[];
}

/**
 * The questions an agent message puts to the user, or none. Codex asks by
 * saying so in a message and leaving the turn open for the answer. One with
 * no options is answered in the user's own words; one whose options cannot be
 * read is left as the message's prose, since the user would choose blind.
 */
export function questionsOf(item: AgentMessageItem): CodexQuestion[] {
  const raw = Array.isArray(item.questions) ? item.questions : [];
  const out: CodexQuestion[] = [];
  for (const q of raw) {
    const title = typeof q?.title === "string" ? q.title : "";
    const offered = Array.isArray(q?.options) ? q.options : [];
    const options = offered.filter((o) => typeof o === "string" && o.trim().length > 0);
    if (title.length === 0 || (offered.length > 0 && options.length === 0)) continue;
    out.push({ title, options });
  }
  return out;
}

/**
 * One file of a `fileChange` item as the tool use the deck draws for it. Codex
 * says what happened to a file in `diff`: the whole text of a file it adds or
 * deletes, and a unified diff of one it updates. An added file is a `Write`
 * of its text; an updated one is an `Edit` whose diff travels as a diff, in
 * `diff`; a deleted one is an `Edit` from its text to nothing.
 */
function fileChangeTool(change: FileUpdateChange | undefined): { name: "Write" | "Edit"; input: object } {
  const path = typeof change?.path === "string" ? change.path : "";
  const diff = typeof change?.diff === "string" ? change.diff : "";
  if (change?.kind?.type === "add") {
    return { name: "Write", input: { file_path: path, content: diff } };
  }
  if (change?.kind?.type === "delete") {
    return { name: "Edit", input: { file_path: path, old_string: diff, new_string: "" } };
  }
  const movedTo = change?.kind?.move_path;
  return {
    name: "Edit",
    input: {
      file_path: path,
      diff,
      ...(typeof movedTo === "string" && movedTo.length > 0 ? { moved_to: movedTo } : {}),
    },
  };
}

/**
 * The models a card may choose from: those Codex lists as not hidden, and,
 * when `allowed` says which ones the account can call, only those.
 */
export function capabilityModels(data: unknown, allowed: ReadonlySet<string> | null = null): CapabilityModel[] {
  if (!Array.isArray(data)) return [];
  const models: CapabilityModel[] = [];
  for (const raw of data) {
    const entry = wireObject<Model>(raw);
    if (entry.hidden === true) continue;
    const value = typeof entry.id === "string" ? entry.id : typeof entry.model === "string" ? entry.model : "";
    if (value.length === 0) continue;
    if (allowed !== null && !allowed.has(typeof entry.model === "string" ? entry.model : value)) continue;
    const efforts = Array.isArray(entry.supportedReasoningEfforts)
      ? entry.supportedReasoningEfforts
          .map((e) => e?.reasoningEffort)
          .filter((e: unknown): e is string => typeof e === "string")
      : [];
    models.push({
      value,
      displayName: typeof entry.displayName === "string" ? entry.displayName : value,
      ...(typeof entry.description === "string" && entry.description.length > 0
        ? { description: entry.description }
        : {}),
      ...(efforts.length > 0 ? { supportsEffort: true, supportedEffortLevels: efforts } : {}),
    });
  }
  return models;
}

/** The model Codex lists as its default, or `null` when it names none. */
export function defaultModel(data: unknown): string | null {
  if (!Array.isArray(data)) return null;
  const entry = data.map((raw) => wireObject<Model>(raw)).find((model) => model.isDefault === true);
  return entry?.id ?? entry?.model ?? null;
}

/**
 * Codex's token counts in the four fields the deck reads. Codex counts cached
 * input inside `inputTokens`; the deck adds the cache fields to the input, so
 * the cached part is taken out of it here.
 */
export function usageFrom(counts: unknown): Record<string, unknown> | null {
  if (!isJsonObject(counts)) return null;
  const num = (key: string) => {
    const count = counts[key];
    return typeof count === "number" ? count : 0;
  };
  const cached = num("cachedInputTokens");
  // Once it has compacted, Codex says how large the context is now in the
  // total alone: no request was made, so every other count is zero.
  if (num("inputTokens") === 0 && num("outputTokens") === 0) {
    return {
      input_tokens: num("totalTokens"),
      output_tokens: 0,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    };
  }
  return {
    input_tokens: Math.max(0, num("inputTokens") - cached),
    output_tokens: num("outputTokens"),
    cache_creation_input_tokens: num("cacheWriteInputTokens"),
    cache_read_input_tokens: cached,
  };
}

/** The account a Codex process runs on: the ChatGPT plan, or an OpenAI API key. */
export type CodexAccount = "plan" | "key";

/** What a turn that OpenAI refused the key of ends on, in place of OpenAI's text, which quotes the key. */
export const KEY_REFUSED_TEXT =
  "OpenAI refused the API key this session runs on. Check it in Settings, under Session Card.";

/** `text` with anything shaped like an OpenAI key taken out, whole or starred. */
export function withoutKey(text: string): string {
  return text.replace(/(?<![A-Za-z0-9])sk-[A-Za-z0-9_*-]+/g, "[API key]");
}

/**
 * Codex's words for a refusal at a limit the account has: the plan's usage,
 * or the spend limit set on an API key, its project or its organization.
 */
const LIMIT_KINDS: ReadonlySet<string> = new Set([
  "usageLimitExceeded",
  "apiKeySpendLimitExceeded",
  "projectSpendLimitExceeded",
  "organizationSpendLimitExceeded",
]);

/** Why a turn failed, in the engine's own word and the upstream status when it gave one. */
export function engineError(error: unknown): { kind: string; http_status?: number } {
  const info = isJsonObject(error) ? error.codexErrorInfo : undefined;
  if (typeof info === "string") return { kind: info };
  if (isJsonObject(info)) {
    const kind = Object.keys(info)[0];
    if (kind !== undefined) {
      const detail = info[kind];
      const status =
        isJsonObject(detail) && typeof detail.httpStatusCode === "number" ? detail.httpStatusCode : undefined;
      return { kind, ...(status !== undefined ? { http_status: status } : {}) };
    }
  }
  return { kind: "other" };
}

/** A tool use an item was drawn as. */
export interface ToolUse {
  id: string;
  name: string;
  input: object;
}

/** A block of the turn that is still open, keyed by its Codex item id. */
interface OpenBlock {
  blockIndex: number;
  kind: "text" | "thinking" | "tool";
  text: string;
  rev: number;
  /** The tool uses a tool item opened, in order: one, or one per changed file. */
  toolUseIds: string[];
  /**
   * The block was opened by something said about the item before the item
   * itself arrived, so what it was opened with is a stand-in.
   */
  standIn?: boolean;
}

export class CodexMapper {
  private turnId: string | null = null;
  private nextBlockIndex = 0;
  private readonly open = new Map<string, OpenBlock>();
  /** The prose the turn has produced so far, for a cancel's partial result. */
  private turnText = "";
  private lastUsage: Record<string, unknown> | null = null;
  /** The window Codex last reported, or `null` before it has reported one. */
  contextWindow: number | null = null;
  private seq = 0;
  private turnsCompleted = 0;
  /** Every turn that has ended, which nothing said later reopens. */
  private readonly ended = new Set<string>();
  /** The tool uses each item of the turn opened, in order, for an approval that names the item. */
  private readonly uses = new Map<string, ToolUse[]>();

  /**
   * The compaction in flight was asked for by the user. Set by the engine
   * when it sends one; a compaction Codex starts by itself leaves it unset.
   */
  manualCompact = false;
  /** The model the next `cost_update` is filed under. */
  model = "";
  /** The account this process was started on, which decides what a 401 means. */
  account: CodexAccount = "plan";

  /** What Codex said of a failure, as it may be shown. */
  private failureText(text: string, httpStatus: number | undefined): string {
    return this.account === "key" && httpStatus === 401 ? KEY_REFUSED_TEXT : withoutKey(text);
  }

  /**
   * The tool uses an item of this turn was drawn as, in order: one, or one
   * per file of a patch. Empty when it drew none.
   */
  toolUsesFor(itemId: string): ToolUse[] {
    return this.uses.get(itemId) ?? [];
  }

  /** The turn in flight, or `null` between turns. */
  get activeTurnId(): string | null {
    return this.turnId;
  }

  /**
   * Whether a notification is about a turn other than the one in flight: any
   * that names a turn already over, or the end of a turn that is not this
   * one. It says nothing about the turn now running, and starts none.
   */
  isStale(method: string, params: unknown): boolean {
    if (!isJsonObject(params)) return false;
    const turn = isJsonObject(params.turn) ? params.turn.id : undefined;
    const named = typeof params.turnId === "string" ? params.turnId : turn;
    // The context window it reports is the thread's, and is kept; the usage is not.
    if (typeof named !== "string" || method === "thread/tokenUsage/updated") return false;
    if (this.ended.has(named)) return true;
    return method === "turn/completed" && this.turnId !== null && this.turnId !== named;
  }

  /** The frames for one notification. Anything Tug has no frame for yields none. */
  notification(method: string, params: unknown): OutboundMessage[] {
    if (this.isStale(method, params)) return [];
    switch (method) {
      case "turn/started": {
        const id = notificationParams(method, params).turn?.id;
        this.beginTurn(typeof id === "string" ? id : null);
        return [];
      }
      case "item/agentMessage/delta":
        return this.textDelta(notificationParams(method, params), "text");
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/textDelta":
        return this.textDelta(notificationParams(method, params), "thinking");
      case "item/started":
        return this.itemStarted(notificationParams(method, params));
      case "item/completed":
        return this.itemCompleted(notificationParams(method, params));
      case "item/commandExecution/outputDelta":
        return this.outputDelta(notificationParams(method, params), "commandExecution");
      case "item/fileChange/outputDelta":
        return this.outputDelta(notificationParams(method, params), "fileChange");
      case "item/plan/delta":
        return this.outputDelta(notificationParams(method, params), "plan");
      case "item/mcpToolCall/progress":
        return this.toolProgress(notificationParams(method, params));
      case "item/fileChange/patchUpdated":
        return this.patchUpdated(notificationParams(method, params));
      case "thread/tokenUsage/updated":
        return this.tokenUsage(notificationParams(method, params));
      case "error":
        return this.errorNotice(notificationParams(method, params));
      case "turn/completed":
        return this.turnCompleted(notificationParams(method, params));
      default:
        return [];
    }
  }

  private beginTurn(turnId: string | null): void {
    this.turnId = turnId;
    this.nextBlockIndex = 0;
    this.open.clear();
    this.uses.clear();
    this.turnText = "";
    this.lastUsage = null;
  }

  /**
   * The turn a message belongs to: the one in flight, unless it names
   * another. Only `turn/started` begins a turn. One begun because something
   * named it would never be told it ended, and every message sent after it
   * would wait on a turn that is over.
   */
  private turnOf(params: { turnId?: string }): string | null {
    if (typeof params.turnId === "string" && params.turnId !== this.turnId) return null;
    return this.turnId;
  }

  private nextSeq(): number {
    return this.seq++;
  }

  private openProse(msgId: string, itemId: string, kind: "text" | "thinking", out: OutboundMessage[]): OpenBlock {
    const existing = this.open.get(itemId);
    if (existing !== undefined) return existing;
    const block: OpenBlock = { blockIndex: this.nextBlockIndex++, kind, text: "", rev: 0, toolUseIds: [] };
    this.open.set(itemId, block);
    out.push({
      type: "content_block_start",
      msg_id: msgId,
      block_index: block.blockIndex,
      kind,
      ipc_version: IPC_VERSION,
    });
    return block;
  }

  private proseFrame(msgId: string, block: OpenBlock, text: string, partial: boolean): OutboundMessage {
    const status = partial ? "partial" : "complete";
    if (block.kind === "thinking") {
      return {
        type: "thinking_text",
        msg_id: msgId,
        block_index: block.blockIndex,
        seq: this.nextSeq(),
        text,
        is_partial: partial,
        status,
        ipc_version: IPC_VERSION,
      };
    }
    return {
      type: "assistant_text",
      msg_id: msgId,
      block_index: block.blockIndex,
      seq: this.nextSeq(),
      rev: block.rev++,
      text,
      is_partial: partial,
      status,
      ipc_version: IPC_VERSION,
    };
  }

  private textDelta(params: TextDeltaNotification, kind: "text" | "thinking"): OutboundMessage[] {
    const msgId = this.turnOf(params);
    const itemId = typeof params.itemId === "string" ? params.itemId : null;
    const delta = typeof params.delta === "string" ? params.delta : "";
    if (msgId === null || itemId === null || delta.length === 0) return [];
    const out: OutboundMessage[] = [];
    const block = this.openProse(msgId, itemId, kind, out);
    block.text += delta;
    if (kind === "text") this.turnText += delta;
    out.push(this.proseFrame(msgId, block, delta, true));
    return out;
  }

  private itemStarted(params: ItemNotification): OutboundMessage[] {
    const msgId = this.turnOf(params);
    const item = params.item;
    if (msgId === null || !identified(item)) return [];
    if (item.type === "contextCompaction") {
      return [{ type: "compaction_status", active: true, ipc_version: IPC_VERSION }];
    }
    if (NON_TOOL_ITEMS.has(item.type)) return [];
    const out: OutboundMessage[] = [];
    this.settleStandIn(msgId, item, this.openTool(msgId, item, out), out);
    return out;
  }

  /**
   * The tool block something said about an item belongs to. Codex names an
   * item before it says anything about it; were it ever not to, the block is
   * opened as a stand-in of the item's type and filled when the item arrives.
   */
  private toolBlockFor(msgId: string, itemId: string, type: string, out: OutboundMessage[]): OpenBlock {
    const existing = this.open.get(itemId);
    if (existing !== undefined) return existing;
    const block = this.openTool(msgId, { id: itemId, type }, out);
    block.standIn = true;
    return block;
  }

  /** Give a block opened as a stand-in what the item itself says. */
  private settleStandIn(msgId: string, item: IdentifiedItem, block: OpenBlock, out: OutboundMessage[]): void {
    if (block.standIn !== true) return;
    block.standIn = false;
    if (isFileChange(item)) {
      this.patchChanges(msgId, item.id, block, Array.isArray(item.changes) ? item.changes : [], out);
      return;
    }
    const use = this.toolUses(item)[0];
    const toolUseId = block.toolUseIds[0];
    if (use === undefined || toolUseId === undefined) return;
    this.uses.set(item.id, [{ ...use, id: toolUseId }]);
    out.push(this.toolUseFrame(msgId, toolUseId, use.name, use.input));
  }

  private toolUseFrame(msgId: string, toolUseId: string, name: string, input: object): OutboundMessage {
    return {
      type: "tool_use",
      msg_id: msgId,
      seq: this.nextSeq(),
      tool_name: name,
      tool_use_id: toolUseId,
      input,
      ipc_version: IPC_VERSION,
    };
  }

  /** Output a running item produced, as output of the tool use it was drawn as. */
  private outputDelta(params: TextDeltaNotification, type: string): OutboundMessage[] {
    return this.streamed(params, type, typeof params.delta === "string" ? params.delta : "");
  }

  /** A line an MCP tool call says about its progress, as a line of its output. */
  private toolProgress(params: McpToolCallProgressNotification): OutboundMessage[] {
    const message = typeof params.message === "string" ? params.message : "";
    return this.streamed(params, "mcpToolCall", message.length > 0 ? `${message}\n` : "");
  }

  private streamed(params: { turnId?: string; itemId?: string }, type: string, text: string): OutboundMessage[] {
    const msgId = this.turnOf(params);
    const itemId = typeof params.itemId === "string" ? params.itemId : null;
    if (msgId === null || itemId === null || text.length === 0) return [];
    const out: OutboundMessage[] = [];
    const toolUseId = this.toolBlockFor(msgId, itemId, type, out).toolUseIds[0];
    if (toolUseId !== undefined) {
      out.push({ type: "tool_output_delta", tool_use_id: toolUseId, delta: text, ipc_version: IPC_VERSION });
    }
    return out;
  }

  /** A patch that changed while its item ran: each file's tool use is told again, and a new file opens one. */
  private patchUpdated(params: FileChangePatchUpdatedNotification): OutboundMessage[] {
    const msgId = this.turnOf(params);
    const itemId = typeof params.itemId === "string" ? params.itemId : null;
    const changes = Array.isArray(params.changes) ? params.changes : [];
    if (msgId === null || itemId === null || changes.length === 0) return [];
    const out: OutboundMessage[] = [];
    const block = this.toolBlockFor(msgId, itemId, "fileChange", out);
    block.standIn = false;
    this.patchChanges(msgId, itemId, block, changes, out);
    return out;
  }

  /**
   * Bring an open patch's tool uses up to `changes`. A file already drawn
   * keeps its tool use and is given its new text; a file past those opens a
   * tool use of its own.
   */
  private patchChanges(
    msgId: string,
    itemId: string,
    block: OpenBlock,
    changes: FileUpdateChange[],
    out: OutboundMessage[],
  ): void {
    const uses: ToolUse[] = [];
    this.uses.set(itemId, uses);
    changes.forEach((change, n) => {
      const tool = fileChangeTool(change);
      const held = block.toolUseIds[n];
      if (held !== undefined) {
        uses.push({ id: held, ...tool });
        out.push(this.toolUseFrame(msgId, held, tool.name, tool.input));
        return;
      }
      const toolUseId = `${itemId}:${n}`;
      block.toolUseIds.push(toolUseId);
      uses.push({ id: toolUseId, ...tool });
      out.push({
        type: "content_block_start",
        msg_id: msgId,
        block_index: this.nextBlockIndex++,
        kind: "tool_use",
        tool_use_id: toolUseId,
        tool_name: tool.name,
        ipc_version: IPC_VERSION,
      });
      out.push(this.toolUseFrame(msgId, toolUseId, tool.name, tool.input));
    });
  }

  /** Open the tool uses an item stands for, once. */
  private openTool(msgId: string, item: IdentifiedItem, out: OutboundMessage[]): OpenBlock {
    const itemId = item.id;
    const existing = this.open.get(itemId);
    if (existing !== undefined) return existing;
    const uses = this.toolUses(item);
    const block: OpenBlock = {
      blockIndex: this.nextBlockIndex,
      kind: "tool",
      text: "",
      rev: 0,
      toolUseIds: uses.map((u) => u.id),
    };
    this.open.set(itemId, block);
    this.uses.set(itemId, uses);
    for (const use of uses) {
      out.push({
        type: "content_block_start",
        msg_id: msgId,
        block_index: this.nextBlockIndex++,
        kind: "tool_use",
        tool_use_id: use.id,
        tool_name: use.name,
        ipc_version: IPC_VERSION,
      });
      out.push(this.toolUseFrame(msgId, use.id, use.name, use.input));
    }
    return block;
  }

  /** The tool uses one item becomes: a command, each changed file, or the item itself. */
  private toolUses(item: IdentifiedItem): ToolUse[] {
    const itemId = item.id;
    if (isCommandExecution(item)) {
      return [{ id: itemId, name: "Bash", input: { command: commandText(item) } }];
    }
    if (isFileChange(item)) {
      const changes = Array.isArray(item.changes) ? item.changes : [];
      if (changes.length === 0) return [{ id: itemId, name: "Edit", input: { file_path: "" } }];
      return changes.map((change, n) => ({
        // One change keeps the item's id; several are told apart by their place.
        id: changes.length === 1 ? itemId : `${itemId}:${n}`,
        ...fileChangeTool(change),
      }));
    }
    if (isImageView(item)) {
      // The model looked at an image file: what Claude Code's `Read` of one
      // is, thumbnail and preview included.
      return [{ id: itemId, name: "Read", input: { file_path: typeof item.path === "string" ? item.path : "" } }];
    }
    // Any other item is a tool use under Codex's own name for it, with what
    // Codex said about it as its input.
    const { id: _id, type: _type, ...rest } = item;
    return [{ id: itemId, name: item.type, input: rest }];
  }

  /**
   * A call the hook refused, drawn as the tool uses it would have been and
   * why each has no result. Codex makes no item of such a call, so nothing
   * else would show it.
   */
  blockedCall(itemId: string, uses: ToolUse[], why: string): OutboundMessage[] {
    const msgId = this.turnId;
    if (msgId === null || this.open.has(itemId)) return [];
    return uses.flatMap((use, n): OutboundMessage[] => {
      const toolUseId = uses.length === 1 ? itemId : `${itemId}:${n}`;
      return [
        {
          type: "content_block_start",
          msg_id: msgId,
          block_index: this.nextBlockIndex++,
          kind: "tool_use",
          tool_use_id: toolUseId,
          tool_name: use.name,
          ipc_version: IPC_VERSION,
        },
        this.toolUseFrame(msgId, toolUseId, use.name, use.input),
        {
          type: "tool_result",
          tool_use_id: toolUseId,
          output: why,
          is_error: true,
          blocked: true,
          ipc_version: IPC_VERSION,
        },
      ];
    });
  }

  /**
   * A question put to the user, drawn as the tool use Claude Code's own
   * questions are. Codex makes no item of one it asks by request, and says one
   * it asks by message as prose, which this replaces.
   */
  questionAsked(toolUseId: string, input: object): OutboundMessage[] {
    const msgId = this.turnId;
    if (msgId === null) return [];
    return [
      {
        type: "content_block_start",
        msg_id: msgId,
        block_index: this.nextBlockIndex++,
        kind: "tool_use",
        tool_use_id: toolUseId,
        tool_name: QUESTION_TOOL,
        ipc_version: IPC_VERSION,
      },
      this.toolUseFrame(msgId, toolUseId, QUESTION_TOOL, input),
    ];
  }

  /**
   * What the user answered, as that tool use's result. The structured half
   * comes first, so the journal has it when it writes the result's record.
   */
  questionAnswered(toolUseId: string, structured: Record<string, unknown>, output: string): OutboundMessage[] {
    return [
      {
        type: "tool_use_structured",
        tool_use_id: toolUseId,
        tool_name: QUESTION_TOOL,
        structured_result: structured,
        ipc_version: IPC_VERSION,
      },
      { type: "tool_result", tool_use_id: toolUseId, output, is_error: false, ipc_version: IPC_VERSION },
    ];
  }

  /** A question closed with no answer, as that tool use's result. */
  questionClosed(toolUseId: string, input: Record<string, unknown>): OutboundMessage[] {
    return this.questionAnswered(
      toolUseId,
      { ...input, answers: {}, interrupted: true },
      "The question was closed without an answer.",
    );
  }

  private itemCompleted(params: ItemNotification): OutboundMessage[] {
    const msgId = this.turnOf(params);
    const item = params.item;
    if (msgId === null || !identified(item)) return [];
    const out: OutboundMessage[] = [];

    if (isAgentMessage(item)) {
      const text = typeof item.text === "string" ? item.text : "";
      const wasOpen = this.open.has(item.id);
      if (!wasOpen && text.length === 0) return [];
      const block = this.openProse(msgId, item.id, "text", out);
      if (!wasOpen) this.turnText += text;
      out.push(this.proseFrame(msgId, block, text.length > 0 ? text : block.text, false));
      this.open.delete(item.id);
      return out;
    }

    if (item.type === "reasoning") {
      const block = this.open.get(item.id);
      // Reasoning Codex kept to itself has no text and opens no block.
      if (block === undefined) return [];
      out.push(this.proseFrame(msgId, block, block.text, false));
      this.open.delete(item.id);
      return out;
    }

    if (item.type === "contextCompaction") {
      const trigger = this.manualCompact ? "manual" : "auto";
      this.manualCompact = false;
      return [
        { type: "compaction_status", active: false, ipc_version: IPC_VERSION },
        { type: "compact_boundary", trigger, ipc_version: IPC_VERSION },
      ];
    }

    if (NON_TOOL_ITEMS.has(item.type)) return [];

    const block = this.openTool(msgId, item, out);
    this.settleStandIn(msgId, item, block, out);
    const failed = this.toolFailed(item);
    const output = this.toolOutput(item);
    for (const toolUseId of block.toolUseIds) {
      out.push({
        type: "tool_result",
        tool_use_id: toolUseId,
        output,
        is_error: failed,
        ipc_version: IPC_VERSION,
      });
    }
    this.open.delete(item.id);
    return out;
  }

  private toolFailed(item: IdentifiedItem): boolean {
    if (isCommandExecution(item)) return item.exitCode !== 0;
    return typeof item.status === "string" && item.status !== "completed";
  }

  private toolOutput(item: IdentifiedItem): string {
    if (isCommandExecution(item)) {
      return typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : "";
    }
    if (isFileChange(item)) return "";
    const result = item.result ?? item.error;
    if (result === undefined || result === null) return "";
    return typeof result === "string" ? result : JSON.stringify(result);
  }

  private tokenUsage(params: ThreadTokenUsageUpdatedNotification): OutboundMessage[] {
    // Codex reports the thread's last turn again when a resumed thread is
    // about to run. That usage is no part of a turn here; its window is kept.
    const window = params.tokenUsage?.modelContextWindow;
    if (typeof window === "number") this.contextWindow = window;
    const msgId = this.turnOf(params);
    const usage = usageFrom(params.tokenUsage?.last);
    if (msgId === null || usage === null) return [];
    this.lastUsage = usage;
    return [{ type: "streaming_usage", msg_id: msgId, usage, ipc_version: IPC_VERSION }];
  }

  /** A failure Codex will try again is a retry notice; one it will not is told by the turn's end. */
  private errorNotice(params: ErrorNotification): OutboundMessage[] {
    if (params.willRetry !== true) return [];
    const error = params.error;
    const message = typeof error?.message === "string" ? error.message : "";
    const count = RETRY_COUNT.exec(message);
    const reason = engineError(error);
    return [
      {
        type: "api_retry",
        attempt: count !== null ? Number(count[1]) : 0,
        max_retries: count !== null ? Number(count[2]) : 0,
        retry_delay_ms: 0,
        error_status: reason.http_status ?? null,
        error: this.failureText(
          typeof error?.additionalDetails === "string" ? error.additionalDetails : message,
          reason.http_status,
        ),
        ipc_version: IPC_VERSION,
      },
    ];
  }

  private turnCompleted(params: TurnNotification): OutboundMessage[] {
    const turn = params.turn;
    const msgId = typeof turn?.id === "string" ? turn.id : this.turnId;
    if (msgId === null) return [];
    const status = typeof turn?.status === "string" ? turn.status : "completed";
    const out: OutboundMessage[] = [];

    if (status === "interrupted") {
      out.push({
        type: "turn_cancelled",
        msg_id: msgId,
        seq: this.nextSeq(),
        partial_result: this.turnText.length > 0 ? this.turnText : "User interrupted",
        ipc_version: IPC_VERSION,
      });
      this.endTurn(msgId);
      return out;
    }

    this.turnsCompleted += 1;
    const failed = status === "failed";
    const reason = failed ? engineError(turn?.error) : null;
    if (failed && reason !== null) {
      // The failure is said in the transcript, as Claude Code's own errors
      // are: a text block standing in for the reply the turn did not give.
      const message = typeof turn?.error?.message === "string" ? turn.error.message : "The turn failed.";
      const blockIndex = this.nextBlockIndex++;
      out.push({
        type: "content_block_start",
        msg_id: msgId,
        block_index: blockIndex,
        kind: "text",
        api_error: { error: reason.kind },
        ipc_version: IPC_VERSION,
      });
      out.push({
        type: "assistant_text",
        msg_id: msgId,
        block_index: blockIndex,
        seq: this.nextSeq(),
        rev: 0,
        text: this.failureText(message, reason.http_status),
        is_partial: false,
        status: "complete",
        ipc_version: IPC_VERSION,
      });
    }
    out.push({
      type: "cost_update",
      // A plan's usage is not billed by the token, so it costs nothing. A
      // key's is, and Codex does not say how much, so its cost is unknown.
      total_cost_usd: this.account === "key" ? null : 0,
      num_turns: this.turnsCompleted,
      duration_ms: typeof turn?.durationMs === "number" ? turn.durationMs : 0,
      duration_api_ms: 0,
      usage: this.lastUsage ?? {},
      modelUsage:
        this.model.length > 0 && this.contextWindow !== null
          ? { [this.model]: { contextWindow: this.contextWindow } }
          : {},
      ipc_version: IPC_VERSION,
    });
    out.push({
      type: "turn_complete",
      msg_id: msgId,
      seq: this.nextSeq(),
      // The words every reader of this frame compares against.
      result: failed ? "error" : "success",
      ...(failed && reason !== null ? { is_api_error: true, engine_error: reason } : {}),
      ...(reason !== null && LIMIT_KINDS.has(reason.kind) ? { usage_limit: {} } : {}),
      ipc_version: IPC_VERSION,
    });
    this.endTurn(msgId);
    return out;
  }

  /**
   * Close the turn in flight as cancelled, for a Codex that will never close
   * it itself. `fallbackId` names a turn Codex was asked for and never named.
   */
  cancelTurn(fallbackId: string): OutboundMessage {
    const frame: OutboundMessage = {
      type: "turn_cancelled",
      msg_id: this.turnId ?? fallbackId,
      seq: this.nextSeq(),
      partial_result: this.turnText.length > 0 ? this.turnText : "User interrupted",
      ipc_version: IPC_VERSION,
    };
    this.endTurn();
    return frame;
  }

  private endTurn(turnId: string | null = this.turnId): void {
    if (turnId !== null) this.ended.add(turnId);
    this.turnId = null;
    this.open.clear();
    this.manualCompact = false;
  }
}
