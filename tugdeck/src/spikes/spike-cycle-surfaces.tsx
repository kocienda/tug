/**
 * spike-cycle-surfaces.tsx — one cycle, drawn on both of the surfaces that
 * show one: the Session card's cycle shade and the Cycles & Arcs sidebar
 * card.
 *
 * The two shipped surfaces drifted apart. Each reads the cycle through its
 * own projection (`session-cycle-shade-model` and `arcs-projection`) and
 * draws its rows with its own components, so a feature added to one is
 * missing from, or different on, the other. The worst of it: the shade looks
 * an entry's arc up among arcs with a branch only, so a running arc that is
 * still a brief or a plan draws no track on its tile and says "Running" in
 * place of its phase, while the card, which also looks among plans, draws
 * both.
 *
 * The surface itself is the shipped one: `CycleSurface`, which the Session
 * card's shade and the sidebar card mount. This file is its fixtures, two
 * controls and the two frames, and it feeds the surface a `CycleRead` built
 * by hand where the product builds one from the wire. The verb row of an
 * open arc is a stand-in for the host's own. Nothing here sends a frame.
 *
 * It also draws sketch lineage. Every sketch has a letter. A sketch written
 * in a later conversation on the same work follows an earlier one and wears
 * its colour; a sketch that is a want of its own has a colour of its own.
 * The map draws the link between a sketch and the one it follows, and the
 * colour runs down the wires to the arcs; `CycleMap` draws both, wrapped to
 * its host's width. The "second sketch" control draws one sketch in each
 * standing it can have.
 *
 * And it draws what the cycle keeper did, on the thing it changed. An act
 * hangs on its sketch or its arc as a mark, with the reason and the turns it
 * rests on in the open row; a change nobody has opened yet is new, and the
 * footer says so. Work that landed on no list says that, a brief older than
 * work that landed since is flagged, and a run that failed or a change that
 * was refused is one footer line. The keeper has no row of its own.
 *
 * And it tries out click, then adjust: a press that opens a row leaves its
 * host still for a beat, then the host changes its height to show what the
 * press opened. The two hosts and the rule are in `spike-click-then-adjust`.
 */

import "./spike-cycle-surfaces.css";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";

import { entryKey, headsOf, NO_PICKS, sketchKey } from "@/components/tugways/cycle-map-layout";
import type {
  CycleRead,
  CycleReadEntry,
  CycleReadKeeper,
  CycleReadSketch,
} from "@/components/tugways/cycle-surface/cycle-read";
import { CycleSurface } from "@/components/tugways/cycle-surface/cycle-surface";
import type { CycleView } from "@/components/tugways/cycle-surface/cycle-surface-view";
import { arcTrackModel, type ArcTrackModel } from "@/components/tugways/tug-arc-track";
import { TugChoiceGroup, type TugChoiceItem } from "@/components/tugways/tug-choice-group";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { arcReadStore } from "@/lib/arc-read-store";
import type { ArcStep } from "@/lib/changeset-types";
import { sessionNameStore } from "@/lib/session-name-store";
import { sessionTagStore } from "@/lib/session-tag-store";
import { BEAT_ITEMS, type HoldChange, MOVE_ITEMS, RailHost, ShadeHost } from "@/spikes/spike-click-then-adjust";

// ---------------------------------------------------------------------------
// The fixture — the cycle in the screenshots, with a ready and a waiting
// entry added so every state is on the page
// ---------------------------------------------------------------------------

const KEEPER = "6a1c0e52-0000-4000-8000-00000c5c0e01";
const OTHER = "b38d41f7-0000-4000-8000-00000c5c0e02";
const AUDIT = "c41f77a0-0000-4000-8000-00000c5c0e03";
sessionNameStore.setName(KEEPER, "cycle keeper");
sessionNameStore.setName(OTHER, "work records");
sessionNameStore.setName(AUDIT, "records audit");
sessionTagStore.setTag(KEEPER, "rosy-petal");
sessionTagStore.setTag(OTHER, "mighty-cabin");
sessionTagStore.setTag(AUDIT, "brisk-lantern");

/** The session that laid out the long run, and one that ran a round on no list. */
const STEWARD = "81acbce8-0000-4000-8000-00000c5c0e04";
const ROUND = "42690f8d-0000-4000-8000-00000c5c0e05";
sessionNameStore.setName(STEWARD, "cast steward");
sessionNameStore.setName(ROUND, "people and animals");
sessionTagStore.setTag(STEWARD, "rotund-plaid");
sessionTagStore.setTag(ROUND, "cozy-lawn");


/**
 * The read is the shipped one: the surface below draws a `CycleRead`, and
 * the fixtures build it by hand where the product builds it from the wire.
 */
type Entry = CycleReadEntry;
type Sketch = CycleReadSketch;
type Keeper = CycleReadKeeper;

/** What a fixture says of an entry. `readCycle` fills in the rest of its row. */
interface EntryFixture {
  n: number;
  /** The arc's own name, as the list that stated it called it. */
  label: string;
  /** Its brief's title. */
  title: string;
  arc?: string;
  brief: string;
  waits: number[];
  from: string[];
  state: Entry["state"];
  session?: string;
  note?: string;
  /** True for work that landed in the run without any list having named it. */
  unlisted?: boolean;
}

/** What a fixture says of a sketch. `lineageAt` adds its standing; `readCycle` adds its key and the entries from it. */
type SketchFixture = Omit<Sketch, "key" | "entries" | "standing">;

const SKETCHES: readonly SketchFixture[] = [
  {
    letter: "A",
    want: "Keep a firm grip on every sketch, brief and arc, so a long run of work shows up as one cycle",
    text:
      "Keep a firm grip on every sketch, brief and arc, so a long run of work shows up as one cycle.\n\n" +
      "- One record per kind, each with an id that never changes\n" +
      "- A session's stated run of arcs is read into its cycle\n" +
      "- A model pass tends the cycle from what it can see",
    sources: [
      { session: OTHER, turn: 4, said: "I can't see a long run of work as one thing. Every arc is an island." },
      { session: OTHER, turn: 9, said: "One record per kind, and an id that survives a rename." },
    ],
    versions: [
      {
        id: "a-v1",
        want: "Keep a record of every brief and arc",
        text: "Keep a record of every brief and arc, so finished work can be found again.",
        when: "Nov 19",
        source: { session: OTHER, turn: 4, said: "" },
      },
    ],
  },
  {
    letter: "B",
    want: "Fix the faults a review found in the first three arcs",
    text:
      "Fix the faults a review found in the first three arcs.\n\n" +
      "- A brief recorded twice gets one id\n" +
      "- A queued arc whose brief moved is found again\n" +
      "- The writer keeps every rule the skills only state",
    when: "Nov 26",
    sources: [{ session: AUDIT, turn: 31, said: "Audit the three arcs, then fix what the audit finds." }],
    proposed: "The conversation turned from building the records to auditing them.",
  },
];

const STEP_TITLES = [
  "The keeper's evidence reader",
  "The pass and its prompt",
  "Acts written to the cycle",
  "The act log on the record",
  "Wake on a landing",
  "Quiet when nothing moved",
  "Docs and laws",
];

type Moment = "devising" | "implementing";
type Where = "here" | "elsewhere";
/** The short cycle with every state, or the long run from the screenshots: nine of ten landed. */
type Fixture = "short" | "long";

const LONG_SKETCHES: readonly SketchFixture[] = [
  {
    letter: "A",
    want: "Grow the built-in cast by a hundred members",
    text: "Grow the built-in cast by a hundred members, rigged, in all three styles.",
    sources: [
      { session: KEEPER, turn: 2, said: "A hundred more, and every one rigged. Batches of ten." },
      { session: KEEPER, turn: 10, said: "All three styles for each member, or it isn't done." },
    ],
    versions: [
      {
        id: "a-v2",
        want: "Grow the built-in cast by a hundred members",
        text: "Grow the built-in cast by a hundred members, rigged, in the line style first.",
        when: "Nov 20",
        source: { session: KEEPER, turn: 6, said: "" },
      },
      {
        id: "a-v1",
        want: "More people and things in the built-in cast",
        text: "More people and things in the built-in cast, so a document rarely needs its own drawing.",
        when: "Nov 18",
        source: { session: KEEPER, turn: 2, said: "" },
      },
    ],
  },
  {
    letter: "B",
    want: "Make the people and animals of the built-in cast read as one family",
    text: "Make the people and animals of the built-in cast read as one family.",
    when: "Nov 24",
    sources: [{ session: KEEPER, turn: 21, said: "The people and the animals look like two artists drew them." }],
    proposed: "The conversation turned from adding members to redrawing existing ones.",
  },
];

const LONG_ARCS = ["Animals", "People", "Tools", "Redraw", "Places", "Weather", "Making", "Ideas", "Signs", "Numbers"];

const LONG_STEP_TITLES = [
  "The calendar",
  "The hourglass",
  "The stopwatch",
  "The coin",
  "The card",
  "The cart",
  "The bar chart",
  "The line chart",
  "The batch three across",
  "The documents say what landed",
];

function longEntries(where: Where): EntryFixture[] {
  return LONG_ARCS.map((arc, i) => {
    const n = i + 1;
    const fromB = n === 4;
    return {
      n,
      label: arc,
      title: fromB
        ? "People and animals of the built-in cast, redrawn by one hand"
        : "The cast: 100 more members, rigged, in all three styles",
      arc: `liven-cast-${arc.toLowerCase()}`,
      brief: fromB ? "briefs/liven-cast-redraw-brief.md" : "briefs/liven-rigged-cast-brief.md",
      // The run is a chain: each arc waits on the one before it.
      waits: n === 1 ? [] : [n - 1],
      from: [fromB ? "B" : "A"],
      ...(fromB ? { unlisted: true } : {}),
      state: n === 10 ? "running" : "joined",
      ...(n === 10 ? { session: where === "here" ? KEEPER : OTHER } : {}),
    } satisfies EntryFixture;
  });
}

function entriesAt(fixture: Fixture, where: Where): EntryFixture[] {
  if (fixture === "long") return longEntries(where);
  return [
    {
      n: 1,
      label: "Work records",
      title: "Work records: one model for sketches, briefs, arcs and cycles",
      arc: "work-records",
      brief: "briefs/work-records-brief.md",
      waits: [],
      from: ["A"],
      state: "joined",
    },
    {
      n: 2,
      label: "Work statement",
      title: "The work statement: a fence that declares queued arcs",
      arc: "work-statement",
      brief: "briefs/work-statement-brief.md",
      waits: [1],
      from: ["A"],
      state: "joined",
    },
    {
      n: 3,
      label: "Cycle keeper",
      title: "The cycle keeper: a model pass that tends a cycle from evidence",
      arc: "cycle-keeper",
      brief: "briefs/cycle-keeper-brief.md",
      waits: [2],
      from: ["A"],
      state: "running",
      session: where === "here" ? KEEPER : OTHER,
    },
    {
      n: 4,
      label: "Fixups",
      title: "Work records fixups: the faults the audit found",
      brief: "briefs/work-records-fixups-brief.md",
      waits: [2],
      from: ["B"],
      state: "ready",
    },
    {
      n: 5,
      label: "Arc door",
      title: "The arc door offers the cycle's next arc",
      brief: "briefs/cycle-surfaces-brief.md",
      waits: [3, 4],
      from: ["A", "B"],
      state: "waiting",
      note: "Needs the keeper's act log",
    },
    {
      n: 6,
      label: "Keeper acts",
      title: "The shade shows what the keeper did",
      brief: "briefs/cycle-keeper-brief.md",
      waits: [3],
      from: ["A"],
      state: "waiting",
    },
  ];
}

/**
 * What the keeper did to each fixture. The long run's are the real ones from
 * the cycle it is drawn from: the sketch written afterwards from the
 * steward's turns, and the round that landed on no list.
 */
function keeperAt(fixture: Fixture): Keeper {
  if (fixture === "long") {
    return {
      acts: [
        {
          id: "long-ground-a",
          on: sketchKey("A"),
          mark: "Filled in by the keeper",
          what: "Wrote sketch A from the turns that settled it",
          why: "The sketch had been written from the brief alone, so it led back to no conversation.",
          when: "Nov 27",
          evidence: [
            { session: STEWARD, turn: 9, said: "When do all the 100 cast members get done? What brief is that?" },
            { session: STEWARD, turn: 10, said: "Redo and update that brief. If you need to parcel it out, feel free." },
          ],
        },
        {
          id: "long-adopt-4",
          on: entryKey(4),
          mark: "Placed by the keeper",
          what: "Put arc liven-cast-redraw on this cycle, where it landed",
          why: "It ran in another session while the run was under way, and no list had named it.",
          when: "Nov 27",
          evidence: [{ session: ROUND, turn: 3, said: "The people and the animals look like two artists drew them." }],
        },
      ],
      pins: [],
      stale: { landed: [4], ahead: [10] },
    };
  }
  return {
    acts: [
      {
        id: "short-match-3",
        on: entryKey(3),
        mark: "Matched by the keeper",
        what: "Tied arc cycle-keeper to this entry, which the list had named keeper-pass",
        why: "The arc was opened on this entry's brief under a name no list used.",
        when: "Nov 27",
        evidence: [{ session: OTHER, turn: 14, said: "Open the keeper one next. Call it cycle-keeper." }],
      },
    ],
    pins: [
      {
        on: entryKey(5),
        holds: "The keeper will not take this arc off the queue.",
        source: { session: OTHER, turn: 22, said: "Leave Arc door queued. It is still wanted." },
      },
    ],
    run: {
      when: "Nov 28",
      rejected: [{ what: "A sketch for Fixups", reason: "it cited a turn the keeper was not shown" }],
    },
  };
}

function stepsAt(moment: Moment, fixture: Fixture): ArcStep[] {
  if (moment === "devising") return [];
  const done = fixture === "long" ? 6 : 3;
  return (fixture === "long" ? LONG_STEP_TITLES : STEP_TITLES).map((title, i) => ({
    title,
    status: i < done ? "done" : i === done ? "in progress" : "pending",
  }));
}

function trackAt(moment: Moment, fixture: Fixture): ArcTrackModel {
  const dir = "/u/src/tug/.tug/arcs/cycle-keeper";
  return moment === "devising"
    ? arcTrackModel({
        documents: { brief: `${dir}/brief.md` },
        arcKind: "planned",
        arc: { stage: "devise" },
        stage: null,
        holdersBusy: true,
      })
    : arcTrackModel({
        documents: { brief: `${dir}/brief.md`, plan: `${dir}/plan.md` },
        arcKind: "planned",
        arc: { stage: "implement" },
        stage: "implementing",
        steps: stepsAt(moment, fixture),
        holdersBusy: true,
      });
}

/**
 * The standing of the cycle's second sketch. `follows`: it follows A and
 * wears A's colour. `proposed`: it follows A, and the model proposes it as a
 * want of its own. `own`: the user confirmed that, so it has its own colour.
 */
type Letters = "follows" | "proposed" | "own";

function lineageAt(base: readonly SketchFixture[], letters: Letters): readonly Omit<Sketch, "key" | "entries">[] {
  const own = base.map((s) => ({ ...s, standing: "own" as const }));
  const a = own[0];
  const b = own[1];
  if (a === undefined || b === undefined) return own;
  if (letters === "own") return [a, { ...b, confirmed: b.when }];
  return [
    a,
    { ...b, standing: letters, follows: a.letter, proposed: letters === "proposed" ? b.proposed : undefined },
  ];
}

/** The checkout the fixture's cycle says it belongs to. No server knows it. */
const SPIKE_PROJECT = "/spike/cycle-surfaces";

/**
 * Give the arc record store what a server would answer for the fixture's
 * arcs that are not running, so each opens to its steps as a real one does:
 * a landed arc to the steps it closed, a queued one to none yet.
 */
function seedArcRecords(read: CycleRead, fixture: Fixture): void {
  const titles = fixture === "long" ? LONG_STEP_TITLES : STEP_TITLES;
  for (const entry of read.entries) {
    const name = entry.arc ?? entry.name;
    if (name === undefined || entry.state === "running") continue;
    const landed = entry.state === "joined";
    arcReadStore.seed(SPIKE_PROJECT, name, entry.arcCreated, {
      status: landed ? "joined" : "absent",
      // Each landed arc keeps a list of its own length, so the rows differ.
      steps: landed ? titles.slice(0, 3 + (entry.n % (titles.length - 2))).map((title) => ({ title, status: "done" })) : [],
      stepsFrom: landed ? "tasks" : null,
      joinSha: null,
      endedAt: null,
      documents: landed ? [{ kind: "tasks", path: `${SPIKE_PROJECT}/tasks.md` }] : [],
    });
  }
}

function readCycle(fixture: Fixture, moment: Moment, where: Where, letters: Letters): CycleRead {
  const track = trackAt(moment, fixture);
  const steps = stepsAt(moment, fixture);
  const stated = entriesAt(fixture, where);
  const joined = new Set(stated.filter((e) => e.state === "joined").map((e) => e.n));
  const entries: Entry[] = stated.map((e) => {
    const running = e.state === "running";
    return {
      ...e,
      key: entryKey(e.n),
      briefPath: e.brief,
      openWaits: e.waits.filter((n) => !joined.has(n)),
      where: running ? where : null,
      sentence: e.state,
      arcEntry: null,
      planEntry: null,
      track: running ? track : null,
      steps: running ? steps : [],
    };
  });
  const sketches: Sketch[] = lineageAt(fixture === "long" ? LONG_SKETCHES : SKETCHES, letters).map((s) => ({
    ...s,
    key: sketchKey(s.letter),
    entries: entries.filter((e) => e.from.includes(s.letter)).map((e) => e.n),
  }));
  const byLetter = new Map(sketches.map((s) => [s.letter, s]));
  const chains = new Map<string, readonly string[]>();
  const chainOf = (letter: string): readonly string[] => {
    const known = chains.get(letter);
    if (known !== undefined) return known;
    chains.set(letter, [letter]);
    const parent = byLetter.get(letter)?.follows;
    const chain = parent !== undefined && byLetter.has(parent) ? [...chainOf(parent), letter] : [letter];
    chains.set(letter, chain);
    return chain;
  };
  const hues = new Map<string, number>();
  for (const s of sketches) {
    const want = chainOf(s.letter)[0]!;
    if (!hues.has(want)) hues.set(want, (new Set(hues.values()).size % 8) + 1);
    hues.set(s.letter, hues.get(want)!);
  }
  const sources = entries.map((e) => ({ n: e.n, waits: e.waits, from: e.from }));
  const keys: string[] = [];
  for (const e of entries) {
    for (const letter of e.from.flatMap(chainOf)) {
      const key = sketchKey(letter);
      if (!keys.includes(key)) keys.push(key);
    }
    keys.push(entryKey(e.n));
  }
  const ready = entries.filter((e) => e.state === "ready");
  return {
    id: fixture,
    name: fixture === "long" ? "Hundred more cast members" : "Sketch, brief and arc records",
    projectDir: SPIKE_PROJECT,
    landed: joined.size,
    total: entries.length,
    landedText: `${joined.size} of ${entries.length} landed`,
    atRest: false,
    entries,
    sketches,
    tiles: entries.map((e) => ({
      n: e.n,
      waits: e.waits,
      from: e.from,
      state: e.state,
      elsewhere: e.where === "elsewhere" ? true : undefined,
      track: e.track ?? undefined,
      label: `${e.label ?? e.title} · ${e.title} · ${e.state}`,
    })),
    seals: sketches.map((s) => ({ letter: s.letter, want: s.want })),
    keys,
    heads: new Map(sketches.map((s) => [s.letter, headsOf(s.letter, sources)])),
    hues,
    chains,
    now: entries.find((e) => e.where === "here") ?? null,
    elsewhere: [],
    next: ready[0] ?? null,
    nextMore: Math.max(0, ready.length - 1),
    keeper: keeperAt(fixture),
  };
}


// ---------------------------------------------------------------------------
// The host's parts, stood in for
// ---------------------------------------------------------------------------

/** Stand-in for the host's verb row: the arc's next step, its view, its housekeeping. */
function verbsOf(entry: Entry): React.ReactNode {
  const words =
    entry.state === "running" ? ["Changes", "Unbind", "Discard"] : entry.state === "ready" ? ["Start"] : [];
  if (words.length === 0) return null;
  return words.map((w, i) => (
    <TugPushButton key={w} size="2xs" subtype="text" emphasis={i === 0 ? "outlined" : "ghost"}>
      {w}
    </TugPushButton>
  ));
}

/** A press the spike draws and does nothing with. */
const nothing = (): void => {};

type View = CycleView;

// ---------------------------------------------------------------------------
// The section
// ---------------------------------------------------------------------------

const FIXTURE_ITEMS: TugChoiceItem[] = [
  { value: "long", label: "Long run, 9 of 10 landed" },
  { value: "short", label: "Short cycle, every state" },
];


const LETTERS_ITEMS: TugChoiceItem[] = [
  { value: "follows", label: "Sketch B follows A" },
  { value: "proposed", label: "B proposed as its own want" },
  { value: "own", label: "B confirmed as its own want" },
];

// How a cycle's header is set apart from the rows around it. Each is a
// treatment of the shipped header, drawn by this spike's stylesheet alone.
const HEAD_ITEMS: TugChoiceItem[] = [
  { value: "now", label: "As shipped: large name, pill label" },
  { value: "band", label: "Tinted band" },
  { value: "icon", label: "Icon tile" },
  { value: "bar", label: "Rule and side bar" },
  { value: "card", label: "Each cycle a card" },
];

// How a cycle on the sidebar card is drawn as one thing with parts. The card
// ships the tray; the spine is the other design kept, drawn by this spike's
// stylesheet alone.
const WHOLE_ITEMS: TugChoiceItem[] = [
  { value: "now", label: "As shipped: a tray of parts" },
  { value: "spine", label: "Spine and branches" },
];

export function CycleSurfaces(): React.ReactElement {
  const [fixture, setFixture] = useState<Fixture>("long");
  const [letters, setLetters] = useState<Letters>("follows");
  // The view is each surface's own, kept apart from the cycle it draws: the
  // sidebar card has one, and each Session card has one.
  const [viewShade, setViewShade] = useState<View>("active");
  const [viewRail, setViewRail] = useState<View>("active");
  // Which of the keeper's changes have been opened. It belongs to the cycle,
  // so opening a row on one surface clears its mark on the other.
  const [seen, setSeen] = useState<ReadonlySet<string>>(NO_PICKS);
  const markSeen = React.useCallback(
    (ids: readonly string[]) => setSeen((prev) => new Set([...prev, ...ids])),
    [],
  );
  const viewShadeId = useId();
  // Click, then adjust: how long the host holds still, and how long it moves.
  const [beat, setBeat] = useState("300");
  const [move, setMove] = useState("350");
  const beatId = useId();
  const moveId = useId();
  const beatMs = beat === "off" ? null : Number(beat);
  // A change of view changes the height of the surface's top, so it waits
  // out the beat as well: each host holds it for its own beat, and then the
  // view and the host's height change in one frame.
  const holdShade = useRef<HoldChange | null>(null);
  const holdRail = useRef<HoldChange | null>(null);
  const afterBeat = React.useCallback((hold: React.RefObject<HoldChange | null>, change: () => void): void => {
    if (hold.current === null) change();
    else hold.current(change);
  }, []);
  // The proposal's two buttons set the control that draws its standing.
  const answer = React.useCallback((_letter: string, to: Letters) => setLetters(to), []);
  const viewRailId = useId();
  const fixtureId = useId();
  const lettersId = useId();
  // The header treatment, and the second cycle stacked under the first on
  // the rail, which is where one cycle has to be told from the next.
  const [head, setHead] = useState("now");
  const headId = useId();
  const [whole, setWhole] = useState("now");
  const wholeId = useId();
  const [viewBelow, setViewBelow] = useState<View>("active");
  const viewBelowId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [fixtureId]: (v) => setFixture(v as Fixture),
      [lettersId]: (v) => setLetters(v as Letters),
      [viewShadeId]: (v) => afterBeat(holdShade, () => setViewShade(v as View)),
      [viewRailId]: (v) => afterBeat(holdRail, () => setViewRail(v as View)),
      [beatId]: (v) => setBeat(v as string),
      [moveId]: (v) => setMove(v as string),
      [headId]: (v) => setHead(v as string),
      [wholeId]: (v) => setWhole(v as string),
      [viewBelowId]: (v) => setViewBelow(v as View),
    },
  });
  // The running arc is mid-plan, in this session.
  const read = useMemo(() => readCycle(fixture, "implementing", "here", letters), [fixture, letters]);
  useEffect(() => seedArcRecords(read, fixture), [read, fixture]);
  const otherFixture: Fixture = fixture === "long" ? "short" : "long";
  const readBelow = useMemo(() => readCycle(otherFixture, "implementing", "elsewhere", "follows"), [otherFixture]);
  useEffect(() => seedArcRecords(readBelow, otherFixture), [readBelow, otherFixture]);
  const resetKey = `${fixture}-${letters}`;
  return (
    <ResponderScope>
      <div
        className="sp-cyc"
        data-head={head}
        data-whole={whole}
        style={{ "--sp-cyc-move": `${move}ms` } as React.CSSProperties}
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <div className="sp-cyc-controls">
          <TugChoiceGroup items={FIXTURE_ITEMS} value={fixture} senderId={fixtureId} size="sm" />
          <TugChoiceGroup items={LETTERS_ITEMS} value={letters} senderId={lettersId} size="sm" />
          <TugPushButton size="sm" subtype="text" emphasis="ghost" onClick={() => setSeen(NO_PICKS)}>
            Make the keeper's changes new again
          </TugPushButton>
        </div>
        <div className="sp-cyc-controls">
          <TugChoiceGroup items={BEAT_ITEMS} value={beat} senderId={beatId} size="sm" />
          <TugChoiceGroup items={MOVE_ITEMS} value={move} senderId={moveId} size="sm" />
        </div>
        <div className="sp-cyc-controls">
          <TugChoiceGroup items={HEAD_ITEMS} value={head} senderId={headId} size="sm" />
        </div>
        <div className="sp-cyc-controls">
          <TugChoiceGroup items={WHOLE_ITEMS} value={whole} senderId={wholeId} size="sm" />
        </div>
        <div className="sp-cyc-hosts">
          <figure className="sp-cyc-host sp-cyc-host-shade">
            <figcaption>Session card · the cycle shade grows upward into the transcript</figcaption>
            <ShadeHost beat={beatMs} move={Number(move)} resetKey={resetKey} holdRef={holdShade}>
              {(adjust) => (
                <CycleSurface key={`${fixture}-${letters}`} read={read} host="shade" view={viewShade} viewId={viewShadeId} seen={seen} onSeen={markSeen} onAll={() => afterBeat(holdShade, () => setViewShade("all"))} verbs={verbsOf} onStart={nothing} onOpenSession={nothing} onProposal={answer} {...(adjust !== undefined ? { adjust } : {})} />
              )}
            </ShadeHost>
          </figure>
          <figure className="sp-cyc-host">
            <figcaption>Sidebar rail · the card takes height from its neighbours</figcaption>
            <RailHost beat={beatMs} move={Number(move)} resetKey={resetKey} holdRef={holdRail}>
              {(adjust) => (
                <>
                  <CycleSurface key={`${fixture}-${letters}`} read={read} host="rail" view={viewRail} viewId={viewRailId} seen={seen} onSeen={markSeen} onAll={() => afterBeat(holdRail, () => setViewRail("all"))} verbs={verbsOf} onStart={nothing} onOpenSession={nothing} onProposal={answer} {...(adjust !== undefined ? { adjust } : {})} />
                  <CycleSurface key={`below-${otherFixture}`} read={readBelow} host="rail" view={viewBelow} viewId={viewBelowId} seen={seen} onSeen={markSeen} onAll={() => setViewBelow("all")} verbs={verbsOf} onStart={nothing} onOpenSession={nothing} onProposal={answer} {...(adjust !== undefined ? { adjust } : {})} />
                </>
              )}
            </RailHost>
          </figure>
        </div>
      </div>
    </ResponderScope>
  );
}
