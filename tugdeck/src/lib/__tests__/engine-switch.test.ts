/**
 * An engine switch from the deck's side: which segment it resumes, and the
 * `switch_from` it names on the spawn.
 */

import { describe, expect, test } from "bun:test";

import { encodeSpawnSession, type SessionRow } from "@/protocol";
import { newestSegmentOnEngine } from "@/lib/session-lifecycle";
import { HANDOVER_MARKER, isHandoverBlock } from "@/lib/handover-block";

function row(session_id: string, line_id: string, created_at: number, engine?: string): SessionRow {
  return { session_id, line_id, created_at, ...(engine !== undefined ? { engine } : {}) } as SessionRow;
}

describe("the segment a switch resumes", () => {
  const rows = [
    row("a1", "line-1", 100),
    row("b1", "line-1", 200, "codex"),
    row("b2", "line-1", 300, "codex"),
    row("x1", "line-2", 400, "codex"),
  ];

  test("is the line's newest segment on the target engine", () => {
    expect(newestSegmentOnEngine(rows, "line-1", "codex")).toBe("b2");
  });

  test("reads a row with no engine as Claude", () => {
    expect(newestSegmentOnEngine(rows, "line-1", "claude")).toBe("a1");
  });

  test("is none when the line never used the engine", () => {
    expect(newestSegmentOnEngine(rows, "line-2", "claude")).toBeNull();
  });
});

describe("the switch's spawn frame", () => {
  test("names the session it leaves", () => {
    const frame = encodeSpawnSession(
      "card-1",
      "b2",
      "/work",
      "resume",
      undefined,
      "calm-heron",
      "line-1",
      undefined,
      undefined,
      "codex",
      "a1",
    );
    const payload = JSON.parse(new TextDecoder().decode(frame.payload));
    expect(payload.switch_from).toBe("a1");
    expect(payload.engine).toBe("codex");
    expect(payload.line_id).toBe("line-1");
  });

  test("an ordinary spawn names none", () => {
    const frame = encodeSpawnSession("card-1", "s1", "/work", "new");
    const payload = JSON.parse(new TextDecoder().decode(frame.payload));
    expect("switch_from" in payload).toBe(false);
  });
});

describe("the handover block", () => {
  test("is known by its marker and a newline", () => {
    expect(isHandoverBlock(`${HANDOVER_MARKER}\nEarlier in this session, on another engine:`)).toBe(true);
    expect(isHandoverBlock(`what does ${HANDOVER_MARKER} mean?`)).toBe(false);
  });
});
