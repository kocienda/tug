/**
 * work-conversation: which answers are taken, how a turn's items become rows,
 * and the store that holds an answer only while something reads it.
 */

import { describe, expect, it } from "bun:test";

import {
  conversationPartRows,
  conversationPictures,
  conversationPictureUrl,
  conversationRows,
  conversationUrl,
  conversationWords,
  entrySubject,
  gapWords,
  leftOutUrl,
  leftOutWords,
  mergeConversation,
  readLeftOut,
  readWorkConversation,
  stageWords,
  toolCallsWords,
  unreadableWords,
  type ConversationItem,
  type ConversationPicture,
  type ConversationPictureShown,
  type ConversationRow,
  type ConversationTurn,
} from "@/lib/work-conversation";
import { HeldReads } from "@/lib/work-conversation-store";

import wire from "./fixtures/work-conversation.json";

const said = (text: string): ConversationItem => ({ kind: "said", text });
const prose = (text: string): ConversationItem => ({ kind: "prose", text });
const leftOut = (passages: number, calls: number): ConversationItem => ({ kind: "left_out", passages, calls });
const picture = (ref: string, pasted = false): ConversationPicture => ({ kind: "picture", picture: ref, media_type: "image/png", pasted });
const shot = (half: ConversationPictureShown["half"], session_id: string, number: number, ref: string): ConversationPictureShown => ({
  half,
  session_id,
  number,
  picture: picture(ref),
});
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
    const span = { session_id: "s1", first: 3, last: 5 };
    expect(leftOutUrl({ cycle: "0011aabb", entry: 3 }, span)).toBe(
      "/api/conversation/left-out?cycle=0011aabb&entry=3&session=s1&first=3&last=5",
    );
    expect(leftOutUrl({ sketch: "cc" }, { ...span, last: 3 }, 0)).toBe(
      "/api/conversation/left-out?sketch=cc&session=s1&first=3&last=3&mark=0",
    );
  });
});

describe("readWorkConversation", () => {
  // The server's test writes this file's answers, so the two cannot drift apart.
  it("takes a whole answer as the server writes it", () => {
    const read: unknown = readWorkConversation(wire.excerpt);
    expect(read).toEqual(wire.excerpt);
  });

  it("takes none of an answer with a piece it does not know", () => {
    const none = { came_about: [], work: [], pictures: [] };
    const of = (more: object): unknown => ({ ...none, came_about: [{ turns: [{ session_id: "s", number: 1, items: [], ...more }] }] });
    const with_ = (item: unknown): unknown => of({ items: [item] });
    expect(readWorkConversation(with_({ kind: "prose", text: "Yes." }))).not.toBeNull();
    expect(readWorkConversation(with_({ kind: "thought", text: "Hm." }))).toBeNull();
    expect(readWorkConversation(with_({ kind: "tools" }))).toBeNull();
    expect(readWorkConversation(with_({ kind: "left_out", calls: 2 }))).toBeNull();
    // An omission it cannot count must not pass for none.
    expect(readWorkConversation(of({ left_out_before: { turns: 2 } }))).toBeNull();
    expect(readWorkConversation(of({ left_out_before: { turns: 2, spans: [{ session_id: "s", first: 1 }] } }))).toBeNull();
    expect(readWorkConversation({ ...none, work: [{ turns: [], unreadable: "shy" }] })).toBeNull();
    expect(readWorkConversation({ ...none, work: [{ turns: [], left_out_after: 3 }] })).toBeNull();
    expect(readWorkConversation({ ...none, pictures: [{ half: "work", session_id: "s", number: 1, picture: said("No.") }] })).toBeNull();
    expect(readWorkConversation({ came_about: [], work: [] })).toBeNull();
    expect(readWorkConversation(null)).toBeNull();
  });
});

describe("readLeftOut", () => {
  it("takes each answer as the server writes it, and nothing else", () => {
    const read: unknown[] = wire.left_out.map(readLeftOut);
    expect(read).toEqual(wire.left_out);
    expect(readLeftOut({ kind: "turns" })).toBeNull();
    expect(readLeftOut({ kind: "items", items: [{ kind: "thought" }] })).toBeNull();
    expect(readLeftOut({ kind: "shy" })).toBeNull();
    expect(readLeftOut(null)).toBeNull();
  });
});

describe("mergeConversation", () => {
  const part = (...turns: ConversationTurn[]) => ({ session: { session_id: "s1", project_dir: "/w" }, turns });
  const again = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const was = { came_about: [part(turn(1, said("Go.")))], work: [part(turn(2, prose("One."))), part(turn(5, prose("Side.")))], pictures: [] };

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

  it("puts a newer answer in the place of the last, with the gap before it", () => {
    const now = again(was);
    const gap = { turns: 1, spans: [{ session_id: "s1", first: 2, last: 2 }] };
    now.work[0].turns = [{ ...turn(3, prose("Two.")), left_out_before: gap }];
    const merged = mergeConversation(was, now);
    expect(merged).toEqual(now);
    expect(merged.work[1]).toBe(was.work[1]);
  });

  it("takes a new picture though no shown turn has changed", () => {
    const now = { ...again(was), pictures: [shot("work", "s1", 3, "p")] };
    const merged = mergeConversation(was, now);
    expect(merged.pictures).toEqual(now.pictures);
    expect(merged.work).toBe(was.work);
  });

  it("takes a turn that went on, and a part that says something else of itself", () => {
    const now = again(was);
    now.work[0].turns[0].items = [prose("One."), prose("More.")];
    const working = { ...now, work: [now.work[0], { ...now.work[1], working: true }] };
    const merged = mergeConversation(was, working);
    expect(merged).toEqual(working);
    expect(merged.work[1].turns).toBe(was.work[1].turns);
    // Made private since: nothing of what was read stays.
    const hidden = { came_about: [], work: [{ turns: [], unreadable: "private" as const }], pictures: [] };
    expect(mergeConversation(was, hidden)).toEqual(hidden);
  });

  it("leaves turns chosen anew for the next opening, and still takes the newest answer", () => {
    const now = { ...again(was), came_about: [part(turn(4, said("Why.")))], came_about_picked: "t2" };
    now.work[0].turns.push(turn(3, prose("Two.")));
    for (const before of [was, { ...was, came_about_picked: "t1" }]) {
      const merged = mergeConversation(before, now);
      expect(merged).toEqual({ ...before, work: now.work });
      expect(merged.came_about).toBe(was.came_about);
      // And again at the turn after, since it still stands on the earlier choice.
      expect(mergeConversation(merged, again(now))).toBe(merged);
    }
    // The same choice, with more said.
    const same = { ...now, came_about: [part(turn(1, said("Go.")), turn(4, said("Why.")))] };
    expect(mergeConversation({ ...was, came_about_picked: "t2" }, same)).toEqual(same);
    // A half made private since does not wait.
    const hidden = { ...now, came_about: [...now.came_about, { turns: [], unreadable: "private" as const }] };
    expect(mergeConversation(was, hidden)).toEqual(hidden);
  });
});

describe("conversationPartRows", () => {
  const gap = (first: number, last: number) => ({ turns: last - first + 1, spans: [{ session_id: "s1", first, last }] });
  const keys = (part: Parameters<typeof conversationPartRows>[0]) =>
    conversationPartRows(part, (session, n) => `${session}#${n}`).map((row) => [row.key, row.gap?.turns ?? null]);

  it("puts each gap where it is, before the first turn and after the last as well", () => {
    expect(keys({ turns: [{ ...turn(3), left_out_before: gap(1, 2) }, turn(4)], left_out_after: gap(5, 5) })).toEqual([
      ["after ", 2],
      ["s1#3", null],
      ["s1#4", null],
      ["after s1#4", 1],
    ]);
    expect(keys({ turns: [], left_out_after: gap(1, 3) })).toEqual([["after ", 3]]);
  });

  it("keeps a gap the same one when a newer answer takes the place of the turn after it", () => {
    const at = (last: number) => keys({ turns: [turn(1), { ...turn(last), left_out_before: gap(2, last - 1) }] })[1];
    expect([at(4), at(5)]).toEqual([
      ["after s1#1", 2],
      ["after s1#1", 3],
    ]);
  });
});

describe("conversationRows", () => {
  const drawn = (rows: ConversationRow[]) =>
    rows.map((row) => (row.kind === "entry" ? [row.who, row.opens, row.items.map((item) => item.kind)] : [row.kind]));

  it("gathers what each speaker did, in order, and a pasted picture is the user's", () => {
    const rows = conversationRows([
      turn(1, said("Look."), picture("p", true), prose("I see."), leftOut(1, 3), picture("t"), prose("Done."), said("And?"), prose("Yes.")),
    ]);
    expect(drawn(rows)).toEqual([
      ["you", true, ["said", "picture"]],
      ["model", false, ["prose", "left_out", "picture", "prose"]],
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
    const rest = { turns: 2, spans: [{ session_id: "s1", first: 1, last: 2 }] };
    expect(unreadableWords({ turns: [], left_out_after: rest, unreadable: "missing" })).toBe(
      "Some of this session's history is no longer on this Mac.",
    );
  });

  it("counts what a mark stands for, and says when it can no longer be read", () => {
    expect([leftOutWords({ passages: 1, calls: 0 }), leftOutWords({ passages: 0, calls: 1 }), leftOutWords({ passages: 3, calls: 12 })]).toEqual([
      "… 1 passage",
      "… 1 tool call",
      "… 3 passages, 12 tool calls",
    ]);
    expect([gapWords({ turns: 1, spans: [] }), gapWords({ turns: 4, spans: [] })]).toEqual(["… 1 turn", "… 4 turns"]);
    expect(gapWords({ turns: 4, gone: 1, spans: [] })).toBe("… 4 turns, 1 no longer on this Mac");
    expect(gapWords({ turns: 4, gone: 4, spans: [] })).toBe("… 4 turns, no longer on this Mac");
  });

  it("heads the conversation with how many turns are shown, of how many there are", () => {
    const turn = (number: number, left = 0) => ({
      session_id: "s",
      number,
      items: [],
      ...(left > 0 ? { left_out_before: { turns: left, spans: [] } } : {}),
    });
    expect(conversationWords({ came_about: [{ turns: [turn(1)] }], work: [] })).toBe("Conversation · 1 turn");
    const work = [{ turns: [turn(4, 3), turn(5)], left_out_after: { turns: 4, spans: [] } }];
    expect(conversationWords({ came_about: [{ turns: [turn(1)] }], work })).toBe("Conversation · 3 turns of 10");
    expect(conversationWords({ came_about: [], work: [{ turns: [] }] })).toBe("Conversation");
  });

  it("lists every picture of both halves in order, each under a key of its own", () => {
    const pictures = conversationPictures({
      came_about: [],
      work: [],
      pictures: [shot("came_about", "s1", 1, "p"), shot("work", "s2", 1, "p"), shot("work", "s2", 1, "q")],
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
