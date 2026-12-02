/**
 * spike-cycle-arc-room.tsx — how should an open arc on the Session card's
 * cycle shade use the width it has, and what should the user be able to hide?
 *
 * The shipped shade opens an arc to three kinds of content, stacked in one
 * column at the leading edge: the steps, what the arc is made of (its arc,
 * session and brief), and its verbs. Step titles are short, so on a card of
 * ordinary width the right half of the shade is empty while the shade grows
 * tall. This spike draws the same open arc three ways, one under another, so
 * the height each one costs can be read off:
 *
 *   - **Stacked** is the shipped arrangement, for comparison.
 *   - **Beside** keeps the steps as one list and stands the links and the
 *     verbs in a panel at the trailing edge, where the empty room is.
 *   - **Columns** flows the steps into as many columns as the width holds,
 *     and puts the links and the verbs on one foot line under them.
 *
 * Every frame's `…` menu holds the same four Show items: the map, the
 * finished steps, the links, and the controls. Finished steps that are hidden
 * are counted in one quiet line, and the steps left keep their own numbers.
 * The checkboxes above the frames are the same four choices, kept in view so
 * the combinations can be tried quickly.
 *
 * The header, the map, the arc's line, the step rows, the atoms and the
 * buttons are the shipped parts, in the shipped classes; only what the line
 * opens to is laid out here. The verbs are stand-ins and send nothing.
 */

import "./spike.css";
import "@/components/tugways/cycle-surface/cycle-surface.css";
import "@/components/tugways/cycle-surface/cycle-mapped.css";
import "@/components/tugways/cycle-surface/cycle-arc-line.css";
import "./spike-cycle-arc-room.css";

import React, { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, GitCommitHorizontal, MoreHorizontal, RotateCcw, Square, Trash2, Unlink } from "lucide-react";

import type { SpikeDef } from "./spike-registry";
import { ArcLifecycleLine } from "@/components/tugways/arc-lifecycle-line";
import { ArcStepItems } from "@/components/tugways/arc-step-list";
import { SessionIdentityView } from "@/components/tugways/cards/session-identity";
import { CycleMap, type CycleMapSketch, type CycleMapTile } from "@/components/tugways/cycle-map";
import { entryKey } from "@/components/tugways/cycle-map-layout";
import { TugPopupMenu, type TugPopupMenuEntry } from "@/components/tugways/internal/tug-popup-menu";
import { arcTrackModel, type ArcTrackModel } from "@/components/tugways/tug-arc-track";
import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugCheckbox } from "@/components/tugways/tug-checkbox";
import { TugChoiceGroup, type TugChoiceItem } from "@/components/tugways/tug-choice-group";
import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugPopupListFrame, TugPopupListScroller } from "@/components/tugways/tug-popup-list";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { CONTENT_WIDTH_PRESETS, CONTENT_WIDTH_LABELS, CONTENT_WIDTH_PX } from "@/lib/layout-imposer";
import type { ArcStep } from "@/lib/changeset-types";
import { useSessionIdentity } from "@/lib/session-identity";
import { sessionNameStore } from "@/lib/session-name-store";
import { sessionTagStore } from "@/lib/session-tag-store";

// ---------------------------------------------------------------------------
// Fixture — the cycle in the screenshot the spike was asked from, at two
// points of its first arc, and a long arc beside it
// ---------------------------------------------------------------------------

const ROAD = "0a11ce00-0000-4000-8000-0000000ca401";
sessionNameStore.setName(ROAD, "movie words");
sessionTagStore.setTag(ROAD, "homey-road");

interface Fixture {
  cycle: string;
  title: string;
  arc: string;
  brief: string;
  next: string;
  steps: readonly ArcStep[];
  track: ArcTrackModel;
}

/** `done` closed steps, then one in progress, then pending. */
function stepsAt(titles: readonly string[], done: number): ArcStep[] {
  return titles.map((title, i) => ({
    title,
    status: i < done ? "done" : i === done ? "in progress" : "pending",
  }));
}

function running(name: string, list: readonly ArcStep[]): ArcTrackModel {
  const dir = `/spike/.tug/arcs/${name}`;
  return arcTrackModel({
    documents: { brief: `${dir}/brief.md`, plan: `${dir}/plan.md` },
    arcKind: "planned",
    arc: { stage: "implement" },
    stage: "implementing",
    steps: list,
    holdersBusy: true,
  });
}

const MOVIE_TITLES = [
  "Value renames in Upgrade",
  "The kind `full` and the choreography `movie`",
  "The app says movie and Export Video…",
  "The assistant says movie",
  "The command and the docs say movie",
  "The whole suite and the frame gate",
];

const SCRIPT_TITLES = [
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
];

function movie(done: number): Fixture {
  const steps = stepsAt(MOVIE_TITLES, done);
  return {
    cycle: "Movie and scene words",
    title: "The document is a movie, and what it exports is a video",
    arc: "liven-movie-words",
    brief: "briefs/liven-movie-words-brief.md",
    next: "A scene is a scene in every view",
    steps,
    track: running("liven-movie-words", steps),
  };
}

function script(): Fixture {
  const steps = stepsAt(SCRIPT_TITLES, 4);
  return {
    cycle: "Script breakdown",
    title: "The Script: a breakdown's script written in Liven, with its shots",
    arc: "liven-script-view",
    brief: "briefs/liven-script-view-brief.md",
    next: "The Script: the shot list exports",
    steps,
    track: running("liven-script-view", steps),
  };
}

const FIXTURES: Record<string, Fixture> = {
  start: movie(0),
  mid: movie(3),
  long: script(),
};

const FIXTURE_ITEMS: TugChoiceItem[] = [
  { value: "start", label: "6 steps, at step 1" },
  { value: "mid", label: "6 steps, at step 4" },
  { value: "long", label: "13 steps, at step 5" },
];

const WIDTH_ITEMS: TugChoiceItem[] = [
  { value: "fit", label: "Card width" },
  // The deck's own Card Width presets, at the content widths they set.
  ...CONTENT_WIDTH_PRESETS.map((w) => ({
    value: String(CONTENT_WIDTH_PX[w]),
    label: `${CONTENT_WIDTH_LABELS[w]} · ${CONTENT_WIDTH_PX[w]}`,
  })),
];

// ---------------------------------------------------------------------------
// What the user may show and hide
// ---------------------------------------------------------------------------

/** The four things the shade's `…` menu shows and hides. */
interface View {
  map: boolean;
  finished: boolean;
  links: boolean;
  controls: boolean;
}

type ViewKey = keyof View;

const VIEW_LABELS: Record<ViewKey, string> = {
  map: "Map",
  finished: "Finished Steps",
  links: "Arc, Session and Brief",
  controls: "Controls",
};

const VIEW_KEYS: readonly ViewKey[] = ["map", "finished", "links", "controls"];

type Arrangement = "stacked" | "beside" | "columns";

const ARRANGEMENTS: readonly { id: Arrangement; label: string; says: string }[] = [
  {
    id: "stacked",
    label: "Stacked · as shipped",
    says: "Steps, then a row each for the arc, session and brief, then the verbs. Everything at the leading edge.",
  },
  {
    id: "beside",
    label: "Beside",
    says: "The steps keep one list. The arc, session and brief stand unlabelled in a panel at the trailing edge, the brief's name cut in the middle, with the verbs at its foot; under 560 px it stacks.",
  },
  {
    id: "columns",
    label: "Columns",
    says: "The steps flow into as many columns as the width holds. The links and the verbs share one foot line.",
  },
];

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

function SessionChip({ session }: { session: string }): React.ReactElement {
  const identity = useSessionIdentity(session);
  return <SessionIdentityView identity={identity} tier="chip" arc={false} tooltip={false} />;
}

/** Stand-in for the host's verb row: the next step leads, the rest are icons. */
function Verbs(): React.ReactElement {
  return (
    <div className="sp-car-verbs" data-part="controls">
      <TugPushButton size="xs" subtype="icon-text" emphasis="outlined" icon={<Square size={12} />}>
        Stop
      </TugPushButton>
      <span className="sp-car-verbs-rest">
        <TugIconButton icon={<GitCommitHorizontal />} aria-label="Changes" title="Changes" size="xs" />
        <TugIconButton icon={<Unlink />} aria-label="Unbind" title="Unbind" size="xs" />
        <TugIconButton icon={<RotateCcw />} aria-label="Replay" title="Replay" size="xs" />
        <TugIconButton icon={<Trash2 />} aria-label="Discard" title="Discard" size="xs" />
      </span>
    </div>
  );
}

/**
 * What the arc is made of: its arc, the session running it, its brief.
 * `bare` drops the small-cap names: the arc atom and the session chip say
 * what they are, and the brief keeps its file glyph. Its name is set a size
 * smaller and cut in the middle, so the `-brief.md` end stays in view.
 */
function Links({ fixture, bare }: { fixture: Fixture; bare: boolean }): React.ReactElement {
  if (bare) {
    const name = fixture.brief.split("/").pop() ?? fixture.brief;
    return (
      <div className="sp-car-links" data-part="links" data-bare>
        <span className="sp-car-link">
          <TugArcAtom name={fixture.arc} />
        </span>
        <span className="sp-car-link">
          <SessionChip session={ROAD} />
        </span>
        <span className="sp-car-link sp-car-brief" title={fixture.brief}>
          <TugAtomRef
            entity={{ kind: "file", path: fixture.brief }}
            label={
              <TugLabel size="xs" maxLines={1} ellipsis="middle">
                {name}
              </TugLabel>
            }
          />
        </span>
      </div>
    );
  }
  return (
    <dl className="sp-car-links" data-part="links">
      <div className="sp-car-link">
        <dt className="tug-cycle-surface-eyebrow">Arc</dt>
        <dd>
          <TugArcAtom name={fixture.arc} />
        </dd>
      </div>
      <div className="sp-car-link">
        <dt className="tug-cycle-surface-eyebrow">Session</dt>
        <dd>
          <SessionChip session={ROAD} />
        </dd>
      </div>
      <div className="sp-car-link">
        <dt className="tug-cycle-surface-eyebrow">Brief</dt>
        <dd>
          <TugAtomRef entity={{ kind: "file", path: fixture.brief }} />
        </dd>
      </div>
    </dl>
  );
}

/** One shade, in one arrangement. Its height is written beside its caption. */
function Shade({
  arrangement,
  fixture,
  view,
  onToggle,
}: {
  arrangement: (typeof ARRANGEMENTS)[number];
  fixture: Fixture;
  view: View;
  onToggle: (key: ViewKey) => void;
}): React.ReactElement {
  const shadeRef = useRef<HTMLDivElement | null>(null);
  const heightRef = useRef<HTMLSpanElement | null>(null);
  // The height is a reading of the DOM written back to the DOM [L06].
  useLayoutEffect(() => {
    const shade = shadeRef.current;
    if (shade === null) return;
    const write = (): void => {
      if (heightRef.current !== null) heightRef.current.textContent = `${Math.round(shade.offsetHeight)} px tall`;
    };
    write();
    const observer = new ResizeObserver(write);
    observer.observe(shade);
    return () => observer.disconnect();
  }, []);

  const tiles = useMemo<CycleMapTile[]>(
    () => [
      { n: 1, waits: [], from: ["A"], state: "running", track: fixture.track, label: `${fixture.title} · running` },
      { n: 2, waits: [1], from: ["A"], state: "waiting", label: `${fixture.next} · waiting` },
    ],
    [fixture],
  );
  const sketches = useMemo<CycleMapSketch[]>(() => [{ letter: "A", want: fixture.cycle }], [fixture]);
  const chosen = useMemo(() => new Set([entryKey(1)]), []);

  const menu: TugPopupMenuEntry[] = [
    { type: "label", label: "Show" },
    ...VIEW_KEYS.map((key) => ({ id: key, label: VIEW_LABELS[key], selected: view[key] })),
  ];

  const current = fixture.track.steps?.current ?? null;
  const stepTitle = current !== null ? (fixture.steps[current - 1]?.title ?? null) : null;
  const finished = fixture.steps.filter((s) => s.status === "done").length;
  const hasFoot = view.links || view.controls;
  return (
    <figure className="sp-car-frame">
      <figcaption>
        <strong>{arrangement.label}</strong>
        <span>{arrangement.says}</span>
        <span className="sp-car-height" ref={heightRef} />
      </figcaption>
      <div className="sp-car-shade" ref={shadeRef}>
        <div className="tug-cycle-mapped" data-host="shade">
          <div className="tug-cycle-mapped-pin">
            <div className="tug-cycle-mapped-head">
              <span className="tug-cycle-mapped-name">{fixture.cycle}</span>
              <span className="tug-cycle-mapped-spacer" />
              <TugPopupMenu
                trigger={<TugIconButton icon={<MoreHorizontal />} aria-label="Show and hide" size="xs" />}
                align="end"
                items={menu}
                onSelect={(id) => onToggle(id as ViewKey)}
              />
              <span className="tug-cycle-mapped-count">0/2</span>
              <TugPushButton
                size="xs"
                subtype="icon"
                emphasis="ghost"
                icon={<ChevronDown size={16} />}
                aria-label="Lower the cycle"
              />
            </div>
            {view.map ? (
              <CycleMap
                tiles={tiles}
                sketches={sketches}
                size="compact"
                wrap
                chosen={chosen}
                onPress={() => {}}
                onClear={() => {}}
              />
            ) : null}
          </div>
          <div className="tug-cycle-mapped-line">
            <div className="tug-cycle-arc" data-host="shade" data-state="running" data-open>
              <button type="button" className="tug-cycle-arc-line" aria-expanded>
                <span className="tug-cycle-arc-number">1</span>
                <span className="tug-cycle-arc-title">{fixture.title}</span>
                <span className="tug-cycle-arc-mark" data-kind="track">
                  <ArcLifecycleLine model={fixture.track} stepTitle={stepTitle} align="start" />
                </span>
              </button>
              <div
                className="sp-car-open"
                data-arrangement={arrangement.id}
                data-finished={view.finished ? undefined : "hidden"}
              >
                <div className="sp-car-work" data-part="steps">
                  {!view.finished && finished > 0 ? (
                    <span className="tug-cycle-surface-quiet sp-car-finished">
                      {finished === 1 ? "1 step finished" : `${finished} steps finished`}
                    </span>
                  ) : null}
                  <TugPopupListFrame kind="item" layout="flush">
                    <TugPopupListScroller>
                      <ArcStepItems steps={fixture.steps} live />
                    </TugPopupListScroller>
                  </TugPopupListFrame>
                </div>
                {hasFoot ? (
                  <div className="sp-car-foot">
                    {view.links ? <Links fixture={fixture} bare={arrangement.id === "beside"} /> : null}
                    {view.controls ? <Verbs /> : null}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    </figure>
  );
}

// ---------------------------------------------------------------------------
// The spike
// ---------------------------------------------------------------------------

function SpikeCycleArcRoom(): React.ReactElement {
  const [fixtureId, setFixtureId] = useState("start");
  const [width, setWidth] = useState("fit");
  const [view, setView] = useState<View>({ map: true, finished: true, links: true, controls: true });
  const fixtureSender = useId();
  const widthSender = useId();
  const mapSender = useId();
  const finishedSender = useId();
  const linksSender = useId();
  const controlsSender = useId();
  const set = (key: ViewKey) => (on: boolean) => setView((was) => ({ ...was, [key]: on }));
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [fixtureSender]: (v) => setFixtureId(v as string),
      [widthSender]: (v) => setWidth(v as string),
    },
    toggle: {
      [mapSender]: set("map"),
      [finishedSender]: set("finished"),
      [linksSender]: set("links"),
      [controlsSender]: set("controls"),
    },
  });
  const fixture = FIXTURES[fixtureId] ?? FIXTURES.start!;
  const toggle = (key: ViewKey): void => setView((was) => ({ ...was, [key]: !was[key] }));
  return (
    <ResponderScope>
      <div className="sp-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="sp-section">
          <h2 className="sp-section-title">One open arc, three uses of the shade's width</h2>
          <div className="sp-car-controls">
            <TugChoiceGroup items={FIXTURE_ITEMS} value={fixtureId} senderId={fixtureSender} size="sm" />
            <TugChoiceGroup items={WIDTH_ITEMS} value={width} senderId={widthSender} size="sm" />
          </div>
          <div className="sp-car-controls">
            <TugCheckbox checked={view.map} senderId={mapSender} label={VIEW_LABELS.map} size="sm" />
            <TugCheckbox checked={view.finished} senderId={finishedSender} label={VIEW_LABELS.finished} size="sm" />
            <TugCheckbox checked={view.links} senderId={linksSender} label={VIEW_LABELS.links} size="sm" />
            <TugCheckbox checked={view.controls} senderId={controlsSender} label={VIEW_LABELS.controls} size="sm" />
          </div>
          <div className="sp-car-frames" data-width={width}>
            {ARRANGEMENTS.map((arrangement) => (
              <Shade
                key={`${arrangement.id}-${fixtureId}`}
                arrangement={arrangement}
                fixture={fixture}
                view={view}
                onToggle={toggle}
              />
            ))}
          </div>
        </section>
      </div>
    </ResponderScope>
  );
}

export const spike: SpikeDef = {
  name: "cycle-arc-room",
  title: "Cycle Arc Room",
  blurb: "How should an open arc on the cycle shade use its width, and what should the user be able to hide?",
  icon: "Columns3",
  size: {
    min: { width: 480, height: 420 },
    preferred: { width: 1120, height: 1100 },
  },
  component: () => <SpikeCycleArcRoom />,
};
