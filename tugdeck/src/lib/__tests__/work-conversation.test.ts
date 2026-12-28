/**
 * work-conversation: which answers are taken, how a turn's items become rows,
 * and the store that holds an answer only while something reads it.
 */

import { describe, expect, it } from "bun:test";

import {
  conversationPictures,
  conversationPictureUrl,
  conversationRows,
  conversationUrl,
  entrySubject,
  mergeConversation,
  readWorkConversation,
  stageWords,
  toolCallsWords,
  unreadableWords,
  type ConversationItem,
  type ConversationRow,
  type ConversationTurn,
} from "@/lib/work-conversation";
import { HeldReads } from "@/lib/work-conversation-store";

const said = (text: string): ConversationItem => ({ kind: "said", text });
const prose = (text: string): ConversationItem => ({ kind: "prose", text });
const tools = (count: number): ConversationItem => ({ kind: "tools", count });
const picture = (ref: string, pasted = false): ConversationItem => ({ kind: "picture", picture: ref, media_type: "image/png", pasted });
const turn = (number: number, ...items: ConversationItem[]): ConversationTurn => ({ session_id: "s1", number, items });

describe("where it is asked for", () => {
  it("names the record, and a picture names it too", () => {
    expect(conversationUrl({ cycle: "0011aabb", entry: 3 })).toBe("/api/conversation?cycle=0011aabb&entry=3");
    expect(conversationUrl({ sketch: "cc" })).toBe("/api/conversation?sketch=cc");
    expect(entrySubject("0011aabb", { n: 3 })).toEqual({ cycle: "0011aabb", entry: 3 });
    expect(entrySubject("0011aabb", { n: 3, stub: {} })).toBeUndefined();
    expect(entrySubject("0011aabb", { n: 3, kind: "spike" })).toBeUndefined();
    expect(conversationPictureUrl({ sketch: "cc" }, "s1", "u:0.1")).toBe(
      "/api/conversation/picture?sketch=cc&session=s1&picture=u%3A0.1",
    );
  });
});

describe("readWorkConversation", () => {
  const whole = {
    came_about: [
      {
        session: { session_id: "s1", callsign: "calm-kiln", project_dir: "/work" },
        turns: [
          turn(2, said("Show me."), prose("Yes."), tools(4), picture("u:0")),
          { ...turn(3, { kind: "stage", stage: "implement", arc: "a", step: 1 }, { kind: "landing", text: "committed" }), opened_at: "x", record: "r" },
        ],
      },
      { turns: [], unreadable: "missing", kept: [{ turn: 1, words: "Kept." }] },
    ],
    work: [{ turns: [], unreadable: "private" }, { turns: [], working: true }],
  };

  it("takes a whole answer as it came", () => {
    const read = readWorkConversation(JSON.parse(JSON.stringify(whole)));
    expect(JSON.parse(JSON.stringify(read))).toEqual(JSON.parse(JSON.stringify(whole)));
  });

  it("takes none of an answer with a piece it does not know", () => {
    const with_ = (item: unknown): unknown => ({ came_about: [{ turns: [{ session_id: "s", number: 1, items: [item] }] }], work: [] });
    expect(readWorkConversation(with_({ kind: "prose", text: "Yes." }))).not.toBeNull();
    expect(readWorkConversation(with_({ kind: "thought", text: "Hm." }))).toBeNull();
    expect(readWorkConversation(with_({ kind: "tools" }))).toBeNull();
    expect(readWorkConversation({ came_about: [], work: [{ turns: [], unreadable: "shy" }] })).toBeNull();
    expect(readWorkConversation({ came_about: [] })).toBeNull();
    expect(readWorkConversation(null)).toBeNull();
  });
});

describe("mergeConversation", () => {
  const part = (...turns: ConversationTurn[]) => ({ session: { session_id: "s1", project_dir: "/w" }, turns });
  const again = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const was = { came_about: [part(turn(1, said("Go.")))], work: [part(turn(2, prose("One."))), part(turn(5, prose("Side.")))] };

  it("is what there was when nothing is new", () => {
    expect(mergeConversation(was, again(was))).toBe(was);
  });

  it("adds a turn and leaves everything else the object it was", () => {
    const now = again(was);
    now.work[0].turns.push(turn(3, prose("Two.")));
    const merged = mergeConversation(was, now);
    expect(merged).toEqual(now);
    expect(merged.came_about).toBe(was.came_about);
    expect(merged.work[0].turns[0]).toBe(was.work[0].turns[0]);
    expect(merged.work[1]).toBe(was.work[1]);
  });

  it("takes a turn that went on, and a part that says something else of itself", () => {
    const now = again(was);
    now.work[0].turns[0].items = [prose("One."), prose("More.")];
    const working = { ...now, work: [now.work[0], { ...now.work[1], working: true }] };
    const merged = mergeConversation(was, working);
    expect(merged).toEqual(working);
    expect(merged.work[1].turns).toBe(was.work[1].turns);
    // Made private since: nothing of what was read stays.
    const hidden = { came_about: [], work: [{ turns: [], unreadable: "private" as const }] };
    expect(mergeConversation(was, hidden)).toEqual(hidden);
  });
});

describe("conversationRows", () => {
  const drawn = (rows: ConversationRow[]) =>
    rows.map((row) => (row.kind === "entry" ? [row.who, row.opens, row.items.map((item) => item.kind)] : [row.kind]));

  it("gathers what each speaker did, in order, and a pasted picture is the user's", () => {
    const rows = conversationRows([
      turn(1, said("Look."), picture("p", true), prose("I see."), tools(3), picture("t"), prose("Done."), said("And?"), prose("Yes.")),
    ]);
    expect(drawn(rows)).toEqual([
      ["you", true, ["said", "picture"]],
      ["model", false, ["prose", "tools", "picture", "prose"]],
      ["you", false, ["said"]],
      ["model", false, ["prose"]],
    ]);
  });

  it("gives a turn's time to the stage that opened it, and past a landing to what follows", () => {
    expect(drawn(conversationRows([turn(1, { kind: "stage", stage: "audit", arc: "a" }, prose("Reading."))]))).toEqual([
      ["stage"],
      ["model", false, ["prose"]],
    ]);
    expect(drawn(conversationRows([turn(2, { kind: "landing", text: "joined" }, said("Next."))]))).toEqual([
      ["landing"],
      ["you", true, ["said"]],
    ]);
  });

  it("never joins two turns", () => {
    expect(drawn(conversationRows([turn(1, prose("One.")), turn(2, prose("Two."))]))).toEqual([
      ["model", true, ["prose"]],
      ["model", true, ["prose"]],
    ]);
  });
});

describe("what is said of it", () => {
  it("heads a stage, counts calls, and says why a part is not here", () => {
    expect(stageWords({ stage: "implement", step: 4 })).toBe("Implement Step 4");
    expect(stageWords({ stage: "implement" })).toBe("Implement");
    expect(stageWords({ stage: "devise" })).toBe("Devise a plan");
    expect([toolCallsWords(1), toolCallsWords(41)]).toEqual(["1 tool call", "41 tool calls"]);
    expect(unreadableWords({ turns: [turn(1, said("Hi."))] })).toBeNull();
    expect(unreadableWords({ turns: [], unreadable: "private" })).toBe("This was in a private session.");
    expect(unreadableWords({ turns: [turn(1, said("Hi."))], unreadable: "private" })).toBe("Some of this was in a private session.");
  });

  it("lists every picture of both halves in order, each under a key of its own", () => {
    const pictures = conversationPictures({
      came_about: [{ turns: [turn(1, picture("p", true))] }],
      work: [{ turns: [{ ...turn(1, picture("p"), prose("And"), picture("q")), session_id: "s2" }] }],
    });
    expect(pictures.map((one) => [one.key, one.turn])).toEqual([
      ["s1:p", 1],
      ["s2:p", 1],
      ["s2:q", 1],
    ]);
  });
});

describe("HeldReads", () => {
  /** A store whose reads are settled by hand. */
  function held() {
    const asked: { key: string; signal: AbortSignal; answer: (value: string) => void; fail: () => void }[] = [];
    const reads = new HeldReads<string>(
      (key, signal) =>
        new Promise((resolve, reject) => {
          asked.push({ key, signal, answer: resolve, fail: () => reject(new Error("no")) });
        }),
    );
    return { reads, asked };
  }
  const settled = (): Promise<void> => Promise.resolve().then(() => {});

  it("asks once for all its readers, and tells each", async () => {
    const { reads, asked } = held();
    let told = 0;
    const offs = [reads.subscribe("a", () => told++), reads.subscribe("a", () => told++)];
    expect(asked.map((one) => one.key)).toEqual(["a"]);
    expect(reads.get("a")).toEqual({ status: "reading", again: false });
    asked[0].answer("words");
    await settled();
    expect(told).toBe(2);
    expect(reads.get("a")).toEqual({ status: "read", value: "words" });
    // The snapshot is the same object until it changes, or its reader would draw for ever.
    expect(reads.get("a")).toBe(reads.get("a"));
    for (const off of offs) off();
  });

  it("keeps nothing once the last reader has gone, and reads again for the next", async () => {
    const { reads, asked } = held();
    const [first, second] = [reads.subscribe("a", () => {}), reads.subscribe("a", () => {})];
    asked[0].answer("words");
    await settled();
    first();
    expect(reads.get("a").status).toBe("read");
    second();
    expect(reads.get("a").status).toBe("reading");
    reads.subscribe("a", () => {});
    expect(asked.length).toBe(2);
  });

  it("drops the answer to a read that was let go", async () => {
    const { reads, asked } = held();
    reads.subscribe("a", () => {})();
    expect(asked[0].signal.aborted).toBe(true);
    let told = 0;
    reads.subscribe("a", () => told++);
    asked[0].answer("old");
    await settled();
    expect([told, reads.get("a").status]).toEqual([0, "reading"]);
    asked[1].answer("new");
    await settled();
    expect(reads.get("a")).toEqual({ status: "read", value: "new" });
  });

  it("keeps what it read while it reads again, and tells only of what is new", async () => {
    const { reads, asked } = held();
    let told = 0;
    reads.subscribe("a", () => told++);
    asked[0].answer("words");
    await settled();
    reads.again("a");
    expect(reads.get("a")).toEqual({ status: "read", value: "words" });
    asked[1].answer("words");
    await settled();
    reads.again("a");
    asked[2].fail();
    await settled();
    expect([told, reads.get("a")]).toEqual([1, { status: "read", value: "words" }]);
    reads.again("a");
    asked[3].answer("more words");
    await settled();
    expect([told, reads.get("a")]).toEqual([2, { status: "read", value: "more words" }]);
    reads.again("b");
    expect(asked.length).toBe(4);
  });

  it("follows a read under way with one more, however often it is asked", async () => {
    const { reads, asked } = held();
    reads.subscribe("a", () => {});
    reads.again("a");
    reads.again("a");
    expect(asked.length).toBe(1);
    asked[0].answer("old");
    await settled();
    expect(asked.length).toBe(2);
    asked[1].answer("new");
    await settled();
    expect([asked.length, reads.get("a")]).toEqual([2, { status: "read", value: "new" }]);
  });

  it("holds a failure until it is asked to try again", async () => {
    const { reads, asked } = held();
    reads.subscribe("a", () => {});
    asked[0].fail();
    await settled();
    expect(reads.get("a")).toEqual({ status: "failed" });
    reads.retry("a");
    expect(reads.get("a")).toEqual({ status: "reading", again: true });
    asked[1].answer("words");
    await settled();
    expect(reads.get("a")).toEqual({ status: "read", value: "words" });
    // What was read is not asked for again.
    reads.retry("a");
    expect(asked.length).toBe(2);
  });
});
