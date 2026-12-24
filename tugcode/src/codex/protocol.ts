/**
 * protocol — the part of the `codex app-server` protocol the engine speaks.
 *
 * Every shape here is drawn from Codex's own schema for the captured release
 * (`capabilities-codex/<version>/protocol.v2.schema.json`, and the request
 * files `codex app-server generate-json-schema` writes beside it), and names
 * only the methods and fields the engine sends or reads.
 *
 * What the engine **sends** is typed as the schema requires it. What it
 * **reads** is typed with every field optional: the schema says what a line
 * should hold, and a line off the wire is a claim this process did not
 * write, so each field is checked where it is read. {@link wireObject} is the
 * one place a parsed line takes on a type.
 *
 * @module codex/protocol
 */

import type { CodexApprovalPolicy, CodexApprovalsReviewer, CodexSandbox } from "./modes.ts";

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------

/** Any JSON value. */
export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;

/** A JSON object. */
export type JsonObject = { [key: string]: JsonValue | undefined };

/** The id a request is answered by. */
export type RequestId = number | string;

/** Whether `value` is an object and not an array. */
export function isJsonObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * A parsed line's `params` or `result` as the shape the schema gives its
 * method. Anything that is not an object reads as an empty one, so a field
 * read off it is absent, never a throw.
 */
export function wireObject<T extends object>(value: unknown): T {
  return (isJsonObject(value) ? value : {}) as T;
}

// ---------------------------------------------------------------------------
// What the engine sends
// ---------------------------------------------------------------------------

export interface InitializeParams {
  clientInfo: { name: string; title?: string | null; version: string };
  capabilities?: { experimentalApi?: boolean; requestAttestation?: boolean } | null;
}

export interface ModelListParams {
  includeHidden?: boolean | null;
}

export interface HooksListParams {
  cwds?: string[];
}

/** The three settings a thread is opened under. */
export interface ThreadPolicyParams {
  approvalPolicy?: CodexApprovalPolicy | null;
  sandbox?: CodexSandbox | null;
  approvalsReviewer?: CodexApprovalsReviewer | null;
}

/** Settings of `config.toml` given to one thread, over the file's own. */
export interface ThreadConfig {
  /** The context, in tokens, at which Codex compacts by itself. It takes no more than its own default. */
  model_auto_compact_token_limit?: number;
}

export interface ThreadStartParams extends ThreadPolicyParams {
  cwd?: string | null;
  model?: string | null;
  /** What the model is told it is, in place of Codex's own. */
  baseInstructions?: string | null;
  /** Kept in memory alone: no file, and in no list of threads. */
  ephemeral?: boolean | null;
  /**
   * With `ephemeral` and no `environments`, a thread that has the tools in
   * `dynamicTools` and no others, and is told nothing but the instructions
   * given here. Codex requires both kinds. Not in the schema of the captured
   * release, which leaves out what is experimental.
   */
  isolatedDynamicTools?: boolean;
  dynamicTools?: [];
  environments?: [];
  config?: ThreadConfig | null;
  developerInstructions?: string | null;
}

/** Folders to look for skills in, beside Codex's own. Replaces any set before. */
export interface SkillsExtraRootsSetParams {
  extraRoots: string[];
}

export interface ThreadResumeParams extends ThreadPolicyParams {
  threadId: string;
  cwd?: string | null;
  config?: ThreadConfig | null;
  /** Read only by a thread that has had no turn, which has none on file. */
  developerInstructions?: string | null;
}

/**
 * A new thread that begins with everything said on another, which is read
 * from disk and left as it is. The instructions the parent was given are part
 * of what it carries, so a fork is given none.
 */
export interface ThreadForkParams extends ThreadPolicyParams {
  threadId: string;
  cwd?: string | null;
  config?: ThreadConfig | null;
  /** Answer without the turns the fork carries, which can be the whole of a long conversation. */
  excludeTurns?: boolean;
}

/** One piece of a turn's input: words, a skill to start, or an image by URL. */
export type UserInput =
  | { type: "text"; text: string; text_elements: [] }
  | { type: "skill"; name: string; path: string }
  | { type: "image"; url: string };

export interface TurnStartParams {
  threadId: string;
  input: UserInput[];
  model?: string | null;
  effort?: string | null;
  approvalPolicy?: CodexApprovalPolicy | null;
  sandboxPolicy?: { type: string } | null;
  approvalsReviewer?: CodexApprovalsReviewer | null;
  /** A JSON Schema the turn's last message is held to. */
  outputSchema?: JsonObject;
}

export interface TurnSteerParams {
  threadId: string;
  expectedTurnId: string;
  input: UserInput[];
  clientUserMessageId?: string | null;
}

export interface TurnInterruptParams {
  threadId: string;
  turnId: string;
}

export interface ThreadCompactStartParams {
  threadId: string;
}

/** Stop hearing of a thread, which lets Codex put it away. */
export interface ThreadUnsubscribeParams {
  threadId: string;
}

/** A Responses message, as history is injected into a thread. */
export type ResponseMessageItem =
  | { type: "message"; role: "user"; content: Array<{ type: "input_text"; text: string }> }
  | { type: "message"; role: "assistant"; content: Array<{ type: "output_text"; text: string }> };

export interface ThreadSetNameParams {
  threadId: string;
  name: string;
}

export interface ThreadInjectItemsParams {
  threadId: string;
  items: ResponseMessageItem[];
}

// ---------------------------------------------------------------------------
// What the engine reads: answers
// ---------------------------------------------------------------------------

export interface InitializeResponse {
  userAgent?: string;
}

/** One model of `model/list`. */
export interface Model {
  id?: string;
  model?: string;
  displayName?: string;
  description?: string;
  hidden?: boolean;
  isDefault?: boolean;
  supportedReasoningEfforts?: Array<{ reasoningEffort?: string; description?: string }>;
}

export interface ModelListResponse {
  data?: Model[];
}

/** One hook Codex found. Only a command hook carries a command. */
export interface HookMetadata {
  command?: string;
  key?: string;
  currentHash?: string;
  trustStatus?: string;
}

export interface HooksListResponse {
  data?: Array<{ hooks?: HookMetadata[] }>;
}

export interface Thread {
  id?: string;
  cliVersion?: string;
}

/** What `thread/start`, `thread/resume` and `thread/fork` all answer with. */
export interface ThreadOpenedResponse {
  thread?: Thread;
  model?: string;
}

/** Why a turn failed, as Codex names it: a word, or an object keyed by one. */
export type CodexErrorInfo = string | JsonObject;

export interface TurnError {
  message?: string;
  additionalDetails?: string | null;
  codexErrorInfo?: CodexErrorInfo | null;
}

export interface Turn {
  id?: string;
  status?: "completed" | "interrupted" | "failed" | "inProgress";
  error?: TurnError | null;
  durationMs?: number | null;
}

export interface TurnStartResponse {
  turn?: Turn;
}

export interface TurnSteerResponse {
  turnId?: string;
}

/** Every request the engine makes: what it sends, and what it is answered. */
export interface ClientRequests {
  initialize: { params: InitializeParams; result: InitializeResponse };
  "model/list": { params: ModelListParams; result: ModelListResponse };
  "hooks/list": { params: HooksListParams; result: HooksListResponse };
  "skills/extraRoots/set": { params: SkillsExtraRootsSetParams; result: JsonObject };
  "thread/start": { params: ThreadStartParams; result: ThreadOpenedResponse };
  "thread/resume": { params: ThreadResumeParams; result: ThreadOpenedResponse };
  "thread/fork": { params: ThreadForkParams; result: ThreadOpenedResponse };
  "thread/name/set": { params: ThreadSetNameParams; result: JsonObject };
  "turn/start": { params: TurnStartParams; result: TurnStartResponse };
  "turn/steer": { params: TurnSteerParams; result: TurnSteerResponse };
  "turn/interrupt": { params: TurnInterruptParams; result: JsonObject };
  "thread/compact/start": { params: ThreadCompactStartParams; result: JsonObject };
  "thread/unsubscribe": { params: ThreadUnsubscribeParams; result: JsonObject };
  "thread/inject_items": { params: ThreadInjectItemsParams; result: JsonObject };
}

export type ClientRequestMethod = keyof ClientRequests;

// ---------------------------------------------------------------------------
// What the engine reads: items
// ---------------------------------------------------------------------------

/**
 * One thing a turn produced. Codex has some twenty kinds; the engine reads
 * four by name and draws every other as a tool use under Codex's own name
 * for it, with whatever fields it came with.
 */
export type ThreadItem = { id?: string; type?: string } & JsonObject;

/** Codex's own parse of a command. */
export type CommandAction = { type?: string; command?: string };

export type CommandExecutionItem = ThreadItem & {
  type: "commandExecution";
  command?: string;
  commandActions?: CommandAction[];
  aggregatedOutput?: string | null;
  exitCode?: number | null;
};

/** One file of a patch, as a unified diff. */
export type FileUpdateChange = {
  path?: string;
  diff?: string;
  kind?: { type?: "add" | "delete" | "update"; move_path?: string | null };
};

export type FileChangeItem = ThreadItem & {
  type: "fileChange";
  changes?: FileUpdateChange[];
};

/** A question an agent message puts to the user. */
export type AgentMessageQuestion = { title?: string; options?: string[] | null };

export type AgentMessageItem = ThreadItem & {
  type: "agentMessage";
  text?: string;
  questions?: AgentMessageQuestion[] | null;
};

export function isCommandExecution(item: ThreadItem): item is CommandExecutionItem {
  return item.type === "commandExecution";
}

export function isFileChange(item: ThreadItem): item is FileChangeItem {
  return item.type === "fileChange";
}

export function isAgentMessage(item: ThreadItem): item is AgentMessageItem {
  return item.type === "agentMessage";
}

/** An image file the model looked at. */
export type ImageViewItem = ThreadItem & {
  type: "imageView";
  path?: string;
};

export function isImageView(item: ThreadItem): item is ImageViewItem {
  return item.type === "imageView";
}

// ---------------------------------------------------------------------------
// What the engine reads: notifications
// ---------------------------------------------------------------------------

/** A notification about a turn, which names it. */
interface OfTurn {
  threadId?: string;
  turnId?: string;
}

export interface TurnNotification {
  threadId?: string;
  turn?: Turn;
}

export interface TextDeltaNotification extends OfTurn {
  itemId?: string;
  delta?: string;
}

export interface ItemNotification extends OfTurn {
  item?: ThreadItem;
}

/** One line a running MCP tool call says about how far it has got. */
export interface McpToolCallProgressNotification extends OfTurn {
  itemId?: string;
  message?: string;
}

/** The patch a `fileChange` item stands for, as it stands now. */
export interface FileChangePatchUpdatedNotification extends OfTurn {
  itemId?: string;
  changes?: FileUpdateChange[];
}

/** Token counts, as Codex counts them. */
export interface TokenUsageBreakdown {
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens?: number;
}

export interface ThreadTokenUsageUpdatedNotification extends OfTurn {
  tokenUsage?: {
    last?: TokenUsageBreakdown;
    modelContextWindow?: number | null;
  };
}

export interface ErrorNotification extends OfTurn {
  error?: TurnError;
  willRetry?: boolean;
}

export interface ThreadStatusChangedNotification {
  threadId?: string;
  status?: { type?: "notLoaded" | "idle" | "systemError" | "active" };
}

export interface ServerRequestResolvedNotification {
  threadId?: string;
  requestId?: RequestId;
}

/** Every notification the engine acts on, by method. */
export interface ServerNotifications {
  "turn/started": TurnNotification;
  "turn/completed": TurnNotification;
  "item/agentMessage/delta": TextDeltaNotification;
  "item/reasoning/summaryTextDelta": TextDeltaNotification;
  "item/reasoning/textDelta": TextDeltaNotification;
  "item/started": ItemNotification;
  "item/completed": ItemNotification;
  "item/commandExecution/outputDelta": TextDeltaNotification;
  "item/fileChange/outputDelta": TextDeltaNotification;
  "item/fileChange/patchUpdated": FileChangePatchUpdatedNotification;
  "item/mcpToolCall/progress": McpToolCallProgressNotification;
  "item/plan/delta": TextDeltaNotification;
  "thread/tokenUsage/updated": ThreadTokenUsageUpdatedNotification;
  error: ErrorNotification;
  "thread/status/changed": ThreadStatusChangedNotification;
  "serverRequest/resolved": ServerRequestResolvedNotification;
}

export type ServerNotificationMethod = keyof ServerNotifications;

/**
 * Every notification the engine acts on, as a list a test can walk: a
 * notification in the schema is either here or named in
 * `tuglaws/engine-divergences.md` with why it is not.
 */
export const SERVER_NOTIFICATION_METHODS = Object.keys({
  "turn/started": true,
  "turn/completed": true,
  "item/agentMessage/delta": true,
  "item/reasoning/summaryTextDelta": true,
  "item/reasoning/textDelta": true,
  "item/started": true,
  "item/completed": true,
  "item/commandExecution/outputDelta": true,
  "item/fileChange/outputDelta": true,
  "item/fileChange/patchUpdated": true,
  "item/mcpToolCall/progress": true,
  "item/plan/delta": true,
  "thread/tokenUsage/updated": true,
  error: true,
  "thread/status/changed": true,
  "serverRequest/resolved": true,
} satisfies Record<ServerNotificationMethod, true>) as ServerNotificationMethod[];

/** The `params` of a notification, as the schema gives them for `method`. */
export function notificationParams<M extends ServerNotificationMethod>(
  _method: M,
  params: unknown,
): ServerNotifications[M] {
  return wireObject<ServerNotifications[M]>(params);
}

// ---------------------------------------------------------------------------
// What Codex asks of the engine
// ---------------------------------------------------------------------------

/** How a command approval may be answered: a word, or an object keyed by one. */
export type CommandExecutionApprovalDecision =
  | "accept"
  | "acceptForSession"
  | "decline"
  | "cancel"
  | { acceptWithExecpolicyAmendment: { execpolicy_amendment: string[] } }
  | { applyNetworkPolicyAmendment: JsonObject };

export type FileChangeApprovalDecision = "accept" | "acceptForSession" | "decline" | "cancel";

export interface CommandExecutionRequestApprovalParams extends OfTurn {
  itemId?: string;
  command?: string | null;
  commandActions?: CommandAction[] | null;
  /** The directory it would run in. */
  cwd?: string | null;
  reason?: string | null;
  /**
   * The answers Codex will take. Not in the schema of the captured release;
   * every recorded request carries it.
   */
  availableDecisions?: CommandExecutionApprovalDecision[];
}

export interface FileChangeRequestApprovalParams extends OfTurn {
  itemId?: string;
  reason?: string | null;
}

export interface ToolRequestUserInputParams extends OfTurn {
  /** Names no item: Codex announces none for the question. */
  itemId?: string;
  /** `false` in every recorded request, though the turn waits for the answer. */
  isBlocking?: boolean;
  questions?: Array<{
    id?: string;
    header?: string;
    question?: string;
    options?: Array<{ label?: string; description?: string }> | null;
  }>;
}

/** Every request the engine answers: what it is asked, and what it answers. */
export interface ServerRequests {
  "item/commandExecution/requestApproval": {
    params: CommandExecutionRequestApprovalParams;
    result: { decision: CommandExecutionApprovalDecision };
  };
  "item/fileChange/requestApproval": {
    params: FileChangeRequestApprovalParams;
    result: { decision: FileChangeApprovalDecision };
  };
  "item/tool/requestUserInput": {
    params: ToolRequestUserInputParams;
    result: { answers: Record<string, { answers: string[] }> };
  };
}

export type ServerRequestMethod = keyof ServerRequests;

/** An answer to any request the engine takes. */
export type ServerRequestResult = ServerRequests[ServerRequestMethod]["result"];

/** The `params` of a request Codex made, as the schema gives them for `method`. */
export function serverRequestParams<M extends ServerRequestMethod>(
  _method: M,
  params: unknown,
): ServerRequests[M]["params"] {
  return wireObject<ServerRequests[M]["params"]>(params);
}
