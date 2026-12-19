/**
 * spike-session-emblems.tsx — which hundred marks can tell every session on
 * the deck apart when each is drawn in a seal's ring?
 *
 * A session card is to wear an **emblem**: a small picture in the same ring an
 * arc's lane number wore (`TugSeal`, as the old lane seal sized it), given out
 * when the card is made, so a session can be picked out across every workspace
 * by its mark alone. This spike proposes the set and puts it under the
 * conditions that decide whether it works: the ring's real sizes, a crowd of
 * all hundred at once, the mark beside a lane number, and the pairs most likely
 * to be mistaken for each other.
 *
 * How the set was chosen. About three hundred lucide icons were drawn at 11px
 * in an 18px ring, and a mark was kept only when it passed four tests:
 *
 * 1. **It reads at 11px.** Interior detail is gone at that size, so the mark
 *    has to be carried by its outline.
 * 2. **It has one plain name.** "The anchor session" has to be sayable, and
 *    the name has to be the first one a reader would reach for.
 * 3. **It means nothing in the product already.** No lock, bell, gear, pin,
 *    flask or sparkle, and no letter, digit or typographic sign, which a seal
 *    already uses for a sketch's letter and an arc's lane number.
 * 4. **It is not a circle.** A round mark inside a round ring reads as a
 *    second ring, so compass, target, globe and the faces are out.
 *
 * Growing the set to a hundred relaxed two of those tests: the floor is 18px,
 * and the capsule and the atom draw the emblem bare, so a round mark no longer
 * reads as a second ring (Globe is the one round mark in the set). Then every
 * mark was drawn in the capsule beside every other, and one of each pair a
 * reader could mistake was replaced: Axe for Hammer, Feather for Leaf,
 * Lollipop for Shell, Kayak for Scissors, Turtle for Car, Drop for Flame,
 * Flower for Atom, Balloon for Bulb, Martini for Cone, Banana for Moon,
 * Carrot for Rocket, Helm for Snow, and others. A fifth test came out of it:
 *
 * 5. **It has no twin in the set.** Two marks that share a silhouette at
 *    14px are one mark, however different they are at 48px.
 *
 * The hundred stand in twenty families of five. The set now lives in the
 * product, in `@/lib/emblems`, which this spike draws from.
 *
 * @module spikes/spike-session-emblems
 */

import "./spike.css";
import "./spike-session-emblems.css";

import React, { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Hammer,
  Hourglass,
  IterationCw,
  MoreHorizontal,
  Play,
  Rocket,
  Shell,
  Star,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { sessionSessionPhaseVisual } from "@/lib/code-session-store/session-phase-visual";
import { TugArcSigil } from "@/components/tugways/tug-arc-sigil";
import { TugCommitAtom } from "@/components/tugways/tug-commit-atom";
import { TugSeal } from "@/components/tugways/tug-seal";
import {
  CycleMap,
  CycleMapTileFace,
  type CycleMapShelf,
  type CycleMapSketch,
  type CycleMapTile,
  type CycleMapTileState,
} from "@/components/tugways/cycle-surface/cycle-map";
import {
  CYCLE_MAP_MEASURES,
  cycleMapCols,
  cycleMapMeasuresFor,
  entryKey,
  type CycleMapMeasures,
} from "@/components/tugways/cycle-surface/cycle-map-layout";
import { CycleNameAtom } from "@/components/tugways/cycle-surface/cycle-name-atom";
import { TugAccordion, TugAccordionItem } from "@/components/tugways/tug-accordion";
import "@/components/tugways/cycle-surface/cycle-rail.css";
import { CycleEntryMark } from "@/components/tugways/cycle-surface/cycle-entry-mark";
import "@/components/tugways/cycle-surface/cycle-surface.css";
import "@/components/tugways/cycle-surface/cycle-arc-line.css";
import "@/components/tugways/cards/session-identity.css";
import { TugCallsign } from "@/components/tugways/tug-callsign";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugSessionRow } from "@/components/tugways/tug-session-row";
import { markBoxForDot } from "@/components/tugways/internal/tug-progress-pulsing-dot";
import { ArcCallsign } from "@/components/arcs/arc-callsign";
import { laneCallsign, type Callsign } from "@/lib/callsign";
import { atomPillMarkVars, atomRegisterMetrics } from "@/lib/atom-register";
import { laneHue } from "@/lib/arc-lane";
import { EMBLEM_FAMILIES as FAMILIES, EMBLEMS, emblemById, type Emblem } from "@/lib/emblems";

import type { SpikeDef } from "./spike-registry";
import { HeaderFitSection } from "./spike-cycle-header-fit";

// ---------------------------------------------------------------------------
// The set
// ---------------------------------------------------------------------------

const byId = (id: string): Emblem => {
  const found = emblemById(id);
  if (found === undefined) throw new Error(`no emblem "${id}"`);
  return found;
};

/**
 * The groups inside the hundred a reader is most likely to mix up, each with
 * what the members share. These are the ones to look at before agreeing to
 * the set.
 */
const NEAR_GROUPS: readonly { shared: string; ids: readonly string[] }[] = [
  { shared: "Spokes from a centre", ids: ["sun", "snow", "atom"] },
  { shared: "A peak", ids: ["mountain", "tent", "pine", "crown", "temple"] },
  { shared: "A leaning stroke", ids: ["sword", "key", "cane", "dna", "plane"] },
  { shared: "A bowl on a stem", ids: ["trophy", "cone", "umbrella", "palm"] },
  { shared: "Ears and a tail", ids: ["cat", "rabbit", "paw"] },
  { shared: "On wheels", ids: ["bike", "car", "bus", "tractor"] },
  { shared: "Two rounds", ids: ["cherry", "glasses", "bike", "scissors", "footprints"] },
  { shared: "A rounded body", ids: ["apple", "heart", "shield", "ghost", "bulb", "hex"] },
  { shared: "A box", ids: ["gift", "dice", "castle", "factory", "luggage", "clapper"] },
];

/** A deck's worth of sessions, for the identity-line section. */
const MOCK_SESSIONS: readonly { emblem: string; callsign: string; arc?: string; lane?: number }[] = [
  { emblem: "anchor", callsign: "mighty-cabin", arc: "sheet-split", lane: 3 },
  { emblem: "wind", callsign: "odd-kiln" },
  { emblem: "pine", callsign: "curly-apple", arc: "list-view-split", lane: 1 },
  { emblem: "ghost", callsign: "quiet-harbor", arc: "text-editor-split", lane: 12 },
  { emblem: "key", callsign: "brisk-lantern" },
];

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

type EmblemSize = 14 | 18 | 22 | 26;

interface EmblemSealProps {
  emblem: Emblem;
  /** The ring's diameter in px. 18 is the lane seal's; 22 is `TugSeal`'s own. */
  size?: EmblemSize;
  /** A series hue for the ring's edge, 1 to 8. Absent, the data tone. */
  hue?: number;
  /** The picture's stroke on lucide's 24-unit grid. */
  stroke?: number;
  /** Draw the ring on the raised ground instead of the host's. */
  raised?: boolean;
}

/** One emblem in a seal's ring. The ring, its edge and its hues are `TugSeal`'s. */
function EmblemSeal({ emblem, size = 22, hue, stroke = 2, raised = false }: EmblemSealProps): React.ReactElement {
  const Icon = emblem.icon;
  return (
    <TugSeal
      className="sp-emblem"
      data-size={size}
      data-ground={raised ? "raised" : undefined}
      role="img"
      aria-label={emblem.name}
      title={emblem.name}
      {...(hue !== undefined ? { hue } : {})}
    >
      <Icon size="1em" strokeWidth={stroke} aria-hidden="true" />
    </TugSeal>
  );
}

/** An emblem over its name. */
function NamedEmblem({ emblem }: { emblem: Emblem }): React.ReactElement {
  return (
    <span className="sp-emblem-named">
      <EmblemSeal emblem={emblem} size={22} />
      <span className="sp-emblem-name">{emblem.name}</span>
    </span>
  );
}

const SIZES: readonly { size: EmblemSize; note: string }[] = [
  { size: 14, note: "14px: below the floor, for reference" },
  { size: 18, note: "18px: the smallest an emblem goes" },
  { size: 22, note: "22px: the sweet spot" },
  { size: 26, note: "26px: large, for a dialog or an alert" },
];

// ---------------------------------------------------------------------------
// The lockup: the phase dot and the emblem as one mark
// ---------------------------------------------------------------------------

/**
 * The capsule: the session's real pulsing dot, driven through the same phase
 * map the identity line uses, and its emblem, in one stadium outline. The dot
 * sits in the left end and the emblem in the right, unringed.
 *
 * The pair, the bead and the split capsule were tried beside it and retired.
 */

/** The phases worth judging the lockup in, by the session phase keys. */
const LOCKUP_PHASES: readonly { key: string; label: string; emblem: string }[] = [
  { key: "idle", label: "Idle", emblem: "anchor" },
  { key: "streaming", label: "Working", emblem: "wind" },
  { key: "awaiting_approval", label: "Asking", emblem: "pine" },
  { key: "background", label: "Background", emblem: "ghost" },
  { key: "done", label: "Done", emblem: "key" },
  { key: "errored", label: "Errored", emblem: "cherry" },
];

type LockupHeight = 22 | 26;

/** The session's pulsing dot, in the box the identity line gives it. */
function PhaseDot({ phase, size }: { phase: string; size: number }): React.ReactElement {
  return (
    <TugProgressIndicator
      variant="pulsing-dot"
      size={size}
      phase={phase}
      phaseVisual={sessionSessionPhaseVisual}
      aria-hidden
    />
  );
}

interface LockupProps {
  emblem: Emblem;
  phase: string;
  height?: LockupHeight;
}

/** The dot and the emblem as one mark: the capsule. */
function Lockup({ emblem, phase, height = 22 }: LockupProps): React.ReactElement {
  const Icon = emblem.icon;
  return (
    <span
      className="sp-lockup"
      data-height={height}
      role="img"
      aria-label={`${emblem.name}, ${phase}`}
      title={`${emblem.name} · ${phase}`}
    >
      <span className="sp-lockup-dot">
        <PhaseDot phase={phase} size={16} />
      </span>
      <span className="sp-lockup-emblem">
        <Icon size="1em" strokeWidth={2} aria-hidden="true" />
      </span>
    </span>
  );
}

/**
 * A mock session atom: the pill's skin, its dot at the chip's own size (6px
 * in a 12px box), the emblem, and the reference. The pill is already an
 * enclosure, so the emblem goes in bare, with no ring of its own.
 */
function MockAtom({ emblem, phase, label }: { emblem: Emblem; phase: string; label: string }): React.ReactElement {
  const Icon = emblem.icon;
  // The emblem is grouped with the name, not with the dot: in an atom the
  // emblem says WHICH session, so it is set against the name it stands for,
  // and the dot keeps its own distance as the session's state.
  return (
    <span className="sp-lockup-atom">
      <PhaseDot phase={phase} size={12} />
      <span className="sp-lockup-atom-named">
        <span className="sp-lockup-atom-emblem">
          <Icon size="1em" strokeWidth={2} aria-hidden="true" />
        </span>
        <span className="sp-lockup-atom-label">{label}</span>
      </span>
    </span>
  );
}
function LockupSections(): React.ReactElement {
  return (
    <>
      <section className="sp-section">
        <h2 className="sp-section-title">The capsule: phase dot and emblem as one mark</h2>
        <div className="sp-emblem-block">
          {([22, 26] as const).map((height) => (
            <div key={height} className="sp-lockup-grid">
              <span className="sp-emblem-label sp-lockup-grid-height">{height}px</span>
              {LOCKUP_PHASES.map((phase) => (
                <span key={phase.key} className="sp-lockup-cell">
                  <Lockup emblem={byId(phase.emblem)} phase={phase.key} height={height} />
                  {height === 22 ? <span className="sp-emblem-name">{phase.label}</span> : null}
                </span>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">In a masthead line, at 26px</h2>
        <div className="sp-emblem-lines">
          {MOCK_SESSIONS.map((session, index) => {
            const phase = LOCKUP_PHASES[(index + 1) % LOCKUP_PHASES.length];
            return (
              <div key={session.callsign} className="sp-lockup-masthead">
                <Lockup emblem={byId(session.emblem)} phase={phase.key} height={26} />
                <span className="sp-lockup-masthead-title">Split the sheet into modules</span>
                <span className="sp-emblem-label">tug/{session.callsign}</span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">In a session atom, which is 22px tall</h2>
        <div className="sp-emblem-block">
          <div className="sp-emblem-crowd">
            {LOCKUP_PHASES.map((phase, index) => (
              <MockAtom
                key={phase.key}
                emblem={byId(phase.emblem)}
                phase={phase.key}
                label={`tug/${MOCK_SESSIONS[index % MOCK_SESSIONS.length].callsign}`}
              />
            ))}
          </div>
          <p className="sp-lockup-prose">
            Asked <MockAtom emblem={byId("pine")} phase="awaiting_approval" label="tug/curly-apple" /> to
            hold until <MockAtom emblem={byId("wind")} phase="streaming" label="tug/odd-kiln" /> lands
            its round, then to rebase onto it.
          </p>
        </div>
      </section>
    </>
  );
}

// ---------------------------------------------------------------------------
// The graphical callsign: emblem plus lane number
// ---------------------------------------------------------------------------

/**
 * A cycle owns an emblem; each arc on it is the cycle's emblem and its lane
 * number ("Anchor 3"); a session on no cycle has an emblem of its own and no
 * number. Emblems are given at creation and unique across the deck.
 *
 * Rounds one to three tried the number after the emblem (A), as a badge (B),
 * in a ring of its lane hue (C), the hue on the outer outline (D to G), and
 * glyphs cut out of hued shapes (H to K). What survived: A's order, "Anchor
 * 3", and C's lesson that a number inside a coloured edge looks iconic. B
 * was too small, C put a circle in a circle, the hued outer outline was too
 * much, and the knockouts blocked the emblems up.
 *
 * Rounds four and five drew an inner outline of the lane hue round the
 * emblem and the number (L to N), then made it flush (O to Q): a stadium of
 * the hue as tall as the capsule or the atom, its top and bottom on the one
 * outer border, so only its two end caps stand inside and the emblem keeps
 * its full size. O and P survived.
 *
 * Round six centres the emblem and the number in that stadium, with as much
 * room after the number as before the emblem, and tries the session's name
 * inside the stadium too, so in the atom the hue runs from the dot's room to
 * the pill's own right end:
 *
 * - `plain`: A, the reference.
 * - `band1`: O, the flush stadium at the outer edge's own 1px.
 * - `band`: P, the same at 1.5px.
 * - `name`: P with the session's name inside the stadium.
 * - `nametint`: `name` with a faint wash of the hue.
 *
 * The capsule carries no name, so there `name` draws as P and `nametint` as
 * P with the wash.
 */
type CallsignJoin = "plain" | "band1" | "band" | "name" | "nametint";

const JOINS: readonly { join: CallsignJoin; label: string }[] = [
  { join: "plain", label: "A · number after the emblem (reference)" },
  { join: "band1", label: "O · flush stadium in the lane hue, 1px, emblem and number centred" },
  { join: "band", label: "P · O at 1.5px" },
  { join: "name", label: "R · P with the session name inside the stadium" },
  { join: "nametint", label: "S · R with a faint wash of the hue" },
];

/** One arc of a mock cycle, or a loose session. */
interface MockArc {
  /** The lane: the entry's number on the cycle. Absent for a loose session. */
  lane?: number;
  /** The arc's short name, without the `^`. Absent for a loose session. */
  arc?: string;
  callsign: string;
  /** A session phase key. */
  phase: string;
  /** How the arc stands, in the cycle line's words. */
  stands: string;
  /** The session's title. */
  title: string;
  /** The tile state the map would draw. */
  tile: CycleMapTile["state"];
}

interface MockCycle {
  id: string;
  name: string;
  emblem: string;
  arcs: readonly MockArc[];
}

const CYCLE_ANCHOR: MockCycle = {
  id: "7a1b2c3d",
  name: "Sheet split",
  emblem: "anchor",
  arcs: [
    { lane: 1, arc: "sheet-model", callsign: "quiet-harbor", phase: "done", stands: "landed", title: "Move the sheet's model out of the view", tile: "joined" },
    { lane: 2, arc: "sheet-view", callsign: "mighty-cabin", phase: "ready", stands: "ready to join", title: "Draw the sheet from the new model", tile: "ready" },
    { lane: 3, arc: "sheet-keys", callsign: "odd-kiln", phase: "tool_work", stands: "step 3 of 5", title: "Give the sheet its own key responder", tile: "running" },
    { lane: 4, arc: "sheet-menu", callsign: "curly-apple", phase: "awaiting_approval", stands: "asking", title: "Split the sheet's context menu", tile: "running" },
    { lane: 5, arc: "sheet-docs", callsign: "brisk-lantern", phase: "idle", stands: "idle", title: "Document the sheet modules", tile: "running" },
    { lane: 6, arc: "sheet-tests", callsign: "amber-quill", phase: "errored", stands: "errored", title: "Port the sheet's app-tests", tile: "running" },
  ],
};

const CYCLE_PINE: MockCycle = {
  id: "3c4d5e6f",
  name: "Search",
  emblem: "pine",
  arcs: [
    { lane: 1, arc: "search-index", callsign: "tidy-orbit", phase: "done", stands: "landed", title: "Build the search index", tile: "joined" },
    { lane: 2, arc: "search-query", callsign: "lucky-fern", phase: "tool_work", stands: "step 2 of 4", title: "Answer queries from the index", tile: "running" },
    { lane: 3, arc: "search-rank", callsign: "salty-gate", phase: "idle", stands: "idle", title: "Rank results by recency", tile: "running" },
  ],
};

/** Two sessions on no cycle: an emblem each and no number. */
const LOOSE: readonly { emblem: string; session: MockArc }[] = [
  { emblem: "wind", session: { callsign: "rapid-moss", phase: "streaming", stands: "", title: "Why does the composer jump on paste?", tile: "running" } },
  { emblem: "ghost", session: { callsign: "pale-wren", phase: "idle", stands: "", title: "Read the release notes for 0.42", tile: "running" } },
];

const landed = (cycle: MockCycle): number => cycle.arcs.filter((a) => a.tile === "joined").length;

interface CallsignProps {
  emblem: Emblem;
  /** The lane number; absent for a loose session. */
  lane?: number;
  phase: string;
  join: CallsignJoin;
  height?: LockupHeight;
}

/**
 * The emblem and the number as one mark. In every look but A the mark wears
 * an inner outline in the lane's hue; a loose session has no lane, so its
 * mark has no outline and reads as A does.
 */
function CallsignMark({ emblem, lane }: { emblem: Emblem; lane?: number }): React.ReactElement {
  const Icon = emblem.icon;
  return (
    <span className="sp-cs-mark">
      <span className="sp-cs-emblem">
        <Icon size="1em" strokeWidth={2} aria-hidden="true" />
      </span>
      {lane !== undefined ? <span className="sp-cs-number">{lane}</span> : null}
    </span>
  );
}

/** The capsule: the phase dot in the left end, then the callsign's mark. */
function CallsignLockup({ emblem, lane, phase, join, height = 22 }: CallsignProps): React.ReactElement {
  const name = lane !== undefined ? `${emblem.name} ${lane}` : emblem.name;
  return (
    <span
      className="sp-lockup sp-cs"
      data-height={height}
      data-look={join}
      data-hue={lane !== undefined ? laneHue(lane) : undefined}
      role="img"
      aria-label={`${name}, ${phase}`}
      title={`${name} · ${phase}`}
    >
      <span className="sp-lockup-dot">
        <PhaseDot phase={phase} size={16} />
      </span>
      <CallsignMark emblem={emblem} {...(lane !== undefined ? { lane } : {})} />
    </span>
  );
}

/** The session atom with a lane number: dot, the callsign's mark, the session's name. */
function CallsignAtom({
  emblem,
  lane,
  phase,
  join,
  label,
}: {
  emblem: Emblem;
  lane?: number;
  phase: string;
  join: CallsignJoin;
  label: string;
}): React.ReactElement {
  return (
    <span
      className="sp-lockup-atom sp-cs-atom"
      data-look={join}
      data-hue={lane !== undefined ? laneHue(lane) : undefined}
      data-numbered={lane !== undefined || undefined}
    >
      <PhaseDot phase={phase} size={12} />
      <span className="sp-lockup-atom-named sp-cs-atom-named">
        <CallsignMark emblem={emblem} {...(lane !== undefined ? { lane } : {})} />
        <span className="sp-lockup-atom-label">{label}</span>
      </span>
    </span>
  );
}

/** A cycle as an inline reference: emblem, name, and landed of all. */
function CycleAtom({ cycle, unbriefed }: { cycle: MockCycle; unbriefed?: number }): React.ReactElement {
  const Icon = byId(cycle.emblem).icon;
  return (
    <span className="sp-cs-cycle-atom" title={`Cycle ${cycle.name} · ${cycle.id}`}>
      <span className="sp-cs-cycle-atom-named">
        <span className="sp-cs-cycle-atom-emblem">
          <Icon size="1em" strokeWidth={2} aria-hidden="true" />
        </span>
        <span className="sp-cs-cycle-atom-name">{cycle.name}</span>
      </span>
      <span className="sp-cs-cycle-atom-count">
        {landed(cycle)}/{cycle.arcs.length}
        {unbriefed !== undefined ? ` +${unbriefed}` : null}
      </span>
    </span>
  );
}

/** A mock session atom whose callsign is the session's own, for the prose. */
const atomOf = (cycle: MockCycle, lane: number, join: CallsignJoin): React.ReactElement => {
  const arc = cycle.arcs[lane - 1];
  return (
    <CallsignAtom emblem={byId(cycle.emblem)} lane={lane} phase={arc.phase} join={join} label={`tug/${arc.callsign}`} />
  );
};

// ---- Section 1: the lockup --------------------------------------------------

function CallsignLockupSection(): React.ReactElement {
  const cells = CYCLE_ANCHOR.arcs;
  return (
    <section className="sp-section">
      <h2 className="sp-section-title">The callsign: phase dot, emblem and lane number as one mark</h2>
      <div className="sp-emblem-block">
        <span className="sp-emblem-label">
          Cycle &ldquo;Sheet split&rdquo; owns Anchor; its arcs are Anchor 1 to Anchor 6. The last column is a
          two-digit lane and a loose session, which has no number.
        </span>
        {JOINS.map(({ join, label }) => (
          <div key={join} className="sp-cs-join">
            <span className="sp-cs-join-label">{label}</span>
            {([22, 26] as const).map((height) => (
              <div key={height} className="sp-cs-grid">
                <span className="sp-emblem-label">{height}px</span>
                {cells.map((arc) => (
                  <span key={arc.callsign} className="sp-lockup-cell">
                    <CallsignLockup
                      emblem={byId(CYCLE_ANCHOR.emblem)}
                      lane={arc.lane}
                      phase={arc.phase}
                      join={join}
                      height={height}
                    />
                    {height === 22 ? <span className="sp-emblem-name">{arc.stands}</span> : null}
                  </span>
                ))}
                <span className="sp-lockup-cell">
                  <CallsignLockup emblem={byId("anchor")} lane={12} phase="tool_work" join={join} height={height} />
                  {height === 22 ? <span className="sp-emblem-name">lane 12</span> : null}
                </span>
                <span className="sp-lockup-cell">
                  <CallsignLockup emblem={byId("wind")} phase="streaming" join={join} height={height} />
                  {height === 22 ? <span className="sp-emblem-name">loose</span> : null}
                </span>
              </div>
            ))}
            <div className="sp-cs-masthead">
              <CallsignLockup
                emblem={byId(CYCLE_ANCHOR.emblem)}
                lane={3}
                phase="tool_work"
                join={join}
                height={26}
              />
              <span className="sp-lockup-masthead-title">{CYCLE_ANCHOR.arcs[2].title}</span>
              <span className="sp-emblem-label">tug/{CYCLE_ANCHOR.arcs[2].callsign}</span>
            </div>
            <div className="sp-emblem-crowd">
              {cells.slice(1, 5).map((arc) => (
                <CallsignAtom
                  key={arc.callsign}
                  emblem={byId(CYCLE_ANCHOR.emblem)}
                  lane={arc.lane}
                  phase={arc.phase}
                  join={join}
                  label={`tug/${arc.callsign}`}
                />
              ))}
              <CallsignAtom emblem={byId("anchor")} lane={12} phase="idle" join={join} label="tug/wide-delta" />
              <CallsignAtom emblem={byId("wind")} phase="streaming" join={join} label="tug/rapid-moss" />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// ---- Section 2: a cycle's arcs together ------------------------------------

function CycleFamily({ cycle, join }: { cycle: MockCycle; join: CallsignJoin }): React.ReactElement {
  return (
    <div className="sp-cs-family">
      <CycleAtom cycle={cycle} />
      <div className="sp-cs-family-row">
        {cycle.arcs.map((arc) => (
          <span key={arc.callsign} className="sp-lockup-cell">
            <CallsignLockup emblem={byId(cycle.emblem)} lane={arc.lane} phase={arc.phase} join={join} height={22} />
            <span className="sp-emblem-name">^{arc.arc}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function CallsignFamilySection(): React.ReactElement {
  return (
    <section className="sp-section">
      <h2 className="sp-section-title">A cycle&rsquo;s arcs together: one emblem, a family; the numbers, its members</h2>
      <div className="sp-emblem-block">
        {JOINS.map(({ join, label }) => (
          <div key={join} className="sp-cs-join">
            <span className="sp-cs-join-label">{label}</span>
            <div className="sp-cs-families">
              <CycleFamily cycle={CYCLE_ANCHOR} join={join} />
              <CycleFamily cycle={CYCLE_PINE} join={join} />
              <div className="sp-cs-family">
                <span className="sp-emblem-label">On no cycle</span>
                <div className="sp-cs-family-row">
                  {LOOSE.map(({ emblem, session }) => (
                    <span key={session.callsign} className="sp-lockup-cell">
                      <CallsignLockup emblem={byId(emblem)} phase={session.phase} join={join} height={22} />
                      <span className="sp-emblem-name">{session.callsign}</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <div className="sp-emblem-crowd">
              {[...CYCLE_ANCHOR.arcs, ...CYCLE_PINE.arcs].map((arc, index) => {
                const cycle = index < CYCLE_ANCHOR.arcs.length ? CYCLE_ANCHOR : CYCLE_PINE;
                return (
                  <CallsignAtom
                    key={arc.callsign}
                    emblem={byId(cycle.emblem)}
                    lane={arc.lane}
                    phase={arc.phase}
                    join={join}
                    label={`tug/${arc.callsign}`}
                  />
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// ---- Section 3: the cycle atom ---------------------------------------------

function CycleAtomSection(): React.ReactElement {
  const library: MockCycle = {
    id: "0b1c2d3e",
    name: "Library",
    emblem: "scroll",
    arcs: CYCLE_PINE.arcs.map((a) => ({ ...a, tile: "joined" as const })),
  };
  return (
    <section className="sp-section">
      <h2 className="sp-section-title">The cycle atom: emblem, name and how many have landed</h2>
      <div className="sp-emblem-block">
        <span className="sp-emblem-label">
          On the session atom&rsquo;s skin: 22px, 1px edge at 30% of the ink, a stadium. The emblem leads where the
          session&rsquo;s dot does; the count is muted and tabular. The third carries its unbriefed work as
          &ldquo;+14&rdquo;. A cycle has no lane, so no hue, and no inner outline.
        </span>
        <div className="sp-emblem-crowd">
          <CycleAtom cycle={CYCLE_ANCHOR} />
          <CycleAtom cycle={CYCLE_PINE} />
          <CycleAtom cycle={library} unbriefed={14} />
        </div>
        {JOINS.filter(({ join }) => join !== "plain").map(({ join, label }) => (
          <div key={join} className="sp-cs-join">
            <span className="sp-cs-join-label">{label}</span>
            <p className="sp-lockup-prose">
              The <CycleAtom cycle={CYCLE_ANCHOR} /> cycle is waiting on{" "}
              {atomOf(CYCLE_ANCHOR, 4, join)}, which is asking about the menu&rsquo;s keys;{" "}
              {atomOf(CYCLE_ANCHOR, 2, join)} is ready to join, and its first round landed as{" "}
              <TugCommitAtom sha="63de5762a" />. Hold <TugArcSigil name="search-rank" atom /> until{" "}
              <CycleAtom cycle={CYCLE_PINE} /> has {atomOf(CYCLE_PINE, 2, join)} in, then
              ask <CallsignAtom emblem={byId("wind")} phase="streaming" join={join} label="tug/rapid-moss" /> whether
              the paste jump is the same bug.
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

// ---- Section 4: in place -----------------------------------------------------

const tileOf = (arc: MockArc): CycleMapTile => ({
  n: arc.lane ?? 0,
  waits: [],
  from: [],
  state: arc.tile,
  label: `${arc.title} · ${arc.stands}`,
});

/** A proposed map tile: the emblem and the number, and the session's phase dot as the tile's mark. */
function MockCallsignTile({ cycle, arc }: { cycle: MockCycle; arc: MockArc }): React.ReactElement {
  const Icon = byId(cycle.emblem).icon;
  return (
    <span className="sp-cs-tile" data-state={arc.tile} title={`${arc.title} · ${arc.stands}`}>
      <span className="sp-cs-tile-emblem">
        <Icon size="1em" strokeWidth={2} aria-hidden="true" />
      </span>
      <span className="sp-cs-tile-number">{arc.lane}</span>
      {arc.tile !== "joined" ? (
        <span className="sp-cs-tile-mark">
          <PhaseDot phase={arc.phase} size={12} />
        </span>
      ) : null}
    </span>
  );
}

function CycleMapMock({ cycle }: { cycle: MockCycle }): React.ReactElement {
  return (
    <div className="sp-cs-map-pair">
      <div className="sp-cs-well">
        <div className="sp-cs-well-head">
          <CycleAtom cycle={cycle} />
          <span className="sp-emblem-label">tiles keep their number; the head carries the emblem</span>
        </div>
        <div className="sp-cs-tiles">
          {cycle.arcs.map((arc) => (
            <CycleMapTileFace key={arc.callsign} tile={tileOf(arc)} hues={[]} size="full" />
          ))}
        </div>
      </div>
      <div className="sp-cs-well">
        <div className="sp-cs-well-head">
          <CycleAtom cycle={cycle} />
          <span className="sp-emblem-label">every tile wears the callsign, and the session&rsquo;s dot</span>
        </div>
        <div className="sp-cs-tiles">
          {cycle.arcs.map((arc) => (
            <MockCallsignTile key={arc.callsign} cycle={cycle} arc={arc} />
          ))}
        </div>
      </div>
    </div>
  );
}

function ArcLinesMock({ join }: { join: CallsignJoin }): React.ReactElement {
  return (
    <div className="sp-cs-lines">
      {CYCLE_ANCHOR.arcs.map((arc) => (
        <div key={arc.callsign} className="sp-cs-arc-line">
          <CallsignLockup emblem={byId(CYCLE_ANCHOR.emblem)} lane={arc.lane} phase={arc.phase} join={join} height={22} />
          <TugArcSigil name={arc.arc ?? ""} data-slot="sp-cs-arc-name" />
          <span className="sp-cs-arc-stands">{arc.stands}</span>
        </div>
      ))}
    </div>
  );
}

/** The lane seal as the deck drew it before the callsign: a number in a ring of its hue. */
function LaneSeal({ n }: { n: number }): React.ReactElement {
  return (
    <TugSeal hue={laneHue(n)} aria-hidden="true" className="sp-lane-seal">
      {n}
    </TugSeal>
  );
}

function ArcLinesToday(): React.ReactElement {
  return (
    <div className="sp-cs-lines">
      {CYCLE_ANCHOR.arcs.slice(0, 3).map((arc) => (
        <div key={arc.callsign} className="sp-cs-arc-line">
          <CycleMapTileFace tile={tileOf(arc)} hues={[]} />
          <LaneSeal n={arc.lane ?? 0} />
          <TugArcSigil name={arc.arc ?? ""} data-slot="sp-cs-arc-name" />
          <span className="sp-cs-arc-stands">{arc.stands}</span>
        </div>
      ))}
    </div>
  );
}

function SessionRowMock({
  emblem,
  arc,
  join,
}: {
  emblem: Emblem;
  arc: MockArc;
  join: CallsignJoin;
}): React.ReactElement {
  return (
    <div className="sp-cs-row">
      <span className="sp-cs-row-lead">
        <CallsignLockup emblem={emblem} {...(arc.lane !== undefined ? { lane: arc.lane } : {})} phase={arc.phase} join={join} height={26} />
      </span>
      <span className="sp-cs-row-lines">
        <span className="sp-cs-row-name">{arc.title}</span>
        <span className="sp-cs-row-standing">
          {arc.arc !== undefined ? (
            <>
              <TugArcSigil name={arc.arc} data-slot="sp-cs-arc-name" />
              <span>{arc.stands}</span>
            </>
          ) : (
            <span>14 turns, 6.8 MB · tug/{arc.callsign}</span>
          )}
        </span>
        <span className="sp-cs-row-description">
          {arc.arc !== undefined
            ? "Working through the plan's steps on the arc's worktree."
            : "Answering a question; no arc, no cycle."}
        </span>
      </span>
    </div>
  );
}

function CallsignInPlaceSection(): React.ReactElement {
  const rows: readonly { emblem: Emblem; arc: MockArc }[] = [
    ...CYCLE_ANCHOR.arcs.slice(1, 4).map((arc) => ({ emblem: byId(CYCLE_ANCHOR.emblem), arc })),
    { emblem: byId(CYCLE_PINE.emblem), arc: CYCLE_PINE.arcs[1] },
    ...LOOSE.map(({ emblem, session }) => ({ emblem: byId(emblem), arc: session })),
  ];
  return (
    <section className="sp-section">
      <h2 className="sp-section-title">In place: the cycle map, an arc line, a Workspaces row</h2>
      <div className="sp-emblem-block">
        <span className="sp-cs-join-label">The cycle map (full size)</span>
        <CycleMapMock cycle={CYCLE_ANCHOR} />
      </div>
      <div className="sp-emblem-block">
        <span className="sp-cs-join-label">An arc line, today: tile, lane seal, arc</span>
        <ArcLinesToday />
        {JOINS.map(({ join, label }) => (
          <div key={join} className="sp-emblem-block">
            <span className="sp-cs-join-label">An arc line, proposed · {label}</span>
            <ArcLinesMock join={join} />
          </div>
        ))}
      </div>
      {JOINS.map(({ join, label }) => (
        <div key={join} className="sp-emblem-block">
          <span className="sp-cs-join-label">A Workspaces session row · {label}</span>
          <div className="sp-cs-rows">
            {rows.map(({ emblem, arc }) => (
              <SessionRowMock key={arc.callsign} emblem={emblem} arc={arc} join={join} />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

function CallsignSections(): React.ReactElement {
  return (
    <>
      <CallsignLockupSection />
      <CallsignFamilySection />
      <CycleAtomSection />
      <CallsignInPlaceSection />
    </>
  );
}

// ===========================================================================
// Round eight: the compact callsign on the cycle map
// ===========================================================================

/**
 * Round seven put three tile treatments on the real map. The user kept A, the
 * callsign as the tile, and asked for it narrower, with no corner badges and
 * no double border, and with the arc's `session^arc` shown on hover in a
 * layer above the map, in register with the tile under it.
 *
 * So the tile is the callsign's **compact** form: one stadium in the lane's
 * hue holding the session's dot, the cycle's emblem and the lane number. The
 * capsule's outer outline is gone (it was the ring round the dot), the
 * map's chosen ring is gone (a selected tile washes its stadium in its hue),
 * and the corner dots are gone (the pulsing dot is inside). In the product
 * this is one more `form` of `TugCallsign`, beside `capsule` and `atom`, with
 * a `label` slot after the number; the hover is that same form with its label
 * filled. The spike may not touch `TugCallsign`, so `UShip` stands in for the
 * form: `TugCallsign` draws the dot, the emblem and the number, and this
 * spike's stylesheet draws the one stadium round them.
 *
 * The maps are the real `CycleMap`, with the ship's measures handed in through
 * `measures` and each ship put into its real tile through a portal. A tile
 * is as wide as the ship for the cycle's widest lane: one digit or two.
 * While a wire is waited on it wears the lane hue of the tile it leaves.
 */
type MapScale = "full" | "compact";

/**
 * A cycle's map measures: the product's own, now that the ship and the heft
 * have both landed as the map's sizes.
 */
function shipMeasures(cycle: UCycle, scale: MapScale): CycleMapMeasures {
  return cycleMapMeasuresFor(scale, Math.max(...cycle.arcs.map((a) => a.n)));
}

/** One entry of a mock cycle. */
interface UArc {
  n: number;
  /** The arc's short name, without the `^`. */
  arc: string;
  title: string;
  state: CycleMapTileState;
  /** The session's phase key, while a session runs the arc; "" otherwise. */
  phase: string;
  /** How the arc stands, in the cycle line's words. */
  stands: string;
  /** The callsign of the session that runs or ran the arc; "" when none has. */
  callsign: string;
  waits: readonly number[];
  from: readonly string[];
}

interface UCycle {
  id: string;
  name: string;
  emblem: string;
  /** The emblem's tint, a series hue 1 to 8, when one is given; the ink otherwise. */
  tint?: number | null;
  sketches: readonly CycleMapSketch[];
  arcs: readonly UArc[];
  shelves: readonly CycleMapShelf[];
}

const U_ANCHOR: UCycle = {
  id: "7a1b2c3d",
  name: "Sheet split",
  emblem: "anchor",
  sketches: [
    { letter: "A", want: "Split the sheet into modules", hue: 1 },
    { letter: "B", want: "Make the sheet reachable by keyboard", hue: 2, follows: "A" },
  ],
  arcs: [
    { n: 1, arc: "sheet-model", title: "Move the sheet's model out of the view", state: "joined", phase: "done", stands: "joined", callsign: "quiet-harbor", waits: [], from: ["A"] },
    { n: 2, arc: "sheet-view", title: "Draw the sheet from the new model", state: "joined", phase: "done", stands: "joined", callsign: "tidy-orbit", waits: [1], from: ["A"] },
    { n: 3, arc: "sheet-keys", title: "Give the sheet its own key responder", state: "running", phase: "tool_work", stands: "step 3 of 5", callsign: "odd-kiln", waits: [2], from: ["A"] },
    { n: 4, arc: "sheet-menu", title: "Split the sheet's context menu", state: "running", phase: "awaiting_approval", stands: "asking", callsign: "curly-apple", waits: [2], from: ["A", "B"] },
    { n: 5, arc: "sheet-docs", title: "Document the sheet modules", state: "running", phase: "ready", stands: "ready to join", callsign: "brisk-lantern", waits: [1], from: ["B"] },
    { n: 6, arc: "sheet-a11y", title: "Label every sheet control", state: "waiting", phase: "", stands: "waits on 3 and 4", callsign: "", waits: [3, 4], from: ["B"] },
    { n: 7, arc: "sheet-print", title: "Print the sheet", state: "dropped", phase: "", stands: "dropped", callsign: "", waits: [1], from: ["A"] },
    { n: 8, arc: "sheet-zoom", title: "Zoom the sheet with the deck", state: "unbriefed", phase: "", stands: "needs a brief", callsign: "", waits: [], from: ["B"] },
    { n: 9, arc: "sheet-themes", title: "Theme the sheet's chrome", state: "unbriefed", phase: "", stands: "needs a brief", callsign: "", waits: [], from: ["B"] },
  ],
  shelves: [{ key: "later", heading: "Later · 2, in any order", members: [8, 9] }],
};

const U_PINE: UCycle = {
  id: "3c4d5e6f",
  name: "Search",
  emblem: "pine",
  sketches: [
    { letter: "A", want: "Find anything on the deck", hue: 1 },
    { letter: "B", want: "Search inside transcripts", hue: 2 },
  ],
  arcs: [
    { n: 1, arc: "search-index", title: "Build the search index", state: "joined", phase: "done", stands: "joined", callsign: "lucky-fern", waits: [], from: ["A"] },
    { n: 2, arc: "search-query", title: "Answer queries from the index", state: "running", phase: "streaming", stands: "step 2 of 4", callsign: "salty-gate", waits: [1], from: ["A"] },
    { n: 3, arc: "search-rank", title: "Rank results by recency", state: "ready", phase: "", stands: "ready", callsign: "", waits: [1], from: ["A"] },
    { n: 4, arc: "search-facets", title: "Filter results by kind", state: "waiting", phase: "", stands: "waits on 2 and 3", callsign: "", waits: [2, 3], from: ["A"] },
    { n: 5, arc: "search-ui", title: "Put search in the deck's palette", state: "waiting", phase: "", stands: "waits on 4", callsign: "", waits: [4], from: ["A", "B"] },
    { n: 6, arc: "search-transcripts", title: "Search inside transcripts", state: "dropped", phase: "", stands: "dropped", callsign: "", waits: [1], from: ["B"] },
    { n: 7, arc: "search-i18n", title: "Search in every language", state: "unbriefed", phase: "", stands: "needs a brief", callsign: "", waits: [], from: ["B"] },
  ],
  shelves: [{ key: "later", heading: "Later · 1", members: [7] }],
};

/** Lanes past nine, to see the two-digit width: Pine's entries renumbered from 9. */
const U_PINE_WIDE: UCycle = {
  ...U_PINE,
  id: "3c4d5e70",
  name: "Search, later lanes",
  arcs: U_PINE.arcs.map((a) => ({ ...a, n: a.n + 8, waits: a.waits.map((w) => w + 8) })),
  shelves: [{ key: "later", heading: "Later · 1", members: [15] }],
};

/** A session on no cycle: its own emblem and no lane. */
const U_LOOSE = { emblem: "wind", callsign: "rapid-moss", phase: "streaming", title: "Why does the composer jump on paste?" };

const uArc = (cycle: UCycle, n: number): UArc => cycle.arcs.find((a) => a.n === n)!;

const uTileOf = (arc: UArc): CycleMapTile => ({
  n: arc.n,
  waits: arc.waits,
  from: arc.from,
  state: arc.state,
  label: `${arc.title} · ${arc.stands}`,
  title: arc.title,
  ...(arc.state !== "unbriefed" && arc.arc !== "" ? { arc: arc.arc } : {}),
  ...(arc.state !== "unbriefed" && arc.callsign !== "" ? { session: arc.callsign } : {}),
});

const uHues = (cycle: UCycle, arc: UArc): (number | undefined)[] =>
  arc.from.map((letter) => cycle.sketches.find((s) => s.letter === letter)?.hue);

/**
 * The six emblems whose picture the app already used for something else, and
 * what took each one's place in the set: a mark from the same family that no
 * other surface draws. An emblem must mean only its owner. The retired
 * pictures are drawn here from lucide directly, since the set no longer holds
 * them.
 */
interface UEmblemSwap {
  out: string;
  outName: string;
  outIcon: LucideIcon;
  into: string;
  /** Where the app draws the outgoing picture. */
  where: string;
  /** That surface's file. */
  file: string;
}

const U_SWAPS: readonly UEmblemSwap[] = [
  {
    out: "shell",
    outName: "Shell",
    outIcon: Shell,
    into: "snail",
    where: "a shell command's output, in the transcript and the context attachments",
    file: "src/components/tugways/tug-transcript-entry.tsx",
  },
  {
    out: "star",
    outName: "Star",
    outIcon: Star,
    into: "satellite",
    where: "a question's recommended answer",
    file: "src/components/tugways/cards/question-summary-list.tsx",
  },
  {
    out: "bolt",
    outName: "Bolt",
    outIcon: Zap,
    into: "wind",
    where: "the web fetch tool block",
    file: "src/components/tugways/cards/blocks/web-fetch-tool-block.tsx",
  },
  {
    out: "rocket",
    outName: "Rocket",
    outIcon: Rocket,
    into: "drone",
    where: "Configure Tug",
    file: "src/components/chrome/configure-tug.tsx",
  },
  {
    out: "hammer",
    outName: "Hammer",
    outIcon: Hammer,
    into: "shovel",
    where: "an arc's implement phase",
    file: "src/components/arcs/arc-phase-mark.tsx",
  },
  {
    out: "hourglass",
    outName: "Hourglass",
    outIcon: Hourglass,
    into: "lamp",
    where: "the usage-limit notice",
    file: "src/components/tugways/cards/session-usage-limit-notice.tsx",
  },
];

/** The hundred: the set the picker offers. */
const U_FAMILIES = FAMILIES;

/** An emblem by id, or none. */
const uEmblem = (id: string): Emblem | null => emblemById(id) ?? null;

/** Entry `n`'s callsign on `cycle`. */
const uLaneCallsign = (cycle: UCycle, n: number): Callsign => ({
  emblem: uEmblem(cycle.emblem),
  tint: cycle.tint ?? null,
  lane: { n, hue: laneHue(n) },
  cycleId: cycle.id,
});

/** The cycle atom the shade's head carries: emblem, name, landed of all, unbriefed. */
function UCycleAtom({ cycle }: { cycle: UCycle }): React.ReactElement {
  const briefed = cycle.arcs.filter((a) => a.state !== "unbriefed");
  return (
    <CycleNameAtom
      id={cycle.id}
      name={cycle.name}
      projectDir=""
      atom={{
        emblem: cycle.emblem,
        tint: cycle.tint ?? null,
        landed: briefed.filter((a) => a.state === "joined").length,
        total: briefed.length,
        unbriefed: cycle.arcs.length - briefed.length,
      }}
    />
  );
}

/**
 * What stands where the session's dot goes: a running arc's phase dot (so
 * asking reads as it does on the session), and a glyph for every state with no
 * session. An unbriefed entry shows nothing.
 */
function UStateMark({ arc, box }: { arc: UArc; box: 10 | 12 | 16 }): React.ReactElement | null {
  if (arc.state === "unbriefed") return null;
  if (arc.state === "running") return <PhaseDot phase={arc.phase} size={box} />;
  const glyph = box === 10 ? 10 : 12;
  return (
    <span className="sp-ship-state" data-state={arc.state} data-box={box} aria-hidden="true">
      {arc.state === "joined" ? (
        <Check size={glyph} strokeWidth={2.5} />
      ) : arc.state === "ready" ? (
        <Play size={glyph} strokeWidth={2.5} />
      ) : arc.state === "dropped" ? (
        <X size={glyph} strokeWidth={2.5} />
      ) : (
        <span className="sp-ship-ring" />
      )}
    </span>
  );
}

/**
 * The callsign's compact form, `TugCallsign` with `form="compact"`: one
 * stadium in the lane's hue holding the emblem and the number, and after them
 * the `label`, when one is given. A waiting, dropped or unbriefed entry
 * stands muted.
 *
 * A `badge` stands on the stadium's end, on a disc of the stadium's ground:
 * the entry's state, on the map. It rides the end, so the labelled copy the
 * hover lays over a tile carries it out to the copy's end.
 */
function UShip({
  callsign,
  badge,
  label,
  state,
  size,
  tint = null,
  selected = false,
}: {
  callsign: Callsign;
  badge?: React.ReactNode;
  label?: React.ReactNode;
  state?: CycleMapTileState;
  size: MapScale;
  /** The emblem's tint, a series hue 1 to 8; null keeps the ink. */
  tint?: number | null;
  selected?: boolean;
}): React.ReactElement {
  const standing = state === "waiting" || state === "dropped" || state === "unbriefed" ? state : undefined;
  return (
    <TugCallsign
      form="compact"
      className="sp-ship"
      size={size === "full" ? 26 : 20}
      callsign={callsign}
      tint={tint}
      selected={selected}
      {...(badge !== undefined ? { badge } : {})}
      {...(label !== undefined ? { label } : {})}
      {...(standing !== undefined ? { standing } : {})}
    />
  );
}

/**
 * An entry's ship, as a map tile draws it: the emblem and the number, and
 * nothing else inside. What the entry is doing is a badge on the corner: a
 * running arc's pulsing dot, a joined arc's check, a ready arc's play mark.
 * Waiting, dropped and unbriefed need none: the stadium's edge and its muted
 * ink say them.
 */
function UArcShip({
  cycle,
  arc,
  scale,
  label = false,
  selected = false,
}: {
  cycle: UCycle;
  arc: UArc;
  scale: MapScale;
  /** Fill the label: the hover's form. */
  label?: boolean;
  selected?: boolean;
}): React.ReactElement {
  const badged = arc.state === "running" || arc.state === "joined" || arc.state === "ready";
  return (
    <UShip
      callsign={uLaneCallsign(cycle, arc.n)}
      size={scale}
      state={arc.state}
      tint={cycle.tint ?? null}
      selected={selected}
      {...(badged ? { badge: <UStateMark arc={arc} box={scale === "full" ? 12 : 10} /> } : {})}
      {...(label ? { label: <UShipLabel arc={arc} /> } : {})}
    />
  );
}

/**
 * What the hover says after the number: the session that runs or ran the arc
 * and the arc, as the identity's own run; the arc alone when no session has
 * run it; the entry's title when it has no arc yet.
 */
function UShipLabel({ arc }: { arc: UArc }): React.ReactElement {
  if (arc.state === "unbriefed") return <span className="sp-ship-title">{arc.title}</span>;
  if (arc.callsign === "") return <TugArcSigil name={arc.arc} data-slot="session-identity-arc" />;
  return <UIdentityLine callsign={arc.callsign} arc={arc.arc} />;
}

/** An entry's tile drawn on its own: today's face, or the ship in a tile's box. */
function UTileFace({
  cycle,
  arc,
  ship,
  scale = "full",
  chosen = false,
  label = false,
}: {
  cycle: UCycle;
  arc: UArc;
  ship: boolean;
  scale?: MapScale;
  chosen?: boolean;
  label?: boolean;
}): React.ReactElement {
  if (!ship) {
    return <CycleMapTileFace tile={uTileOf(arc)} hues={uHues(cycle, arc)} size={scale} chosen={chosen} />;
  }
  const m = shipMeasures(cycle, scale);
  const bars = [...new Set(uHues(cycle, arc))].filter((h): h is number => h !== undefined);
  return (
    <span className="sp-cm" data-ship="">
      <span className="cycle-map" data-size={scale} data-standalone="">
        <span
          className="cycle-map-tile"
          data-standalone=""
          data-state={arc.state}
          data-chosen={chosen || undefined}
          style={{ minWidth: m.tileW, height: m.tileH }}
        >
          <UArcShip cycle={cycle} arc={arc} scale={scale} label={label} selected={chosen} />
          {bars.length > 0 ? (
            <span className="cycle-map-tile-wants" aria-hidden="true">
              {bars.map((hue) => (
                <span key={hue} data-hue={hue} />
              ))}
            </span>
          ) : null}
        </span>
      </span>
    </span>
  );
}

/**
 * One cycle's whole map at the card's width. The real map now draws every
 * tile as the compact callsign, and draws the hover's copy itself, so `ship`
 * only sizes its tiles as the spike proposed.
 *
 * A right-click on any tile, ship or the head asks the deck for the cycle's
 * emblem menu at the pointer; the map wears the look the deck holds for it.
 */
function UShipMap({
  cycle: given,
  ship,
  scale,
  head = "atom",
}: {
  cycle: UCycle;
  ship: boolean;
  scale: MapScale;
  /** The head: the cycle's name atom, or the flat head section 0 draws. */
  head?: "atom" | "flat";
}): React.ReactElement {
  const deck = useContext(UEmblemDeck);
  const owner = uOwnerOf(given);
  const look = deck?.looks[owner];
  const cycle = useMemo(
    () => (look === undefined ? given : { ...given, emblem: look.emblem, tint: look.tint }),
    [given, look],
  );
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() =>
    new Set([entryKey(cycle.arcs.find((a) => a.state === "running")?.n ?? cycle.arcs[0].n)]),
  );
  const tiles = useMemo(() => cycle.arcs.map(uTileOf), [cycle]);
  const measures = ship ? shipMeasures(cycle, scale) : CYCLE_MAP_MEASURES[scale];
  const cols = cycleMapCols(CARD_WIDTH, measures);

  return (
    <div
      className="sp-cm-card"
      onContextMenu={
        deck !== null
          ? (e) => {
              if ((e.target as Element).closest(".sp-ship, .cycle-map-tile, .sp-cm-card-head") === null) return;
              e.preventDefault();
              deck.open(owner, e.clientX, e.clientY);
            }
          : undefined
      }
    >
      <div className="sp-cm-card-head" data-emblem-tint={cycle.tint ?? undefined}>
        {head === "flat" ? <UCycleHead cycle={cycle} /> : <UCycleAtom cycle={cycle} />}
        <span className="sp-cm-quiet">
          tile {measures.tileW}×{measures.tileH} · {cols} columns
        </span>
      </div>
      <div className="sp-cm" data-ship={ship ? "" : undefined}>
        <CycleMap
          tiles={tiles}
          sketches={cycle.sketches}
          shelves={cycle.shelves}
          emblem={cycle.emblem}
          tint={cycle.tint ?? null}
          wrap
          size={scale}
          {...(ship ? { measures } : {})}
          chosen={chosen}
          onPress={(key, shift) =>
            setChosen((prev) => {
              if (!shift) return prev.size === 1 && prev.has(key) ? new Set() : new Set([key]);
              const next = new Set(prev);
              if (next.has(key)) next.delete(key);
              else next.add(key);
              return next;
            })
          }
          onClear={() => setChosen(new Set())}
        />
      </div>
    </div>
  );
}

/**
 * The cycle's head as the picker section draws it: the cycle's own emblem,
 * tinted, the name, and the count. A right-click on the emblem asks for the
 * picker. (The shade's `CycleNameAtom` takes an emblem id from the shipped
 * set, which does not hold the six swaps.)
 */
function UCycleHead({ cycle }: { cycle: UCycle }): React.ReactElement {
  const briefed = cycle.arcs.filter((a) => a.state !== "unbriefed");
  const landed = briefed.filter((a) => a.state === "joined").length;
  const unbriefed = cycle.arcs.length - briefed.length;
  return (
    <span className="sp-cm-head">
      <span className="sp-cm-head-emblem" data-emblem-tint={cycle.tint ?? undefined}>
        <TugCallsign form="atom" tint={cycle.tint ?? null} callsign={{ emblem: uEmblem(cycle.emblem), tint: null, lane: null, cycleId: cycle.id }} />
      </span>
      <span className="sp-cm-head-name">{cycle.name}</span>
      <span className="sp-cm-quiet">
        {landed}/{briefed.length}
        {unbriefed > 0 ? ` +${unbriefed}` : ""}
      </span>
    </span>
  );
}

/** What an owner's emblem looks like: which picture, and its tint. */
interface ULook {
  emblem: string;
  /** A series hue, 1 to 8; null keeps the ink. */
  tint: number | null;
}

const U_TINTS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8];

/**
 * The emblem picker: a right-click's popover at the pointer, over the stage.
 * A row of tints, the ink first, then the hundred in their twenty families.
 * An emblem another owner on the deck wears is shown and cannot be taken: an
 * emblem is unique among everything open. A choice applies at once and the
 * picker stays, so a reader can try several; a click outside or Escape
 * closes it.
 */
function UEmblemPicker({
  x,
  y,
  title,
  look,
  taken,
  onLook,
  onClose,
}: {
  x: number;
  y: number;
  title: string;
  look: ULook;
  /** Emblem id → the owner that wears it. */
  taken: ReadonlyMap<string, string>;
  onLook: (look: ULook) => void;
  onClose: () => void;
}): React.ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const down = (e: PointerEvent): void => {
      if (ref.current !== null && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key);
    };
  }, [onClose]);
  const current = uEmblem(look.emblem);
  return (
    <div
      ref={ref}
      className="sp-picker"
      role="dialog"
      aria-label={title}
      style={{ left: x, top: y }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="sp-picker-head">
        <span className="sp-picker-title">{title}</span>
        <span className="sp-cm-quiet">{current?.name ?? "none"}</span>
      </div>
      <div className="sp-picker-tints" role="group" aria-label="Tint">
        <TugPressable
          type="button"
          className="sp-picker-tint"
          data-ink=""
          aria-pressed={look.tint === null}
          title="Ink"
          onClick={() => onLook({ ...look, tint: null })}
        />
        {U_TINTS.map((hue) => (
          <TugPressable
            key={hue}
            type="button"
            className="sp-picker-tint"
            data-hue={hue}
            aria-pressed={look.tint === hue}
            title={`Tint ${hue}`}
            onClick={() => onLook({ ...look, tint: hue })}
          />
        ))}
      </div>
      <div className="sp-picker-grid" role="group" aria-label="Emblem" data-emblem-tint={look.tint ?? undefined}>
        {U_FAMILIES.map((family) =>
          family.emblems.map((emblem, i) => {
            const owner = taken.get(emblem.id);
            const Icon = emblem.icon;
            return (
              <TugPressable
                key={emblem.id}
                type="button"
                className="sp-picker-emblem"
                data-family-start={i === 0 || undefined}
                aria-pressed={emblem.id === look.emblem}
                disabled={owner !== undefined}
                title={owner !== undefined ? `${emblem.name} · worn by ${owner}` : `${emblem.name} · ${family.name}`}
                onClick={() => onLook({ ...look, emblem: emblem.id })}
              >
                <Icon size={16} strokeWidth={2} aria-hidden="true" />
              </TugPressable>
            );
          }),
        )}
      </div>
    </div>
  );
}

/**
 * The right-click menu's stand-in. In the product this is one more item,
 * "Change Emblem…", in the `TugContextMenu` every component that draws an
 * emblem already opens; here it is drawn beside the items such a menu holds,
 * and choosing it opens the picker where the menu stood.
 */
function UEmblemMenu({
  x,
  y,
  onChange,
  onClose,
}: {
  x: number;
  y: number;
  onChange: () => void;
  onClose: () => void;
}): React.ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const down = (e: PointerEvent): void => {
      if (ref.current !== null && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key);
    };
  }, [onClose]);
  return (
    <div ref={ref} className="sp-ctx" role="menu" style={{ left: x, top: y }} onContextMenu={(e) => e.preventDefault()}>
      <TugPressable type="button" className="sp-ctx-item" onClick={onClose}>
        Copy Callsign
      </TugPressable>
      <TugPressable type="button" className="sp-ctx-item" onClick={onClose}>
        Reveal in Workspaces
      </TugPressable>
      <span className="sp-ctx-rule" role="separator" />
      <TugPressable type="button" className="sp-ctx-item" onClick={onChange}>
        Change Emblem…
      </TugPressable>
    </div>
  );
}

/** A session on no cycle, for the picker: its own emblem, tinted. */
function ULooseSession({ look }: { look: ULook }): React.ReactElement {
  return (
    <span className="sp-ep-session">
      <span className="sp-cm-head-emblem" data-emblem-tint={look.tint ?? undefined}>
        <TugCallsign
          form="capsule"
          size={26}
          tint={look.tint}
          callsign={{ emblem: uEmblem(look.emblem), tint: null, lane: null, cycleId: null }}
          dot={<PhaseDot phase={U_LOOSE.phase} size={16} />}
        />
      </span>
      <span className="sp-ep-session-text">
        <span className="session-identity-name">
          tug:<b>{U_LOOSE.callsign}</b>
        </span>
        <span className="sp-cm-quiet">{U_LOOSE.title}</span>
      </span>
    </span>
  );
}

/** The owner the loose session's emblem is kept under. */
const U_SESSION_OWNER = "session";

/** The owner of a cycle's emblem: the later-lanes Pine is Pine itself. */
function uOwnerOf(cycle: UCycle): string {
  return cycle.id === U_PINE_WIDE.id ? U_PINE.id : cycle.id;
}

/** Every emblem on the mock deck, its looks, and the one menu they share. */
interface UEmblemDeckApi {
  looks: Readonly<Record<string, ULook>>;
  open: (owner: string, clientX: number, clientY: number) => void;
}

const UEmblemDeck = React.createContext<UEmblemDeckApi | null>(null);

/**
 * Holds every owner's look and draws the one menu and picker over the whole
 * spike, so a right-click on any map, head or capsule in any section opens it.
 */
function UEmblemDeckProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [looks, setLooks] = useState<Readonly<Record<string, ULook>>>(() => ({
    [U_ANCHOR.id]: { emblem: U_ANCHOR.emblem, tint: null },
    [U_PINE.id]: { emblem: U_PINE.emblem, tint: null },
    [U_SESSION_OWNER]: { emblem: U_LOOSE.emblem, tint: null },
  }));
  const [menu, setMenu] = useState<{ owner: string; x: number; y: number; picking: boolean } | null>(null);
  const close = useMemo(() => () => setMenu(null), []);

  const open = (owner: string, clientX: number, clientY: number): void => {
    const stage = stageRef.current;
    if (stage === null) return;
    const r = stage.getBoundingClientRect();
    const scaleBy = stage.offsetWidth > 0 ? r.width / stage.offsetWidth : 1;
    // Kept inside the stage: the picker is 312px wide.
    const x = Math.max(0, Math.min((clientX - r.left) / scaleBy, stage.offsetWidth - 312));
    setMenu({ owner, x, y: (clientY - r.top) / scaleBy + 4, picking: false });
  };

  const names: Readonly<Record<string, string>> = {
    [U_ANCHOR.id]: `the cycle ${U_ANCHOR.name}`,
    [U_PINE.id]: `the cycle ${U_PINE.name}`,
    [U_SESSION_OWNER]: `tug:${U_LOOSE.callsign}`,
  };
  // What every other owner on this mock deck wears.
  const taken = (owner: string): ReadonlyMap<string, string> =>
    new Map(
      Object.entries(looks)
        .filter(([o]) => o !== owner)
        .map(([o, look]) => [look.emblem, names[o] ?? o] as const),
    );
  const api = useMemo<UEmblemDeckApi>(() => ({ looks, open }), [looks]);

  return (
    <UEmblemDeck.Provider value={api}>
      <div ref={stageRef} className="sp-ep-deck">
        {children}
        {menu !== null && !menu.picking ? (
          <UEmblemMenu
            x={menu.x}
            y={menu.y}
            onChange={() => setMenu({ ...menu, picking: true })}
            onClose={close}
          />
        ) : null}
        {menu !== null && menu.picking ? (
          <UEmblemPicker
            x={menu.x}
            y={menu.y}
            title={`${names[menu.owner] ?? menu.owner}'s emblem`}
            look={looks[menu.owner]}
            taken={taken(menu.owner)}
            onLook={(look) => setLooks((prev) => ({ ...prev, [menu.owner]: look }))}
            onClose={close}
          />
        ) : null}
      </div>
    </UEmblemDeck.Provider>
  );
}

/** Section 0: right-click an emblem to change its picture and its tint. */
function UEmblemSection(): React.ReactElement {
  const deck = useContext(UEmblemDeck);
  const session = deck?.looks[U_SESSION_OWNER] ?? { emblem: U_LOOSE.emblem, tint: null };

  return (
    <section className="sp-section">
      <h2 className="sp-section-title">0 · Right-click an emblem: its picture and its tint</h2>
      <span className="sp-emblem-label">
        Right-click any ship on the map, the cycle&rsquo;s emblem in the head, or the session&rsquo;s capsule, and
        choose Change Emblem&hellip;: every component that draws an emblem adds that one item to its menu. The picker
        offers a tint, the ink first, and the hundred; an emblem another owner on the deck wears cannot be taken. A
        ship wears its cycle&rsquo;s emblem, so a change on any one ship is the cycle&rsquo;s and every ship
        and the head change with it. The tint colours the emblem alone: the stadium keeps its lane&rsquo;s hue. Point
        at a ship: the whole copy, the session and the arc included, keeps it shown, and a press on it presses the
        tile.
      </span>
      <div className="sp-ep-stage">
        <UShipMap cycle={U_ANCHOR} ship scale="full" head="flat" />
        <div
          className="sp-ep-sessions"
          onContextMenu={(e) => {
            if ((e.target as Element).closest(".sp-cm-head-emblem") === null) return;
            e.preventDefault();
            deck?.open(U_SESSION_OWNER, e.clientX, e.clientY);
          }}
        >
          <span className="sp-cs-join-label">A session on no cycle wears its own</span>
          <ULooseSession look={session} />
        </div>
      </div>
      <span className="sp-cs-join-label">Six emblems meant something else in the app, so each was swapped</span>
      <div className="sp-ep-swaps">
        {U_SWAPS.map((swap) => {
          const Out = swap.outIcon;
          const into = byId(swap.into);
          const In = into.icon;
          return (
            <React.Fragment key={swap.out}>
              <span className="sp-ep-swap-mark" data-out="">
                <Out size={18} strokeWidth={2} aria-hidden="true" />
                {swap.outName}
              </span>
              <span className="sp-cm-quiet">→</span>
              <span className="sp-ep-swap-mark">
                <In size={18} strokeWidth={2} aria-hidden="true" />
                {into.name}
              </span>
              <span className="sp-cm-state-note">
                {swap.where} · <code>{swap.file}</code>
              </span>
            </React.Fragment>
          );
        })}
      </div>
    </section>
  );
}

/** The card's width, which every map here is drawn at. */
const CARD_WIDTH = 450;

function UTileMapsSection(): React.ReactElement {
  const rows: readonly { key: string; label: string; ship: boolean; scale: MapScale }[] = [
    { key: "today-full", label: "Today · full, the Session card's shade", ship: false, scale: "full" },
    { key: "ship-full", label: "The compact callsign · full", ship: true, scale: "full" },
    { key: "today-compact", label: "Today · compact, the Cycles & Arcs card", ship: false, scale: "compact" },
    { key: "ship-compact", label: "The compact callsign · compact", ship: true, scale: "compact" },
  ];
  return (
    <section className="sp-section">
      <h2 className="sp-section-title">1 · The cycle map in the callsign&rsquo;s compact form</h2>
      <span className="sp-emblem-label">
        The real map at the card&rsquo;s {CARD_WIDTH}px: its layout, fold, ports, exit marks, seals, shelves and
        selection (press a tile; Shift-press for several). Point at a ship: its session and arc are shown in a layer
        over the map, the ship&rsquo;s dot, emblem and number exactly over the tile&rsquo;s, and nothing under it
        moves. A selected ship is washed in its hue. The third map runs Pine&rsquo;s lanes from 9, to show a two-digit
        cycle&rsquo;s width.
      </span>
      {rows.map((row) => (
        <div key={row.key} className="sp-emblem-block">
          <span className="sp-cs-join-label">{row.label}</span>
          <div className="sp-cm-maps">
            <UShipMap cycle={U_ANCHOR} ship={row.ship} scale={row.scale} />
            <UShipMap cycle={U_PINE} ship={row.ship} scale={row.scale} />
            {row.ship ? <UShipMap cycle={U_PINE_WIDE} ship scale={row.scale} /> : null}
          </div>
        </div>
      ))}
    </section>
  );
}

// ---- Section 2: one arc traced across every surface ------------------------

/** The session identity's line tier, as `SessionIdentityView` draws it, from mock facts. */
function UIdentityLine({
  callsign,
  arc,
  lane,
}: {
  callsign: string;
  /** The bound arc's name, when there is one. */
  arc?: string;
  /** The lane drawn before `^name`, when the second copy is drawn. */
  lane?: { n: number; emblem: string };
}): React.ReactElement {
  return (
    <span className="tug-session-identity" data-slot="tug-session-identity" data-tier="line">
      <span className="session-identity-run">
        <span className="session-identity-title">
          <span className="session-identity-project">tug:</span>
          <span className="session-identity-name">{callsign}</span>
        </span>
        {arc !== undefined ? (
          <>
            {lane !== undefined ? <ArcCallsign n={lane.n} emblem={lane.emblem} /> : null}
            <TugArcSigil name={arc} data-slot="session-identity-arc" />
          </>
        ) : null}
      </span>
    </span>
  );
}

/** The session atom, as the chip tier draws it, from mock facts. */
function UAtom({
  callsign,
  mark,
  phase,
  arc,
  lane,
}: {
  callsign: string;
  mark: Callsign;
  phase: string;
  arc?: string;
  lane?: { n: number; emblem: string };
}): React.ReactElement {
  return (
    <span className="tug-session-identity" data-slot="tug-session-identity" data-tier="chip" style={atomPillMarkVars()}>
      <TugCallsign
        form="atom"
        className="session-identity-callsign"
        callsign={mark}
        dot={
          <span className="session-identity-dot">
            <PhaseDot phase={phase} size={markBoxForDot(atomRegisterMetrics().dotSize)} />
          </span>
        }
      />
      <span className="session-identity-run">
        <span className="session-identity-title">
          <span className="session-identity-project">tug:</span>
          <span className="session-identity-name">{callsign}</span>
        </span>
        {arc !== undefined ? (
          <>
            {lane !== undefined ? <ArcCallsign n={lane.n} emblem={lane.emblem} /> : null}
            <TugArcSigil name={arc} data-slot="session-identity-arc" />
          </>
        ) : null}
      </span>
    </span>
  );
}

/** One subject of the trace: an arc on a cycle, or the loose session. */
interface UTraced {
  key: string;
  heading: string;
  cycle?: UCycle;
  arc?: UArc;
}

const TRACED: readonly UTraced[] = [
  { key: "a3", heading: "Anchor 3 · running", cycle: U_ANCHOR, arc: uArc(U_ANCHOR, 3) },
  { key: "a4", heading: "Anchor 4 · asking", cycle: U_ANCHOR, arc: uArc(U_ANCHOR, 4) },
  { key: "a5", heading: "Anchor 5 · ready to join, elsewhere", cycle: U_ANCHOR, arc: uArc(U_ANCHOR, 5) },
  { key: "p2", heading: "Pine 2 · running", cycle: U_PINE, arc: uArc(U_PINE, 2) },
  { key: "p1", heading: "Pine 1 · joined", cycle: U_PINE, arc: uArc(U_PINE, 1) },
  { key: "loose", heading: "Bolt · on no cycle" },
];

const tracedCallsign = (t: UTraced): Callsign =>
  t.cycle !== undefined && t.arc !== undefined
    ? laneCallsign(t.arc.n, t.cycle.emblem)
    : { emblem: emblemById(U_LOOSE.emblem) ?? null, tint: null, lane: null, cycleId: null };

const tracedPhase = (t: UTraced): string => t.arc?.phase ?? U_LOOSE.phase;
const tracedTag = (t: UTraced): string => t.arc?.callsign ?? U_LOOSE.callsign;
const tracedTitle = (t: UTraced): string => t.arc?.title ?? U_LOOSE.title;
const tracedLane = (t: UTraced, second: boolean): { n: number; emblem: string } | undefined =>
  second && t.cycle !== undefined && t.arc !== undefined ? { n: t.arc.n, emblem: t.cycle.emblem } : undefined;

/** What the arc row says after the name: a word for its state, as the line's mark does. */
function UArcStands({ arc }: { arc: UArc }): React.ReactElement {
  return arc.state === "running" ? (
    <span className="cycle-arc-mark cycle-arc-words" data-kind="words">
      {arc.stands}
    </span>
  ) : (
    <span className="cycle-arc-mark" data-kind="state">
      <CycleEntryMark state={arc.state} size="row" name={arc.arc} />
    </span>
  );
}

/**
 * The opened arc's row under the shade's map, as `CycleArcLineFace` lays it
 * out for the shade: the tile, then the session and the arc as one run, then
 * how it stands.
 */
function UArcRow({ t, ship }: { t: UTraced; ship: boolean }): React.ReactElement | null {
  const { cycle, arc } = t;
  if (cycle === undefined || arc === undefined) return <span className="sp-cm-quiet">no arc, no row</span>;
  // Today the run repeats the lane before ^name; under the ship it is said once.
  const lane = tracedLane(t, !ship);
  return (
    <div className="cycle-arc sp-cm-arcrow" data-host="shade" data-state={arc.state}>
      <div className="cycle-arc-line">
        <span className="cycle-arc-number">
          <UTileFace cycle={cycle} arc={arc} ship={ship} scale="compact" chosen />
        </span>
        <span className="cycle-arc-head">
          {arc.callsign !== "" ? (
            <UIdentityLine callsign={arc.callsign} arc={arc.arc} {...(lane !== undefined ? { lane } : {})} />
          ) : (
            <span className="cycle-arc-name-run">
              {lane !== undefined ? <ArcCallsign n={lane.n} emblem={lane.emblem} /> : null}
              <TugArcSigil name={arc.arc} data-slot="cycle-arc-name" />
            </span>
          )}
          <UArcStands arc={arc} />
        </span>
      </div>
    </div>
  );
}

/** The Session card's masthead row, as `SessionMasthead` seats it, from mock facts. */
function UMasthead({ t, second }: { t: UTraced; second: boolean }): React.ReactElement {
  const lane = tracedLane(t, second);
  return (
    <div className="sp-cm-masthead">
      <TugSessionRow
        presentation="masthead"
        indicator={
          <TugCallsign
            form="capsule"
            size={26}
            callsign={tracedCallsign(t)}
            dot={<PhaseDot phase={tracedPhase(t)} size={16} />}
          />
        }
        indicatorFit="content"
        subAlign="title"
        name={
          <UIdentityLine
            callsign={tracedTag(t)}
            {...(t.arc !== undefined ? { arc: t.arc.arc } : {})}
            {...(lane !== undefined ? { lane } : {})}
          />
        }
        description={tracedTitle(t)}
        activity={t.arc !== undefined ? `Reading ${t.arc.arc}.tsx` : "Reading composer-paste.ts"}
      />
    </div>
  );
}

/** A Workspaces session row, as the Cards card's cell seats it, from mock facts. */
function UWorkspacesRow({ t, second }: { t: UTraced; second: boolean }): React.ReactElement {
  const lane = tracedLane(t, second);
  return (
    <div className="sp-cm-workspaces">
      <TugSessionRow
        indicator={
          <TugCallsign
            form="capsule"
            size={22}
            callsign={tracedCallsign(t)}
            dot={<PhaseDot phase={tracedPhase(t)} size={16} />}
          />
        }
        indicatorFit="content"
        subAlign="edge"
        activityLine={false}
        name={<UIdentityLine callsign={tracedTag(t)} />}
        standing={
          t.arc !== undefined ? (
            <span className="sp-cm-standing">
              {lane !== undefined ? <ArcCallsign n={lane.n} emblem={lane.emblem} /> : null}
              <TugArcSigil name={t.arc.arc} data-slot="session-identity-arc" />
              <span className="sp-cm-quiet">{t.arc.stands}</span>
            </span>
          ) : (
            <span className="sp-cm-quiet">14 turns · 6.8 MB</span>
          )
        }
        description={tracedTitle(t)}
      />
    </div>
  );
}

/** The atom in a sentence. */
function UAtomSentence({ t, second }: { t: UTraced; second: boolean }): React.ReactElement {
  const lane = tracedLane(t, second);
  return (
    <p className="sp-cm-sentence">
      Ask{" "}
      <UAtom
        callsign={tracedTag(t)}
        mark={tracedCallsign(t)}
        phase={tracedPhase(t)}
        {...(t.arc !== undefined ? { arc: t.arc.arc } : {})}
        {...(lane !== undefined ? { lane } : {})}
      />{" "}
      to rebase once the index lands.
    </p>
  );
}

/** The `^name` run on its own, as the arc line and the rail name an arc. */
function UNameRun({ t }: { t: UTraced }): React.ReactElement {
  if (t.cycle === undefined || t.arc === undefined) return <span className="sp-cm-quiet">no arc</span>;
  return (
    <span className="cycle-arc-name-run sp-cm-namerun">
      <ArcCallsign n={t.arc.n} emblem={t.cycle.emblem} />
      <TugArcSigil name={t.arc.arc} data-slot="cycle-arc-name" />
    </span>
  );
}

const TRACE_ROWS: readonly { key: string; label: string; cell: (t: UTraced) => React.ReactNode }[] = [
  {
    key: "tile-today",
    label: "Map tile · today",
    cell: (t) => (t.cycle && t.arc ? <UTileFace cycle={t.cycle} arc={t.arc} ship={false} /> : null),
  },
  {
    key: "tile-ship",
    label: "Map tile · compact callsign",
    cell: (t) => (t.cycle && t.arc ? <UTileFace cycle={t.cycle} arc={t.arc} ship /> : null),
  },
  {
    key: "tile-hover",
    label: "Map tile · pointed at",
    cell: (t) => (t.cycle && t.arc ? <UTileFace cycle={t.cycle} arc={t.arc} ship label /> : null),
  },
  { key: "row-today", label: "Arc row under the map · today", cell: (t) => <UArcRow t={t} ship={false} /> },
  { key: "row-ship", label: "Arc row · the ship leads, lane once", cell: (t) => <UArcRow t={t} ship /> },
  { key: "name", label: "The ^name run", cell: (t) => <UNameRun t={t} /> },
  { key: "masthead", label: "Masthead · today (lane twice)", cell: (t) => <UMasthead t={t} second /> },
  { key: "masthead-once", label: "Masthead · lane once", cell: (t) => <UMasthead t={t} second={false} /> },
  { key: "workspaces", label: "Workspaces row · today (lane twice)", cell: (t) => <UWorkspacesRow t={t} second /> },
  { key: "workspaces-once", label: "Workspaces row · lane once", cell: (t) => <UWorkspacesRow t={t} second={false} /> },
  { key: "atom", label: "Atom in a sentence · today (lane twice)", cell: (t) => <UAtomSentence t={t} second /> },
  { key: "atom-once", label: "Atom in a sentence · lane once", cell: (t) => <UAtomSentence t={t} second={false} /> },
];

function UTraceSection(): React.ReactElement {
  return (
    <section className="sp-section">
      <h2 className="sp-section-title">2 · One arc, every surface: one column each</h2>
      <span className="sp-emblem-label">
        Each column is one arc, top to bottom: its tile on the map, pointed at, its row under the map, its ^name run,
        the masthead of the session running it, its Workspaces row and its atom. The session atom and the identity runs
        are drawn with the product&rsquo;s own classes from mock facts, because the real ones subscribe to the live
        session. &ldquo;Today&rdquo; rows show what main draws now.
      </span>
      <div className="sp-cm-trace">
        <span />
        {TRACED.map((t) => (
          <span key={t.key} className="sp-cm-trace-head">
            {t.heading}
          </span>
        ))}
        {TRACE_ROWS.map((row) => (
          <React.Fragment key={row.key}>
            <span className="sp-cm-trace-label">{row.label}</span>
            {TRACED.map((t) => (
              <span key={t.key} className="sp-cm-trace-cell">
                {row.cell(t)}
              </span>
            ))}
          </React.Fragment>
        ))}
      </div>
    </section>
  );
}

// ---- Section 3: states that agree --------------------------------------------

const STATE_ROWS: readonly { key: string; label: string; cycle: UCycle; n: number; chosen?: boolean; note: string }[] = [
  { key: "running", label: "Running", cycle: U_ANCHOR, n: 3, note: "Agrees: the session's own phase dot, first in the ship and first in the capsule." },
  { key: "asking", label: "Asking", cycle: U_ANCHOR, n: 4, note: "Agrees: the same asking dot. Today's tile draws one streaming dot whatever the session is doing, so asking never reached the map." },
  { key: "join", label: "Ready to join", cycle: U_ANCHOR, n: 5, note: "Agrees by the dot alone; the row's track says it in words." },
  { key: "ready", label: "Ready", cycle: U_PINE, n: 3, note: "A play mark where the dot goes. No session yet, so no capsule or atom to agree with." },
  { key: "joined", label: "Joined", cycle: U_PINE, n: 1, note: "A check where the dot goes, and its wires stay green. The capsule cannot say it: at the join the session's binding ends and it wears its own emblem again." },
  { key: "waiting", label: "Waiting", cycle: U_PINE, n: 4, note: "Muted ink, the hue held back, an empty ring where the dot goes." },
  { key: "dropped", label: "Dropped", cycle: U_ANCHOR, n: 7, note: "Muted, on a dashed edge, crossed." },
  { key: "unbriefed", label: "Unbriefed", cycle: U_ANCHOR, n: 8, note: "A dotted edge, no hue, nothing where the dot goes: an entry with no arc yet." },
  { key: "selected", label: "Selected", cycle: U_ANCHOR, n: 3, chosen: true, note: "The one stadium washed in its own hue; no second ring. The capsule never takes it: selection is the surface's." },
  { key: "elsewhere", label: "Elsewhere", cycle: U_ANCHOR, n: 5, note: "No corner dot. Pointing names the session; whether it is this card's or another's is no longer drawn on the map." },
  { key: "stale", label: "Fresh or stale", cycle: U_PINE, n: 3, note: "No corner dot. A change nobody has opened, or a brief gone stale, is no longer drawn on the map." },
];

function UStatesSection(): React.ReactElement {
  return (
    <section className="sp-section">
      <h2 className="sp-section-title">3 · State on a tile and on a callsign</h2>
      <span className="sp-emblem-label">
        The state lives where the session&rsquo;s dot is, first in the stadium, and the lane&rsquo;s hue stays the
        stadium&rsquo;s edge. Today&rsquo;s tile says state with its edge, which the callsign spends on identity.
      </span>
      <div className="sp-cm-states">
        {["", "Today", "Compact", "Pointed at", "Capsule, 22", "Atom", ""].map((h, i) => (
          <span key={i} className="sp-cm-trace-head">
            {h}
          </span>
        ))}
        {STATE_ROWS.map((row) => {
          const arc = uArc(row.cycle, row.n);
          const hasSession = arc.callsign !== "" && arc.state !== "joined";
          const t: UTraced = { key: row.key, heading: row.label, cycle: row.cycle, arc };
          return (
            <React.Fragment key={row.key}>
              <span className="sp-cm-trace-label">{row.label}</span>
              <span className="sp-cm-state-cell">
                <UTileFace cycle={row.cycle} arc={arc} ship={false} chosen={row.chosen === true} />
              </span>
              <span className="sp-cm-state-cell">
                <UTileFace cycle={row.cycle} arc={arc} ship chosen={row.chosen === true} />
              </span>
              <span className="sp-cm-state-cell">
                <UTileFace cycle={row.cycle} arc={arc} ship label chosen={row.chosen === true} />
              </span>
              <span className="sp-cm-state-cell">
                {hasSession ? (
                  <TugCallsign
                    form="capsule"
                    size={22}
                    callsign={tracedCallsign(t)}
                    dot={<PhaseDot phase={arc.phase} size={16} />}
                  />
                ) : (
                  <span className="sp-cm-quiet">{arc.state === "joined" ? "own emblem again" : "no session"}</span>
                )}
              </span>
              <span className="sp-cm-state-cell">
                {hasSession ? (
                  <UAtom callsign={arc.callsign} mark={tracedCallsign(t)} phase={arc.phase} arc={arc.arc} />
                ) : (
                  <span className="sp-cm-quiet">{arc.state === "joined" ? "own emblem again" : "no session"}</span>
                )}
              </span>
              <span className="sp-cm-state-note">{row.note}</span>
            </React.Fragment>
          );
        })}
      </div>
    </section>
  );
}

// ---- Section 4: the masthead's doubled lane ----------------------------------

function UMastheadSection(): React.ReactElement {
  const subjects = TRACED.filter((t) => t.arc !== undefined).slice(0, 4);
  return (
    <section className="sp-section">
      <h2 className="sp-section-title">4 · The masthead&rsquo;s lane, twice or once</h2>
      <span className="sp-emblem-label">
        A bound session&rsquo;s masthead leads with the capsule, which already says the emblem and the lane, and then
        names the arc with the same callsign before ^name. The same doubling is on main in the Workspaces row&rsquo;s
        standing line and inside the session atom.
      </span>
      <div className="sp-cm-mastheads">
        <span className="sp-cs-join-label">Today: the capsule, and the callsign again before ^name</span>
        <span className="sp-cs-join-label">Once: the capsule alone; ^name stands bare</span>
        {subjects.map((t) => (
          <React.Fragment key={t.key}>
            <UMasthead t={t} second />
            <UMasthead t={t} second={false} />
          </React.Fragment>
        ))}
      </div>
    </section>
  );
}

// ---- Round nine: heft on the map --------------------------------------------

/**
 * On the deck the compact callsign reads well beside text, in the masthead
 * and the atoms, but on the Cycles & Arcs card's map it was too slight: a
 * 20px stadium holding a 13px emblem and a 12px number. The map has no line
 * of text to sit in, so its tiles may stand taller.
 *
 * Six proportions were drawn; the user chose E+ and asked for the rest to go.
 * E+ is the shade's full tile at a narrower width: a 26px stadium, an 18px
 * emblem and a 16px number, 50px wide for one-digit lanes and 60 for two, a
 * 14px label on the hover's copy, a 16px badge disc, and sketch seals whose
 * ring grows 2px past its 26px box, to 30px, with a 16px letter.
 *
 * E+ has landed: it is the map's compact size, so this section draws the
 * product's compact map and tile with nothing of its own set.
 */

/** Every state of one cycle in a row, then the opened arc's row lead beside its title. */
function UHeftStrip(): React.ReactElement {
  const cycle = U_ANCHOR;
  const row = uArc(cycle, 3);
  return (
    <div className="sp-heft-strip">
      <span className="sp-heft-tiles">
        {cycle.arcs.map((arc) => (
          <CycleMapTileFace
            key={arc.n}
            tile={uTileOf(arc)}
            hues={uHues(cycle, arc)}
            chosen={arc.n === 3}
          />
        ))}
      </span>
      <span className="sp-heft-row">
        <CycleMapTileFace tile={uTileOf(row)} hues={uHues(cycle, row)} />
        <span className="sp-heft-row-title">{row.title}</span>
      </span>
    </div>
  );
}

function UHeftSection(): React.ReactElement {
  return (
    <section className="sp-section">
      <h2 className="sp-section-title">9 · Heft: the cycle map at 26px, with larger seals</h2>
      <span className="sp-emblem-label">
        The tile is the shade&rsquo;s full callsign at a narrower width: 26px tall, an 18px emblem and a 16px
        number; the sketch seals ring at 30px with a 16px letter. Every state in a row, with the opened arc&rsquo;s
        row lead beside its title, then the real map at the card&rsquo;s {CARD_WIDTH}px, one-digit and two-digit.
        Point at a tile: its copy lies exactly over it, and only its label is new.
      </span>
      <UHeftStrip />
      <div className="sp-cm-maps">
        <UShipMap cycle={U_ANCHOR} ship scale="compact" />
        <UShipMap cycle={U_PINE_WIDE} ship scale="compact" />
      </div>
    </section>
  );
}

// ---- Section 8: the cycle header, and a map whose emblem is on the hover ---

/**
 * The map's tile, now 36×25: a 25px compact callsign holding the lane number
 * alone. At 36 a digit stands between the stadium's round ends and the
 * badge's disc clears it; two digits widen it by the product's ten pixels, to
 * 46. A row is a pixel shorter than at 26.
 */
function uMeasures36(widest: number): CycleMapMeasures {
  const d = CYCLE_MAP_MEASURES.compact;
  const grow = widest >= 10 ? 10 : 0;
  return { ...d, tileW: 36 + grow, colW: d.colW - 14 + grow, tileH: 25, rowH: d.rowH - 1 };
}

/** How a cycle's header tells it from a session's masthead. */
type UHeadStyle = "orbit" | "tile" | "glyph" | "tally";

const U_HEAD_STYLES: readonly { key: UHeadStyle; label: string }[] = [
  { key: "orbit", label: "A · Orbit: the emblem in a dashed ring, a cycle going round" },
  { key: "tile", label: "B · Square: the emblem in a rounded square, where a session's is a stadium" },
  { key: "glyph", label: "C · Mark: a cycle glyph between the project and the name" },
  { key: "tally", label: "D · Tally: a stadium like a session's, holding the count where a session holds its dot" },
];

/** A cycle's landed count, as the rail says it. */
function uCount(cycle: UCycle): string {
  const briefed = cycle.arcs.filter((a) => a.state !== "unbriefed");
  const landed = briefed.filter((a) => a.state === "joined").length;
  const unbriefed = cycle.arcs.length - briefed.length;
  return unbriefed > 0 ? `${landed}/${briefed.length} · ${unbriefed} to brief` : `${landed}/${briefed.length}`;
}

/** The cycle's emblem in the header's lead, held as the style says. */
function UCycleMark({ cycle, style }: { cycle: UCycle; style: UHeadStyle }): React.ReactElement {
  const Icon = uEmblem(cycle.emblem)?.icon;
  const tint = cycle.tint ?? null;
  const emblem = (
    <span
      className="sp-ch-emblem"
      style={tint === null ? undefined : { color: `var(--tug7-element-chart-fill-normal-series${tint}-rest)` }}
    >
      {Icon !== undefined ? <Icon size="1em" strokeWidth={2} aria-hidden="true" /> : null}
    </span>
  );
  if (style === "tally") {
    const briefed = cycle.arcs.filter((a) => a.state !== "unbriefed");
    return (
      <span className="sp-ch-mark" data-style="tally">
        {emblem}
        <span className="sp-ch-tally">
          {briefed.filter((a) => a.state === "joined").length}/{briefed.length}
        </span>
      </span>
    );
  }
  return (
    <span className="sp-ch-mark" data-style={style}>
      {emblem}
    </span>
  );
}

/** The header's line: `project:name` as a session's masthead sets it, the count, and the options. */
function UCycleHeadLine({ cycle, style }: { cycle: UCycle; style: UHeadStyle }): React.ReactElement {
  return (
    <span className="sp-ch-head">
      <span className="sp-ch-title">
        <span className="sp-ch-project">tug:</span>
        {style === "glyph" ? (
          <span className="sp-ch-glyph" aria-hidden="true">
            <IterationCw size="1em" strokeWidth={2.25} />
          </span>
        ) : null}
        <span className="sp-ch-name">{cycle.name}</span>
      </span>
      {style !== "tally" ? <span className="sp-ch-count">{uCount(cycle)}</span> : null}
      <span className="sp-ch-options" aria-hidden="true">
        <MoreHorizontal size={16} />
      </span>
    </span>
  );
}

/**
 * One cycle as the Cycles & Arcs card's rail would draw it: the leading
 * chevron, the emblem in the style under trial, `tug:` and the name, the
 * count, and the map under it at 36×25 with numbers alone on its tiles. The
 * hover's copy grows both ways: the emblem to the left, the session and arc
 * to the right.
 */
function UCycleRailCard({ cycle, style }: { cycle: UCycle; style: UHeadStyle }): React.ReactElement {
  const measures = uMeasures36(Math.max(...cycle.arcs.map((a) => a.n)));
  const tiles = useMemo(() => cycle.arcs.map(uTileOf), [cycle]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set());
  return (
    <div className="sp-rail">
      <TugAccordion type="multiple" defaultValue={["cycle"]} variant="plain" density="compact" chevron="leading" contentInset="none">
        <TugAccordionItem
          value="cycle"
          className="sp-rail-item"
          fill="trailing"
          trigger={<UCycleMark cycle={cycle} style={style} />}
          trailing={<UCycleHeadLine cycle={cycle} style={style} />}
        >
          <div className="sp-rail-map">
            <CycleMap
              tiles={tiles}
              sketches={cycle.sketches}
              shelves={cycle.shelves}
              emblem={cycle.emblem}
              tint={cycle.tint ?? null}
              wrap
              size="compact"
              measures={measures}
              chosen={chosen}
              onPress={(key) => setChosen((prev) => (prev.has(key) ? new Set() : new Set([key])))}
              onClear={() => setChosen(new Set())}
            />
          </div>
        </TugAccordionItem>
      </TugAccordion>
    </div>
  );
}

/** A session's masthead line, for the header to be told apart from. */
function USessionReference(): React.ReactElement {
  const t = TRACED.find((x) => x.arc !== undefined) ?? TRACED[0];
  return (
    <div className="sp-ch-reference">
      <TugCallsign form="capsule" size={26} callsign={tracedCallsign(t)} dot={<PhaseDot phase={tracedPhase(t)} size={16} />} />
      <UIdentityLine callsign={tracedTag(t)} />
    </div>
  );
}

function URailSection(): React.ReactElement {
  return (
    <section className="sp-section">
      <h2 className="sp-section-title">8 · The cycle header, and a map whose emblem is on the hover</h2>
      <span className="sp-emblem-label">
        The CYCLE badge is gone: the header leads with the cycle&rsquo;s emblem, then names it as a session&rsquo;s
        masthead names a session, <code>tug:</code> and the name. Each row tries one way to tell the cycle from a
        session; a session&rsquo;s masthead line is first, for reference. The map&rsquo;s tiles are 36×25 (46 with two
        digits) and hold the lane number alone. Point at a tile: its copy grows to the left with the cycle&rsquo;s emblem, its number over
        the tile&rsquo;s, and to the right with its session and arc. The right-hand map runs Pine&rsquo;s lanes from 9,
        for the two-digit width.
      </span>
      <div className="sp-emblem-block">
        <span className="sp-cs-join-label">A session&rsquo;s masthead line</span>
        <USessionReference />
      </div>
      {U_HEAD_STYLES.map((s) => (
        <div key={s.key} className="sp-emblem-block">
          <span className="sp-cs-join-label">{s.label}</span>
          <div className="sp-cm-maps">
            <UCycleRailCard cycle={U_ANCHOR} style={s.key} />
            <UCycleRailCard cycle={U_PINE_WIDE} style={s.key} />
          </div>
        </div>
      ))}
    </section>
  );
}

function UnifySections(): React.ReactElement {
  return (
    <UEmblemDeckProvider>
      <HeaderFitSection />
      <URailSection />
      <UHeftSection />
      <UEmblemSection />
      <UTileMapsSection />
      <UTraceSection />
      <UStatesSection />
      <UMastheadSection />
    </UEmblemDeckProvider>
  );
}

const STROKES: readonly number[] = [1.5, 2, 2.5];

function SpikeSessionEmblems(): React.ReactElement {
  return (
    <div className="sp-content">
      <UnifySections />
      <CallsignSections />
      <LockupSections />

      <section className="sp-section">
        <h2 className="sp-section-title">The set: a hundred emblems, twenty families of five</h2>
        <div className="sp-emblem-families">
          {FAMILIES.map((family) => (
            <div key={family.name} className="sp-emblem-family">
              <span className="sp-emblem-label">{family.name}</span>
              <div className="sp-emblem-row">
                {family.emblems.map((emblem) => (
                  <NamedEmblem key={emblem.id} emblem={emblem} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">All hundred at once, at each working size</h2>
        {SIZES.map(({ size, note }) => (
          <div key={size} className="sp-emblem-block">
            <span className="sp-emblem-label">{note}</span>
            <div className="sp-emblem-crowd">
              {EMBLEMS.map((emblem) => (
                <EmblemSeal key={emblem.id} emblem={emblem} size={size} />
              ))}
            </div>
          </div>
        ))}
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">In a session&rsquo;s identity line, beside a lane number</h2>
        <div className="sp-emblem-lines">
          {MOCK_SESSIONS.map((session) => (
            <div key={session.callsign} className="sp-emblem-line">
              <EmblemSeal emblem={byId(session.emblem)} size={18} />
              <span className="sp-emblem-callsign">{session.callsign}</span>
              {session.arc !== undefined ? (
                <TugArcSigil name={session.arc} data-slot="sp-emblem-arc" />
              ) : null}
              {session.lane !== undefined ? <LaneSeal n={session.lane} /> : null}
            </div>
          ))}
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">The ring&rsquo;s edge and ground</h2>
        <div className="sp-emblem-block">
          <span className="sp-emblem-label">Plain edge: the picture alone carries identity</span>
          <div className="sp-emblem-crowd">
            {EMBLEMS.slice(0, 25).map((emblem) => (
              <EmblemSeal key={emblem.id} emblem={emblem} size={22} />
            ))}
          </div>
        </div>
        <div className="sp-emblem-block">
          <span className="sp-emblem-label">Series hue on the edge: eight hues, a second cue</span>
          <div className="sp-emblem-crowd">
            {EMBLEMS.slice(0, 25).map((emblem, index) => (
              <EmblemSeal key={emblem.id} emblem={emblem} size={22} hue={(index % 8) + 1} />
            ))}
          </div>
        </div>
        <div className="sp-emblem-block">
          <span className="sp-emblem-label">On the raised ground: a disc, for a mark over a busy surface</span>
          <div className="sp-emblem-crowd">
            {EMBLEMS.slice(0, 25).map((emblem, index) => (
              <EmblemSeal key={emblem.id} emblem={emblem} size={22} hue={(index % 8) + 1} raised />
            ))}
          </div>
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">Stroke weight, at 18px</h2>
        {STROKES.map((stroke) => (
          <div key={stroke} className="sp-emblem-block">
            <span className="sp-emblem-label">
              {stroke}
              {stroke === 2 ? " (lucide's own)" : ""}
            </span>
            <div className="sp-emblem-crowd">
              {EMBLEMS.slice(0, 25).map((emblem) => (
                <EmblemSeal key={emblem.id} emblem={emblem} size={18} stroke={stroke} />
              ))}
            </div>
          </div>
        ))}
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">Nearest neighbours: the groups most likely to be mixed up</h2>
        <div className="sp-emblem-near">
          {NEAR_GROUPS.map((group) => (
            <div key={group.shared} className="sp-emblem-near-group">
              <span className="sp-emblem-label">{group.shared}</span>
              <div className="sp-emblem-crowd">
                {group.ids.map((id) => (
                  <EmblemSeal key={id} emblem={byId(id)} size={18} />
                ))}
              </div>
              <div className="sp-emblem-crowd">
                {group.ids.map((id) => (
                  <EmblemSeal key={id} emblem={byId(id)} size={26} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export const spike: SpikeDef = {
  name: "session-emblems",
  title: "Session Emblems",
  blurb: "Which hundred marks can tell every session on the deck apart, each drawn in a seal's ring?",
  icon: "Anchor",
  size: {
    min: { width: 420, height: 350 },
    preferred: { width: 760, height: 720 },
  },
  component: () => <SpikeSessionEmblems />,
};
