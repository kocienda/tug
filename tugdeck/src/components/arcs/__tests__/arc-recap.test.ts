/**
 * arc-recap — which of the five blocks an opened arc has, the words each one
 * quotes, and where it says they are from.
 */

import { describe, expect, it } from "bun:test";

import { arcRecap, briefPurpose, opening, recapBrief, type RecapBlock, type RecapSources } from "@/components/arcs/arc-recap";
import { entryKey } from "@/components/tugways/cycle-surface/cycle-map-layout";
import type { CycleReadEntry, CycleReadStub } from "@/components/tugways/cycle-surface/cycle-read";
import type { ArcChangesetEntry, ArcRunState } from "@/lib/changeset-types";
import type { ConversationItem, ConversationPart, ConversationTurn, WorkConversation } from "@/lib/work-conversation";

import recapTurns from "./fixtures/recap-turns.json";

function entry(n: number, state: CycleReadEntry["state"], more: Partial<CycleReadEntry> = {}): CycleReadEntry {
  return {
    n,
    key: entryKey(n),
    title: `Entry ${n}`,
    brief: `briefs/e${n}.md`,
    briefPath: `/work/briefs/e${n}.md`,
    waits: [],
    openWaits: [],
    from: [],
    state,
    where: null,
    sentence: "",
    arcEntry: null,
    planEntry: null,
    track: null,
    steps: [],
    ...more,
  };
}

const running = (arc: ArcRunState, more: Partial<CycleReadEntry> = {}): CycleReadEntry =>
  entry(1, "running", { arcEntry: { arc } as ArcChangesetEntry, ...more });

const said = (text: string): ConversationItem => ({ kind: "said", text });
const prose = (text: string): ConversationItem => ({ kind: "prose", text });
const picture = (ref: string): ConversationItem => ({ kind: "picture", picture: ref, media_type: "image/png", pasted: false });

/** Turn `number` of `session`, opened at minute `number`. */
const turn = (session: string, number: number, items: ConversationItem[]): ConversationTurn => ({
  session_id: session,
  number,
  record: `${session}-r${number}`,
  opened_at: `2026-12-28T10:${String(number).padStart(2, "0")}:00Z`,
  items,
});
const from = (session: string, number: number) => ({
  session,
  callsign: `${session}-name`,
  turn: number,
  record: `${session}-r${number}`,
  at: `2026-12-28T10:${String(number).padStart(2, "0")}:00Z`,
});
const part = (session: string, ...turns: ConversationTurn[]): ConversationPart => ({
  session: { session_id: session, callsign: `${session}-name`, project_dir: "/work" },
  turns,
});

const BRIEF = "<!-- tug-brief: 0011aabb -->\n# A List\n\n**Purpose:** The list shows who is\nconnected.\n\n---\n\n## Purpose\n\nMore.";

type Halves = Omit<WorkConversation, "pictures">;

/** A conversation with every turn shown, its pictures listed as the server lists them. */
const whole = (halves: Halves): WorkConversation => ({
  ...halves,
  pictures: (["came_about", "work"] as const).flatMap((half) =>
    halves[half].flatMap(({ session, turns }) =>
      turns.flatMap(({ session_id, number, record, opened_at, items }) =>
        items.flatMap((item) =>
          item.kind === "picture" ? [{ half, session_id, callsign: session?.callsign, number, record, opened_at, picture: item }] : [],
        ),
      ),
    ),
  ),
});

const recap = (one: CycleReadEntry, more: Partial<RecapSources> = {}, others: CycleReadEntry[] = []): RecapBlock[] =>
  arcRecap({ read: { entries: [one, ...others] }, entry: one, ...more });
const block = <K extends RecapBlock["kind"]>(blocks: RecapBlock[], kind: K) =>
  blocks.find((b): b is Extract<RecapBlock, { kind: K }> => b.kind === kind);

const CAME_ABOUT = [part("talk", turn("talk", 2, [said("Show me who is connected."), prose("Yes.")]))];
const WORK = [
  part(
    "work",
    turn("work", 3, [{ kind: "stage", stage: "implement", arc: "list", step: 1 }, picture("p1"), prose("Rows are in.")]),
    turn("work", 5, [prose("Looking."), { kind: "tools", count: 4 }, prose("The list works."), picture("p2")]),
  ),
];

describe("arcRecap", () => {
  it("recaps a landed arc in order, each block with its source", () => {
    const next = entry(2, "ready", { waits: [1] });
    expect(recap(entry(1, "joined"), { conversation: whole({ came_about: CAME_ABOUT, work: WORK }), brief: BRIEF }, [next])).toEqual([
      { kind: "wanted", quote: { text: "Show me who is connected.", cut: false }, from: from("talk", 2) },
      { kind: "purpose", purpose: { text: "The list shows who is\nconnected.", brief: { path: "/work/briefs/e1.md" } } },
      { kind: "last", ended: true, quote: { text: "The list works.", cut: false }, from: from("work", 5) },
      {
        kind: "pictures",
        pictures: [
          { picture: picture("p1"), from: from("work", 3) },
          { picture: picture("p2"), from: from("work", 5) },
        ],
      },
      { kind: "next", groups: [{ heading: "Ready to start", entries: [{ n: 2, key: "e2", title: "Entry 2" }] }] },
    ] as RecapBlock[]);
  });

  it("says a running arc's last words are only the last, and leaves what it blocks to that list", () => {
    const blocks = recap(running({ stage: "implement" }), { conversation: whole({ came_about: [], work: WORK }) }, [
      entry(2, "waiting", { waits: [1], openWaits: [1] }),
      entry(3, "ready"),
    ]);
    expect(block(blocks, "waiting")).toBeUndefined();
    expect(block(blocks, "last")?.ended).toBe(false);
    expect(block(blocks, "next")).toBeUndefined();
  });

  it("lists what is next by what it is, with how much each question holds back", () => {
    const spike = (n: number, effect: "blocks" | "informs"): CycleReadEntry =>
      entry(n, "ready", { kind: "spike", spike: { effect } as CycleReadEntry["spike"] });
    const others = [spike(2, "blocks"), entry(3, "ready"), entry(4, "ready", { kind: "checklist" }), spike(5, "informs")];
    const waits = entry(6, "waiting", { waits: [2], openWaits: [2] });
    expect(block(recap(entry(1, "joined"), {}, [...others, waits]), "next")?.groups).toEqual([
      { heading: "Ready to start", entries: [{ n: 3, key: "e3", title: "Entry 3" }] },
      {
        heading: "Questions waiting for an answer",
        entries: [
          { n: 2, key: "e2", title: "Entry 2", said: "Blocks 1" },
          { n: 5, key: "e5", title: "Entry 5" },
        ],
      },
      { heading: "Open checklists", entries: [{ n: 4, key: "e4", title: "Entry 4" }] },
    ]);
  });

  it("puts the question first when the arc is stopped on one, linked to the turn that asked", () => {
    const asked = running({ stage: "implement", stopped: "needs a decision", question: "One row or two?" });
    const blocks = recap(asked, { conversation: whole({ came_about: CAME_ABOUT, work: WORK }) });
    expect(blocks[0]).toEqual({ kind: "waiting", question: "One row or two?", from: from("work", 5) });
  });

  it("links the question to the arc's session until its conversation is read", () => {
    const asked = running({ stopped: "needs a decision", question: "One row or two?" }, { session: "s", callsign: "able-ant" });
    expect(recap(asked)).toEqual([{ kind: "waiting", question: "One row or two?", from: { session: "s", callsign: "able-ant" } }]);
  });

  it("never takes an arc's last note for a question", () => {
    expect(recap(running({ stopped: "usage limit", note: "compacted at 0.73 > 0.60" }))).toEqual([]);
    const kept = running({ stopped: "needs a decision", question: "One row or two?", note: "the user left the arc stopped" });
    expect(block(recap(kept), "waiting")?.question).toBe("One row or two?");
  });

  it("wants what the user said when the brief has no Purpose line, and the Purpose when nothing was said", () => {
    const conversation = whole({ came_about: CAME_ABOUT, work: [] });
    const said = recap(entry(1, "ready"), { conversation, brief: "# A List\n\nText." });
    expect(said.map((b) => b.kind)).toEqual(["wanted"]);
    const none = whole({ came_about: [{ turns: [], unreadable: "unrecorded" as const }], work: [] });
    expect(recap(entry(1, "ready", { briefPath: undefined }), { conversation: none, brief: BRIEF })).toEqual([
      { kind: "purpose", purpose: { text: "The list shows who is\nconnected.", brief: { name: "briefs/e1.md" } } },
    ]);
  });

  it("is empty when no record has anything to quote", () => {
    expect(recap(entry(1, "ready"))).toEqual([]);
    expect(recap(entry(1, "joined"), { conversation: whole({ came_about: [], work: [] }), brief: "" })).toEqual([]);
  });

  it("quotes the first words that are the user's own, past a command that carries none", () => {
    const wanted = (...texts: string[]) => {
      const came_about = [part("talk", ...texts.map((text, i) => turn("talk", i + 1, [said(text)])))];
      return block(recap(entry(1, "ready"), { conversation: whole({ came_about, work: [] }) }), "wanted")?.quote.text;
    };
    expect(wanted("/compact", "/arc list @briefs/list.md", "Show the list.")).toBe("Show the list.");
    expect(wanted("/arc show me who is connected")).toBe("/arc show me who is connected");
    expect(wanted("/compact")).toBeUndefined();
  });

  it("quotes kept words when their session is gone, and nothing of a private one", () => {
    const kept = [{ turn: 4, words: "Kept words." }];
    const wanted = (unreadable: "missing" | "private") =>
      block(recap(entry(1, "ready"), { conversation: whole({ came_about: [{ turns: [], unreadable, kept }], work: [] }) }), "wanted");
    expect(wanted("missing")).toEqual({ kind: "wanted", quote: { text: "Kept words.", cut: false } });
    expect(wanted("private")).toBeUndefined();
  });

  it("takes the newest message when two lines worked side by side", () => {
    const work = [part("a", turn("a", 9, [prose("Later.")])), part("b", turn("b", 4, [prose("Earlier.")]))];
    expect(block(recap(entry(1, "joined"), { conversation: whole({ came_about: [], work }) }), "last")?.quote.text).toBe("Later.");
  });
});

describe("what is not an arc of its own", () => {
  const stub = { text: "the docs pass", brief: "briefs/two.md", briefPath: "/work/briefs/two.md" };
  const promised = (more: Partial<CycleReadStub> = {}): CycleReadEntry =>
    entry(3, "stub", { brief: "", briefPath: undefined, stub: { ...stub, ...more } });

  it("says of promised work only what the promising brief is for", () => {
    expect(recapBrief(promised())).toBe("/work/briefs/two.md");
    expect(recap(promised(), { brief: BRIEF }, [entry(4, "ready", { waits: [3], openWaits: [3] })])).toEqual([
      { kind: "promised", purpose: { text: "The list shows who is\nconnected.", brief: { path: "/work/briefs/two.md" } } },
    ]);
  });

  it("says nothing of it when that brief is gone or has no Purpose line", () => {
    expect(recapBrief(promised({ briefPath: undefined }))).toBeUndefined();
    expect(recap(promised())).toEqual([]);
    expect(recap(promised(), { brief: "# Two\n\nWaits." })).toEqual([]);
  });

  it("has no recap for a spike or a checklist", () => {
    for (const kind of ["spike", "checklist"] as const) {
      expect(recapBrief(entry(1, "ready", { kind }))).toBeUndefined();
      expect(recap(entry(1, "ready", { kind }), { brief: BRIEF }, [entry(2, "ready")])).toEqual([]);
    }
    expect(recapBrief(entry(1, "ready"))).toBe("/work/briefs/e1.md");
  });
});

describe("opening", () => {
  it("keeps a short message whole and marks a longer one as cut at a paragraph", () => {
    expect(opening("One.\n\nTwo.\n")).toEqual({ text: "One.\n\nTwo.", cut: false });
    expect(opening("One.\n\nTwo is longer.", 10)).toEqual({ text: "One.", cut: true });
  });

  it("ends a long first paragraph at a sentence, or at a word when it has none", () => {
    expect(opening("One two. Three four. Five six.", 22)).toEqual({ text: "One two. Three four.", cut: true });
    expect(opening("one two three four", 9)).toEqual({ text: "one two", cut: true });
  });

  it("never cuts inside a code span", () => {
    expect(opening("Ran it. Then `a. b c d` went.", 14)).toEqual({ text: "Ran it.", cut: true });
  });

  it("stops before a figure, passes one that comes first, and has nothing to quote of one alone", () => {
    const figure = "```tugchart\n{\n\n}\n```";
    expect(opening(`Before.\n\n${figure}\n\nAfter.`)).toEqual({ text: "Before.", cut: true });
    expect(opening(`${figure}\n\nAfter.`)).toEqual({ text: "After.", cut: true });
    expect(opening(figure)).toBeNull();
  });

  it("does not end on a heading with nothing under it", () => {
    expect(opening("Done.\n\n## Checks\n\nA long account of them.", 20)).toEqual({ text: "Done.", cut: true });
  });
});

describe("briefPurpose", () => {
  it("reads the whole paragraph, and not an example inside a fence", () => {
    expect(briefPurpose("```\n**Purpose:** no\n```\n\n**Purpose:** Yes,\nall of it.\n\nNo more.")).toBe("Yes,\nall of it.");
    expect(briefPurpose("## Purpose\n\nText.")).toBeNull();
  });
});

// The server shows these turns whoever chooses the excerpt, so that a recap's
// link always lands; its test of that rule reads the same file.
describe("the turns a recap quotes", () => {
  for (const { name, conversation, quoted } of recapTurns.cases) {
    it(name, () => {
      const blocks = recap(entry(1, "joined"), { conversation: whole(conversation as Halves) });
      const address = (half: string, at: { session: string; turn?: number } | undefined) =>
        at !== undefined ? [{ half, session: at.session, turn: at.turn }] : [];
      expect([
        ...address("came_about", block(blocks, "wanted")?.from),
        ...address("work", block(blocks, "last")?.from),
      ]).toEqual(quoted as { half: string; session: string; turn: number }[]);
    });
  }
});
