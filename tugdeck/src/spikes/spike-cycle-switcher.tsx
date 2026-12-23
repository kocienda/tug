/**
 * spike-cycle-switcher.tsx: does the sidebar's cycle map read well with an
 * arc opened in place across the whole card, and with its tall columns spread
 * into the width the card has?
 *
 * It is the mockup `briefs/cycles-sidebar-switcher-brief.md` asks for before
 * its arc opens. Two of that brief's decisions need an eye:
 *
 * - Width: spare width becomes more columns ([B01]). There are two ways to
 *   choose between: whole branches side by side, or tall columns spread
 *   within their depth.
 * - Opening: a pressed arc opens across the card's full width, directly under
 *   its tile's row, and the rows below slide down ([B05]).
 *
 * Each width draws two maps of one real cycle. **Today** is the shipping
 * `CycleMap`, with a pressed arc opening under the map as the sidebar's does.
 * **Proposed** is drawn from `spike-cycle-switcher-layout.ts`, with the real
 * tile face, seal and wire pen. Press a tile in either: one choice drives
 * every map on the card, and Shift opens a second beside the first.
 *
 * The open question is how a wire gets past an opened arc, so there are two
 * answers to choose between: behind the panel, or around it.
 *
 * The cycles' entries, waits and sketches are as `tugtool cycle show` read
 * them on 2026-12-23. **Their states are changed**, because nearly every one
 * has landed and a map of landed work draws every wire in one green. An
 * opened arc's steps are made up. The proposed map leaves out exit marks,
 * want bars and hover copies, and its rows jump where the real ones would
 * slide.
 */

import "./spike.css";
import "./spike-cycle-switcher.css";

import React, { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CornerDownRight, FileText, GitBranch } from "lucide-react";

import { ArcStepItems } from "@/components/arcs/arc-step-list";
import {
  CycleMap,
  CycleMapTileFace,
  type CycleMapSketch,
  type CycleMapTile,
} from "@/components/tugways/cycle-surface/cycle-map";
import {
  cycleMapPortEntry,
  cycleMapTints,
  drawCycleMapWires,
  entryKey,
  isCycleMapPort,
} from "@/components/tugways/cycle-surface/cycle-map-layout";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugPopupListFrame, TugPopupListScroller } from "@/components/tugways/tug-popup-list";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSeal } from "@/components/tugways/tug-seal";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { getTuggraphicsSync, loadTuggraphics } from "@/lib/lazy/load-tuggraphics";

import { spreadMap, type SpreadBand, type SpreadRule, type WirePass } from "./spike-cycle-switcher-layout";
import type { SpikeDef } from "./spike-registry";

// ---------------------------------------------------------------------------
// The cycles
// ---------------------------------------------------------------------------

interface Subject {
  id: string;
  name: string;
  tiles: readonly CycleMapTile[];
  sketches: readonly CycleMapSketch[];
}

const STATE = { j: "joined", r: "running", w: "waiting", y: "ready", d: "dropped" } as const;

const tile = (n: number, state: keyof typeof STATE, waits: number[], from: string, label: string): CycleMapTile => ({
  n,
  state: STATE[state],
  waits,
  from: from === "" ? [] : [from],
  label,
});

const SUBJECTS: readonly Subject[] = [
  {
    id: "codex",
    name: "OpenAI Codex engine",
    tiles: [
      tile(1, "w", [4], "A", "Codex sessions"),
      tile(2, "j", [], "A", "Arcs on Codex"),
      tile(3, "y", [], "A", "An OpenAI API key for Codex sessions"),
      tile(4, "r", [], "A", "Engine seams"),
      tile(5, "y", [], "B", "Engine seams fixups"),
      tile(6, "j", [], "C", "Tug's skills, defined by Tug"),
      tile(7, "r", [], "D", "Configure Tug: room, fewer words, Codex and GitHub"),
    ],
    sketches: [
      { letter: "A", want: "Codex sessions", hue: 1 },
      { letter: "B", want: "Seams fixups", hue: 1, follows: "A" },
      { letter: "C", want: "Skills by Tug", hue: 1, follows: "A" },
      { letter: "D", want: "Configure Tug", hue: 1, follows: "A" },
    ],
  },
  {
    id: "drawing",
    name: "Native drawing layer",
    tiles: [
      tile(1, "r", [], "A", "Project slim: the spike"),
      tile(2, "j", [], "A", "Slim canvas: the deck's ground"),
      tile(3, "j", [], "A", "Slak: slim's components on AppKit"),
      tile(4, "w", [1], "B", "Slim fidelity: what the oracle's green means"),
      tile(5, "y", [], "A", "Slak's text field, on AppKit's field editor"),
      tile(6, "r", [], "A", "Slak's menus: context and popup"),
      tile(8, "y", [], "A", "Icons in slim and slak"),
      tile(12, "j", [], "C", "Slak as an AppKit citizen"),
      tile(13, "y", [], "D", "Reference window and readings"),
      tile(14, "j", [], "C", "Slak's tooltips"),
      tile(16, "r", [], "E", "Slak beside AppKit"),
      tile(17, "w", [19], "F", "Parity, second pass"),
      tile(18, "y", [], "F", "Slak lists that change"),
      tile(19, "r", [], "G", "Slim and slak in the lab"),
    ],
    sketches: [
      { letter: "A", want: "Native drawing layer", hue: 1 },
      { letter: "B", want: "Slim fidelity", hue: 1, follows: "A" },
      { letter: "C", want: "AppKit citizenship", hue: 1, follows: "A" },
      { letter: "D", want: "A reference window", hue: 1, follows: "C" },
      { letter: "E", want: "Differences closed", hue: 1, follows: "C" },
      { letter: "F", want: "Parity", hue: 1, follows: "E" },
      { letter: "G", want: "The lab", hue: 1, follows: "A" },
    ],
  },
  {
    id: "showcase",
    name: "Library showcase",
    tiles: [
      tile(1, "j", [], "A", "Standalone gallery, three engines"),
      tile(2, "d", [], "A", "Portrait folios"),
      tile(3, "r", [1], "A", "Page sources and API table"),
      tile(4, "w", [3], "A", "Audit gate"),
      tile(5, "w", [4, 11], "A", "Pilot: five primitives"),
      tile(6, "w", [5], "A", "Export to tug-site"),
      tile(7, "w", [6], "A", "Showcase pages on the site"),
      tile(8, "w", [7], "A", "Retire the hand ports"),
      tile(9, "y", [], "A", "Cross-engine fixes and a standing browser check"),
      tile(11, "r", [1], "A", "The live plate"),
    ],
    sketches: [{ letter: "A", want: "Library showcase", hue: 1 }],
  },
  {
    id: "library",
    name: "Component library",
    tiles: [
      tile(1, "j", [], "A", "Library boundary"),
      tile(2, "j", [], "A", "Doc comments"),
      tile(3, "r", [1], "A", "The authoring rules"),
      ...[4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => tile(n, "w", [3], "A", `Primitives, group ${n - 3}`)),
      tile(13, "w", [4, 5, 6, 7, 8, 9, 10, 11, 12], "A", "The last check"),
      tile(14, "r", [], "B", "Consumers, first pass"),
      tile(15, "w", [14], "B", "Consumers, second pass"),
      tile(16, "w", [15], "B", "Consumers, closing"),
    ],
    sketches: [
      { letter: "A", want: "Component library", hue: 1 },
      { letter: "B", want: "Library consumers", hue: 1, follows: "A" },
    ],
  },
];

const WIDTHS: readonly { px: number; title: string }[] = [
  { px: 320, title: "320 px, the narrowest" },
  { px: 452, title: "452 px, the default" },
  { px: 675, title: "675 px, the widest" },
];

/** The sidebar card's gutter, both sides together. */
const GUTTERS = 24;

const PASSES: { value: WirePass; label: string }[] = [
  { value: "behind", label: "Behind the panel" },
  { value: "around", label: "Around the panel" },
];

const RULES: { value: SpreadRule; label: string }[] = [
  { value: "branches", label: "Branches side by side" },
  { value: "columns", label: "Columns spread" },
];

const WORDS: Record<CycleMapTile["state"], string> = {
  joined: "Joined",
  running: "Executing 2 / 4",
  waiting: "Waiting",
  ready: "Ready",
  dropped: "Dropped",
  unbriefed: "Needs a brief",
};

// ---------------------------------------------------------------------------
// What an opened arc says
// ---------------------------------------------------------------------------

function stepsOf(t: CycleMapTile): { title: string; status: string }[] {
  const done = t.state === "joined" ? 4 : t.state === "running" ? 1 : 0;
  return ["The model and its tests", "The surface", "Keyboard and focus", "The record"].map((title, i) => ({
    title,
    status: i < done ? "done" : i === done && t.state === "running" ? "in progress" : "pending",
  }));
}

/** The arc's title, how it stands, its steps, what it is made of and its verbs. */
function Opened({ tile: t }: { tile: CycleMapTile }): React.ReactElement {
  const slug = t.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").split("-").filter(Boolean).slice(0, 3).join("-");
  return (
    <div className="sp-cs-opened-body">
      <div className="sp-cs-opened-head">
        <span className="sp-cs-opened-title">
          {t.n} · {t.label}
        </span>
        <span className="sp-cs-opened-status">{WORDS[t.state]}</span>
      </div>
      {t.state === "running" || t.state === "joined" ? (
        <TugPopupListFrame variant="item" layout="flush">
          <TugPopupListScroller>
            <ArcStepItems steps={stepsOf(t)} live={t.state === "running"} />
          </TugPopupListScroller>
        </TugPopupListFrame>
      ) : (
        <TugLabel size="xs" volume="calm">
          {t.state === "waiting" ? `Waits on ${t.waits.join(", ")}.` : "Nothing has started yet."}
        </TugLabel>
      )}
      <div className="sp-cs-opened-rows">
        <GitBranch size={12} aria-hidden />
        <span>{slug}</span>
        <FileText size={12} aria-hidden />
        <span>{slug}-brief.md</span>
      </div>
      {t.state === "joined" || t.state === "dropped" ? null : (
        <div className="sp-cs-opened-verbs">
          <TugPushButton size="xs" emphasis="outlined" disabled={t.state === "waiting"}>
            {t.state === "running" ? "Stop" : "Start"}
          </TugPushButton>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The proposed map
// ---------------------------------------------------------------------------

function subscribeEngine(notify: () => void): () => void {
  if (getTuggraphicsSync() !== null) return () => {};
  let live = true;
  loadTuggraphics().then(
    () => {
      if (live) notify();
    },
    () => {},
  );
  return () => {
    live = false;
  };
}

type Press = (n: number, shift: boolean) => void;

interface ProposedProps {
  subject: Subject;
  width: number;
  open: readonly number[];
  pass: WirePass;
  rule: SpreadRule;
  onPress: Press;
}

function Proposed({ subject, width, open, pass, rule, onPress }: ProposedProps): React.ReactElement {
  const inner = width - GUTTERS;
  const byN = useMemo(() => new Map(subject.tiles.map((t) => [t.n, t])), [subject]);
  const hueOf = useMemo(() => new Map(subject.sketches.map((s) => [s.letter, s.hue])), [subject]);
  // A panel's height is its content's, read once it has drawn at this width.
  const [heights, setHeights] = useState<ReadonlyMap<number, number>>(new Map());
  const rootRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const read = (): void => {
      const next = new Map<number, number>();
      for (const el of root.querySelectorAll<HTMLElement>("[data-opened]")) next.set(Number(el.dataset.opened), el.offsetHeight);
      setHeights((was) => (was.size === next.size && [...next].every(([n, h]) => was.get(n) === h) ? was : next));
    };
    read();
    const sized = new ResizeObserver(read);
    for (const el of root.querySelectorAll("[data-opened]")) sized.observe(el);
    return () => sized.disconnect();
  }, [open, subject, inner, pass, rule]);

  const bands = useMemo(
    () => spreadMap(subject.tiles, rule, subject.sketches, inner, open.map((n) => ({ n, height: heights.get(n) ?? 200 })), pass),
    [subject, inner, open, heights, pass, rule],
  );
  const tints = useMemo(
    () =>
      cycleMapTints(
        [{ sources: subject.tiles, sketches: [], carried: [], ports: [], exits: new Map(), sketchExits: [] }],
        (n) => byN.get(n)?.state === "joined",
        subject.sketches.map((s) => s.hue),
      ),
    [subject, byN],
  );
  return (
    <div ref={rootRef} className="cycle-map sp-cs-map" data-size="compact">
      {bands.map((band, i) => (
        <Band key={i} band={band} byN={byN} hueOf={hueOf} tints={tints} open={open} onPress={onPress} />
      ))}
    </div>
  );
}

function Band({
  band,
  byN,
  hueOf,
  tints,
  open,
  onPress,
}: {
  band: SpreadBand;
  byN: ReadonlyMap<number, CycleMapTile>;
  hueOf: ReadonlyMap<string, number | undefined>;
  tints: ReadonlyMap<number, number>;
  open: readonly number[];
  onPress: Press;
}): React.ReactElement {
  const engine = useSyncExternalStore(subscribeEngine, getTuggraphicsSync);
  const drawn = useMemo(
    () =>
      engine === null
        ? null
        : drawCycleMapWires(
            (source) => engine.map_wires(source),
            band.strokes.map((s) => ({ ...s, toAll: [s.to] })),
            "compact",
          ),
    [engine, band],
  );
  return (
    <div className="cycle-map-plane sp-cs-plane" style={{ height: band.height }}>
      {band.blocks.map((b) => (
        <div key={b.key} className="cycle-map-block" style={{ left: b.left, top: b.top, width: b.width, height: b.height }} />
      ))}
      <svg className="cycle-map-wires sp-cs-wires" width="100%" height={band.height} aria-hidden>
        {band.strokes.map((s, i) => {
          const wire = drawn?.[i];
          if (wire === undefined || wire === null) return null;
          const met = s.fromAll.every((n) => byN.get(cycleMapPortEntry(n))?.state === "joined");
          return (
            <g
              key={`${s.from}-${s.to}`}
              className="cycle-map-wire"
              data-sketch={s.from < 0 || undefined}
              data-lineage={s.to < 0 || undefined}
              data-met={met || undefined}
              data-hot={open.includes(s.to) || undefined}
              data-hue={s.from < 0 ? hueOf.get(band.letters.get(s.from)!) : undefined}
              data-tint={!met && s.from >= 0 && s.fromAll.length === 1 ? tints.get(cycleMapPortEntry(s.from)) : undefined}
            >
              <circle className="cycle-map-wire-origin" cx={wire.origin[0]} cy={wire.origin[1]} r={wire.origin[2]} />
              <path className="cycle-map-wire-line" d={wire.line} strokeWidth={wire.width} />
              <path className="cycle-map-wire-head" d={wire.head} />
            </g>
          );
        })}
      </svg>
      {/* Every stem before any panel, so a panel covers the stem of the one beneath it. */}
      {band.panels.map((p) => (
        <span
          key={`stem-${p.n}`}
          className="sp-cs-stem"
          style={{ left: p.stemX - 1, top: p.stemTop, height: p.top - p.stemTop }}
        />
      ))}
      {band.panels.map((p) => (
        <div
          key={p.n}
          className="sp-cs-panel"
          data-opened={p.n}
          style={{ left: p.left, top: p.top, width: p.width }}
        >
          <Opened tile={byN.get(p.n)!} />
        </div>
      ))}
      {band.boxes.map((box) => {
        const place = { left: box.left, top: box.top };
        if (box.n < 0) {
          const letter = band.letters.get(box.n)!;
          if (band.carried.includes(letter)) {
            return (
              <span key={box.n} className="sp-cs-port" style={place}>
                {letter}
              </span>
            );
          }
          return (
            <span key={box.n} className="sp-cs-seal" style={place}>
              <TugSeal variant="tile" hue={hueOf.get(letter)} className="cycle-map-seal-face">
                {letter}
              </TugSeal>
            </span>
          );
        }
        if (isCycleMapPort(box.n)) {
          return (
            <span key={box.n} className="sp-cs-port" style={place}>
              <CornerDownRight size={9} aria-hidden />
              {cycleMapPortEntry(box.n)}
            </span>
          );
        }
        const t = byN.get(box.n)!;
        const isOpen = open.includes(t.n);
        return (
          <TugPressable
            key={box.n}
            className="sp-cs-tile"
            style={place}
            aria-expanded={isOpen}
            aria-label={`${t.n}, ${t.label}`}
            onClick={(e) => onPress(t.n, e.shiftKey)}
          >
            <CycleMapTileFace tile={t} hues={[]} chosen={isOpen} pressable size="compact" />
          </TugPressable>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The spike
// ---------------------------------------------------------------------------

function Frame({ title, width, children }: { title: string; width: number; children: React.ReactNode }): React.ReactElement {
  return (
    <figure className="sp-cs-frame" style={{ width }}>
      <figcaption>
        <TugLabel size="xs" volume="calm">
          {title}
        </TugLabel>
      </figcaption>
      <div className="sp-cs-host">{children}</div>
    </figure>
  );
}

function SpikeCycleSwitcher(): React.ReactElement {
  const [subjectId, setSubjectId] = useState(SUBJECTS[0]!.id);
  const [pass, setPass] = useState<WirePass>("behind");
  const [rule, setRule] = useState<SpreadRule>("branches");
  const [open, setOpen] = useState<readonly number[]>([]);
  const subject = SUBJECTS.find((s) => s.id === subjectId) ?? SUBJECTS[0]!;
  const byN = new Map(subject.tiles.map((t) => [t.n, t]));
  const chosen = useMemo(() => new Set(open.map(entryKey)), [open]);

  const press: Press = (n, shift) =>
    setOpen((was) => (was.includes(n) ? was.filter((m) => m !== n) : shift ? [...was, n] : [n]));

  const subjectSender = useId();
  const passSender = useId();
  const ruleSender = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [subjectSender]: (v) => {
        setSubjectId(v);
        setOpen([]);
      },
      [passSender]: (v) => setPass(v as WirePass),
      [ruleSender]: (v) => setRule(v as SpreadRule),
    },
  });

  return (
    <ResponderScope>
      <div className="sp-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="sp-section">
          <div className="sp-cs-controls">
            <TugSegmentedControl
              size="sm"
              items={SUBJECTS.map((s) => ({ value: s.id, label: s.name }))}
              value={subjectId}
              senderId={subjectSender}
            />
            <TugSegmentedControl size="sm" items={RULES} value={rule} senderId={ruleSender} />
            <TugSegmentedControl size="sm" items={PASSES} value={pass} senderId={passSender} />
          </div>
          <TugLabel size="xs" volume="calm">
            Press a tile to open it, and Shift-press to open a second. States and steps are made up; the arcs and their waits are real.
          </TugLabel>
        </section>
        {WIDTHS.map(({ px, title }) => (
          <section key={px} className="sp-section">
            <h2 className="sp-section-title">{title}</h2>
            <div className="sp-cs-row">
              <Frame title="Proposed" width={px}>
                <Proposed subject={subject} width={px} open={open} pass={pass} rule={rule} onPress={press} />
              </Frame>
              <Frame title="Today" width={px}>
                <CycleMap
                  tiles={subject.tiles}
                  sketches={subject.sketches}
                  size="compact"
                  wrap
                  chosen={chosen}
                  onPress={(key, shift) => {
                    if (key.startsWith("e")) press(Number(key.slice(1)), shift);
                  }}
                  onClear={() => {}}
                />
                {open.map((n) => (
                  <div key={n} className="sp-cs-under">
                    <Opened tile={byN.get(n)!} />
                  </div>
                ))}
              </Frame>
            </div>
          </section>
        ))}
      </div>
    </ResponderScope>
  );
}

export const spike: SpikeDef = {
  name: "cycle-switcher",
  title: "Cycle Switcher",
  blurb: "Does the sidebar's map read well with arcs opened in place and tall columns spread out?",
  icon: "Workflow",
  size: { min: { width: 520, height: 400 }, preferred: { width: 1440, height: 1000 } },
  component: () => <SpikeCycleSwitcher />,
};
