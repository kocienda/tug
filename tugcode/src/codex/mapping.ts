/**
 * mapping — Codex's app-server traffic as the frames a Session card reads.
 *
 * The deck, tugcast's attribution and the session digest all read one frame
 * vocabulary, written for Claude Code. Rather than teach each of them a
 * second, the Codex engine speaks the first: a Codex turn is a message whose
 * `msg_id` is the turn id, each thing the turn produces is a content block
 * counted in arrival order, a command is a `Bash` tool use, and a patch is a
 * `Write` or an `Edit`.
 *
 * {@link CodexMapper} holds only what that translation needs to remember
 * between messages, does no IO, and returns the frames for each notification,
 * so a recorded session can be fed through it line by line.
 *
 * @module codex/mapping
 */

import { IPC_VERSION } from "@tugproto/outbound";
import type { CapabilityModel, OutboundMessage } from "@tugproto/outbound";

import type { Json } from "./client.ts";

/** The item types that are not tool calls: the turn's own prose, and its input. */
const NON_TOOL_ITEMS: ReadonlySet<string> = new Set([
  "userMessage",
  "agentMessage",
  "reasoning",
  // A compaction is a boundary in the session, not something the model ran.
  "contextCompaction",
]);

/** `Reconnecting... 2/5`: Codex's own count of a retry. */
const RETRY_COUNT = /(\d+)\s*\/\s*(\d+)\s*$/;

/** A shell wrapper Codex puts round the command it was asked to run. */
const SHELL_WRAPPER = /^(?:\/\S+\/)?(?:zsh|bash|sh)\s+-l?c\s+([\s\S]+)$/;

function isRecord(value: unknown): value is Record<string, Json> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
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
export function commandText(item: Json): string {
  const actions = Array.isArray(item?.commandActions) ? item.commandActions : [];
  if (actions.length === 1 && typeof actions[0]?.command === "string" && actions[0].command.length > 0) {
    return actions[0].command;
  }
  const raw = typeof item?.command === "string" ? item.command : "";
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
 * saying so in a message and leaving the turn open for the answer.
 */
export function questionsOf(item: Json): CodexQuestion[] {
  const raw: Json[] = Array.isArray(item?.questions) ? item.questions : [];
  const out: CodexQuestion[] = [];
  for (const q of raw) {
    const title = typeof q?.title === "string" ? q.title : "";
    const options = Array.isArray(q?.options)
      ? q.options.filter((o: unknown): o is string => typeof o === "string" && o.length > 0)
      : [];
    if (title.length > 0 && options.length > 0) out.push({ title, options });
  }
  return out;
}

/** One file of a `fileChange` item as the tool use the deck draws for it. */
function fileChangeTool(change: Json): { name: "Write" | "Edit"; input: object } {
  const path = typeof change?.path === "string" ? change.path : "";
  const diff = typeof change?.diff === "string" ? change.diff : "";
  if (change?.kind?.type === "add") {
    return { name: "Write", input: { file_path: path, content: diff } };
  }
  // Codex reports a change as a unified diff, never as the text replaced, so
  // the diff is kept whole in the new text and the old text is left empty.
  return { name: "Edit", input: { file_path: path, old_string: "", new_string: diff } };
}

/** The models a card may choose from: those Codex lists as not hidden. */
export function capabilityModels(data: unknown): CapabilityModel[] {
  if (!Array.isArray(data)) return [];
  const models: CapabilityModel[] = [];
  for (const entry of data) {
    if (!isRecord(entry) || entry.hidden === true) continue;
    const value = typeof entry.id === "string" ? entry.id : typeof entry.model === "string" ? entry.model : "";
    if (value.length === 0) continue;
    const efforts = Array.isArray(entry.supportedReasoningEfforts)
      ? entry.supportedReasoningEfforts
          .map((e: Json) => e?.reasoningEffort)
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

/**
 * Codex's token counts in the four fields the deck reads. Codex counts cached
 * input inside `inputTokens`; the deck adds the cache fields to the input, so
 * the cached part is taken out of it here.
 */
export function usageFrom(counts: unknown): Record<string, unknown> | null {
  if (!isRecord(counts)) return null;
  const num = (key: string) => (typeof counts[key] === "number" ? (counts[key] as number) : 0);
  const cached = num("cachedInputTokens");
  return {
    input_tokens: Math.max(0, num("inputTokens") - cached),
    output_tokens: num("outputTokens"),
    cache_creation_input_tokens: num("cacheWriteInputTokens"),
    cache_read_input_tokens: cached,
  };
}

/** Why a turn failed, in the engine's own word and the upstream status when it gave one. */
export function engineError(error: unknown): { kind: string; http_status?: number } {
  const info = isRecord(error) ? error.codexErrorInfo : undefined;
  if (typeof info === "string") return { kind: info };
  if (isRecord(info)) {
    const kind = Object.keys(info)[0];
    if (kind !== undefined) {
      const detail = info[kind];
      const status = isRecord(detail) && typeof detail.httpStatusCode === "number" ? detail.httpStatusCode : undefined;
      return { kind, ...(status !== undefined ? { http_status: status } : {}) };
    }
  }
  return { kind: "other" };
}

/** A block of the turn that is still open, keyed by its Codex item id. */
interface OpenBlock {
  blockIndex: number;
  kind: "text" | "thinking" | "tool";
  text: string;
  rev: number;
  /** The tool uses a tool item opened, in order: one, or one per changed file. */
  toolUseIds: string[];
}

export class CodexMapper {
  private turnId: string | null = null;
  private nextBlockIndex = 0;
  private readonly open = new Map<string, OpenBlock>();
  /** The prose the turn has produced so far, for a cancel's partial result. */
  private turnText = "";
  private lastUsage: Record<string, unknown> | null = null;
  private contextWindow: number | null = null;
  private seq = 0;
  private turnsCompleted = 0;
  /** The first tool use each item of the turn opened, for an approval that names the item. */
  private readonly firstUse = new Map<string, { name: string; input: object }>();

  /**
   * The compaction in flight was asked for by the user. Set by the engine
   * when it sends one; a compaction Codex starts by itself leaves it unset.
   */
  manualCompact = false;
  /** The model the next `cost_update` is filed under. */
  model = "";

  /** The tool use an item of this turn was drawn as, or `null` when it drew none. */
  toolUseFor(itemId: string): { name: string; input: object } | null {
    return this.firstUse.get(itemId) ?? null;
  }

  /** The turn in flight, or `null` between turns. */
  get activeTurnId(): string | null {
    return this.turnId;
  }

  /** The frames for one notification. Anything Tug has no frame for yields none. */
  notification(method: string, params: Json): OutboundMessage[] {
    switch (method) {
      case "turn/started":
        this.beginTurn(typeof params?.turn?.id === "string" ? params.turn.id : null);
        return [];
      case "item/agentMessage/delta":
        return this.textDelta(params, "text");
      case "item/reasoning/summaryTextDelta":
      case "item/reasoning/textDelta":
        return this.textDelta(params, "thinking");
      case "item/started":
        return this.itemStarted(params);
      case "item/completed":
        return this.itemCompleted(params);
      case "thread/tokenUsage/updated":
        return this.tokenUsage(params);
      case "error":
        return this.errorNotice(params);
      case "turn/completed":
        return this.turnCompleted(params);
      default:
        return [];
    }
  }

  private beginTurn(turnId: string | null): void {
    this.turnId = turnId;
    this.nextBlockIndex = 0;
    this.open.clear();
    this.firstUse.clear();
    this.turnText = "";
    this.lastUsage = null;
  }

  /** The turn a message belongs to: the one in flight, or the one it names. */
  private turnOf(params: Json): string | null {
    if (this.turnId === null && typeof params?.turnId === "string") this.beginTurn(params.turnId);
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

  private textDelta(params: Json, kind: "text" | "thinking"): OutboundMessage[] {
    const msgId = this.turnOf(params);
    const itemId = typeof params?.itemId === "string" ? params.itemId : null;
    const delta = typeof params?.delta === "string" ? params.delta : "";
    if (msgId === null || itemId === null || delta.length === 0) return [];
    const out: OutboundMessage[] = [];
    const block = this.openProse(msgId, itemId, kind, out);
    block.text += delta;
    if (kind === "text") this.turnText += delta;
    out.push(this.proseFrame(msgId, block, delta, true));
    return out;
  }

  private itemStarted(params: Json): OutboundMessage[] {
    const msgId = this.turnOf(params);
    const item = params?.item;
    if (msgId === null || !isRecord(item) || typeof item.id !== "string" || typeof item.type !== "string") return [];
    if (NON_TOOL_ITEMS.has(item.type)) return [];
    const out: OutboundMessage[] = [];
    this.openTool(msgId, item, out);
    return out;
  }

  /** Open the tool uses an item stands for, once. */
  private openTool(msgId: string, item: Record<string, Json>, out: OutboundMessage[]): OpenBlock {
    const itemId = item.id as string;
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
    if (uses.length > 0) this.firstUse.set(itemId, { name: uses[0]!.name, input: uses[0]!.input });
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
      out.push({
        type: "tool_use",
        msg_id: msgId,
        seq: this.nextSeq(),
        tool_name: use.name,
        tool_use_id: use.id,
        input: use.input,
        ipc_version: IPC_VERSION,
      });
    }
    return block;
  }

  /** The tool uses one item becomes: a command, each changed file, or the item itself. */
  private toolUses(item: Record<string, Json>): Array<{ id: string; name: string; input: object }> {
    const itemId = item.id as string;
    if (item.type === "commandExecution") {
      return [{ id: itemId, name: "Bash", input: { command: commandText(item) } }];
    }
    if (item.type === "fileChange") {
      const changes: Json[] = Array.isArray(item.changes) ? item.changes : [];
      if (changes.length === 0) return [{ id: itemId, name: "Edit", input: { file_path: "", old_string: "", new_string: "" } }];
      return changes.map((change, n) => ({
        // One change keeps the item's id, which an approval names; several
        // are told apart by their place.
        id: changes.length === 1 ? itemId : `${itemId}:${n}`,
        ...fileChangeTool(change),
      }));
    }
    // Any other item is a tool use under Codex's own name for it, with what
    // Codex said about it as its input.
    const { id: _id, type: _type, ...rest } = item;
    return [{ id: itemId, name: item.type as string, input: rest }];
  }

  private itemCompleted(params: Json): OutboundMessage[] {
    const msgId = this.turnOf(params);
    const item = params?.item;
    if (msgId === null || !isRecord(item) || typeof item.id !== "string" || typeof item.type !== "string") return [];
    const out: OutboundMessage[] = [];

    if (item.type === "agentMessage") {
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
      return [{ type: "compact_boundary", trigger, ipc_version: IPC_VERSION }];
    }

    if (NON_TOOL_ITEMS.has(item.type)) return [];

    const block = this.openTool(msgId, item, out);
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

  private toolFailed(item: Record<string, Json>): boolean {
    if (item.type === "commandExecution") return item.exitCode !== 0;
    return typeof item.status === "string" && item.status !== "completed";
  }

  private toolOutput(item: Record<string, Json>): string {
    if (item.type === "commandExecution") {
      return typeof item.aggregatedOutput === "string" ? item.aggregatedOutput : "";
    }
    if (item.type === "fileChange") return "";
    const result = item.result ?? item.error;
    if (result === undefined || result === null) return "";
    return typeof result === "string" ? result : JSON.stringify(result);
  }

  private tokenUsage(params: Json): OutboundMessage[] {
    const msgId = this.turnOf(params);
    const usage = usageFrom(params?.tokenUsage?.last);
    if (msgId === null || usage === null) return [];
    this.lastUsage = usage;
    const window = params?.tokenUsage?.modelContextWindow;
    if (typeof window === "number") this.contextWindow = window;
    return [{ type: "streaming_usage", msg_id: msgId, usage, ipc_version: IPC_VERSION }];
  }

  /** A failure Codex will try again is a retry notice; one it will not is told by the turn's end. */
  private errorNotice(params: Json): OutboundMessage[] {
    if (params?.willRetry !== true) return [];
    const error = params?.error;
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
        error: typeof error?.additionalDetails === "string" ? error.additionalDetails : message,
        ipc_version: IPC_VERSION,
      },
    ];
  }

  private turnCompleted(params: Json): OutboundMessage[] {
    const turn = params?.turn;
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
      this.endTurn();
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
        text: message,
        is_partial: false,
        status: "complete",
        ipc_version: IPC_VERSION,
      });
    }
    out.push({
      type: "cost_update",
      // A plan's usage is not billed by the token, so there is no cost to report.
      total_cost_usd: 0,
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
      ...(reason?.kind === "usageLimitExceeded" ? { usage_limit: {} } : {}),
      ipc_version: IPC_VERSION,
    });
    this.endTurn();
    return out;
  }

  private endTurn(): void {
    this.turnId = null;
    this.open.clear();
    this.manualCompact = false;
  }
}
