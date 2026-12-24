/**
 * journal-writer — a Codex session's history, written to the transcript
 * contract.
 *
 * Codex keeps its own record of a thread, in a format only Codex reads. Tug's
 * six readers of a session's history (the turn count, the picker's scan, the
 * index, the numbered transcript, the anchor and replay) take one record
 * shape, set down in `tuglaws/transcript-contract.md`. So the Codex engine
 * writes that shape itself, one line per thing the turn produced, and every
 * reader serves a Codex session without knowing it is one.
 *
 * The writer is fed the frames the engine emits. That is deliberate: what the
 * card was shown live is exactly what a reload reads back.
 *
 * Each record is written the moment its frame arrives, so a crash loses
 * nothing the turn had produced. A turn is closed by a record of its own,
 * written when the turn ends; a journal whose last turn has none, because the
 * process died inside it, is closed as interrupted when it is next opened.
 *
 * @module codex/journal-writer
 */

import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import type { ContentBlock } from "../types.ts";

/** What a stopped turn's closing record says. */
export const STOPPED_TEXT = "Stopped by the user.";

/**
 * The record that closes a turn nothing else closed. It is the marker Claude
 * Code writes for an interrupt, so every reader of a history already takes
 * it: it is no submission, and the turn above it reads as interrupted.
 */
export const INTERRUPTED_TEXT = "[Request interrupted by user]";

/** The `stop_reason` values that end a turn, as the transcript contract lists them. */
const TERMINAL_STOP_REASONS = new Set(["end_turn", "stop_sequence", "max_tokens", "refusal"]);

type Block = Record<string, unknown>;

export interface CodexJournalOptions {
  /** The file the records are appended to. */
  path: string;
  /** The thread's id: the file's stem and every record's `sessionId`. */
  sessionId: string;
  /** The project directory every record carries as `cwd`. */
  cwd: string;
  /** The clock, for a test that needs fixed timestamps. */
  now?: () => Date;
  /** Record ids, for a test that needs fixed ones. */
  newId?: () => string;
}

export class CodexJournal {
  private fd: number | null = null;
  /** The last record written, which the next is chained to. */
  private parentUuid: string | null = null;
  /**
   * The input each tool use of the turn in flight is on file with, so one
   * told again unchanged is one record and one told again changed is on file
   * as it now stands.
   */
  private readonly toolUsesWritten = new Map<string, string>();
  /** The structured half of a result that is still to come, by its tool use. */
  private readonly structured = new Map<string, unknown>();
  private usage: Record<string, unknown> | null = null;
  /** A submission is on file and its turn has not been closed. */
  private turnOpen = false;
  private readonly now: () => Date;
  private readonly newId: () => string;

  /** The model the turn's replies are recorded under. */
  model = "";

  constructor(private readonly opts: CodexJournalOptions) {
    this.now = opts.now ?? (() => new Date());
    this.newId = opts.newId ?? randomUUID;
  }

  /**
   * Open the file on first use. A resumed thread's journal is already there,
   * and its last record is the one the next is chained to: a record with no
   * parent in the middle of the file would cut off everything above it. A
   * last turn left with no close is closed here, as interrupted.
   */
  private open(): number {
    if (this.fd !== null) return this.fd;
    let onFile: string | null = null;
    if (existsSync(this.opts.path)) {
      onFile = readFileSync(this.opts.path, "utf8");
      this.parentUuid = lastUuid(onFile);
    } else {
      mkdirSync(dirname(this.opts.path), { recursive: true });
    }
    this.fd = openSync(this.opts.path, "a");
    if (onFile !== null) {
      // A line torn by a crash is ended, so the next record starts its own.
      if (onFile.length > 0 && !onFile.endsWith("\n")) writeSync(this.fd, "\n");
      if (turnLeftOpen(onFile)) {
        this.write("user", { message: { role: "user", content: [{ type: "text", text: INTERRUPTED_TEXT }] } });
        fsyncSync(this.fd);
      }
    }
    return this.fd;
  }

  /**
   * Open a journal already on file and close a last turn that was left open.
   * Called when a thread is resumed, so the file is whole before anything
   * reads it. A thread with no journal yet is left without one.
   */
  recover(): void {
    if (existsSync(this.opts.path)) this.open();
  }

  private write(type: "user" | "assistant" | "system" | "attachment", fields: Block): void {
    const uuid = typeof fields.uuid === "string" ? fields.uuid : this.newId();
    const fd = this.open();
    const record = {
      type,
      ...fields,
      uuid,
      parentUuid: this.parentUuid,
      timestamp: this.now().toISOString(),
      cwd: this.opts.cwd,
      sessionId: this.opts.sessionId,
    };
    // Compact JSON, one record a line: replay matches a message id as raw text.
    writeSync(fd, `${JSON.stringify(record)}\n`);
    this.parentUuid = uuid;
  }

  /**
   * What the user submitted, under the id the deck minted for it. `answered`
   * is the user's part of a message that answers questions, which holds the
   * questions too.
   */
  userTurn(content: ContentBlock[], permissionMode: string, submissionId?: string, answered?: string): void {
    this.usage = null;
    this.turnOpen = true;
    this.toolUsesWritten.clear();
    this.write("user", {
      ...(submissionId !== undefined && submissionId.length > 0 ? { uuid: submissionId } : {}),
      permissionMode,
      ...(answered !== undefined ? { answered } : {}),
      message: { role: "user", content },
    });
  }

  /**
   * A slash command the engine carries out itself, which opens no reply. It
   * is recorded the way Claude Code records one, as the command's envelope,
   * so a replay draws the command the user typed and closes its turn without
   * a reply that was never made.
   */
  command(name: string, args: string, submissionId?: string): void {
    this.usage = null;
    this.turnOpen = false;
    this.toolUsesWritten.clear();
    this.write("user", {
      ...(submissionId !== undefined && submissionId.length > 0 ? { uuid: submissionId } : {}),
      message: {
        role: "user",
        content: `<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>`,
      },
    });
  }

  /**
   * A message Codex took into the turn already running. It is recorded the
   * way Claude Code records one, as a queued command under the submission's
   * id, so a replay draws it inside the turn it joined and opens no turn for
   * it.
   */
  steered(content: ContentBlock[], submissionId: string, answered?: string): void {
    this.write("attachment", {
      ...(answered !== undefined ? { answered } : {}),
      attachment: { type: "queued_command", commandMode: "prompt", prompt: content, source_uuid: submissionId },
    });
  }

  /** One frame the engine emitted. A frame that records nothing is ignored. */
  frame(msg: OutboundMessage): void {
    switch (msg.type) {
      case "assistant_text":
        if (msg.is_partial) return;
        this.writeAssistant(msg.msg_id, [{ type: "text", text: msg.text }], false);
        return;
      case "thinking_text":
        if (msg.is_partial) return;
        this.writeAssistant(msg.msg_id, [{ type: "thinking", thinking: msg.text }], false);
        return;
      case "tool_use": {
        // A tool use told again, as a patch that changed is, is on file again
        // only when what it says changed; replay reads the later record as
        // the same call with its new input.
        const input = JSON.stringify(msg.input);
        if (this.toolUsesWritten.get(msg.tool_use_id) === input) return;
        this.toolUsesWritten.set(msg.tool_use_id, input);
        this.writeAssistant(
          msg.msg_id,
          [{ type: "tool_use", id: msg.tool_use_id, name: msg.tool_name, input: msg.input }],
          false,
        );
        return;
      }
      case "tool_use_structured":
        this.structured.set(msg.tool_use_id, msg.structured_result);
        return;
      case "tool_result": {
        const toolUseResult = this.structured.get(msg.tool_use_id);
        this.structured.delete(msg.tool_use_id);
        this.write("user", {
          ...(msg.blocked === true ? { blocked: true } : {}),
          ...(toolUseResult !== undefined ? { toolUseResult } : {}),
          message: {
            role: "user",
            content: [
              { type: "tool_result", tool_use_id: msg.tool_use_id, content: msg.output, is_error: msg.is_error },
            ],
          },
        });
        return;
      }
      case "compact_boundary":
        this.write("system", {
          subtype: "compact_boundary",
          ...(msg.trigger !== undefined ? { compactMetadata: { trigger: msg.trigger } } : {}),
        });
        return;
      case "cost_update":
        this.usage = msg.usage as Record<string, unknown>;
        return;
      case "turn_complete":
        this.closeTurn(msg.msg_id, null);
        return;
      case "turn_cancelled":
        this.closeTurn(msg.msg_id, STOPPED_TEXT);
        return;
      default:
        return;
    }
  }

  private writeAssistant(msgId: string, content: Block[], endsTurn: boolean): void {
    this.write("assistant", {
      message: {
        role: "assistant",
        id: msgId,
        ...(this.model.length > 0 ? { model: this.model } : {}),
        content,
        ...(endsTurn ? { stop_reason: "end_turn" } : {}),
        ...(this.usage !== null ? { usage: this.usage } : {}),
      },
    });
  }

  /**
   * End the turn on a record that says so. What the turn produced is already
   * on file, so the record that closes it holds no content of its own: only
   * the turn's id, how it ended and what it cost. A stopped turn's says it
   * was stopped.
   */
  private closeTurn(msgId: string, saying: string | null): void {
    // A turn that answers no submission has nothing to close: one Codex ran
    // by itself, such as its own compaction, or a command's.
    if (this.turnOpen) {
      this.writeAssistant(msgId, saying === null ? [] : [{ type: "text", text: saying }], true);
    }
    this.usage = null;
    this.turnOpen = false;
    if (this.fd !== null) fsyncSync(this.fd);
  }

  close(): void {
    if (this.fd === null) return;
    closeSync(this.fd);
    this.fd = null;
  }
}

/**
 * Begin a forked thread's journal with its parent's history, as Claude Code
 * begins a fork's file. Every record becomes the fork's own, since the scan
 * leaves out a file whose records name another session or project, and keeps
 * its `uuid`, which is how a replay tells what was carried from what was said
 * since. A line torn by a crash is no record and is left behind.
 *
 * The file is put in place whole, so no reader ever finds half a history.
 */
export function carryJournal(from: string, to: CodexJournalOptions): void {
  const carried: string[] = [];
  for (const line of readFileSync(from, "utf8").split("\n")) {
    if (line.length === 0) continue;
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof record !== "object" || record === null) continue;
    carried.push(`${JSON.stringify({ ...record, cwd: to.cwd, sessionId: to.sessionId })}\n`);
  }
  mkdirSync(dirname(to.path), { recursive: true });
  const partial = `${to.path}.partial`;
  writeFileSync(partial, carried.join(""));
  renameSync(partial, to.path);
}

/**
 * Whether a journal's last turn has no close: a submission the user typed
 * with no record after it that ends its turn.
 */
function turnLeftOpen(jsonl: string): boolean {
  let open = false;
  for (const line of jsonl.split("\n")) {
    if (line.length === 0) continue;
    let record: { type?: unknown; permissionMode?: unknown; message?: { stop_reason?: unknown; content?: unknown } };
    try {
      record = JSON.parse(line);
    } catch {
      // A torn line is no record.
      continue;
    }
    if (record.type === "user") {
      // What the user typed carries the mode; the interrupt marker does not.
      if (record.permissionMode !== undefined) open = true;
      else if (isInterruptMarker(record.message?.content)) open = false;
    } else if (record.type === "assistant") {
      const stop = record.message?.stop_reason;
      if (typeof stop === "string" && TERMINAL_STOP_REASONS.has(stop)) open = false;
    }
  }
  return open;
}

function isInterruptMarker(content: unknown): boolean {
  if (!Array.isArray(content) || content.length !== 1) return false;
  const block = content[0] as { type?: unknown; text?: unknown } | null;
  return block?.type === "text" && block.text === INTERRUPTED_TEXT;
}

/** The `uuid` of a journal's last record, or `null` for one that holds none. */
function lastUuid(jsonl: string): string | null {
  const lines = jsonl.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (line.length === 0) continue;
    try {
      const uuid = (JSON.parse(line) as { uuid?: unknown }).uuid;
      if (typeof uuid === "string") return uuid;
    } catch {
      // A torn last line is not a record to chain to.
    }
  }
  return null;
}
