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
 * This section draws the one design: a single component, `CycleSurface`,
 * renders both hosts from the same rows. The host changes only the density
 * (the map's size, the row's padding and type) and the fold control's verb
 * (the shade lowers, the card folds).
 *
 * Every piece is a shipped component: `CycleMap` (with `TugArcTrack fit` on
 * the running tile), `CycleSeal`, `CycleWaits`, `CycleOnlyBar`,
 * `TugListRow`, `TugArcAtom`, `TugAtomRef`,
 * `ArcStepItems`, `ArcLifecycleMark` and the session chip. The verb row is a
 * stand-in for `ArcVerbRow`. Nothing here sends a frame.
 *
 * It also draws sketch lineage. Every sketch has a letter. A sketch written
 * in a later conversation on the same work follows an earlier one and wears
 * its colour; a sketch that is a want of its own has a colour of its own.
 * The map draws the link between a sketch and the one it follows, and the
 * colour runs down the wires to the arcs. `LineageMap` stands in for
 * `CycleMap` with those two additions. The "second sketch" control draws
 * one sketch in each standing it can have.
 *
 * And it draws what the cycle keeper did, on the thing it changed. An act
 * hangs on its sketch or its arc as a mark, with the reason and the turns it
 * rests on in the open row; a change nobody has opened yet is new, and the
 * footer says so. Work that landed on no list says that, a brief older than
 * work that landed since is flagged, and a run that failed or a change that
 * was refused is one footer line. The keeper has no row of its own.
 */

import "./spike-cycle-surfaces.css";
import "@/components/tugways/cycle-map.css";

import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Bot, Check, ChevronDown, ChevronRight, ChevronUp, ListX, Play, TriangleAlert, X } from "lucide-react";

import { ArcLifecycleLine } from "@/components/tugways/arc-lifecycle-line";
import { ArcLifecycleMark } from "@/components/tugways/arc-lifecycle-mark";
import { ArcStepItems } from "@/components/tugways/arc-step-list";
import { recordBody } from "@/components/tugways/cards/session-arc-record";
import { cycleListView, pressCycleAsset, pressCycleRow } from "@/components/tugways/cards/session-cycle-shade-model";
import { SessionIdentityView } from "@/components/tugways/cards/session-identity";
import type { CycleMapSketch, CycleMapTile } from "@/components/tugways/cycle-map";
import {
  CYCLE_MAP_MEASURES,
  cycleMapGeometry,
  entryKey,
  headsOf,
  layoutCycleMap,
  NO_PICKS,
  sealCycleMap,
  sketchKey,
  type CycleMapSize,
} from "@/components/tugways/cycle-map-layout";
import { CycleOnlyBar } from "@/components/tugways/cycle-only-bar";
import { CycleSeal } from "@/components/tugways/cycle-seal";
import { CycleWaits } from "@/components/tugways/cycle-waits";
import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import { arcTrackModel, TugArcTrack, type ArcTrackModel } from "@/components/tugways/tug-arc-track";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugChoiceGroup, type TugChoiceItem } from "@/components/tugways/tug-choice-group";
import { TugListRow } from "@/components/tugways/tug-list-row";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import type { ArcStep } from "@/lib/changeset-types";
import { sessionNameStore } from "@/lib/session-name-store";
import { useSessionIdentity } from "@/lib/session-identity";
import { sessionTagStore } from "@/lib/session-tag-store";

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

type EntryState = "joined" | "running" | "ready" | "waiting" | "dropped";

interface Entry {
  n: number;
  /** The arc's own name, as the list that stated it called it. */
  label: string;
  /** Its brief's title. */
  title: string;
  arc?: string;
  brief: string;
  waits: number[];
  from: string[];
  state: EntryState;
  session?: string;
  note?: string;
  /** True for work that landed in the run without any list having named it. */
  unlisted?: boolean;
}

/** One place a sketch was written from: a turn of a session, and what was said there. */
interface Source {
  session: string;
  turn: number;
  said: string;
}


/** A sketch's own text as it stood earlier. */
interface Version {
  id: string;
  want: string;
  text: string;
  when: string;
  source: Source;
}

interface Sketch {
  letter: string;
  want: string;
  text: string;
  when?: string;
  sources?: readonly Source[];
  /** Its text as it stood before, newest first. */
  versions?: readonly Version[];
  /** The letter of the sketch this one follows. Absent, it is a want of its own. */
  follows?: string;
  /** The model's reason for proposing it as a want of its own. */
  proposed?: string;
  /** When the user confirmed that proposal. */
  confirmed?: string;
}

/** One change the keeper made, and the sketch or arc it made it to. */
interface Act {
  id: string;
  /** The key of the row it changed: a sketch's or an entry's. */
  on: string;
  /** The words the row's mark wears. */
  mark: string;
  what: string;
  why: string;
  when: string;
  evidence: readonly Source[];
}

/** Something the user told the keeper not to do again, kept on what it concerns. */
interface Pin {
  on: string;
  /** What the keeper will no longer do, as a sentence. */
  holds: string;
  source: Source;
}

/** Unlisted work that landed since a brief still ahead was last changed. */
interface Stale {
  landed: readonly number[];
  /** The entries ahead whose briefs are older than that. */
  ahead: readonly number[];
}

/** The keeper's last run, when something in it went wrong. */
interface Run {
  when: string;
  /** Why the whole run failed, when it did. */
  failed?: string;
  /** Each change it returned that was dropped or refused. */
  rejected: readonly { what: string; reason: string }[];
}

interface Keeper {
  acts: readonly Act[];
  pins: readonly Pin[];
  stale?: Stale;
  run?: Run;
}

const SKETCHES: readonly Sketch[] = [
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

const LONG_SKETCHES: readonly Sketch[] = [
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

function longEntries(where: Where): Entry[] {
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
    } satisfies Entry;
  });
}

function entriesAt(fixture: Fixture, where: Where): Entry[] {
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

/** The one projection both hosts read: the rows, the tiles and the seals. */
interface CycleRead {
  name: string;
  landedText: string;
  entries: readonly Entry[];
  sketches: readonly Sketch[];
  tiles: readonly CycleMapTile[];
  seals: readonly CycleMapSketch[];
  keys: readonly string[];
  track: ArcTrackModel;
  steps: readonly ArcStep[];
  heads: ReadonlyMap<string, readonly number[]>;
  /** Each sketch's colour, by letter: its own, or that of the want it follows. */
  hues: ReadonlyMap<string, number>;
  /** Each sketch's line back to its want, the want first and itself last. */
  chains: ReadonlyMap<string, readonly string[]>;
  /** What the keeper did to this cycle, and what it could not do. */
  keeper: Keeper;
}

/**
 * The standing of the cycle's second sketch. `follows`: it follows A and
 * wears A's colour. `proposed`: it follows A, and the model proposes it as a
 * want of its own. `own`: the user confirmed that, so it has its own colour.
 */
type Letters = "follows" | "proposed" | "own";

function lineageAt(base: readonly Sketch[], letters: Letters): readonly Sketch[] {
  const a = base[0];
  const b = base[1];
  if (a === undefined || b === undefined) return base;
  if (letters === "own") return [a, { ...b, confirmed: b.when }];
  return [a, { ...b, follows: a.letter, proposed: letters === "proposed" ? b.proposed : undefined }];
}

function readCycle(fixture: Fixture, moment: Moment, where: Where, letters: Letters): CycleRead {
  const track = trackAt(moment, fixture);
  const sketches = lineageAt(fixture === "long" ? LONG_SKETCHES : SKETCHES, letters);
  const entries = entriesAt(fixture, where);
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
  const joined = new Set(entries.filter((e) => e.state === "joined").map((e) => e.n));
  const sources = entries.map((e) => ({ n: e.n, waits: e.waits, from: e.from }));
  const keys: string[] = [];
  for (const e of entries) {
    for (const letter of e.from.flatMap(chainOf)) {
      const key = sketchKey(letter);
      if (!keys.includes(key)) keys.push(key);
    }
    keys.push(entryKey(e.n));
  }
  return {
    name: fixture === "long" ? "Hundred more cast members" : "Sketch, brief and arc records",
    landedText: `${joined.size} of ${entries.length} landed`,
    entries,
    sketches,
    tiles: entries.map((e) => ({
      n: e.n,
      waits: e.waits,
      from: e.from,
      state: e.state,
      elsewhere: e.state === "running" && where === "elsewhere" ? true : undefined,
      track: e.state === "running" ? track : undefined,
      label: `${e.label} · ${e.title} · ${e.state}`,
    })),
    seals: sketches.map((s) => ({ letter: s.letter, want: s.want })),
    keys,
    track,
    steps: stepsAt(moment, fixture),
    heads: new Map(sketches.map((s) => [s.letter, headsOf(s.letter, sources)])),
    hues,
    chains,
    keeper: keeperAt(fixture),
  };
}

// ---------------------------------------------------------------------------
// The one surface
// ---------------------------------------------------------------------------

type Host = "shade" | "rail";

function SessionChip({ session }: { session: string }): React.ReactElement {
  const identity = useSessionIdentity(session);
  return <SessionIdentityView identity={identity} tier="chip" arc={false} tooltip={false} onOpen={() => {}} />;
}

/** Stand-in for `ArcVerbRow`: the arc's next step, its view, its housekeeping. */
function Verbs({ entry }: { entry: Entry }): React.ReactElement | null {
  const words =
    entry.state === "running"
      ? ["Changes", "Unbind", "Discard"]
      : entry.state === "ready"
        ? ["Start"]
        : [];
  if (words.length === 0) return null;
  return (
    <span className="sp-cyc-verbs">
      {words.map((w, i) => (
        <TugPushButton
          key={w}
          size="2xs"
          subtype="text"
          emphasis={i === 0 ? "outlined" : "ghost"}
          onClick={(e) => e?.stopPropagation()}
        >
          {w}
        </TugPushButton>
      ))}
    </span>
  );
}

/** One source of a sketch: who, which turn, and the words said there. */
function SourceLine({ source }: { source: Source }): React.ReactElement {
  return (
    <span className="sp-cyc-line">
      <SessionChip session={source.session} />
      <span className="sp-cyc-quiet">{`turn ${source.turn}`}</span>
      {source.said !== "" ? <span className="sp-cyc-said">{`“${source.said}”`}</span> : null}
    </span>
  );
}

/**
 * What a row needs to know to mark the keeper's work: which of its changes
 * have been opened, and whether the view is the full one. In the pending and
 * active views a change already seen draws no mark; a new one always does.
 */
const KeeperSight = React.createContext<{ seen: ReadonlySet<string>; all: boolean }>({ seen: NO_PICKS, all: true });

/**
 * One flag on a row: an icon and a few words, at the row's own reading size,
 * in a tone that says what kind of thing it is. `fresh` is a keeper change
 * nobody has opened; `stale` is a brief that may need another look; `quiet`
 * is a plain fact.
 */
function Flag({
  tone,
  icon,
  children,
}: {
  tone: "fresh" | "stale" | "quiet";
  icon: React.ReactNode;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <span className="sp-cyc-flag" data-tone={tone}>
      {icon}
      {children}
    </span>
  );
}

/** The closed row's mark for the keeper's changes to the row at `on`. */
function KeeperMark({ read, on }: { read: CycleRead; on: string }): React.ReactElement | null {
  const { seen, all } = React.useContext(KeeperSight);
  const acts = read.keeper.acts.filter((a) => a.on === on);
  const fresh = acts.some((a) => !seen.has(a.id));
  if (acts.length === 0 || (!fresh && !all)) return null;
  return (
    <Flag tone={fresh ? "fresh" : "quiet"} icon={<Bot size={14} aria-hidden />}>
      {fresh ? <span className="sp-cyc-flag-new">New</span> : null}
      {acts[0]!.mark}
    </Flag>
  );
}

/**
 * How an entry stands, at the trailing edge: the arc's lifecycle mark at the
 * reading size while it runs, and a word otherwise. The shipped
 * `CycleEntryMark` draws these at the strip's size, which is too small to
 * read on a row; the promoted surface draws them at this size.
 */
function StateMark({ entry, read }: { entry: Entry; read: CycleRead }): React.ReactElement | null {
  if (entry.state === "waiting") return null;
  if (entry.state === "running") {
    return <ArcLifecycleMark model={read.track} name={entry.arc ?? entry.title} size="read" showWord />;
  }
  const word = entry.state === "joined" ? "Joined" : entry.state === "ready" ? "Ready" : "Dropped";
  return (
    <span className="sp-cyc-state" data-state={entry.state}>
      {entry.state === "ready" ? <Play size={13} aria-hidden /> : entry.state === "joined" ? <Check size={14} aria-hidden /> : null}
      {word}
    </span>
  );
}

/** A sketch row's flags, on a line of their own under its want: a proposal waiting on you, and the keeper's mark. */
function SketchFlags({
  read,
  sketchKey: key,
  proposed,
}: {
  read: CycleRead;
  sketchKey: string;
  proposed: boolean;
}): React.ReactElement | null {
  const mark = <KeeperMark read={read} on={key} />;
  const { seen, all } = React.useContext(KeeperSight);
  const acts = read.keeper.acts.filter((a) => a.on === key);
  const marked = acts.length > 0 && (all || acts.some((a) => !seen.has(a.id)));
  if (!proposed && !marked) return null;
  return (
    <span className="sp-cyc-line sp-cyc-flags">
      {proposed ? (
        <Flag tone="stale" icon={<TriangleAlert size={14} aria-hidden />}>
          Own line proposed
        </Flag>
      ) : null}
      {mark}
    </span>
  );
}

/** The open row's account of the keeper: what it did here and why, and what it was told. */
function KeeperBlocks({ read, on }: { read: CycleRead; on: string }): React.ReactElement | null {
  const acts = read.keeper.acts.filter((a) => a.on === on);
  const pins = read.keeper.pins.filter((p) => p.on === on);
  if (acts.length === 0 && pins.length === 0) return null;
  return (
    <>
      {acts.map((act) => (
        <span key={act.id} className="sp-cyc-block">
          <span className="sp-cyc-eyebrow">Keeper</span>
          <span className="sp-cyc-line">
            {act.what}
            <span className="sp-cyc-quiet">{act.when}</span>
          </span>
          <span className="sp-cyc-line sp-cyc-quiet">{act.why}</span>
          {act.evidence.map((source) => (
            <SourceLine key={`${source.session}-${source.turn}`} source={source} />
          ))}
        </span>
      ))}
      {pins.map((pin) => (
        <span key={pin.holds} className="sp-cyc-block">
          <span className="sp-cyc-eyebrow">You told the keeper</span>
          <SourceLine source={pin.source} />
          <span className="sp-cyc-line sp-cyc-quiet">{pin.holds}</span>
        </span>
      ))}
    </>
  );
}

/** The corner dot a map mark wears: a keeper change not yet opened, or a brief gone stale. */
function dotOf(read: CycleRead, seen: ReadonlySet<string>, key: string, n?: number): "fresh" | "stale" | undefined {
  if (read.keeper.acts.some((a) => a.on === key && !seen.has(a.id))) return "fresh";
  return n !== undefined && read.keeper.stale?.ahead.includes(n) ? "stale" : undefined;
}

/** What a stale brief's flag says: the unlisted arcs that landed since it was last changed. */
const staleWord = (stale: Stale): string =>
  `Brief predates ${stale.landed.length === 1 ? "arc" : "arcs"} ${stale.landed.join(", ")}`;

/** A sketch's colour: the series tone of the want it belongs to. */
const hueStyle = (hue: number | undefined): React.CSSProperties =>
  hue === undefined
    ? {}
    : ({ "--tugx-sp-cyc-hue": `var(--tug7-element-chart-fill-normal-series${hue}-rest)` } as React.CSSProperties);

/** A sketch's seal, ringed in its want's colour. */
function Seal({ letter, read }: { letter: string; read: CycleRead }): React.ReactElement {
  return <CycleSeal className="sp-cyc-hued" letter={letter} style={hueStyle(read.hues.get(letter))} />;
}

/** A sketch named from another's open row. A press opens its own row. */
function SketchLink({
  word,
  sketch,
  read,
  onSketch,
}: {
  word: string;
  sketch: Sketch;
  read: CycleRead;
  onSketch: (letter: string) => void;
}): React.ReactElement {
  return (
    <button type="button" className="sp-cyc-related-press" onClick={() => onSketch(sketch.letter)}>
      <span className="sp-cyc-eyebrow">{word}</span>
      <Seal letter={sketch.letter} read={read} />
      <span className="sp-cyc-related-want">{sketch.want}</span>
    </button>
  );
}

/** One earlier version of a sketch's text. A press opens it whole, in place. */
function VersionRow({
  version,
  n,
  open,
  onToggle,
}: {
  version: Version;
  n: number;
  open: boolean;
  onToggle: () => void;
}): React.ReactElement {
  return (
    <div className="sp-cyc-related" data-open={open || undefined}>
      <button type="button" className="sp-cyc-related-press" aria-expanded={open} onClick={onToggle}>
        <span className="sp-cyc-eyebrow">{`Version ${n}`}</span>
        <span className="sp-cyc-related-want">{version.want}</span>
        {open ? <ChevronUp size={12} aria-hidden /> : <ChevronDown size={12} aria-hidden />}
      </button>
      <span className="sp-cyc-line">
        <SessionChip session={version.source.session} />
        <span className="sp-cyc-quiet">{`turn ${version.source.turn}`}</span>
        <span className="sp-cyc-quiet">{version.when}</span>
      </span>
      {open ? <div className="sp-cyc-related-body">{recordBody(version.text)}</div> : null}
    </div>
  );
}

function SketchRow({
  sketch,
  read,
  heads,
  open,
  host,
  versionsOpen,
  onVersion,
  onSketch,
  onLetters,
  onChoose,
}: {
  sketch: Sketch;
  read: CycleRead;
  heads: readonly number[];
  open: boolean;
  host: Host;
  /** The earlier versions opened whole. */
  versionsOpen: ReadonlySet<string>;
  onVersion: (id: string) => void;
  /** Open another sketch's row. */
  onSketch: (letter: string) => void;
  onLetters: (letters: Letters) => void;
  onChoose: (key: string) => void;
}): React.ReactElement {
  const key = sketchKey(sketch.letter);
  const versions = sketch.versions ?? [];
  const parent = read.sketches.find((s) => s.letter === sketch.follows);
  const followers = read.sketches.filter((s) => s.follows === sketch.letter);
  const proposed = parent !== undefined && sketch.proposed !== undefined;
  return (
    <div className="sp-cyc-asset" data-kind="sketch" data-open={open || undefined}>
      <TugListRow
        variant="flush"
        density={host === "rail" ? "compact" : undefined}
        selected={open}
        trailing={
          heads.length > 0 ? (
            <CycleWaits label="Heads" items={heads.map((n) => ({ n, met: true }))} checks={false} />
          ) : undefined
        }
        trailingReveal="always"
        onClick={() => onChoose(key)}
      >
        <span className="sp-cyc-content">
          <span className="sp-cyc-title">
            <span className="sp-cyc-eyebrow">Sketch</span>
            <Seal letter={sketch.letter} read={read} />
            {parent !== undefined ? (
              <>
                <span className="sp-cyc-eyebrow">Follows</span>
                <Seal letter={parent.letter} read={read} />
              </>
            ) : null}
            {versions.length > 0 ? <span className="sp-cyc-count">{`${versions.length + 1} versions`}</span> : null}
          </span>
          {open ? null : <span className="sp-cyc-want">{sketch.want}</span>}
          <SketchFlags read={read} sketchKey={key} proposed={proposed} />
        </span>
      </TugListRow>
      {open ? (
        <div className="sp-cyc-sketch-body">
          {recordBody(sketch.text)}
          {proposed && parent !== undefined ? (
            <div className="sp-cyc-block">
              <span className="sp-cyc-eyebrow">Proposed as a want of its own</span>
              <span className="sp-cyc-line sp-cyc-quiet">{sketch.proposed}</span>
              <span className="sp-cyc-line">
                <TugPushButton size="2xs" subtype="text" emphasis="outlined" onClick={() => onLetters("own")}>
                  Give it its own line
                </TugPushButton>
                <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => onLetters("follows")}>
                  {`Keep following ${parent.letter}`}
                </TugPushButton>
              </span>
            </div>
          ) : sketch.confirmed !== undefined && sketch.proposed !== undefined ? (
            <div className="sp-cyc-block">
              <span className="sp-cyc-eyebrow">A want of its own because</span>
              <span className="sp-cyc-line">{sketch.proposed}</span>
              <span className="sp-cyc-line sp-cyc-quiet">{`Proposed by the model. You confirmed it, ${sketch.confirmed}.`}</span>
            </div>
          ) : null}
          {sketch.sources !== undefined && sketch.sources.length > 0 ? (
            <div className="sp-cyc-block">
              <span className="sp-cyc-eyebrow">Written from</span>
              {sketch.sources.map((source) => (
                <SourceLine key={`${source.session}-${source.turn}`} source={source} />
              ))}
            </div>
          ) : null}
          <KeeperBlocks read={read} on={key} />
          {parent !== undefined || followers.length > 0 ? (
            <div className="sp-cyc-block">
              <span className="sp-cyc-eyebrow">Lineage</span>
              {parent !== undefined ? <SketchLink word="Follows" sketch={parent} read={read} onSketch={onSketch} /> : null}
              {followers.map((s) => (
                <SketchLink key={s.letter} word="Followed by" sketch={s} read={read} onSketch={onSketch} />
              ))}
            </div>
          ) : null}
          {versions.length > 0 ? (
            <div className="sp-cyc-block">
              <span className="sp-cyc-eyebrow">Earlier versions</span>
              {versions.map((version, i) => (
                <VersionRow
                  key={version.id}
                  version={version}
                  n={versions.length - i}
                  open={versionsOpen.has(version.id)}
                  onToggle={() => onVersion(version.id)}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Stand-in for `CycleMap` with the two things lineage adds: a link from a
 * sketch to the one it follows, and each want's colour on its seals, on the
 * wires out of them, and as a bar on the arcs that came from it. It lays
 * out with the map's own layout and draws with the map's own classes. This
 * is one row of it; `LineageMap` wraps a long run into several.
 */
function LineageMapRow({
  read,
  tiles,
  size,
  chosen,
  onPress,
  onClear,
}: {
  read: CycleRead;
  /** The tiles of this row. */
  tiles: readonly CycleMapTile[];
  size: CycleMapSize;
  chosen: ReadonlySet<string>;
  onPress: (key: string, shift: boolean) => void;
  onClear: () => void;
}): React.ReactElement {
  const { geometry, letters } = useMemo(() => {
    const here = new Set(tiles.flatMap((t) => t.from));
    const sealed = sealCycleMap(
      tiles,
      read.sketches.map((s) => s.letter).filter((letter) => here.has(letter)),
    );
    const sealOf = new Map([...sealed.letters].map(([n, letter]) => [letter, n]));
    const followsOf = new Map(read.sketches.map((s) => [s.letter, s.follows]));
    // A following sketch is seated after the one it follows, as an entry is
    // seated after what it waits on.
    const entries = sealed.entries.map((e) => {
      const letter = sealed.letters.get(e.n);
      const parent = letter !== undefined ? followsOf.get(letter) : undefined;
      const seal = parent !== undefined ? sealOf.get(parent) : undefined;
      return seal !== undefined ? { ...e, waits: [...e.waits, seal] } : e;
    });
    return { geometry: cycleMapGeometry(layoutCycleMap(entries), size), letters: sealed.letters };
  }, [read, tiles, size]);
  const byN = new Map(tiles.map((t) => [t.n, t]));
  const { seen } = React.useContext(KeeperSight);
  // A tile's colour comes from the whole cycle's record of it: a row drops
  // the seal of a tile that only continues a run, never its colour.
  const fromOf = new Map(read.tiles.map((t) => [t.n, t.from]));
  const boxOf = new Map(geometry.boxes.map((b) => [b.n, b]));
  const wantOf = new Map(read.sketches.map((s) => [s.letter, s.want]));

  const planeRef = useRef<HTMLDivElement>(null);
  const pointedRef = useRef<number | null>(null);
  const chosenTile = chosen.size === 1 ? (tiles.find((t) => chosen.has(entryKey(t.n)))?.n ?? null) : null;
  const chosenRef = useRef(chosenTile);
  chosenRef.current = chosenTile;
  const light = (): void => {
    const plane = planeRef.current;
    if (plane === null) return;
    const hot = pointedRef.current ?? chosenRef.current;
    for (const wire of plane.querySelectorAll<SVGGElement>(".tug-cycle-map-wire")) {
      if (hot !== null && wire.dataset.to === String(hot)) wire.setAttribute("data-hot", "");
      else wire.removeAttribute("data-hot");
    }
  };
  useLayoutEffect(light);

  return (
    <div
      className="tug-cycle-map sp-cyc-map"
      data-size={size}
      onClick={(e) => {
        if (!(e.target as Element).closest("button")) onClear();
      }}
    >
      <div
        ref={planeRef}
        className="tug-cycle-map-plane"
        data-filtering={chosen.size > 1 || undefined}
        style={{ width: geometry.width, height: geometry.height }}
      >
        <svg className="tug-cycle-map-wires" width={geometry.width} height={geometry.height} aria-hidden>
          {geometry.strokes.map((stroke) => {
            // A wire into a seal stops at the column's edge; a seal stands at
            // its column's far side, so the link runs on to it.
            const seal = stroke.to < 0 ? boxOf.get(stroke.to) : undefined;
            const y = seal !== undefined ? seal.top + seal.height / 2 : 0;
            const path = seal !== undefined ? `${stroke.path} L ${seal.left - 5} ${y}` : stroke.path;
            const head =
              seal !== undefined
                ? `M ${seal.left} ${y} L ${seal.left - 6} ${y - 3.5} L ${seal.left - 6} ${y + 3.5} Z`
                : stroke.head;
            const letter = letters.get(stroke.from);
            return (
              <g
                key={`${stroke.from}-${stroke.to}`}
                className="tug-cycle-map-wire"
                data-to={stroke.to}
                data-sketch={stroke.from < 0 || undefined}
                data-lineage={stroke.to < 0 || undefined}
                data-met={byN.get(stroke.from)?.state === "joined" || undefined}
                style={letter !== undefined ? hueStyle(read.hues.get(letter)) : undefined}
              >
                <path className="tug-cycle-map-wire-line" d={path} />
                <path className="tug-cycle-map-wire-head" d={head} />
              </g>
            );
          })}
        </svg>
        {geometry.boxes.map((box) => {
          const place = { left: box.left, top: box.top, width: box.width, height: box.height };
          if (box.seal) {
            const letter = letters.get(box.n)!;
            const key = sketchKey(letter);
            return (
              <TugTooltip key={box.n} content={wantOf.get(letter) ?? `Sketch ${letter}`}>
                <button
                  type="button"
                  className="tug-cycle-map-seal sp-cyc-hued"
                  data-chosen={chosen.has(key) || undefined}
                  aria-label={`Sketch ${letter}`}
                  style={{ ...place, ...hueStyle(read.hues.get(letter)) }}
                  onClick={(e) => onPress(key, e.shiftKey)}
                >
                  {letter}
                  <span className="sp-cyc-dot" data-kind={dotOf(read, seen, key)} aria-hidden="true" />
                </button>
              </TugTooltip>
            );
          }
          const tile = byN.get(box.n)!;
          const key = entryKey(tile.n);
          const hues = [...new Set((fromOf.get(tile.n) ?? []).map((letter) => read.hues.get(letter)))];
          return (
            <TugTooltip key={box.n} content={tile.label}>
              <button
                type="button"
                className="tug-cycle-map-tile"
                data-state={tile.state}
                data-chosen={chosen.has(key) || undefined}
                data-elsewhere={tile.elsewhere === true || undefined}
                aria-label={`${tile.n}, ${tile.label}`}
                style={place}
                onClick={(e) => onPress(key, e.shiftKey)}
                onPointerEnter={() => {
                  pointedRef.current = tile.n;
                  light();
                }}
                onPointerLeave={() => {
                  pointedRef.current = null;
                  light();
                }}
              >
                <span className="tug-cycle-map-tile-number">{tile.n}</span>
                <span className="tug-cycle-map-tile-mark">
                  {tile.state === "joined" ? (
                    <Check size={14} aria-hidden />
                  ) : tile.state === "ready" ? (
                    <Play size={12} aria-hidden />
                  ) : tile.state === "dropped" ? (
                    <X size={12} aria-hidden />
                  ) : tile.state === "running" && tile.track !== undefined ? (
                    <TugArcTrack model={tile.track} fit />
                  ) : null}
                </span>
                <span className="sp-cyc-map-hues" aria-hidden="true">
                  {hues.map((hue) => (
                    <span key={hue ?? 0} style={hueStyle(hue)} />
                  ))}
                </span>
                <span className="sp-cyc-dot" data-kind={dotOf(read, seen, key, tile.n)} aria-hidden="true" />
              </button>
            </TugTooltip>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The map, wrapped to its host's width. A row after the first opens with the
 * tile its run continues from, drawn again, so the wire into the row is the
 * real one; a tile that only continues a run keeps its colour and drops its
 * seal, which stands on the row where its sketch's first arc is.
 */
function LineageMap(props: {
  read: CycleRead;
  size: CycleMapSize;
  chosen: ReadonlySet<string>;
  onPress: (key: string, shift: boolean) => void;
  onClear: () => void;
}): React.ReactElement {
  const { read, size } = props;
  const ref = useRef<HTMLDivElement>(null);
  const [perRow, setPerRow] = useState(4);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    const d = CYCLE_MAP_MEASURES[size];
    // One column is kept for a row's seal or its carried tile.
    const fit = (): void => setPerRow(Math.max(2, Math.floor((el.clientWidth - d.pad * 2) / d.colW) - 1));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [size]);
  const rows = useMemo(() => {
    const byN = new Map(read.tiles.map((t) => [t.n, t]));
    const out: CycleMapTile[][] = [];
    for (let i = 0; i < read.tiles.length; i += perRow) {
      const slice = read.tiles.slice(i, i + perRow);
      const here = new Set(slice.map((t) => t.n));
      const carried = [...new Set(slice.flatMap((t) => t.waits).filter((w) => !here.has(w)))]
        .map((w) => byN.get(w))
        .filter((t): t is CycleMapTile => t !== undefined)
        .map((t) => ({ ...t, waits: [], from: [] }));
      out.push([...carried, ...slice.map((t) => (i === 0 || t.waits.length === 0 ? t : { ...t, from: [] }))]);
    }
    return out;
  }, [read, perRow]);
  return (
    <div ref={ref} className="sp-cyc-map-rows">
      {rows.map((tiles, i) => (
        <LineageMapRow key={i} {...props} tiles={tiles} />
      ))}
    </div>
  );
}

function EntryRow({
  entry,
  read,
  open,
  host,
  onSketch,
  onChoose,
}: {
  entry: Entry;
  read: CycleRead;
  open: boolean;
  host: Host;
  /** Open the row of a sketch this entry came from. */
  onSketch: (letter: string) => void;
  onChoose: (key: string) => void;
}): React.ReactElement {
  const key = entryKey(entry.n);
  const joined = new Set(read.entries.filter((e) => e.state === "joined").map((e) => e.n));
  const carried = entry.arc !== undefined && (entry.state === "running" || entry.state === "joined");
  // The sketches it came from, each as its line back to its want. A closed
  // row says so only when that line has more than one sketch in it.
  const chains = entry.from.map((letter) => read.chains.get(letter) ?? [letter]);
  const through = chains.some((chain) => chain.length > 1);
  const { seen, all } = React.useContext(KeeperSight);
  const stale = read.keeper.stale?.ahead.includes(entry.n) ? read.keeper.stale : undefined;
  const marked = all || read.keeper.acts.some((a) => a.on === key && !seen.has(a.id));
  // What the keeper found or did here: always shown when it needs a look,
  // and in the full view otherwise.
  const marks =
    stale !== undefined || entry.unlisted === true || (marked && read.keeper.acts.some((a) => a.on === key)) ? (
      <span className="sp-cyc-line sp-cyc-flags">
        {stale !== undefined ? (
          <Flag tone="stale" icon={<TriangleAlert size={14} aria-hidden />}>
            {staleWord(stale)}
          </Flag>
        ) : null}
        {entry.unlisted === true ? (
          <Flag tone="quiet" icon={<ListX size={14} aria-hidden />}>
            On no list
          </Flag>
        ) : null}
        <KeeperMark read={read} on={key} />
      </span>
    ) : null;
  const from = (
    <span className="sp-cyc-line">
      <span className="sp-cyc-eyebrow">From</span>
      {chains.map((chain) => (
        <span key={chain.join("")} className="sp-cyc-chain">
          {chain.map((letter, i) => (
            <React.Fragment key={letter}>
              {i > 0 ? <ChevronRight size={12} aria-hidden /> : null}
              <span
                role="link"
                tabIndex={0}
                className="sp-cyc-seal-link"
                onClick={(e) => {
                  e.stopPropagation();
                  onSketch(letter);
                }}
              >
                <Seal letter={letter} read={read} />
              </span>
            </React.Fragment>
          ))}
        </span>
      ))}
    </span>
  );
  const facts =
    carried || entry.session !== undefined ? (
      <span className="sp-cyc-line">
        {carried ? <TugArcAtom name={entry.arc!} /> : null}
        {entry.state === "running" && entry.session !== undefined ? <SessionChip session={entry.session} /> : null}
      </span>
    ) : null;
  const waits =
    entry.state === "waiting" && entry.waits.length > 0 ? (
      <span className="sp-cyc-line">
        <CycleWaits label="Waits on" items={entry.waits.map((n) => ({ n, met: joined.has(n) }))} />
      </span>
    ) : null;
  const sentence =
    entry.state === "joined"
      ? "Landed. Its rounds and commit stay on record."
      : entry.state === "dropped"
        ? "Dropped. Starting its brief again brings it back."
        : entry.state === "ready"
          ? "Ready to start: everything it waits on has landed."
          : entry.state === "waiting"
            ? "Waiting on the entries above."
            : read.steps.length === 0
              ? "Devising its plan. Its steps appear once the plan is written."
              : null;
  return (
    <div className="sp-cyc-asset" data-kind="entry" data-state={entry.state} data-open={open || undefined}>
      <TugListRow
        variant="flush"
        density={host === "rail" ? "compact" : undefined}
        selected={open}
        trailing={<StateMark entry={entry} read={read} />}
        trailingReveal="always"
        onClick={() => onChoose(key)}
      >
        <span className="sp-cyc-content">
          <span className="sp-cyc-title">
            <span className="sp-cyc-eyebrow">Arc</span>
            <span className="sp-cyc-number">{entry.n}</span>
            <span className="sp-cyc-label">{entry.label}</span>
            <span className="sp-cyc-headline sp-cyc-quiet">{entry.title}</span>
          </span>
          {facts !== null || waits !== null || marks !== null || through || open ? (
            <span className="sp-cyc-facts">
              {facts}
              {waits}
              {marks}
              {through || open ? from : null}
              {open ? (
                <>
                  {entry.state === "running" && read.steps.length > 0 ? (
                    <span className="sp-cyc-steps">
                      <ArcStepItems steps={read.steps} live />
                    </span>
                  ) : sentence !== null ? (
                    <span className="sp-cyc-line sp-cyc-quiet">{sentence}</span>
                  ) : null}
                  <span className="sp-cyc-line">
                    <TugAtomRef entity={{ kind: "file", path: entry.brief }} />
                  </span>
                  {entry.note !== undefined ? <span className="sp-cyc-line sp-cyc-note">{entry.note}</span> : null}
                  {stale !== undefined ? (
                    <span className="sp-cyc-line sp-cyc-note">
                      {`Arc ${stale.landed.join(", ")} landed on no list after this brief was last changed. The brief may need another look.`}
                    </span>
                  ) : null}
                  {entry.unlisted === true ? (
                    <span className="sp-cyc-line sp-cyc-quiet">No list named this arc. It is not counted in the run.</span>
                  ) : null}
                  <KeeperBlocks read={read} on={key} />
                  <Verbs entry={entry} />
                </>
              ) : null}
            </span>
          ) : null}
        </span>
      </TugListRow>
    </div>
  );
}

function Footer({
  read,
  host,
  onShow,
}: {
  read: CycleRead;
  host: Host;
  /** Open the rows the keeper changed and nobody has looked at. */
  onShow: (keys: readonly string[]) => void;
}): React.ReactElement {
  const running = read.entries.find((e) => e.state === "running");
  const ready = read.entries.find((e) => e.state === "ready");
  const here = running !== undefined && running.session === KEEPER;
  const { seen } = React.useContext(KeeperSight);
  const fresh = read.keeper.acts.filter((a) => !seen.has(a.id));
  const run = read.keeper.run;
  // The keeper speaks here only when something went wrong or something is
  // new. A cycle it tended cleanly, all of it seen, has no line.
  const trouble =
    run?.failed !== undefined
      ? `Its last run failed: ${run.failed}`
      : run !== undefined && run.rejected.length > 0
        ? `Could not make ${run.rejected.length === 1 ? "a change" : `${run.rejected.length} changes`}. ${run.rejected[0]!.what}: ${run.rejected[0]!.reason}.`
        : undefined;
  return (
    <div className="sp-cyc-footer" data-host={host}>
      <div className="sp-cyc-footer-line">
        <span className="sp-cyc-eyebrow sp-cyc-footer-word">Now</span>
        {here && running !== undefined ? (
          <span className="sp-cyc-footer-what">
            <span className="sp-cyc-label">{running.label}</span>
            <ArcLifecycleMark model={read.track} name={running.arc ?? ""} size="read" showWord />
          </span>
        ) : (
          <span className="sp-cyc-quiet">
            {host === "rail" ? "The followed session runs nothing here" : "This session runs nothing here"}
          </span>
        )}
      </div>
      <div className="sp-cyc-footer-line">
        <span className="sp-cyc-eyebrow sp-cyc-footer-word">Next</span>
        {ready !== undefined ? (
          <span className="sp-cyc-footer-what">
            <span className="sp-cyc-label">{ready.label}</span>
            <TugPushButton size="2xs" subtype="text" emphasis="outlined" icon={<Play size={12} />}>
              Start
            </TugPushButton>
          </span>
        ) : (
          <span className="sp-cyc-quiet">Nothing is ready until an arc lands</span>
        )}
      </div>
      {trouble !== undefined ? (
        <div className="sp-cyc-footer-line">
          <span className="sp-cyc-eyebrow sp-cyc-footer-word">Keeper</span>
          <span className="sp-cyc-footer-what sp-cyc-note">{trouble}</span>
        </div>
      ) : null}
      {fresh.length > 0 ? (
        <div className="sp-cyc-footer-line">
          <span className="sp-cyc-eyebrow sp-cyc-footer-word">{trouble === undefined ? "Keeper" : ""}</span>
          <span className="sp-cyc-footer-what">
            <span className="sp-cyc-footer-told">
              {fresh.length === 1 ? fresh[0]!.what : `${fresh[0]!.what}, and ${fresh.length - 1} more`}
            </span>
            <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => onShow(fresh.map((a) => a.on))}>
              Show
            </TugPushButton>
          </span>
        </div>
      ) : null}
    </div>
  );
}


/**
 * What a surface shows of a cycle. `pending` is everything still to land:
 * the active entries and the ones that wait behind them. `active` is the
 * part of that which is moving now.
 */
type View = "all" | "pending" | "active";

const VIEW_ITEMS: TugChoiceItem[] = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "active", label: "Active" },
];

/** An entry that is live: someone is working it, or someone could start it now. */
const isLive = (e: Entry): boolean => e.state === "running" || e.state === "ready";

/** The entries next up: waiting, and on nothing but arcs that are running now. */
function nextUp(entries: readonly Entry[]): Set<number> {
  const byN = new Map(entries.map((e) => [e.n, e]));
  return new Set(
    entries
      .filter((e) => {
        if (e.state !== "waiting") return false;
        const open = e.waits.filter((n) => byN.get(n)?.state !== "joined");
        return open.length > 0 && open.every((n) => byN.get(n)?.state === "running");
      })
      .map((e) => e.n),
  );
}

/** The entries a view shows, in number order. */
function entriesIn(entries: readonly Entry[], view: View): Entry[] {
  if (view === "all") return [...entries];
  if (view === "pending") return entries.filter((e) => isLive(e) || e.state === "waiting");
  const next = nextUp(entries);
  return entries.filter((e) => isLive(e) || next.has(e.n));
}

/**
 * The map of the pending and active views, on one line: the sketches the
 * shown entries came from, what has landed as one count, each shown entry as
 * a tile, and whatever the view leaves out as one count. A running tile
 * holds its arc's whole line. A press on either count shows every asset.
 */
function FocusStrip({
  read,
  shown,
  chosen,
  onPress,
  onAll,
}: {
  read: CycleRead;
  shown: readonly Entry[];
  chosen: ReadonlySet<string>;
  onPress: (key: string) => void;
  onAll: () => void;
}): React.ReactElement {
  const landed = read.entries.filter((e) => e.state === "joined").length;
  const left = read.entries.filter((e) => e.state === "waiting").length - shown.filter((e) => e.state === "waiting").length;
  const next = nextUp(read.entries);
  const joined = new Set(read.entries.filter((e) => e.state === "joined").map((e) => e.n));
  const letters = read.sketches.filter((s) =>
    shown.some((e) => e.from.some((letter) => read.chains.get(letter)?.includes(s.letter))),
  );
  const { seen } = React.useContext(KeeperSight);
  return (
    <div className="sp-cyc-active">
      {letters.length > 0 ? (
        <>
          <span className="sp-cyc-seals">
            {letters.map((s) => (
              <TugTooltip key={s.letter} content={s.want}>
                <button
                  type="button"
                  className="sp-cyc-seal-press"
                  data-chosen={chosen.has(sketchKey(s.letter)) || undefined}
                  aria-label={`Sketch ${s.letter}`}
                  onClick={() => onPress(sketchKey(s.letter))}
                >
                  <Seal letter={s.letter} read={read} />
                  <span className="sp-cyc-dot" data-kind={dotOf(read, seen, sketchKey(s.letter))} aria-hidden="true" />
                </button>
              </TugTooltip>
            ))}
          </span>
          <span className="sp-cyc-wire" aria-hidden="true" />
        </>
      ) : null}
      {landed > 0 ? (
        <>
          <TugTooltip content={`${landed} landed. Show every asset`}>
            <button type="button" className="sp-cyc-stub" data-state="joined" onClick={onAll}>
              <Check size={12} aria-hidden />
              {landed}
            </button>
          </TugTooltip>
          <span className="sp-cyc-wire" aria-hidden="true" />
        </>
      ) : null}
      {shown.length > 0 ? (
        <span className="sp-cyc-live">
          {shown.map((e) => (
            <button
              key={e.n}
              type="button"
              className="sp-cyc-live-tile"
              data-state={e.state}
              data-chosen={chosen.has(entryKey(e.n)) || undefined}
              onClick={() => onPress(entryKey(e.n))}
            >
              <span className="sp-cyc-live-n">{e.n}</span>
              {e.state === "running" ? (
                <ArcLifecycleLine model={read.track} />
              ) : e.state === "ready" ? (
                <span className="sp-cyc-live-ready">
                  <Play size={12} aria-hidden />
                  Ready
                </span>
              ) : next.has(e.n) ? (
                <span className="sp-cyc-eyebrow">Next up</span>
              ) : (
                <CycleWaits label="Waits on" items={e.waits.map((n) => ({ n, met: joined.has(n) }))} />
              )}
              <span className="sp-cyc-dot" data-kind={dotOf(read, seen, entryKey(e.n), e.n)} aria-hidden="true" />
            </button>
          ))}
        </span>
      ) : (
        <span className="sp-cyc-quiet">Nothing is running or ready</span>
      )}
      {left > 0 ? (
        <>
          <span className="sp-cyc-wire" aria-hidden="true" />
          <TugTooltip content={`${left} more waiting. Show every asset`}>
            <button type="button" className="sp-cyc-stub" data-state="waiting" onClick={onAll}>
              +{left}
            </button>
          </TugTooltip>
        </>
      ) : null}
    </div>
  );
}

/** One line standing for the rows a view leaves out; a press shows them. */
function FoldRow({ text, onAll }: { text: string; onAll: () => void }): React.ReactElement {
  return (
    <button type="button" className="sp-cyc-fold-row" onClick={onAll}>
      <span className="sp-cyc-quiet">{text}</span>
      <span className="sp-cyc-eyebrow">Show all</span>
    </button>
  );
}

/** One cycle, on either host. Only density and the fold control's verb differ. */
function CycleSurface({
  read,
  host,
  view,
  viewId,
  seen,
  onSeen,
  onAll,
  onLetters,
}: {
  read: CycleRead;
  host: Host;
  /** The keeper's changes someone has opened. It is the cycle's, so both hosts share it. */
  seen: ReadonlySet<string>;
  onSeen: (ids: readonly string[]) => void;
  /** Which assets show. The host keeps it, so it outlasts the cycle drawn. */
  view: View;
  /** The sender the view's choice group reports as. */
  viewId: string;
  onAll: () => void;
  onLetters: (letters: Letters) => void;
}): React.ReactElement {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NO_PICKS);
  const [versionsOpen, setVersionsOpen] = useState<ReadonlySet<string>>(NO_PICKS);
  const [folded, setFolded] = useState(false);
  // A view holds its own rows, so a change of view closes whatever was open,
  // unless the change of view was made to open some.
  const opening = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    setChosen(opening.current ?? NO_PICKS);
    opening.current = null;
  }, [view]);
  const all = view === "all";
  // A change of the keeper's is new until its row has been opened.
  useEffect(() => {
    const ids = read.keeper.acts.filter((a) => chosen.has(a.on) && !seen.has(a.id)).map((a) => a.id);
    if (ids.length > 0) onSeen(ids);
  }, [chosen, read, seen, onSeen]);
  const sight = useMemo(() => ({ seen, all }), [seen, all]);
  const showChanged = (keys: readonly string[]): void => {
    const next = new Set(keys);
    if (all) setChosen(next);
    else {
      opening.current = next;
      onAll();
    }
  };
  const shown = entriesIn(read.entries, view);
  // The sketches stay in every view, for the entries the view shows: the work
  // in hand is read against what it was for.
  const shownKeys = new Set(shown.map((e) => entryKey(e.n)));
  for (const e of shown) {
    for (const letter of e.from.flatMap((l) => read.chains.get(l) ?? [l])) shownKeys.add(sketchKey(letter));
  }
  const list = cycleListView(
    read.keys.filter((key) => shownKeys.has(key)),
    chosen,
  );
  const landed = read.entries.filter((e) => e.state === "joined").length;
  const left = read.entries.filter((e) => e.state === "waiting").length - shown.filter((e) => e.state === "waiting").length;
  const entryByKey = new Map(read.entries.map((e) => [entryKey(e.n), e]));
  const sketchByKey = new Map(read.sketches.map((s) => [sketchKey(s.letter), s]));
  const choose = (key: string) => setChosen((prev) => pressCycleRow(prev, key));
  const toggleVersion = (id: string) =>
    setVersionsOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  // From an arc, or from a sketch, back along the lineage: the sketch's row
  // opens beside whatever is open.
  const openSketch = (letter: string) => setChosen((prev) => new Set([...prev, sketchKey(letter)]));
  const verb = host === "shade" ? "Lower the cycle" : folded ? "Show the map" : "Hide the map";
  return (
    <KeeperSight.Provider value={sight}>
    <div className="sp-cyc-surface" data-host={host} data-folded={folded || undefined}>
      <div className="sp-cyc-header">
        <div className="sp-cyc-header-row">
          <TugTooltip content={verb}>
            <TugPushButton
              size="xs"
              subtype="icon"
              emphasis="ghost"
              icon={host === "rail" && !folded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              aria-label={verb}
              onClick={() => (host === "rail" ? setFolded((f) => !f) : undefined)}
            />
          </TugTooltip>
          <span className="sp-cyc-eyebrow">Cycle</span>
          <span className="sp-cyc-name">{read.name}</span>
        </div>
        <div className="sp-cyc-header-row sp-cyc-header-sub">
          <span className="sp-cyc-landed">{read.landedText}</span>
          <span className="sp-cyc-spacer" />
          {folded ? null : <TugChoiceGroup items={VIEW_ITEMS} value={view} senderId={viewId} size="2xs" />}
        </div>
      </div>
      {folded ? (
        <div className="sp-cyc-strip" aria-hidden="true">
          {read.entries.map((e) => (
            <span key={e.n} data-state={e.state} />
          ))}
        </div>
      ) : (
        <>
          <div className="sp-cyc-well">
            {all ? (
              <LineageMap
                read={read}
                size={host === "shade" ? "full" : "compact"}
                chosen={chosen}
                onPress={(key, shift) => setChosen((prev) => pressCycleAsset(prev, key, shift))}
                onClear={() => setChosen(NO_PICKS)}
              />
            ) : (
              <FocusStrip read={read} shown={shown} chosen={chosen} onPress={choose} onAll={onAll} />
            )}
          </div>
          {list.narrowed ? (
            <CycleOnlyBar className="sp-cyc-only" count={chosen.size} onBack={() => setChosen(NO_PICKS)} />
          ) : null}
          <div className="sp-cyc-list">
            {!all && landed > 0 ? <FoldRow text={`${landed} landed`} onAll={onAll} /> : null}
            {list.shown.map((key) => {
              const entry = entryByKey.get(key);
              if (entry !== undefined) {
                return (
                  <EntryRow
                    key={key}
                    entry={entry}
                    read={read}
                    open={chosen.has(key)}
                    host={host}
                    onSketch={openSketch}
                    onChoose={choose}
                  />
                );
              }
              const sketch = sketchByKey.get(key);
              return sketch !== undefined ? (
                <SketchRow
                  key={key}
                  sketch={sketch}
                  read={read}
                  heads={read.heads.get(sketch.letter) ?? []}
                  open={chosen.has(key)}
                  host={host}
                  versionsOpen={versionsOpen}
                  onVersion={toggleVersion}
                  onSketch={openSketch}
                  onLetters={onLetters}
                  onChoose={choose}
                />
              ) : null;
            })}
            {!all && left > 0 ? <FoldRow text={`${left} more waiting`} onAll={onAll} /> : null}
          </div>
          <Footer read={read} host={host} onShow={showChanged} />
        </>
      )}
    </div>
    </KeeperSight.Provider>
  );
}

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
  const viewRailId = useId();
  const fixtureId = useId();
  const lettersId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [fixtureId]: (v) => setFixture(v as Fixture),
      [lettersId]: (v) => setLetters(v as Letters),
      [viewShadeId]: (v) => setViewShade(v as View),
      [viewRailId]: (v) => setViewRail(v as View),
    },
  });
  // The running arc is mid-plan, in this session.
  const read = useMemo(() => readCycle(fixture, "implementing", "here", letters), [fixture, letters]);
  return (
    <ResponderScope>
      <div className="sp-cyc" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <div className="sp-cyc-controls">
          <TugChoiceGroup items={FIXTURE_ITEMS} value={fixture} senderId={fixtureId} size="sm" />
          <TugChoiceGroup items={LETTERS_ITEMS} value={letters} senderId={lettersId} size="sm" />
          <TugPushButton size="sm" subtype="text" emphasis="ghost" onClick={() => setSeen(NO_PICKS)}>
            Make the keeper's changes new again
          </TugPushButton>
        </div>
        <div className="sp-cyc-hosts">
          <figure className="sp-cyc-host sp-cyc-host-shade">
            <figcaption>Session card · the cycle shade</figcaption>
            <div className="sp-cyc-shade-frame">
              <CycleSurface key={`${fixture}-${letters}`} read={read} host="shade" view={viewShade} viewId={viewShadeId} seen={seen} onSeen={markSeen} onAll={() => setViewShade("all")} onLetters={setLetters} />
            </div>
          </figure>
          <figure className="sp-cyc-host">
            <figcaption>Cycles &amp; Arcs sidebar card</figcaption>
            <div className="sp-cyc-rail-frame">
              <div className="sp-cyc-rail-title">Cycles &amp; Arcs</div>
              <CycleSurface key={`${fixture}-${letters}`} read={read} host="rail" view={viewRail} viewId={viewRailId} seen={seen} onSeen={markSeen} onAll={() => setViewRail("all")} onLetters={setLetters} />
            </div>
          </figure>
        </div>
      </div>
    </ResponderScope>
  );
}
