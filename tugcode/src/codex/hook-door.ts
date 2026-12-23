/**
 * hook-door — where Codex's `PreToolUse` hook asks the engine about a call.
 *
 * The hook is `tugtool hook pre-tool-use`, a process of its own that Codex
 * starts for each call. What decides a call in Auto is here, in the engine
 * that has the session. So the engine listens on a socket only this user can
 * reach, names it in Codex's environment, and the hook tells it of every
 * command and patch and waits to hear whether to refuse it.
 *
 * One line of JSON each way. The hook sends what Codex sent it and whether
 * `tugtool` approves the command itself; it is sent `{"deny": <reason>}`, or
 * nothing. A hook that finds nobody here refuses nothing, and the approval
 * request that follows is then the user's.
 *
 * @module codex/hook-door
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { JudgedCall } from "./judge.ts";
import { isJsonObject } from "./protocol.ts";

/**
 * The variable that tells the hook where the door is. Codex hands its own
 * environment to the hook, and is told to keep this from the commands it runs.
 */
export const HOOK_DOOR_ENV = "TUG_CODEX_HOOK_DOOR";

/** A call the hook was run for. */
export interface HookCall {
  /** The call's id, which is the item's in the approval request that follows. */
  id: string;
  threadId: string;
  call: JudgedCall;
  /** `tugtool` runs this command unasked, as it does on Claude Code. */
  approved: boolean;
}

/** Why a call is refused, or `null`. The signal is aborted when the hook has gone away. */
export type HookAnswer = (call: HookCall, gone: AbortSignal) => Promise<string | null>;

/** The call in a line the hook sent, or `null` when there is none to read. */
function readCall(line: string): HookCall | null {
  let said: unknown;
  try {
    said = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isJsonObject(said) || !isJsonObject(said.payload)) return null;
  const { session_id, tool_use_id, tool_name, tool_input, cwd } = said.payload;
  const command = isJsonObject(tool_input) ? tool_input.command : undefined;
  if (
    typeof session_id !== "string" ||
    typeof tool_use_id !== "string" ||
    typeof tool_name !== "string" ||
    typeof cwd !== "string" ||
    typeof command !== "string"
  ) {
    return null;
  }
  return {
    id: tool_use_id,
    threadId: session_id,
    call: { tool: tool_name, cwd, command },
    approved: said.approved === true,
  };
}

interface Caller {
  gone: AbortController;
  decoder: TextDecoder;
  heard: string;
  asked: boolean;
}

/** Every door open in this process, so that one that exits without a shutdown leaves none behind. */
const standing = new Set<HookDoor>();

export class HookDoor {
  private readonly dir: string;
  /** Where the hook is told to knock. Short, because a socket's path may be no longer than 103 bytes. */
  readonly path: string;
  private listener: { stop(closeActive?: boolean): void } | null = null;

  constructor(private readonly answer: HookAnswer) {
    // Made for this user alone.
    this.dir = mkdtempSync(join(tmpdir(), "tug-hook-"));
    this.path = join(this.dir, "door");
    if (standing.size === 0) process.on("exit", closeStanding);
    standing.add(this);
    this.open();
  }

  /**
   * Listen, unless already listening. macOS clears old files out of the
   * temporary directory, and a session can sit idle for days, so this is
   * asked again as each turn opens.
   */
  open(): void {
    if (this.listener !== null && existsSync(this.path)) return;
    this.listener?.stop();
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const listener = Bun.listen<Caller>({
      unix: this.path,
      socket: {
        open: (socket) => {
          socket.data = { gone: new AbortController(), decoder: new TextDecoder(), heard: "", asked: false };
        },
        data: (socket, bytes) => {
          const caller = socket.data;
          if (caller.asked) return;
          caller.heard += caller.decoder.decode(bytes, { stream: true });
          const end = caller.heard.indexOf("\n");
          if (end < 0) return;
          caller.asked = true;
          const call = readCall(caller.heard.slice(0, end));
          caller.heard = "";
          const answered = call === null ? Promise.resolve(null) : this.answer(call, caller.gone.signal);
          void answered
            .catch((err) => {
              console.error(`[codex] a call could not be decided: ${err instanceof Error ? err.message : String(err)}`);
              return null;
            })
            .then((deny) => {
              if (caller.gone.signal.aborted) return;
              socket.end(`${JSON.stringify(deny === null ? {} : { deny })}\n`);
            });
        },
        close: (socket) => socket.data.gone.abort(),
        error: (socket) => socket.data.gone.abort(),
      },
    });
    // Never what keeps the process alive.
    listener.unref();
    this.listener = listener;
  }

  close(): void {
    this.listener?.stop(true);
    this.listener = null;
    rmSync(this.dir, { recursive: true, force: true });
    if (standing.delete(this) && standing.size === 0) process.off("exit", closeStanding);
  }
}

/** Close every door this process has open. */
export function closeStanding(): void {
  for (const door of [...standing]) door.close();
}
