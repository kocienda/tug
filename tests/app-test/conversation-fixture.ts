/**
 * conversation-fixture.ts — a session's history as its engine writes it, a
 * record at a time, for tests of what the full-size Cycles & Arcs card says an
 * arc or a sketch came from.
 */

import { writeFileSync } from "node:fs";
import { join } from "node:path";

/** A picture one pixel across. */
export const ONE_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

export const text = (words: string): object => ({ type: "text", text: words });
export const call = (tool: string): object => ({ type: "tool_use", id: tool, name: "Bash", input: { command: "true" } });
export const result = (tool: string, content: unknown): object => ({ type: "tool_result", tool_use_id: tool, content });
export const picture = (): object => ({ type: "image", source: { type: "base64", media_type: "image/png", data: ONE_PIXEL_PNG } });

/** The prompt Tug opens an arc's one implement step with. */
export const stagePrompt = (arc: string, session: string, worktree: string): object =>
  text(
    `/tugplug:arc-implement ${arc} implement Step 1 and end the turn; it is the arc's last step\n\nwhere: worktree ${worktree} · session ${session} bound · stage implement · Step 1 in hand, through 1`,
  );

export interface History {
  /** What the user, or Tug in their place, sent: it opens a turn. */
  sent(at: number, ...content: object[]): object;
  /** What came back from a tool. */
  returned(at: number, ...content: object[]): object;
  /** What the model said and called. */
  answered(at: number, ...content: object[]): object;
}

/** The records of `session`, each chained to the one made before it. */
export function historyOf(session: string, repo: string): History {
  const base = { isSidechain: false, userType: "external", cwd: repo, sessionId: session, version: "2.1.105", gitBranch: "main" };
  const id = (n: number): string => `${session.slice(-8)}-0000-4000-8000-${String(n).padStart(12, "0")}`;
  let n = 0;
  const row = (at: number, type: "user" | "assistant", message: object, more: object = {}): object => {
    n += 1;
    return { ...base, ...more, parentUuid: n === 1 ? null : id(n - 1), type, uuid: id(n), timestamp: new Date(at).toISOString(), message };
  };
  return {
    sent: (at, ...content) => row(at, "user", { role: "user", content }, { permissionMode: "default" }),
    returned: (at, ...content) => row(at, "user", { role: "user", content }),
    answered: (at, ...content) =>
      row(at, "assistant", {
        id: `msg-${session.slice(-4)}-${n + 1}`,
        type: "message",
        role: "assistant",
        model: "claude-opus-4-8",
        content,
        stop_reason: "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 10, output_tokens: 10 },
      }),
  };
}

export const historyLines = (rows: readonly object[]): string => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";

/** Write `rows` as the history of `session` in the engine's directory `dir`, and answer its path. */
export function writeHistory(dir: string, session: string, rows: readonly object[]): string {
  const path = join(dir, `${session}.jsonl`);
  writeFileSync(path, historyLines(rows));
  return path;
}
