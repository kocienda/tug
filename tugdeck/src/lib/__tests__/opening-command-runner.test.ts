/**
 * opening-command-runner — a new card's opening text is parked in its
 * composer the moment the session can take it, and is never sent.
 */

import { beforeEach, describe, expect, test } from "bun:test";

import { runOpeningCommand } from "@/lib/opening-command-runner";
import type { CodeSessionStore } from "@/lib/code-session-store";

/** A store with just the surface the runner reads. */
function fakeStore<S>(initial: S): {
  store: { subscribe: (l: () => void) => () => void; getSnapshot: () => S };
  set: (next: Partial<S>) => void;
  listeners: () => number;
} {
  let snap = initial;
  const ls = new Set<() => void>();
  return {
    store: {
      subscribe: (l) => {
        ls.add(l);
        return () => ls.delete(l);
      },
      getSnapshot: () => snap,
    },
    set: (next) => {
      snap = { ...snap, ...next };
      for (const l of [...ls]) l();
    },
    listeners: () => ls.size,
  };
}

describe("runOpeningCommand", () => {
  let wire: string[];
  let seeded: Array<{ name: string; args: string }>;
  let prompted: string[];
  let session: ReturnType<typeof fakeStore<{ replayEverCompleted: boolean; canSubmit: boolean }>>;
  let code: CodeSessionStore;

  beforeEach(() => {
    wire = [];
    seeded = [];
    prompted = [];
    session = fakeStore<{ replayEverCompleted: boolean; canSubmit: boolean }>({
      replayEverCompleted: false,
      canSubmit: false,
    });
    code = {
      ...session.store,
      send: () => wire.push("send"),
      setModel: (model: string) => wire.push(`model:${model}`),
      insertCommandDraft: (name: string, args: string) => seeded.push({ name, args }),
      insertPromptDraft: (text: string) => prompted.push(text),
    } as unknown as CodeSessionStore;
  });

  test("a command waits for the replay and the submit gate, then is parked once as written", () => {
    const dispose = runOpeningCommand("c1", { name: "arc", args: "x @b.md" }, code);
    expect(seeded).toEqual([]);
    session.set({ replayEverCompleted: true });
    expect(seeded).toEqual([]);
    session.set({ canSubmit: true });
    expect(seeded).toEqual([{ name: "arc", args: "x @b.md" }]);
    session.set({ canSubmit: true });
    expect(seeded.length).toBe(1);
    expect(prompted).toEqual([]);
    expect(wire).toEqual([]);
    expect(session.listeners()).toBe(0);
    dispose();
  });

  test("a prompt is parked as plain text, with no command atom", () => {
    const text = "Read `notes/a.txt` and @fix it.\n\n- one\n- two";
    const dispose = runOpeningCommand("c1", { name: "", args: text, prompt: true }, code);
    session.set({ replayEverCompleted: true, canSubmit: true });
    expect(prompted).toEqual([text]);
    expect(seeded).toEqual([]);
    expect(wire).toEqual([]);
    dispose();
  });

  test("parks at once when the card is already ready", () => {
    session.set({ replayEverCompleted: true, canSubmit: true });
    runOpeningCommand("c1", { name: "arc", args: "" }, code);
    expect(seeded).toEqual([{ name: "arc", args: "" }]);
    expect(wire).toEqual([]);
    expect(session.listeners()).toBe(0);
  });

  test("a disposed run parks nothing and sends nothing", () => {
    const dispose = runOpeningCommand("c1", { name: "arc", args: "" }, code);
    dispose();
    session.set({ replayEverCompleted: true, canSubmit: true });
    expect(seeded).toEqual([]);
    expect(wire).toEqual([]);
  });
});
