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
 * @module codex/journal-writer
 */

import { randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, writeSync } from "node:fs";
import { dirname } from "node:path";

import type { OutboundMessage } from "@tugproto/outbound";

import type { ContentBlock } from "../types.ts";

/** What a stopped turn's closing record says. */
export const STOPPED_TEXT = "Stopped by the user.";

type Block = Record<string, unknown>;

/** An assistant record held until it is known whether it ends its turn. */
interface HeldRecord {
  msgId: string;
  block: Block;
}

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
  private held: HeldRecord | null = null;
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
   * parent in the middle of the file would cut off everything above it.
   */
  private open(): number {
    if (this.fd !== null) return this.fd;
    if (existsSync(this.opts.path)) {
      this.parentUuid = lastUuid(readFileSync(this.opts.path, "utf8"));
    } else {
      mkdirSync(dirname(this.opts.path), { recursive: true });
    }
    this.fd = openSync(this.opts.path, "a");
    return this.fd;
  }

  private write(type: "user" | "assistant" | "system", fields: Block): void {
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

  /** What the user submitted, under the id the deck minted for it. */
  userTurn(content: ContentBlock[], permissionMode: string, submissionId?: string): void {
    this.flushHeld(false);
    this.usage = null;
    this.turnOpen = true;
    this.write("user", {
      ...(submissionId !== undefined && submissionId.length > 0 ? { uuid: submissionId } : {}),
      permissionMode,
      message: { role: "user", content },
    });
  }

  /** One frame the engine emitted. A frame that records nothing is ignored. */
  frame(msg: OutboundMessage): void {
    switch (msg.type) {
      case "assistant_text":
        if (msg.is_partial) return;
        this.hold(msg.msg_id, { type: "text", text: msg.text });
        return;
      case "thinking_text":
        if (msg.is_partial) return;
        this.hold(msg.msg_id, { type: "thinking", thinking: msg.text });
        return;
      case "tool_use":
        this.hold(msg.msg_id, { type: "tool_use", id: msg.tool_use_id, name: msg.tool_name, input: msg.input });
        return;
      case "tool_result":
        this.flushHeld(false);
        this.write("user", {
          message: {
            role: "user",
            content: [
              { type: "tool_result", tool_use_id: msg.tool_use_id, content: msg.output, is_error: msg.is_error },
            ],
          },
        });
        return;
      case "compact_boundary":
        this.flushHeld(false);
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

  /** Keep one assistant record back: the next thing decides whether it ended the turn. */
  private hold(msgId: string, block: Block): void {
    this.flushHeld(false);
    this.held = { msgId, block };
  }

  private flushHeld(endsTurn: boolean): void {
    const held = this.held;
    if (held === null) return;
    this.held = null;
    this.writeAssistant(held.msgId, held.block, endsTurn);
  }

  private writeAssistant(msgId: string, block: Block, endsTurn: boolean): void {
    this.write("assistant", {
      message: {
        role: "assistant",
        id: msgId,
        ...(this.model.length > 0 ? { model: this.model } : {}),
        content: [block],
        ...(endsTurn ? { stop_reason: "end_turn" } : {}),
        ...(this.usage !== null ? { usage: this.usage } : {}),
      },
    });
  }

  /**
   * End the turn on a record that says so. A reply's last text is that
   * record; a turn that ended any other way gets one saying how, so that no
   * turn is left open in the file.
   */
  private closeTurn(msgId: string, saying: string | null): void {
    if (!this.turnOpen) {
      // A turn Codex ran by itself, such as its own compaction, answers no
      // submission, so it has nothing to close.
      this.flushHeld(false);
    } else if (saying === null && this.held !== null && this.held.block.type === "text") {
      this.flushHeld(true);
    } else {
      this.flushHeld(false);
      this.writeAssistant(msgId, { type: "text", text: saying ?? "" }, true);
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
