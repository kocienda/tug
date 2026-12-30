/**
 * Two real turns, as data, with the beats they arrived in.
 */

import type { Message, ToolUseMessage } from "@/lib/code-session-store";

export const tool = (
  id: string,
  toolName: string,
  input: unknown,
  more: Partial<ToolUseMessage> = {},
): ToolUseMessage => ({
  kind: "tool_use",
  messageKey: `m-${id}`,
  createdAt: 0,
  toolUseId: id,
  toolName,
  input,
  status: "pending",
  result: null,
  structuredResult: null,
  toolWallMs: null,
  ...more,
});
export const bash = (id: string, command: string): ToolUseMessage => tool(id, "Bash", { command });
export const read = (id: string, path = "a.ts"): ToolUseMessage => tool(id, "Read", { file_path: path });
export const say = (text: string): Message => ({ kind: "assistant_text", messageKey: `say-${text}`, createdAt: 0, text });
export const think = (text: string): Message => ({
  kind: "assistant_thinking",
  messageKey: `think-${text}`,
  createdAt: 0,
  text,
});

/** One turn event: a message arrives, bare as it is minted, then with its input. */
type Beat = (messages: Message[]) => Message[];

/** `script` as beats: a call is minted empty, filled, and done before the next. */
export function beatsOf(script: readonly Message[]): Beat[] {
  return script.flatMap((message): Beat[] => {
    if (message.kind !== "tool_use") return [(before) => [...before, message]];
    const last = (next: Message): Beat => (before) => [...before.slice(0, -1), next];
    return [
      (before) => [...before, { ...message, input: {} }],
      last(message),
      last({ ...message, status: "done", result: "" }),
    ];
  });
}

/** A step of an arc: 21 calls and three sentences, then an answer. */
export const GREEN: readonly Message[] = [
  read("r1", "/p/doctrine.md"),
  bash("r2", "tugtool arc config --json; tugtool arc documents a; tugtool plan status a"),
  bash("r3", "cat /p/.tug/arcs/a/*.md tuglaws/arc-supplement.md"),
  bash("r4", "grep -n '^export' src/cycle-map-layout.ts"),
  read("r5"),
  read("r6"),
  read("r7"),
  bash("r8", "cd src && rg -n layoutInput . | head -40; ls __tests__"),
  bash("r9", "sed -n 1,80p src/cycle-read.ts"),
  bash("r10", "grep -rn ports src; sed -n 1,40p src/__tests__/cycle-map-layout.test.ts"),
  say("I'm opening step 1. First the baseline."),
  bash("c1", "tugtool arc step a start 1 --through 4; tugtool session show abc --last 1; cd web && bunx tsc --noEmit"),
  bash("c2", "cd web && bun test src/cycle-surface 2>&1 | tail -3"),
  tool("w1", "Write", { file_path: "/p/.tug/arcs/a/baseline.md", content: "x" }),
  bash("r11", "tugtool cycle show 7a1b2c3d --json | jq .entries"),
  bash("e1", "tugtool file edit <<'EDIT'\nfile a.ts\n  delete 1 .. 2\nEDIT"),
  say("The planes function is in; now its tests."),
  bash("e2", "tugtool file edit <<'EDIT'\nfile a.test.ts\n  delete 1 .. 2\nEDIT"),
  tool("e3", "Edit", { file_path: "/p/.tug/worktrees/a/src/a.test.ts" }),
  bash("c3", "cd web && bunx tsc --noEmit"),
  bash("c4", "cd web && bun test src/cycle-surface 2>&1 | tail -3"),
  bash("w2", "tugtool arc commit a --message 'x' --json <<'EOF'\n{\"summary\":\"y\"}\nEOF"),
  say("The round is committed; closing the step."),
  bash("w3", "tugtool arc step a done 1 --commit 7b293af5b && git status --short"),
  say("Step 1 closed."),
];

/** A stretch of an audit: one red test, one stale test app, 10 calls. */
export const TROUBLED: readonly Message[] = [
  bash("v1", "tugtool arc verify a"),
  say("One red. I'll rerun it alone."),
  bash("v2", "just app-test at1050.test.ts"),
  read("a1"),
  bash("a2", "tugtool apptest history at1050; git log --oneline -3"),
  bash("a3", "git merge-base HEAD main; ls -l build"),
  bash("b1", "just app-test-build"),
  bash("v3", "just app-test at1.test.ts at2.test.ts"),
  bash("a4", "git diff --name-only main...HEAD"),
  bash("v4", "just app-test at1.test.ts at2.test.ts"),
  say("All green on the real build."),
  bash("v5", "tugtool arc verify a"),
];
