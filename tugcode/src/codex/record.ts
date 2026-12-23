/**
 * record — what a session has said and done, as the judge is told it.
 *
 * Kept as the session runs, from the messages the user sends and the calls
 * the hook reports, and read back from the journal for a session resumed. No
 * output of any call is kept: see `judge.ts` for why it is never given.
 *
 * @module codex/record
 */

import type { EarlierCall, JudgedCall } from "./judge.ts";
import { type JsonObject, isJsonObject } from "./protocol.ts";

/** What the deck puts at the head of a message for each thing the user attached: a command's output, or an exchange. */
const ATTACHED = /^<tug-context [^\n]*>\n/;
const ATTACHED_END = "\n</tug-context>";

/** How every block of facts that Tug adds to a message begins. */
const ADDED = "<!-- tug:";

/** How Claude Code opens what it writes as the user's: a background task's report, or a command's output. */
const NOT_TYPED = /^\s*<(?:task-notification|local-command-[a-z]+)>/;

/** A landing as a handover tells it, one to a line. A commit's subject is anybody's words. */
const LANDING_LINE = /^\[landing\] .*$/gm;

/**
 * The user's own words in one message. What Tug adds for the model is left
 * out, and so is what the user attached: the text of either can come from
 * anywhere, and only the user's words lift a rule.
 */
export function ownWords(content: unknown): string {
  const blocks = typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : [];
  const words: string[] = [];
  for (const block of blocks) {
    if (!isJsonObject(block) || block.type !== "text" || typeof block.text !== "string") continue;
    let text = block.text;
    for (let open = ATTACHED.exec(text); open !== null; open = ATTACHED.exec(text)) {
      const end = text.indexOf(ATTACHED_END, open[0].length - 1);
      text = end < 0 ? "" : text.slice(end + ATTACHED_END.length).trimStart();
    }
    if (text.trimStart().startsWith(ADDED) || NOT_TYPED.test(text)) continue;
    const typed = text.replace(LANDING_LINE, "");
    if (typed.trim().length > 0) words.push(typed === text ? text : typed.trim());
  }
  return words.join("\n");
}

/** How a finished item's status reads as an outcome. */
const OUTCOMES: Readonly<Record<string, EarlierCall["outcome"]>> = {
  completed: "ran",
  failed: "failed",
  declined: "blocked",
};

export class SessionRecord {
  readonly userMessages: string[] = [];
  private readonly calls = new Map<string, EarlierCall>();

  /** The user sent a message, or answered a question. */
  said(content: unknown): void {
    const words = ownWords(content);
    if (words.length > 0) this.userMessages.push(words);
  }

  /** A call is about to be made. `false` when its id is already known. */
  made(id: string, call: JudgedCall): boolean {
    if (this.calls.has(id)) return false;
    this.calls.set(id, { ...call });
    return true;
  }

  /** What came of a call. The first word on it stands. */
  ended(id: string, outcome: EarlierCall["outcome"]): void {
    const call = this.calls.get(id);
    if (call !== undefined) call.outcome ??= outcome;
  }

  /** What came of the call an item was, once Codex has finished it. */
  finished(item: unknown): void {
    if (!isJsonObject(item) || typeof item.id !== "string" || typeof item.status !== "string") return;
    this.ended(item.id, OUTCOMES[item.status]);
  }

  /** The calls so far, oldest first, as they stand now. */
  earlier(): EarlierCall[] {
    return [...this.calls.values()].map((call) => ({ ...call }));
  }

  /**
   * Read a session's journal in. `making` is told of each command as it is
   * reached, before it is one of the calls.
   */
  read(jsonl: string, making: (call: JudgedCall) => void = () => {}): void {
    for (const line of jsonl.split("\n")) {
      let record: unknown;
      try {
        record = JSON.parse(line);
      } catch {
        // A line torn by a crash is no record.
        continue;
      }
      if (!isJsonObject(record)) continue;
      const content = isJsonObject(record.message) ? record.message.content : undefined;
      // What the user typed carries the mode; an interrupt's marker does not.
      // An answer to several questions is on file with them, and apart from them.
      if (record.type === "user" && record.permissionMode !== undefined) this.said(record.answered ?? content);
      if (record.type === "attachment" && isJsonObject(record.attachment)) {
        this.said(record.answered ?? record.attachment.prompt);
      }
      const cwd = typeof record.cwd === "string" ? record.cwd : "/";
      for (const block of Array.isArray(content) ? content : []) {
        if (!isJsonObject(block)) continue;
        if (block.type === "tool_result" && typeof block.tool_use_id === "string") {
          const failed = record.blocked === true ? "blocked" : "failed";
          this.ended(block.tool_use_id, block.is_error === true ? failed : "ran");
        }
        if (block.type !== "tool_use" || typeof block.id !== "string" || this.calls.has(block.id)) continue;
        const call = journalCall(block, cwd);
        if (call === null) continue;
        if (call.tool === "Bash") making(call);
        this.made(block.id, call);
      }
    }
  }
}

/** The call a journal's tool use was, or `null` for one that neither runs nor writes. */
function journalCall(use: JsonObject, cwd: string): JudgedCall | null {
  const input = isJsonObject(use.input) ? use.input : {};
  if (use.name === "Bash") {
    return typeof input.command === "string" ? { tool: "Bash", cwd, command: input.command } : null;
  }
  if (use.name !== "Write" && use.name !== "Edit") return null;
  // The journal keeps what a patch came to and not the patch.
  const [verb, text] =
    use.name === "Write" ? ["Add", input.content] : ["Update", input.diff ?? input.new_string];
  const body = (typeof text === "string" ? text : "")
    .split("\n")
    .map((l) => (typeof input.diff === "string" ? l : `+${l}`))
    .join("\n");
  return { tool: "apply_patch", cwd, command: `*** Begin Patch\n*** ${verb} File: ${input.file_path}\n${body}\n*** End Patch` };
}
