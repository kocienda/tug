
/**
 * spike-cycle-glance.tsx — how little can the two cycle surfaces show and
 * still say, at a glance, where every cycle stands?
 *
 * The shipped surfaces draw each arc three times (its map tile, its row, the
 * NOW line), each sketch twice (its seal, its row with a line of its text),
 * and give every cycle a filter of its own. This spike draws the same cycles
 * with no new concept and far fewer parts. Second round, one drawing for
 * each surface:
 *
 *   - **The sidebar card is a ledger, and a cycle is two lines.** The first
 *     is the cycle: its name, its project, its sketches as seals, how much
 *     has landed. The second is the arc in hand: its number, its complete
 *     track, and its phase. The chevron opens the cycle to a line for every
 *     arc. No map, no sketch rows, no NOW and NEXT, no filter.
 *   - **The Session card's shade is the map.** The map is the only drawing
 *     of the cycle, and one line under it is the arc in hand, with its title
 *     and its complete track. A press on a tile puts that arc on the line.
 *
 * The margins are a policy, stated once in the stylesheet: a surface sets its
 * gutter, its number column, its indent and its gap, and every part reads
 * them. The sidebar card spends nothing on an indent; the shade has the width
 * to stand an opened arc's steps under the arc's title.
 *
 * Two rules hold on both. A press on an arc opens its steps and nothing
 * else. A sketch is a seal; a press on it raises the sketch's text in a
 * popover over the surface, and no sketch text is ever drawn inline.
 *
 * The fixture is the three cycles on the user's card on 2026-11-30, with a
 * waiting arc and a fourth cycle added so ready and waiting are on the page.
 * Nothing here sends a frame.
 */

import "./spike.css";
import "./spike-cycle-glance.css";

import React, { useId, useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";

import type { SpikeDef } from "./spike-registry";
import { ArcPhaseMark, arcPhaseWord } from "@/components/tugways/arc-phase-mark";
import { ArcStepItems } from "@/components/tugways/arc-step-list";
import { CycleEntryMark } from "@/components/tugways/cycle-entry-mark";
import { CycleMap, type CycleMapSketch, type CycleMapTile } from "@/components/tugways/cycle-map";
import { entryKey, NO_PICKS, sketchKey } from "@/components/tugways/cycle-map-layout";
import { CycleSeal } from "@/components/tugways/cycle-seal";
import { arcTrackModel, TugArcTrack, type ArcTrackModel } from "@/components/tugways/tug-arc-track";
import { TugChoiceGroup, type TugChoiceItem } from "@/components/tugways/tug-choice-group";
import { TugMarkdownText } from "@/components/tugways/tug-markdown-text";
import {
  TugPopover,
  TugPopoverAnchor,
  TugPopoverContent,
  TugPopoverTrigger,
} from "@/components/tugways/tug-popover";
import { TugPopupListFrame, TugPopupListScroller } from "@/components/tugways/tug-popup-list";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { SessionIdentityView } from "@/components/tugways/cards/session-identity";
import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import type { ArcStep } from "@/lib/changeset-types";
import { useSessionIdentity } from "@/lib/session-identity";
import { openCitedSession } from "@/lib/session-open";
import { sessionNameStore } from "@/lib/session-name-store";
import { sessionTagStore } from "@/lib/session-tag-store";

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

type ArcState = "joined" | "running" | "ready" | "waiting";

/** The sessions running the fixture's arcs, named so each draws as its own atom. */
const WHALE = "0a11ce00-0000-4000-8000-0000000c61a1";
const RILL = "0a11ce00-0000-4000-8000-0000000c61a2";
const CROWD = "0a11ce00-0000-4000-8000-0000000c61a3";
sessionNameStore.setName(WHALE, "message bar");
sessionTagStore.setTag(WHALE, "useful-whale");
sessionNameStore.setName(RILL, "script view");
sessionTagStore.setTag(RILL, "blond-rill");
sessionNameStore.setName(CROWD, "reading shades");
sessionTagStore.setTag(CROWD, "zany-crowd");

interface Arc {
  n: number;
  title: string;
  /** The arc's name, once one has opened. */
  arc?: string;
  /** The id of the session running it. */
  session?: string;
  state: ArcState;
  waits: readonly number[];
  from: readonly string[];
  steps: readonly ArcStep[];
  track?: ArcTrackModel;
}

interface Sketch {
  letter: string;
  follows?: string;
  versions: number;
  want: string;
  /** The sketch's text, markdown. Only ever drawn in the popover. */
  text: string;
}

interface Cycle {
  id: string;
  name: string;
  project: string;
  sketches: readonly Sketch[];
  arcs: readonly Arc[];
}

/** `done` closed steps, then one in progress (unless all are closed), then pending. */
function steps(titles: readonly string[], done: number): ArcStep[] {
  return titles.map((title, i) => ({
    title,
    status: i < done ? "done" : i === done ? "in progress" : "pending",
  }));
}

function running(name: string, list: readonly ArcStep[]): ArcTrackModel {
  const dir = `/spike/.tug/arcs/${name}`;
  const closed = list.every((s) => s.status === "done");
  return arcTrackModel({
    documents: { brief: `${dir}/brief.md`, plan: `${dir}/plan.md` },
    arcKind: "planned",
    arc: { stage: closed ? "audit" : "implement" },
    stage: closed ? "built" : "implementing",
    steps: list,
    holdersBusy: true,
  });
}

const landed = (n: number, title: string, arc: string, count: number, waits: number[] = []): Arc => ({
  n,
  title,
  arc,
  state: "joined",
  waits,
  from: ["A"],
  steps: steps(
    Array.from({ length: count }, (_, i) => `Step ${i + 1} of ${title.toLowerCase()}`),
    count,
  ),
});

const MESSAGE_STEPS = steps(
  [
    "BarMessage and the rule for which message wins",
    "MessageBar replaces ErrorBar",
    "Every sender names its kind",
    "Check every kind in the running app",
  ],
  0,
);

const SCRIPT_STEPS = steps(
  [
    "The script's document model",
    "Parse a script into scenes",
    "Shots under a scene",
    "The Script view's outline",
    "Edit a shot in place",
    "Reorder shots by drag",
    "A shot's duration",
    "The breakdown's totals",
    "Export the shot list",
    "Undo across the view",
    "Keyboard walk of the outline",
    "Empty and error states",
    "Docs say what landed",
  ],
  2,
);

const Z2_STEPS = steps(
  [
    "A reading knows its shade's box",
    "The context reading fills",
    "The cost reading fills",
    "The rate reading fills",
    "Check each at the slim width",
  ],
  5,
);

const CYCLES: readonly Cycle[] = [
  {
    id: "message-bar",
    name: "Stage message bar",
    project: "liven",
    sketches: [
      {
        letter: "A",
        versions: 1,
        want: "Let the bar over the Stage show what kind of message it carries",
        text:
          "Let the bar over the Stage show what kind of message it carries, so a confirmation never looks like something went wrong.\n\n" +
          "- A message has a kind: error, caution, confirmation, note\n" +
          "- The bar wears the kind's tone and icon\n" +
          "- When two messages want the bar, one rule says which wins",
      },
    ],
    arcs: [
      {
        n: 1,
        title: "The Stage's message bar says what kind of message it is",
        arc: "liven-message-bar",
        session: WHALE,
        state: "running",
        waits: [],
        from: ["A"],
        steps: MESSAGE_STEPS,
        track: running("liven-message-bar", MESSAGE_STEPS),
      },
    ],
  },
  {
    id: "script",
    name: "Script breakdown",
    project: "liven",
    sketches: [
      {
        letter: "A",
        versions: 2,
        want: "Break a script down into the shots a video needs",
        text:
          "Break a script down into the shots a video needs, and work on the breakdown in Liven itself.\n\n" +
          "- A script is scenes; a scene is shots\n" +
          "- The breakdown is a document Liven opens and edits\n" +
          "- The shot list exports for the people who shoot it",
      },
    ],
    arcs: [
      landed(1, "The Script: a breakdown's model", "liven-script-model", 5),
      landed(2, "The Script: reading a script file", "liven-script-read", 4, [1]),
      landed(3, "The Script: scenes on the Stage", "liven-script-scenes", 6, [2]),
      {
        n: 4,
        title: "The Script: a breakdown's script written in Liven, with its shots",
        arc: "liven-script-view",
        session: RILL,
        state: "running",
        waits: [3],
        from: ["A"],
        steps: SCRIPT_STEPS,
        track: running("liven-script-view", SCRIPT_STEPS),
      },
    ],
  },
  {
    id: "shades",
    name: "Status item shades",
    project: "tug",
    sketches: [
      {
        letter: "A",
        versions: 3,
        want: "Make every status item under the transcript open a shade",
        text:
          "Make every status item under the transcript open a shade that pushes the transcript up, in place of a popover over it.\n\n" +
          "- One shade host under the transcript\n" +
          "- Each status item names the reading its shade holds\n" +
          "- A second press lowers the shade",
      },
      {
        letter: "B",
        follows: "A",
        versions: 1,
        want: "Make each status reading fill the shade it now stands in",
        text:
          "Make each status reading fill the shade it now stands in, instead of sitting at popover size in a larger box.\n\n" +
          "- A reading is told its shade's box\n" +
          "- Charts take the width; lists take the height",
      },
    ],
    arcs: [
      { ...landed(1, "Z1 status items open shades", "z1-status-shades", 6), from: ["A"] },
      {
        n: 2,
        title: "Z2 readings fill their shade",
        arc: "z2-reading-shades-fill",
        session: CROWD,
        state: "running",
        waits: [1],
        from: ["B"],
        steps: Z2_STEPS,
        track: running("z2-reading-shades-fill", Z2_STEPS),
      },
      {
        n: 3,
        title: "Z3 a shade remembers its height",
        state: "waiting",
        waits: [2],
        from: ["B"],
        steps: [],
      },
    ],
  },
  {
    id: "glance",
    name: "Cycle card, simplified",
    project: "tug",
    sketches: [
      {
        letter: "A",
        versions: 1,
        want: "Cut the Cycles & Arcs card down to what a glance needs",
        text:
          "Cut the Cycles & Arcs card down to what a glance needs.\n\n" +
          "- One drawing of each arc\n" +
          "- A press on an arc shows its steps\n" +
          "- A sketch is read in an overlay, never inline",
      },
    ],
    arcs: [
      { n: 1, title: "The card draws each arc once", state: "ready", waits: [], from: ["A"], steps: [] },
      { n: 2, title: "The shade takes the same rows", state: "waiting", waits: [1], from: ["A"], steps: [] },
    ],
  },
];

const landedCount = (cycle: Cycle): number => cycle.arcs.filter((a) => a.state === "joined").length;

/** The arc a glance at the cycle should land on: the running one, else the ready one. */
function inHand(cycle: Cycle): Arc | null {
  return (
    cycle.arcs.find((a) => a.state === "running") ?? cycle.arcs.find((a) => a.state === "ready") ?? null
  );
}

// ---------------------------------------------------------------------------
// Shared parts
// ---------------------------------------------------------------------------

/** A sketch's text, as the popover shows it. The only place sketch text is drawn. */
function SketchReading({ sketch }: { sketch: Sketch }): React.ReactElement {
  return (
    <div className="sp-cg-sketch">
      <div className="sp-cg-sketch-head">
        <CycleSeal letter={sketch.letter} />
        <span className="sp-cg-sketch-word">Sketch</span>
        <span className="sp-cg-quiet">
          {sketch.versions === 1 ? "1 version" : `${sketch.versions} versions`}
          {sketch.follows !== undefined ? ` · follows ${sketch.follows}` : ""}
        </span>
      </div>
      <TugMarkdownText text={sketch.text} />
    </div>
  );
}

/** A sketch as a seal that presses: the popover with its text hangs from it. */
function SketchSeal({ sketch }: { sketch: Sketch }): React.ReactElement {
  return (
    <TugPopover>
      <TugPopoverTrigger>
        <button type="button" className="sp-cg-seal" aria-label={`Sketch ${sketch.letter}: ${sketch.want}`}>
          <CycleSeal letter={sketch.letter} />
        </button>
      </TugPopoverTrigger>
      <TugPopoverContent side="bottom" align="end" className="sp-cg-pop">
        <SketchReading sketch={sketch} />
      </TugPopoverContent>
    </TugPopover>
  );
}

/**
 * How an arc stands, at the trailing edge of its line. A running arc is its
 * complete track, every phase and every step, then its phase's glyph and word.
 */
function ArcMark({ arc }: { arc: Arc }): React.ReactElement {
  if (arc.state === "waiting") {
    return <span className="sp-cg-quiet sp-cg-mark">after {arc.waits.join(", ")}</span>;
  }
  if (arc.state === "running" && arc.track !== undefined) {
    return (
      <span className="sp-cg-mark sp-cg-run">
        <TugArcTrack model={arc.track} />
        <ArcPhaseMark model={arc.track} />
        <span className="sp-cg-word">{arcPhaseWord(arc.track)}</span>
      </span>
    );
  }
  return (
    <span className="sp-cg-mark">
      <CycleEntryMark state={arc.state} size="row" name={arc.arc} />
    </span>
  );
}

/**
 * A session, as the atom it is everywhere else. One press goes to it, by the
 * shipped act: its card is brought forward, or the session is seated.
 */
function SessionChip({ session }: { session: string }): React.ReactElement {
  const identity = useSessionIdentity(session);
  return (
    <SessionIdentityView
      identity={identity}
      tier="chip"
      arc={false}
      tooltip={false}
      onOpen={() => openCitedSession(session)}
    />
  );
}

/** What a press on an arc opens: its steps, and the one thing to do with it. */
function ArcOpen({ arc, titled }: { arc: Arc; titled: boolean }): React.ReactElement {
  return (
    <div className="sp-cg-open">
      {titled ? <span className="sp-cg-open-title">{arc.title}</span> : null}
      {arc.steps.length > 0 ? (
        <TugPopupListFrame kind="item" layout="inline">
          <TugPopupListScroller>
            <ArcStepItems steps={arc.steps} live={arc.state === "running"} />
          </TugPopupListScroller>
        </TugPopupListFrame>
      ) : (
        <span className="sp-cg-quiet">No steps yet: its plan is written when it starts.</span>
      )}
      <div className="sp-cg-open-foot">
        <span className="sp-cg-atoms">
          {arc.arc !== undefined ? <TugArcAtom name={arc.arc} /> : null}
          {arc.session !== undefined ? <SessionChip session={arc.session} /> : null}
        </span>
        {arc.state === "ready" ? (
          <TugPushButton size="2xs" subtype="text" emphasis="outlined">
            Start
          </TugPushButton>
        ) : arc.state === "running" ? (
          <TugPushButton size="2xs" subtype="text" emphasis="ghost">
            Stop
          </TugPushButton>
        ) : null}
      </div>
    </div>
  );
}

/**
 * One arc, one line. Pressed, its steps open under it. `wide` is a line with
 * room for a running arc's title beside its track; a narrow line gives the
 * room to the track, and the title heads the steps instead.
 */
function ArcLine({
  arc,
  wide,
  open,
  onToggle,
}: {
  arc: Arc;
  wide: boolean;
  open: boolean;
  onToggle: () => void;
}): React.ReactElement {
  const titled = wide || arc.state !== "running";
  return (
    <div className="sp-cg-arc" data-state={arc.state} data-open={open ? "true" : undefined}>
      <button
        type="button"
        className="sp-cg-arc-line"
        aria-expanded={open}
        aria-label={titled ? undefined : `${arc.n}. ${arc.title}`}
        title={titled ? undefined : arc.title}
        onClick={onToggle}
      >
        <span className="sp-cg-n">{arc.n}</span>
        {titled ? <span className="sp-cg-title">{arc.title}</span> : null}
        <ArcMark arc={arc} />
      </button>
      {open ? <ArcOpen arc={arc} titled={!titled} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The sidebar card: a ledger, two lines a cycle
// ---------------------------------------------------------------------------

function LedgerCycle({ cycle }: { cycle: Cycle }): React.ReactElement {
  // Whether the cycle shows a line for every arc, or only the one in hand.
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const hand = inHand(cycle);
  const lines = all ? cycle.arcs : hand !== null ? [hand] : [];
  const toggle = (n: number): void => setOpen((was) => (was === n ? null : n));
  return (
    <section className="sp-cg-cycle">
      <div className="sp-cg-head">
        <span className="sp-cg-name">{cycle.name}</span>
        <span className="sp-cg-project">{cycle.project}</span>
        {cycle.sketches.map((s) => (
          <SketchSeal key={s.letter} sketch={s} />
        ))}
        <button
          type="button"
          className="sp-cg-all"
          aria-expanded={all}
          aria-label={all ? "Show only the arc in hand" : "Show every arc"}
          onClick={() => setAll((v) => !v)}
        >
          <span className="sp-cg-count">
            {landedCount(cycle)}/{cycle.arcs.length}
          </span>
          <ChevronRight size={12} data-open={all ? "true" : undefined} aria-hidden />
        </button>
      </div>
      <div className="sp-cg-lines">
        {lines.length > 0 ? (
          lines.map((a) => (
            <ArcLine key={a.n} arc={a} wide={false} open={open === a.n} onToggle={() => toggle(a.n)} />
          ))
        ) : (
          <span className="sp-cg-quiet sp-cg-rest">Every arc has landed</span>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The Session card's shade: the map, and the arc in hand
// ---------------------------------------------------------------------------

function MapShade({ cycle }: { cycle: Cycle }): React.ReactElement {
  // The arc the line under the map names. Null: the one in hand.
  const [picked, setPicked] = useState<number | null>(null);
  const [steps, setSteps] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  const tiles: CycleMapTile[] = useMemo(
    () =>
      cycle.arcs.map((a) => ({
        n: a.n,
        waits: a.waits,
        from: a.from,
        state: a.state,
        ...(a.track !== undefined ? { track: a.track } : {}),
        label: `${a.title} · ${a.state}`,
      })),
    [cycle],
  );
  const sketches: CycleMapSketch[] = useMemo(
    () =>
      cycle.sketches.map((s) => ({
        letter: s.letter,
        want: s.want,
        ...(s.follows !== undefined ? { follows: s.follows } : {}),
      })),
    [cycle],
  );
  const shown = cycle.arcs.find((a) => a.n === picked) ?? inHand(cycle);
  const sketch = cycle.sketches.find((s) => s.letter === reading) ?? null;
  const chosen = useMemo(
    () => (shown !== null && picked !== null ? new Set([entryKey(shown.n)]) : NO_PICKS),
    [shown, picked],
  );
  const press = (key: string): void => {
    const letter = cycle.sketches.find((s) => sketchKey(s.letter) === key)?.letter;
    if (letter !== undefined) {
      setReading(letter);
      return;
    }
    const arc = cycle.arcs.find((a) => entryKey(a.n) === key);
    if (arc === undefined) return;
    if (shown?.n === arc.n) setSteps((v) => !v);
    else {
      setPicked(arc.n);
      setSteps(true);
    }
  };
  return (
    <section className="sp-cg-cycle">
      <div className="sp-cg-head">
        <span className="sp-cg-name">{cycle.name}</span>
        <span className="sp-cg-project">{cycle.project}</span>
        <span className="sp-cg-count">
          {landedCount(cycle)}/{cycle.arcs.length}
        </span>
      </div>
      <TugPopover open={sketch !== null} onOpenChange={(o) => (o ? undefined : setReading(null))}>
        <TugPopoverAnchor>
          <div className="sp-cg-map">
            <CycleMap
              tiles={tiles}
              sketches={sketches}
              size="full"
              wrap
              chosen={chosen}
              onPress={press}
              onClear={() => {
                setPicked(null);
                setSteps(false);
              }}
            />
          </div>
        </TugPopoverAnchor>
        <TugPopoverContent side="bottom" align="start" className="sp-cg-pop">
          {sketch !== null ? <SketchReading sketch={sketch} /> : null}
        </TugPopoverContent>
      </TugPopover>
      {shown !== null ? (
        <div className="sp-cg-lines">
          <ArcLine arc={shown} wide open={steps} onToggle={() => setSteps((v) => !v)} />
        </div>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// The spike
// ---------------------------------------------------------------------------

const CYCLE_ITEMS: TugChoiceItem[] = CYCLES.map((c) => ({ value: c.id, label: c.name }));

function Frame({
  label,
  says,
  kind,
  children,
}: {
  label: string;
  says: string;
  kind: "rail" | "shade";
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <figure className="sp-cg-frame" data-kind={kind}>
      <figcaption>
        <strong>{label}</strong>
        <span>{says}</span>
      </figcaption>
      <div className="sp-cg-card">{children}</div>
    </figure>
  );
}

function SpikeCycleGlance(): React.ReactElement {
  const [shade, setShade] = useState("script");
  const shadeId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [shadeId]: (v) => setShade(v as string) },
  });
  const cycle = CYCLES.find((c) => c.id === shade) ?? CYCLES[0]!;
  return (
    <ResponderScope>
      <div className="sp-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="sp-section">
          <h2 className="sp-section-title">A ledger on the sidebar card, the map on the Session card's shade</h2>
          <div className="sp-cg-frames">
            <Frame
              kind="rail"
              label="Sidebar card · ledger"
              says="A cycle is two lines: the cycle, then the arc in hand with its whole track. The chevron shows every arc."
            >
              {CYCLES.map((c) => (
                <LedgerCycle key={c.id} cycle={c} />
              ))}
            </Frame>
            <div className="sp-cg-column">
              <div className="sp-cg-controls">
                <TugChoiceGroup items={CYCLE_ITEMS} value={shade} senderId={shadeId} size="sm" />
              </div>
              <Frame
                kind="shade"
                label="Session card shade · map"
                says="The map is the only drawing of the cycle. The line under it is the arc in hand; a tile puts its arc there."
              >
                <MapShade key={cycle.id} cycle={cycle} />
              </Frame>
            </div>
          </div>
        </section>
      </div>
    </ResponderScope>
  );
}

export const spike: SpikeDef = {
  name: "cycle-glance",
  title: "Cycle Glance",
  blurb: "How little can the Cycles & Arcs card and the cycle shade show and still say where every cycle stands?",
  icon: "ScanEye",
  size: {
    min: { width: 480, height: 420 },
    preferred: { width: 1180, height: 900 },
  },
  component: () => <SpikeCycleGlance />,
};
