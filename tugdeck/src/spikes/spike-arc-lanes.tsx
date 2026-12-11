/**
 * spike-arc-lanes.tsx — how does a panel say which arc it belongs to, and how
 * does an arc say which panels are its own?
 *
 * The question is Tito's: with several arcs of a cycle running side by side,
 * nothing on a panel says "this one came from arc 5", so the lanes of work
 * cannot be told apart at a glance. The shipped deck names a bound arc as
 * `^name` on the session's identity line, in the same ink as everything
 * around it, and the cycle's row for an arc names no panel at all.
 *
 * The bench is one cycle of five arcs beside a deck of eight panels, and it
 * tries four ideas at once:
 *
 *  1. **A lane has a colour and a number.** An arc takes a series hue and its
 *     ordinal in the cycle, the way a sketch takes a hue on the cycle map,
 *     and wears both everywhere it is named. The "Panel mark" control sets
 *     how loudly a panel wears them: not at all (today), as a numbered seal
 *     beside the arc's name, as a stripe on the title bar's leading edge, or
 *     as a tint over the whole title bar.
 *  2. **The arc names its panels.** Each arc's row ends in one chip per panel
 *     on its lane, so the link reads from the cycle's side too.
 *  3. **Pointing lights the lane.** Resting the pointer on an arc, a chip or
 *     a panel lights every panel of that lane and dims the rest; a click
 *     holds it lit, and a second click lets go.
 *  4. **Belonging has kinds.** A panel is on a lane because its session ran
 *     the arc, because somebody bound it, because it shows one of the arc's
 *     documents, or because its shell stands in the arc's worktree. The last
 *     section lists the deck grouped by lane and says the kind on each row,
 *     which is also what a Cards card sorted by lane would look like.
 *
 * What is real and what is a drawing: `ArcSigil`, `ArcLifecycleMark`,
 * `TugBadge`, `TugListRow` and the choice group are the shipped components
 * over fixture data. The panels are miniatures drawn here, and the seal, the
 * stripe and the tint are spike-local CSS, because they are the question.
 * Lighting a lane is a `data-lit` attribute on the bench, written by the
 * pointer handlers and read by the stylesheet ([L06]); nothing here sends a
 * frame or reads the deck.
 *
 * @module spikes/spike-arc-lanes
 */

import "./spike.css";
import "./spike-arc-lanes.css";

import React, { useCallback, useId, useRef, useState } from "react";

import { ArcLifecycleMark } from "@/components/tugways/arc-lifecycle-mark";
import { ArcSigil } from "@/components/tugways/arc-sigil";
import { arcTrackModel, type ArcTrackModel } from "@/components/tugways/tug-arc-track";
import { TugBadge } from "@/components/tugways/tug-badge";
import { TugChoiceGroup, type TugChoiceItem } from "@/components/tugways/tug-choice-group";
import { TugListRow, TugListRowTitle } from "@/components/tugways/tug-list-row";
import { useResponderForm } from "@/components/tugways/use-responder-form";

import type { SpikeDef } from "./spike-registry";

// ---------------------------------------------------------------------------
// The fixture — one cycle, five arcs, eight panels
// ---------------------------------------------------------------------------

const ROOT = "/work/tug";
const CYCLE = "Search";

type ArcState = "landed" | "running" | "queued";

interface ArcFixture {
  /** The arc's ordinal in its cycle, which is also its series hue. */
  lane: number;
  name: string;
  state: ArcState;
  /** The lifecycle model of a running arc. */
  model: ArcTrackModel | null;
}

function running(
  name: string,
  current: number,
  total: number,
  stage: "implement" | "audit",
): ArcTrackModel {
  const auditing = stage === "audit";
  return arcTrackModel({
    documents: {
      brief: `${ROOT}/.tug/arcs/${name}/brief.md`,
      plan: `${ROOT}/.tug/arcs/${name}/plan.md`,
    },
    arcKind: "planned",
    arc: { stage },
    stage: "implementing",
    steps: Array.from({ length: total }, (_, i) => ({
      title: `Step ${i + 1}`,
      status:
        auditing || i + 1 < current
          ? "done"
          : i + 1 === current
            ? "in progress"
            : "pending",
    })),
  });
}

const ARCS: readonly ArcFixture[] = [
  { lane: 1, name: "search-index", state: "landed", model: null },
  { lane: 2, name: "search-query", state: "running", model: running("search-query", 3, 6, "implement") },
  { lane: 3, name: "search-ranking", state: "running", model: running("search-ranking", 5, 5, "audit") },
  { lane: 4, name: "export-csv", state: "running", model: running("export-csv", 1, 4, "implement") },
  { lane: 5, name: "search-ui", state: "queued", model: null },
];

/** Why a panel is on a lane. */
type Belonging = "ran" | "bound" | "document" | "worktree";

const BELONGING: Record<Belonging, string> = {
  ran: "ran the arc's stages",
  bound: "bound by hand",
  document: "shows the arc's plan",
  worktree: "shell in the arc's worktree",
};

interface PanelFixture {
  key: string;
  /** The slot letter the panel answers to on its chip. */
  chip: string;
  kind: "Session" | "Text" | "Shell";
  title: string;
  /** The lane it is on, or 0 for none. */
  lane: number;
  belonging: Belonging | null;
  /** What an unbound panel says of itself. */
  note?: string;
}

const PANELS: readonly PanelFixture[] = [
  { key: "a", chip: "A", kind: "Session", title: "odd-kiln", lane: 2, belonging: "ran" },
  { key: "b", chip: "B", kind: "Session", title: "mighty-cabin", lane: 3, belonging: "ran" },
  { key: "c", chip: "C", kind: "Session", title: "plain-otter", lane: 0, belonging: null, note: `laid out the ${CYCLE} cycle` },
  { key: "d", chip: "D", kind: "Session", title: "brisk-fjord", lane: 4, belonging: "ran" },
  { key: "e", chip: "E", kind: "Session", title: "curly-apple", lane: 2, belonging: "bound" },
  { key: "f", chip: "F", kind: "Text", title: "plan.md", lane: 3, belonging: "document" },
  { key: "g", chip: "G", kind: "Shell", title: "zsh", lane: 4, belonging: "worktree" },
  { key: "h", chip: "H", kind: "Session", title: "tidy-comet", lane: 0, belonging: null, note: "on no arc" },
];

const arcOf = (lane: number): ArcFixture | null =>
  ARCS.find((arc) => arc.lane === lane) ?? null;

const panelsOn = (lane: number): readonly PanelFixture[] =>
  PANELS.filter((panel) => panel.lane === lane);

// ---------------------------------------------------------------------------
// The control
// ---------------------------------------------------------------------------

type Mark = "today" | "seal" | "stripe" | "tint";

const MARK_ITEMS: TugChoiceItem[] = [
  { value: "today", label: "Today", tooltip: "The arc's name in plain ink, and nothing else" },
  { value: "seal", label: "Seal", tooltip: "The arc's number in its colour, beside its name" },
  { value: "stripe", label: "Stripe", tooltip: "The seal, and the colour down the title bar's leading edge" },
  { value: "tint", label: "Tint", tooltip: "The seal, and the colour washed over the whole title bar" },
];

// ---------------------------------------------------------------------------
// Lighting a lane — a DOM attribute, never React state ([L06])
// ---------------------------------------------------------------------------

interface Lighting {
  benchRef: React.RefObject<HTMLDivElement | null>;
  /** Props for anything that stands for a lane: point to light, click to hold. */
  lane: (lane: number) => {
    "data-lane": number;
    onPointerEnter: () => void;
    onPointerLeave: () => void;
    onClick: () => void;
  };
}

function useLaneLighting(): Lighting {
  const benchRef = useRef<HTMLDivElement | null>(null);
  const held = useRef(0);
  const show = useCallback((lane: number) => {
    const bench = benchRef.current;
    if (bench === null) return;
    if (lane === 0) delete bench.dataset.lit;
    else bench.dataset.lit = String(lane);
    if (held.current === 0) delete bench.dataset.held;
    else bench.dataset.held = String(held.current);
  }, []);
  const lane = useCallback(
    (n: number) => ({
      "data-lane": n,
      onPointerEnter: () => {
        if (n !== 0) show(n);
      },
      onPointerLeave: () => show(held.current),
      onClick: () => {
        held.current = held.current === n ? 0 : n;
        show(held.current);
      },
    }),
    [show],
  );
  return { benchRef, lane };
}

// ---------------------------------------------------------------------------
// The parts
// ---------------------------------------------------------------------------

/** The arc's ordinal in its cycle, ringed in its colour. */
function Seal({ lane }: { lane: number }): React.ReactElement {
  return (
    <span className="sp-lanes-seal" aria-label={`arc ${lane} of ${ARCS.length}`}>
      {lane}
    </span>
  );
}

function ArcStanding({ arc }: { arc: ArcFixture }): React.ReactElement {
  if (arc.model !== null) {
    return <ArcLifecycleMark model={arc.model} size="row" name={arc.name} showWord />;
  }
  return (
    <TugBadge size="xs" emphasis="tinted" role={arc.state === "landed" ? "success" : "inherit"}>
      {arc.state === "landed" ? "Landed" : "Queued"}
    </TugBadge>
  );
}

/** One arc of the cycle, ending in a chip for each panel on its lane. */
function ArcRow({ arc, light }: { arc: ArcFixture; light: Lighting }): React.ReactElement {
  const panels = panelsOn(arc.lane);
  return (
    <div className="sp-lanes-arc" {...light.lane(arc.lane)}>
      <Seal lane={arc.lane} />
      <span className="sp-lanes-arc-name">
        <ArcSigil name={arc.name} slot="spike-arc-lanes-row" />
      </span>
      <span className="sp-lanes-arc-standing">
        <ArcStanding arc={arc} />
      </span>
      <span className="sp-lanes-chips">
        {panels.length === 0 ? (
          <span className="sp-lanes-none">no panel</span>
        ) : (
          panels.map((panel) => (
            <span
              key={panel.key}
              className="sp-lanes-chip"
              title={`${panel.kind} ${panel.title}: ${BELONGING[panel.belonging ?? "bound"]}`}
            >
              {panel.chip}
            </span>
          ))
        )}
      </span>
    </div>
  );
}

/** A miniature panel: a title bar and one line saying why it is where it is. */
function Pane({ panel, light }: { panel: PanelFixture; light: Lighting }): React.ReactElement {
  const arc = arcOf(panel.lane);
  return (
    <div className="sp-lanes-pane" {...light.lane(panel.lane)}>
      <div className="sp-lanes-pane-bar">
        <span className="sp-lanes-pane-chip">{panel.chip}</span>
        <span className="sp-lanes-pane-title">{panel.title}</span>
        {arc !== null ? (
          <span className="sp-lanes-pane-arc">
            <Seal lane={arc.lane} />
            <ArcSigil name={arc.name} slot="spike-arc-lanes-pane" />
          </span>
        ) : null}
      </div>
      <div className="sp-lanes-pane-body">
        <span className="sp-lanes-pane-kind">{panel.kind}</span>
        <span className="sp-lanes-pane-why">
          {panel.belonging !== null ? BELONGING[panel.belonging] : panel.note}
        </span>
        {arc?.model != null ? (
          <span className="sp-lanes-pane-standing">
            <ArcLifecycleMark model={arc.model} size="row" name={arc.name} showWord />
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** The deck as a list grouped by lane, with the kind of belonging on each row. */
function LaneList({ light }: { light: Lighting }): React.ReactElement {
  const groups: { lane: number; arc: ArcFixture | null }[] = [
    ...ARCS.filter((arc) => panelsOn(arc.lane).length > 0).map((arc) => ({ lane: arc.lane, arc })),
    { lane: 0, arc: null },
  ];
  return (
    <div className="sp-lanes-list">
      {groups.map(({ lane, arc }) => (
        <div key={lane} className="sp-lanes-group" {...light.lane(lane)}>
          <div className="sp-lanes-group-head">
            {arc !== null ? (
              <>
                <Seal lane={arc.lane} />
                <ArcSigil name={arc.name} slot="spike-arc-lanes-group" />
                <span className="sp-lanes-arc-standing">
                  <ArcStanding arc={arc} />
                </span>
              </>
            ) : (
              <span className="sp-lanes-group-none">No arc</span>
            )}
          </div>
          {panelsOn(lane).map((panel) => (
            <TugListRow
              key={panel.key}
              density="compact"
              leading={<span className="sp-lanes-pane-chip">{panel.chip}</span>}
              trailing={
                <span className="sp-lanes-row-why">
                  {panel.belonging !== null ? BELONGING[panel.belonging] : panel.note}
                </span>
              }
            >
              <TugListRowTitle>
                {panel.kind} · {panel.title}
              </TugListRowTitle>
            </TugListRow>
          ))}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The bench
// ---------------------------------------------------------------------------

function SpikeArcLanes(): React.ReactElement {
  const [mark, setMark] = useState<Mark>("seal");
  const markId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [markId]: (v) => setMark(v as Mark) },
  });
  const light = useLaneLighting();

  return (
    <ResponderScope>
      <div
        className="sp-content"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <div className="sp-lanes" data-mark={mark} ref={light.benchRef}>
          <section className="sp-section">
            <h2 className="sp-section-title">Panel mark</h2>
            <TugChoiceGroup items={MARK_ITEMS} value={mark} senderId={markId} size="sm" />
            <p className="sp-lanes-caption">
              Point at an arc, a chip or a panel to light its lane. Click to hold it lit.
            </p>
          </section>

          <section className="sp-section">
            <h2 className="sp-section-title">The cycle names its panels · the panels wear their arc</h2>
            <div className="sp-lanes-bench">
              <figure className="sp-lanes-cycle">
                <figcaption>
                  {CYCLE} · {ARCS.length} arcs
                </figcaption>
                {ARCS.map((arc) => (
                  <ArcRow key={arc.lane} arc={arc} light={light} />
                ))}
              </figure>
              <figure className="sp-lanes-deck">
                <figcaption>The deck · {PANELS.length} panels</figcaption>
                <div className="sp-lanes-panes">
                  {PANELS.map((panel) => (
                    <Pane key={panel.key} panel={panel} light={light} />
                  ))}
                </div>
              </figure>
            </div>
          </section>

          <section className="sp-section">
            <h2 className="sp-section-title">The deck, grouped by lane</h2>
            <LaneList light={light} />
          </section>
        </div>
      </div>
    </ResponderScope>
  );
}

export const spike: SpikeDef = {
  name: "arc-lanes",
  title: "Arc Lanes",
  blurb: "How does a panel say which arc it belongs to, and how does an arc say which panels are its own?",
  icon: "Waypoints",
  size: {
    min: { width: 560, height: 420 },
    preferred: { width: 980, height: 760 },
  },
  component: () => <SpikeArcLanes />,
};
