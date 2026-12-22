/**
 * spike-cycles-deck-card.tsx — what does a map tile carry on a full-size
 * Cycles & Arcs card, and whose selection is it?
 *
 * The sidebar's Cycles & Arcs card draws a cycle as numbered discs, because a
 * rail has no room for more. A card on the deck does. This spike draws that
 * card over three real cycles and asks the two questions the rest of its
 * design hangs on:
 *
 *   - **The tile (question 3).** Three densities of the one map: *Discs*, the
 *     product's own map at its full size; *Titled*, a tile that carries the
 *     brief's title beside its number; and *Detailed*, which adds how the
 *     entry stands, its steps and its note. In the two new densities a sketch
 *     is a card too, saying what it wants, and the promised work stands under
 *     the graph in words. A map wider than the card pans; nothing shrinks.
 *   - **The selection (question 5).** The sidebar card stands beside the deck
 *     card, as it would on a real deck. Under *Own*, each surface keeps its
 *     own chosen entry and the sidebar offers Show in Card; under *Shared*,
 *     one choice is every surface's.
 *
 * The deck card's frame is resizable by its lower right corner, so the map
 * and the detail pane can be read at the sizes a deck gives a card. The
 * detail pane stands beside the map in a wide card and under it in a narrow
 * one. The scope control picks which cycles the card holds.
 *
 * The rich densities are drawn here, not by `CycleMap`: the real layout
 * (`sealCycleMap`, `layoutCycleMap`, `cycleMapGeometry`) and the real wire pen
 * are given a wide tile's measures, and the spike draws its own tile at each
 * box. So a finding about the layout at these measures is a finding about the
 * product's. The number disc on every tile is the real `CycleMapTileFace`.
 *
 * The subject is Tug's own three open cycles as `tugtool cycle show` read
 * them on 2026-12-21: Native drawing layer (`d26e2d9d`), OpenAI Codex engine
 * (`cea42aed`) and Codex session hardening (`69cc1f4a`). The verbs do nothing.
 */

import "./spike.css";
import "./spike-cycles-deck-card.css";

import React, {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  CycleMap,
  CycleMapTileFace,
  type CycleMapSketch,
  type CycleMapTile,
  type CycleMapTileState,
} from "@/components/tugways/cycle-surface/cycle-map";
import {
  CYCLE_MAP_MEASURES,
  cycleMapFollows,
  cycleMapGeometry,
  drawCycleMapWires,
  entryKey,
  layoutCycleMap,
  sealCycleMap,
  sketchKey,
  type CycleMapMeasures,
} from "@/components/tugways/cycle-surface/cycle-map-layout";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugMarkdownText } from "@/components/tugways/tug-markdown-text";
import {
  TugPopupListFrame,
  TugPopupListScroller,
} from "@/components/tugways/tug-popup-list";
import { ArcStepItems } from "@/components/arcs/arc-step-list";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSeal } from "@/components/tugways/tug-seal";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import {
  getTuggraphicsSync,
  loadTuggraphics,
} from "@/lib/lazy/load-tuggraphics";

import type { SpikeDef } from "./spike-registry";
import { SKETCH_TEXT } from "./spike-cycles-deck-card-sketches";
import { laneHue } from "@/lib/arc-lane";
import { useCycles } from "@/lib/cycle-store";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import { CycleNameAtom } from "@/components/tugways/cycle-surface/cycle-name-atom";
import { CycleSessionChip } from "@/components/tugways/cycle-surface/cycle-parts";
import { BlockCopyButton } from "@/components/tugways/body-kinds/affordances/block-copy-button";
import { useReadOnlyTextSurface } from "@/components/tugways/use-read-only-text-surface";
import { useAnnotationClicks } from "@/components/tugways/use-annotation-clicks";

// ---------------------------------------------------------------------------
// The cycles
// ---------------------------------------------------------------------------

interface Entry {
  n: number;
  state: CycleMapTileState;
  waits: number[];
  from: string;
  /** The brief's title, or the promised work's words. */
  title: string;
  group?: string;
  note?: string;
  arc?: string;
  /** The brief's path, or the brief that promised the work. */
  brief: string;
  /** A running arc's steps, in order; `done` counts those closed. */
  steps?: { done: number; names: string[] };
}

interface Sketch {
  letter: string;
  want: string;
  follows?: string;
}

interface Cycle {
  id: string;
  name: string;
  emblem: string;
  entries: Entry[];
  sketches: Sketch[];
}

const e = (
  n: number,
  state: CycleMapTileState,
  waits: number[],
  from: string,
  title: string,
  brief: string,
  rest: Partial<Pick<Entry, "group" | "note" | "arc" | "steps">> = {},
): Entry => ({ n, state, waits, from, title, brief, ...rest });

const FOUNDATION = "After the slak foundation gate";

const NATIVE: Cycle = {
  id: "d26e2d9d",
  name: "Native drawing layer",
  emblem: "flag",
  entries: [
    e(
      1,
      "joined",
      [],
      "A",
      "Project slim: the spike",
      "briefs/slim-spike-brief.md",
      {
        arc: "slim-spike",
        note: "ends at the user's look-and-feel gate",
      },
    ),
    e(
      2,
      "joined",
      [],
      "A",
      "Slim canvas: the deck's ground, drawn by slim in the shipping app",
      "briefs/slim-canvas-brief.md",
      {
        arc: "slim-canvas",
      },
    ),
    e(
      3,
      "joined",
      [],
      "A",
      "Slak: slim's components on AppKit's technologies",
      "briefs/slak-foundation-brief.md",
      {
        arc: "slak-foundation",
        note: "ends at the user's test of the feel in the gallery window",
      },
    ),
    e(
      4,
      "joined",
      [1],
      "B",
      "Slim fidelity: what the oracle's green means",
      "briefs/slim-fidelity-brief.md",
      {
        arc: "slim-fidelity",
        note: "after slim-spike passes the look-and-feel gate and joins",
      },
    ),
    e(
      5,
      "unbriefed",
      [],
      "A",
      "The text field, on AppKit's text system, against TugInput",
      "briefs/slak-foundation-brief.md",
      { group: FOUNDATION },
    ),
    e(
      6,
      "unbriefed",
      [],
      "A",
      "Menus, context and popup, as slak components in a borderless window",
      "briefs/slak-foundation-brief.md",
      { group: FOUNDATION },
    ),
    e(
      7,
      "unbriefed",
      [],
      "A",
      "Drag to reorder, with layer moves for the FLIP",
      "briefs/slak-foundation-brief.md",
      { group: FOUNDATION },
    ),
    e(
      8,
      "unbriefed",
      [],
      "A",
      "Icons, which slim has never drawn",
      "briefs/slak-foundation-brief.md",
      { group: FOUNDATION },
    ),
    e(
      9,
      "unbriefed",
      [],
      "A",
      "The data road: how a host-side view gets the deck's state without a page",
      "briefs/slak-foundation-brief.md",
      { group: FOUNDATION },
    ),
    e(
      10,
      "unbriefed",
      [],
      "A",
      "The components the Workspaces card needs beyond the six",
      "briefs/slak-foundation-brief.md",
      { group: FOUNDATION },
    ),
    e(
      11,
      "unbriefed",
      [],
      "A",
      "The Workspaces card, drawn by slak in the shipping app",
      "briefs/slak-foundation-brief.md",
      { group: FOUNDATION },
    ),
    e(
      12,
      "joined",
      [],
      "C",
      "Slak as an AppKit citizen: input, state and a view's life in its window",
      "briefs/slak-events-brief.md",
      {
        arc: "slak-events",
      },
    ),
    e(
      13,
      "joined",
      [],
      "D",
      "Slak reference: a native window to read AppKit from, and the readings taken at it",
      "briefs/slak-reference-brief.md",
      {
        arc: "slak-reference",
        note: "ends at the user's readings R0 to R26",
      },
    ),
    e(
      14,
      "unbriefed",
      [],
      "C",
      "Tooltips, drawn by slak, with timing read from a native control",
      "briefs/slak-events-brief.md",
      { group: FOUNDATION },
    ),
    e(
      15,
      "unbriefed",
      [],
      "C",
      "Accessibility: slak's parts as accessibility elements",
      "briefs/slak-events-brief.md",
      { group: FOUNDATION },
    ),
    e(
      16,
      "joined",
      [],
      "E",
      "Slak beside AppKit: every difference closed or named",
      "briefs/slak-appkit-parity-brief.md",
      {
        arc: "slak-appkit-parity",
      },
    ),
    e(
      17,
      "joined",
      [19],
      "F",
      "Slak beside AppKit, second pass: the search finished, on three systems",
      "briefs/slak-parity-search-brief.md",
      {
        arc: "slak-parity-search",
      },
    ),
    e(
      18,
      "running",
      [],
      "F",
      "Slak lists that change, as a table's rows do",
      "briefs/slak-list-changes-brief.md",
      {
        arc: "slak-list-changes",
        group: FOUNDATION,
        steps: {
          done: 7,
          names: [
            "Read the table's changes in the reference",
            "Row keys and keyed item states",
            "Data source count and full reload",
            "Insert, remove, move, reload and the nested pair",
            "Layers only near what is seen, and the 100,000-row test",
            "Row heights by delegate",
            "Animation options and highlighting through a change",
            "Gallery steps and the readings side by side",
          ],
        },
      },
    ),
    e(
      19,
      "joined",
      [],
      "G",
      "Slim and slak tested in the lab, on three systems at once",
      "briefs/slim-lab-brief.md",
      { arc: "slim-lab" },
    ),
    e(
      20,
      "unbriefed",
      [],
      "A",
      "A CodeMirror surface moved to slak, the composer first",
      "briefs/slak-foundation-brief.md",
      {
        group: "Much later, after the Workspaces card",
      },
    ),
  ],
  sketches: [
    {
      letter: "A",
      want: "Make Tug lighter to run by drawing more of it natively, keeping the look it has now.",
    },
    {
      letter: "B",
      want: "Say what it means for slim's drawing to match the deck's.",
      follows: "A",
    },
    {
      letter: "C",
      want: "Make Tug's own controls behave like good Mac citizens.",
      follows: "A",
    },
    {
      letter: "D",
      want: "Make them the best possible Mac citizens, in everything a native control knows.",
      follows: "C",
    },
    {
      letter: "E",
      want: "Make Tug's own controls behave exactly as the Mac's do.",
      follows: "C",
    },
    {
      letter: "F",
      want: "Finish making slak behave as AppKit's own controls do, on three systems.",
      follows: "E",
    },
    {
      letter: "G",
      want: "Run every slim and slak test in the Tart lab instead of on this Mac.",
      follows: "A",
    },
  ],
};

const CODEX: Cycle = {
  id: "cea42aed",
  name: "OpenAI Codex engine",
  emblem: "atom",
  entries: [
    e(
      1,
      "joined",
      [4],
      "A",
      "A second session engine: OpenAI Codex beside Claude Code",
      "briefs/second-session-engine-brief.md",
      {
        arc: "second-session-engine",
      },
    ),
    e(
      2,
      "unbriefed",
      [],
      "A",
      "Arcs on Codex",
      "briefs/second-session-engine-brief.md",
      { group: "Second phase" },
    ),
    e(
      3,
      "unbriefed",
      [],
      "A",
      "API-key and interest-form sign-in",
      "briefs/second-session-engine-brief.md",
      { group: "Second phase" },
    ),
    e(
      4,
      "joined",
      [],
      "A",
      "Engine seams: make room for a second engine without adding one",
      "briefs/engine-seams-brief.md",
      {
        arc: "engine-seams",
      },
    ),
    e(
      5,
      "joined",
      [],
      "B",
      "Engine seams fixups: close the four places the seams still assume Claude",
      "briefs/engine-seams-fixups-brief.md",
      {
        arc: "engine-seams-fixups",
      },
    ),
  ],
  sketches: [
    {
      letter: "A",
      want: "Run a session on OpenAI Codex beside Claude Code, and switch between them.",
    },
    {
      letter: "B",
      want: "Close the places the engine seams still assume Claude.",
      follows: "A",
    },
  ],
};

const HARDENING: Cycle = {
  id: "69cc1f4a",
  name: "Codex session hardening",
  emblem: "bus",
  entries: [
    e(
      1,
      "running",
      [],
      "A",
      "Codex bringup hardening",
      "briefs/codex-bringup-hardening-brief.md",
      { arc: "codex-bringup-hardening" },
    ),
  ],
  sketches: [{ letter: "A", want: "Harden the bringup of a Codex session." }],
};

/** Each sketch's record id, by its cycle and letter: the key its text is held under. */
const SKETCH_ID: Readonly<Record<string, string>> = {
  "d26e2d9d:A": "0f5392ba",
  "d26e2d9d:B": "09734a45",
  "d26e2d9d:C": "cf0ebc72",
  "d26e2d9d:D": "f0583dfd",
  "d26e2d9d:E": "5ce8b3e1",
  "d26e2d9d:F": "a2e1941e",
  "d26e2d9d:G": "f6bc075b",
  "cea42aed:A": "cbaaf1cb",
  "cea42aed:B": "d6369adf",
  "69cc1f4a:A": "6cb33493",
};

const CYCLES: readonly Cycle[] = [NATIVE, CODEX, HARDENING];
const CYCLE_OF = new Map(CYCLES.map((c) => [c.id, c]));

// ---------------------------------------------------------------------------
// Reading a cycle
// ---------------------------------------------------------------------------

/** How an entry stands, in a few words. */
function standing(entry: Entry): string {
  switch (entry.state) {
    case "joined":
      return "Landed";
    case "running":
      return entry.steps !== undefined
        ? `Executing ${entry.steps.done + 1} / ${entry.steps.names.length}`
        : "Executing";
    case "ready":
      return "Ready";
    case "waiting":
      return `Waits on ${entry.waits.join(", ")}`;
    case "dropped":
      return "Dropped";
    case "unbriefed":
      return "Needs a brief";
  }
}

/** One hue for a cycle's one want; every cycle here has one. */
const HUE = 1;

const mapTile = (entry: Entry): CycleMapTile => ({
  n: entry.n,
  state: entry.state,
  waits: entry.waits,
  from: [entry.from],
  label: `${entry.title} · ${standing(entry)}`,
  title: entry.title,
  ...(entry.arc !== undefined ? { arc: entry.arc } : {}),
});

const mapSketches = (cycle: Cycle): CycleMapSketch[] =>
  cycle.sketches.map((s) => ({
    letter: s.letter,
    want: s.want,
    hue: HUE,
    ...(s.follows !== undefined ? { follows: s.follows } : {}),
  }));

/** The promised work, by group, in the order the groups first appear. */
function shelvesOf(
  cycle: Cycle,
): { key: string; heading: string; members: Entry[] }[] {
  const groups = new Map<string, Entry[]>();
  for (const entry of cycle.entries) {
    if (entry.state !== "unbriefed") continue;
    const key = entry.group ?? "To brief";
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  return [...groups].map(([key, members]) => ({
    key,
    heading: `${key} · ${members.length} to brief`,
    members,
  }));
}

/** A selection on one surface: a cycle and a mark's key in it, or nothing. */
type Choice = { cycle: string; key: string } | null;

const picksOf = (pick: Choice, cycle: string): ReadonlySet<string> =>
  pick !== null && pick.cycle === cycle ? new Set([pick.key]) : new Set();

// ---------------------------------------------------------------------------
// The densities
// ---------------------------------------------------------------------------

type Density = "discs" | "titled" | "detailed";

const DENSITY_ITEMS = [
  { value: "discs", label: "Discs" },
  { value: "titled", label: "Titled" },
  { value: "detailed", label: "Detailed" },
];

const FULL = CYCLE_MAP_MEASURES.full;

/** A wide tile's measures. The seal is as wide as a tile, so a sketch's card ends where its wires start. */
const RICH: Record<Exclude<Density, "discs">, CycleMapMeasures> = {
  titled: {
    ...FULL,
    tileW: 196,
    tileH: 44,
    colW: 196 + 40,
    rowH: 44 + 14,
    seal: 196,
    pad: 12,
  },
  detailed: {
    ...FULL,
    tileW: 232,
    tileH: 72,
    colW: 232 + 40,
    rowH: 72 + 16,
    seal: 232,
    pad: 12,
  },
};

// ---------------------------------------------------------------------------
// The wire pen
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

// ---------------------------------------------------------------------------
// The rich map
// ---------------------------------------------------------------------------

/** The real tile face at the full size, in a map root of its own so the map's rules reach it. */
function Face({
  entry,
  chosen = false,
  pressable = false,
}: {
  entry: Entry;
  chosen?: boolean;
  /** The face is a button's whole content, so it answers hover and press itself. */
  pressable?: boolean;
}): React.ReactElement {
  return (
    <span className="cycle-map sp-cdc-face" data-size="full">
      <CycleMapTileFace
        tile={mapTile(entry)}
        hues={[]}
        chosen={chosen}
        pressable={pressable}
        size="full"
      />
    </span>
  );
}

function RichMap({
  cycle,
  density,
  chosen,
  onPress,
  inline,
  onPick,
}: {
  cycle: Cycle;
  density: Exclude<Density, "discs">;
  chosen: ReadonlySet<string>;
  onPress: (key: string) => void;
  /** Open the chosen mark in place, and make room for it, in place of a pane. */
  inline: boolean;
  /** A link inside an open mark: choose another. */
  onPick: (pick: Choice) => void;
}): React.ReactElement {
  const measures = RICH[density];
  const sketches = useMemo(() => mapSketches(cycle), [cycle]);
  const graphed = useMemo(
    () => cycle.entries.filter((x) => x.state !== "unbriefed"),
    [cycle],
  );
  const byN = useMemo(
    () => new Map(cycle.entries.map((x) => [x.n, x])),
    [cycle],
  );
  const { geometry, letters } = useMemo(() => {
    const sealed = sealCycleMap(
      graphed.map((x) => ({ n: x.n, waits: x.waits, from: [x.from] })),
      sketches.map((s) => s.letter),
      cycleMapFollows(sketches),
    );
    return {
      geometry: cycleMapGeometry(
        layoutCycleMap(sealed.entries, { size: measures }),
        measures,
      ),
      letters: sealed.letters,
    };
  }, [graphed, sketches, measures]);
  const engine = useSyncExternalStore(subscribeEngine, getTuggraphicsSync);

  // The chosen mark, opened in place: it takes OPEN_W across and as tall as
  // its detail measures, and the map makes room. Every mark right of its
  // column moves right by what it gained across, and every mark under its
  // row moves down by what it gained down, with the wires' points beside
  // them, so the routes stretch and none is drawn again from nothing.
  const openRef = useRef<HTMLDivElement | null>(null);
  const [openH, setOpenH] = useState(0);
  const chosenKey = inline ? ([...chosen][0] ?? null) : null;
  // The mark drawn open, and how far it has grown, 0 to 1. A mark grows open
  // and shrinks shut: the one drawn open stays so while it shrinks, after it
  // is no longer the chosen one, and only then does the next one grow.
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [grow, setGrow] = useState(0);
  const growRef = useRef(0);
  useLayoutEffect(() => {
    if (openKey === null && chosenKey === null) return;
    if (openKey === null) {
      growRef.current = 0;
      setGrow(0);
      setOpenKey(chosenKey);
      return;
    }
    const from = growRef.current;
    const to = openKey === chosenKey ? 1 : 0;
    const land = (): void => {
      growRef.current = to;
      setGrow(to);
      if (to === 0) setOpenKey(chosenKey);
    };
    if (
      from === to ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      land();
      return;
    }
    const span = OPEN_MS * Math.abs(to - from);
    let frame = 0;
    let start: number | null = null;
    const step = (now: number): void => {
      start ??= now;
      const t = Math.min(1, (now - start) / span);
      // Ease in and out.
      const eased = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
      if (t >= 1) {
        land();
        return;
      }
      growRef.current = from + (to - from) * eased;
      setGrow(growRef.current);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [chosenKey, openKey]);
  const geo = useMemo(() => {
    const keyOf = (b: { n: number; seal: boolean }): string =>
      b.seal ? sketchKey(letters.get(b.n)!) : entryKey(b.n);
    const topOf = (b: { top: number; height: number }): number =>
      b.top + (b.height - measures.tileH) / 2;
    const open =
      openKey === null
        ? undefined
        : geometry.boxes.find((b) => keyOf(b) === openKey);
    if (open === undefined) {
      return {
        width: geometry.width,
        height: geometry.height,
        strokes: geometry.strokes,
        places: geometry.boxes.map((box) => ({
          box,
          key: keyOf(box),
          left: box.left,
          top: topOf(box),
        })),
      };
    }
    const dx = (OPEN_W - measures.tileW) * grow;
    const dy = Math.max(0, openH - measures.tileH) * grow;
    const right0 = open.left + measures.tileW;
    const bottom0 = topOf(open) + measures.tileH;
    // A wire out of another mark in the open one's column keeps its start,
    // on that mark's own right edge, and its first run grows.
    const beside = new Set(
      geometry.boxes
        .filter((b) => b !== open && Math.abs(b.left - open.left) < 0.5)
        .map((b) => b.n),
    );
    const sx = (x: number): number => (x >= right0 - 0.5 ? x + dx : x);
    const sy = (y: number): number => (y >= bottom0 - 0.5 ? y + dy : y);
    return {
      width: geometry.width + dx,
      height: geometry.height + dy,
      strokes: geometry.strokes.map((s) => ({
        ...s,
        points: s.points.map(
          ([x, y], i) =>
            [i === 0 && beside.has(s.from) ? x : sx(x), sy(y)] as const,
        ),
      })),
      places: geometry.boxes.map((box) => ({
        box,
        key: keyOf(box),
        left: box.left > open.left + 0.5 ? box.left + dx : box.left,
        top: sy(topOf(box)),
      })),
    };
  }, [geometry, letters, measures, openKey, openH, grow]);
  useLayoutEffect(() => {
    const node = openRef.current;
    if (node === null) {
      setOpenH(0);
      return;
    }
    // The open tile's detail is watched, since its text can settle after it
    // mounts. It is laid out at the full width whatever the tile has grown
    // to, so its height is the height the tile grows to.
    const read = (): void => setOpenH(node.offsetHeight + OPEN_PAD_Y);
    read();
    const watch = new ResizeObserver(read);
    watch.observe(node);
    return () => watch.disconnect();
  }, [openKey, density, inline]);
  // A mark opened in place is brought into view, whole where the card can
  // hold it, once the map has made room for it: the pane scrolls to it, and
  // the scroll is animated.
  const richRef = useRef<HTMLDivElement | null>(null);
  const grown = grow === 1;
  useLayoutEffect(() => {
    if (openKey === null || !grown) return;
    richRef.current
      ?.querySelector(".sp-cdc-tile-open")
      ?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: "smooth",
      });
  }, [openKey, openH, grown]);

  const drawn = useMemo(
    () =>
      engine === null
        ? null
        : drawCycleMapWires(
            (source) => engine.map_wires(source),
            geo.strokes,
            measures,
          ),
    [engine, geo, measures],
  );
  const wantOf = new Map(cycle.sketches.map((s) => [s.letter, s.want]));
  const chosenN =
    [...chosen]
      .map((key) => (key.startsWith("e") ? Number(key.slice(1)) : null))
      .find((n) => n !== null) ?? null;

  return (
    <div
      className="cycle-map sp-cdc-rich"
      ref={richRef}
      data-size="full"
      data-density={density}
    >
      <div
        className="cycle-map-plane"
        style={{ width: geo.width, height: geo.height }}
      >
        <svg
          className="cycle-map-wires"
          width={geo.width}
          height={geo.height}
          aria-hidden
        >
          {geo.strokes.map((stroke, i) => {
            const wire = drawn?.[i];
            if (wire === undefined || wire === null) return null;
            const [cx, cy, r] = wire.origin;
            return (
              <g
                key={`${stroke.from}-${stroke.to}`}
                className="cycle-map-wire"
                data-sketch={stroke.from < 0 || undefined}
                data-lineage={stroke.to < 0 || undefined}
                data-hue={stroke.from < 0 ? HUE : undefined}
                data-met={
                  stroke.fromAll.every((n) => byN.get(n)?.state === "joined") ||
                  undefined
                }
                data-hot={
                  (chosenN !== null && stroke.toAll.includes(chosenN)) ||
                  undefined
                }
              >
                <circle
                  className="cycle-map-wire-origin"
                  cx={cx}
                  cy={cy}
                  r={r}
                />
                <path
                  className="cycle-map-wire-line"
                  d={wire.line}
                  strokeWidth={wire.width}
                />
                <path className="cycle-map-wire-head" d={wire.head} />
              </g>
            );
          })}
        </svg>
        {geo.places.map(({ box, key: placeKey, left, top }) => {
          // A seal's box is a circle a tile wide; its card is a tile, centred on the same row.
          if (inline && placeKey === openKey) {
            return (
              <div
                key={box.n}
                className="sp-cdc-tile sp-cdc-tile-open"
                data-key={placeKey}
                data-chosen
                data-arc-lane={laneOfKey(placeKey)}
                style={{
                  left,
                  top,
                  width: measures.tileW + (OPEN_W - measures.tileW) * grow,
                  height:
                    measures.tileH +
                    Math.max(0, openH - measures.tileH) * grow,
                }}
              >
                <div
                  ref={openRef}
                  className="sp-cdc-open-inner"
                  style={{ width: OPEN_W - OPEN_PAD_X }}
                >
                  <Detail
                    pick={{ cycle: cycle.id, key: placeKey }}
                    onPick={onPick}
                    onClose={() => onPress(placeKey)}
                  />
                </div>
              </div>
            );
          }
          const place = {
            left,
            top,
            width: measures.tileW,
            height: measures.tileH,
          };
          if (box.seal) {
            const letter = letters.get(box.n)!;
            const key = sketchKey(letter);
            return (
              <TugPressable
                key={box.n}
                className="sp-cdc-tile sp-cdc-tile-sketch"
                data-key={key}
                data-chosen={chosen.has(key) || undefined}
                aria-label={`Sketch ${letter}`}
                style={place}
                onClick={() => onPress(key)}
              >
                <TugSeal
                  variant="tile"
                  hue={HUE}
                  className="cycle-map-seal-face"
                >
                  {letter}
                </TugSeal>
                <span className="sp-cdc-tile-text">
                  <span className="sp-cdc-tile-title sp-cdc-tile-want">
                    {wantOf.get(letter)}
                  </span>
                </span>
              </TugPressable>
            );
          }
          const entry = byN.get(box.n)!;
          const key = entryKey(entry.n);
          return (
            <TugPressable
              key={box.n}
              className="sp-cdc-tile"
              data-key={key}
              data-state={entry.state}
              data-chosen={chosen.has(key) || undefined}
              aria-label={`${entry.n} ${entry.title}`}
              style={place}
              onClick={() => onPress(key)}
            >
              <Face entry={entry} chosen={chosen.has(key)} />
              <span className="sp-cdc-tile-text">
                <span className="sp-cdc-tile-title">{entry.title}</span>
                {density === "detailed" ? (
                  <>
                    <span
                      className="sp-cdc-tile-standing"
                      data-state={entry.state}
                    >
                      {standing(entry)}
                      {entry.arc !== undefined ? (
                        <span className="sp-cdc-tile-arc"> · ^{entry.arc}</span>
                      ) : null}
                    </span>
                    {entry.note !== undefined ? (
                      <span className="sp-cdc-tile-note">{entry.note}</span>
                    ) : null}
                  </>
                ) : null}
              </span>
            </TugPressable>
          );
        })}
      </div>
      {shelvesOf(cycle).map((shelf) => (
        <div key={shelf.key} className="sp-cdc-shelf">
          <span className="sp-cdc-shelf-head">{shelf.heading}</span>
          <div
            className="sp-cdc-shelf-grid"
            style={{ ["--sp-cdc-tile-w" as string]: `${measures.tileW}px` }}
          >
            {shelf.members.map((entry) => {
              const key = entryKey(entry.n);
              if (inline && chosen.has(key)) {
                return (
                  <div
                    key={entry.n}
                    className="sp-cdc-tile sp-cdc-tile-promise sp-cdc-tile-open"
                    data-key={key}
                    data-state="unbriefed"
                    data-chosen
                  >
                    <Detail
                      pick={{ cycle: cycle.id, key }}
                      onPick={onPick}
                      onClose={() => onPress(key)}
                    />
                  </div>
                );
              }
              return (
                <TugPressable
                  key={entry.n}
                  className="sp-cdc-tile sp-cdc-tile-promise"
                  data-key={key}
                  data-state="unbriefed"
                  data-chosen={chosen.has(key) || undefined}
                  aria-label={`${entry.n} ${entry.title}`}
                  onClick={() => onPress(key)}
                >
                  <Face entry={entry} chosen={chosen.has(key)} />
                  <span className="sp-cdc-tile-text">
                    <span className="sp-cdc-tile-title">{entry.title}</span>
                  </span>
                </TugPressable>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** The product's own map of a cycle, discs and all. */
function DiscMap({
  cycle,
  size,
  wrap,
  chosen,
  onPress,
  onClear,
}: {
  cycle: Cycle;
  size: "full" | "compact";
  wrap: boolean;
  chosen: ReadonlySet<string>;
  onPress: (key: string) => void;
  onClear: () => void;
}): React.ReactElement {
  const tiles = useMemo(() => cycle.entries.map(mapTile), [cycle]);
  const sketches = useMemo(() => mapSketches(cycle), [cycle]);
  const shelves = useMemo(
    () =>
      shelvesOf(cycle).map((s) => ({
        key: s.key,
        heading: s.heading,
        members: s.members.map((x) => x.n),
      })),
    [cycle],
  );
  return (
    <CycleMap
      tiles={tiles}
      sketches={sketches}
      shelves={shelves}
      emblem={cycle.emblem}
      size={size}
      wrap={wrap}
      chosen={chosen}
      onPress={(key) => onPress(key)}
      onClear={onClear}
    />
  );
}

// ---------------------------------------------------------------------------
// The detail pane
// ---------------------------------------------------------------------------

function Row({
  name,
  children,
}: {
  name: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** The lane hue of the entry a mark's key names, and none for a sketch's. */
function laneOfKey(key: string | undefined): number | undefined {
  return key !== undefined && key.startsWith("e")
    ? laneHue(Number(key.slice(1)))
    : undefined;
}

/**
 * The checkout that holds a cycle, read from the live cycle of the same id,
 * which every atom here names. Empty where this deck holds no such cycle.
 */
function useProjectDir(cycleId: string): string {
  return useCycles().find((c) => c.id === cycleId)?.project_dir ?? "";
}

/** A brief, as its file's atom. A press opens it in a card. */
function BriefRef({
  cycle,
  brief,
}: {
  cycle: Cycle;
  brief: string;
}): React.ReactElement {
  const dir = useProjectDir(cycle.id);
  return (
    <TugAtomRef
      entity={{ kind: "file", path: dir !== "" ? `${dir}/${brief}` : brief }}
    />
  );
}

/** The sessions the sketches were written from, by the short id their source names. */
const SESSION_ID: Readonly<Record<string, string>> = {
  "6df1122a": "6df1122a-4df4-452b-a94a-da13d8798d45",
  "13066647": "13066647-dadb-4505-91c8-254fe40bb47d",
  f514c87d: "f514c87d-551b-4aa8-855e-447e40d8855f",
  c22f62fa: "c22f62fa-1f3c-45d8-a3e7-ca651862d909",
  "9455444e": "9455444e-29ba-4442-a65c-1d512b6a599d",
  "3900adbd": "3900adbd-9e5d-4eb2-8a3a-287882117144",
  d1412aa1: "d1412aa1-43d8-4f66-84c5-862aade71afa",
  "66534065": "66534065-cdcf-4f95-95e8-c6ff2502c69a",
  d8375950: "d8375950-b6d0-4fbb-a7a5-300acdc8ad2b",
};

/**
 * The detail's body: a read-only document, so its text is selected by a drag
 * and copied, and the surface that answers a press on any atom inside it.
 */
function DetailSurface({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const { ResponderScope, responderRef, menu } =
    useReadOnlyTextSurface(rootRef);
  useAnnotationClicks(rootRef, {});
  const setRoot = useCallback(
    (el: HTMLDivElement | null) => {
      rootRef.current = el;
      responderRef(el);
    },
    [responderRef],
  );
  return (
    <ResponderScope>
      <div ref={setRoot} className="sp-cdc-detail-body">
        {children}
      </div>
      {menu}
    </ResponderScope>
  );
}

/** A cycle, as its atom: emblem, name, and how much of it has landed. */
function CycleRef({ cycle }: { cycle: Cycle }): React.ReactElement {
  const dir = useProjectDir(cycle.id);
  const scoped = cycle.entries.filter((x) => x.state !== "unbriefed");
  return (
    <CycleNameAtom
      id={cycle.id}
      name={cycle.name}
      projectDir={dir}
      atom={{
        emblem: cycle.emblem,
        landed: scoped.filter((x) => x.state === "joined").length,
        total: scoped.length,
        unbriefed: cycle.entries.length - scoped.length,
      }}
    />
  );
}

/**
 * A sketch, as the circled letter it is everywhere on a cycle, and what it
 * wants beside it. A press on the letter reads it.
 */
function SketchRef({
  cycle,
  sketch,
  onPick,
}: {
  cycle: Cycle;
  sketch: Sketch;
  onPick: (pick: Choice) => void;
}): React.ReactElement {
  return (
    <span className="sp-cdc-detail-ref sp-cdc-detail-ref-sketch">
      <TugPressable
        className="sp-cdc-detail-atom"
        aria-label={`Sketch ${sketch.letter}`}
        onClick={() =>
          onPick({ cycle: cycle.id, key: sketchKey(sketch.letter) })
        }
      >
        <TugSeal pressable hue={HUE}>
          {sketch.letter}
        </TugSeal>
      </TugPressable>
      <span>{sketch.want}</span>
    </span>
  );
}

/** Where a sketch was written from: the session as its atom, then the turns. */
function SourceRef({ source }: { source: string }): React.ReactElement {
  const m = /^session (\w{8}), (.+)$/.exec(source);
  const session = m !== null ? SESSION_ID[m[1]!] : undefined;
  if (m === null || session === undefined) return <>{source}</>;
  return (
    <span className="sp-cdc-detail-ref">
      <CycleSessionChip session={session} />
      <span>{m[2]}</span>
    </span>
  );
}

/**
 * The detail's head: its mark and its title. Open in place, a press on the
 * mark closes it; the title is text, selected as the rest is.
 */
function Head({
  onClose,
  mark,
  children,
}: {
  onClose?: () => void;
  mark: React.ReactNode;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="sp-cdc-detail-head">
      {onClose !== undefined ? (
        <TugPressable
          className="sp-cdc-detail-close"
          aria-label="Close"
          onClick={onClose}
        >
          {mark}
        </TugPressable>
      ) : (
        mark
      )}
      {children}
    </div>
  );
}

/** How wide a mark stands when it is opened in place. */
const OPEN_W = 340;
/** The open tile's own padding and border, across and down, round its detail. */
const OPEN_PAD_X = 18;
const OPEN_PAD_Y = 18;
/** How long a mark takes to grow open or shrink shut, in ms. */
const OPEN_MS = 220;

function Detail({
  pick,
  onPick,
  onClose,
}: {
  pick: Choice;
  onPick: (pick: Choice) => void;
  /** Given where the detail stands open in place of its tile: a press on its head closes it. */
  onClose?: () => void;
}): React.ReactElement {
  const cycle = pick !== null ? CYCLE_OF.get(pick.cycle) : undefined;
  if (pick === null || cycle === undefined) {
    return (
      <div className="sp-cdc-detail-empty">
        <TugLabel size="sm" volume="calm">
          Press a tile, a sketch or a promise to read it here. Nothing on the
          map moves when you do.
        </TugLabel>
      </div>
    );
  }
  const linkTo = (n: number): React.ReactElement => {
    const other = cycle.entries.find((x) => x.n === n);
    return (
      <TugPressable
        key={n}
        variant="link"
        className="sp-cdc-detail-link"
        onClick={() => onPick({ cycle: cycle.id, key: entryKey(n) })}
      >
        {n} · {other?.title ?? "an entry not on this cycle"}
      </TugPressable>
    );
  };
  if (pick.key.startsWith("s")) {
    const sketch = cycle.sketches.find(
      (s) => sketchKey(s.letter) === pick.key,
    )!;
    const came = cycle.entries.filter((x) => x.from === sketch.letter);
    const sketchText =
      SKETCH_TEXT[SKETCH_ID[`${cycle.id}:${sketch.letter}`] ?? ""];
    return (
      <DetailSurface>
        <Head
          onClose={onClose}
          mark={
            <span className="cycle-map sp-cdc-face" data-size="full">
              <TugSeal
                variant="tile"
                pressable={onClose !== undefined}
                hue={HUE}
                className="cycle-map-seal-face"
              >
                {sketch.letter}
              </TugSeal>
            </span>
          }
        >
          <span className="sp-cdc-detail-title">{sketch.want}</span>
        </Head>
        <dl className="sp-cdc-detail-rows">
          <Row name="Cycle">
            <CycleRef cycle={cycle} />
          </Row>
          {sketch.follows !== undefined ? (
            <Row name="Follows">
              <SketchRef
                cycle={cycle}
                sketch={
                  cycle.sketches.find((s) => s.letter === sketch.follows)!
                }
                onPick={onPick}
              />
            </Row>
          ) : null}
          <Row name="Entries">
            {came.length === 0 ? (
              "None yet"
            ) : (
              <span className="sp-cdc-detail-links">
                {came.map((x) => linkTo(x.n))}
              </span>
            )}
          </Row>
          {sketchText !== undefined ? (
            <Row name="Source">
              <SourceRef source={sketchText.source} />
            </Row>
          ) : null}
        </dl>
        {sketchText !== undefined ? (
          <div className="sp-cdc-detail-sketch">
            <span className="sp-cdc-detail-section-row">
              <span className="sp-cdc-detail-section">Sketch</span>
              <BlockCopyButton
                size="2xs"
                aria-label="Copy the sketch"
                getText={() => sketchText.text}
              />
            </span>
            <TugMarkdownText text={sketchText.text} />
          </div>
        ) : null}
      </DetailSurface>
    );
  }
  const entry = cycle.entries.find((x) => entryKey(x.n) === pick.key)!;
  const neededBy = cycle.entries.filter((x) => x.waits.includes(entry.n));
  const sketch = cycle.sketches.find((s) => s.letter === entry.from);
  return (
    <DetailSurface>
      <Head
        onClose={onClose}
        mark={<Face entry={entry} pressable={onClose !== undefined} />}
      >
        <span className="sp-cdc-detail-title">{entry.title}</span>
      </Head>
      <span className="sp-cdc-detail-standing" data-state={entry.state}>
        {standing(entry)}
      </span>
      <div className="sp-cdc-detail-verbs">
        {entry.state !== "joined" ? (
          <TugPushButton size="xs" emphasis="ghost">
            Drop
          </TugPushButton>
        ) : null}
        {entry.state === "unbriefed" ? (
          <TugPushButton size="xs" emphasis="outlined">
            Brief
          </TugPushButton>
        ) : null}
        {entry.state === "ready" ? (
          <TugPushButton size="xs" emphasis="outlined">
            Start
          </TugPushButton>
        ) : null}
        {entry.state === "running" ? (
          <TugPushButton size="xs" emphasis="outlined">
            Stop
          </TugPushButton>
        ) : null}
      </div>
      <dl className="sp-cdc-detail-rows">
        <Row name="Cycle">
          <CycleRef cycle={cycle} />
        </Row>
        {entry.arc !== undefined ? (
          <Row name="Arc">
            <TugArcAtom name={entry.arc} />
          </Row>
        ) : null}
        <Row name={entry.state === "unbriefed" ? "Promised by" : "Brief"}>
          <BriefRef cycle={cycle} brief={entry.brief} />
        </Row>
        {sketch !== undefined ? (
          <Row name="From">
            <SketchRef cycle={cycle} sketch={sketch} onPick={onPick} />
          </Row>
        ) : null}
        {entry.group !== undefined ? (
          <Row name="Group">{entry.group}</Row>
        ) : null}
        {entry.note !== undefined ? <Row name="Gate">{entry.note}</Row> : null}
        {entry.waits.length > 0 ? (
          <Row name="Waits on">
            <span className="sp-cdc-detail-links">
              {entry.waits.map(linkTo)}
            </span>
          </Row>
        ) : null}
        {neededBy.length > 0 ? (
          <Row name="Needed by">
            <span className="sp-cdc-detail-links">
              {neededBy.map((x) => linkTo(x.n))}
            </span>
          </Row>
        ) : null}
      </dl>
      {entry.steps !== undefined ? (
        <div className="sp-cdc-detail-steps">
          <span className="sp-cdc-detail-section">Steps</span>
          {/* The arc's own step rows, in the list frame the arc line and the
              shade's ledger set them in, with the open step's pulsing dot. */}
          <TugPopupListFrame variant="item" layout="flush">
            <TugPopupListScroller>
              <ArcStepItems
                steps={entry.steps.names.map((title, i) => ({
                  title,
                  status:
                    i < entry.steps!.done
                      ? "done"
                      : i === entry.steps!.done
                        ? "in progress"
                        : "pending",
                }))}
                live={entry.state === "running"}
              />
            </TugPopupListScroller>
          </TugPopupListFrame>
        </div>
      ) : null}
      <div className="sp-cdc-detail-brief">
        <span className="sp-cdc-detail-section">Brief</span>
        <TugLabel size="xs" volume="calm">
          The brief reads here, in place. How much of it is question 6, and not
          this spike's.
        </TugLabel>
      </div>
    </DetailSurface>
  );
}

// ---------------------------------------------------------------------------
// The spike
// ---------------------------------------------------------------------------

type Sharing = "own" | "shared";

const SHARING_ITEMS = [
  { value: "own", label: "Own" },
  { value: "shared", label: "Shared" },
];

/** Where the chosen mark's detail stands: in a pane of its own, or open in place on the map. */
type Where = "pane" | "inline";

const WHERE_ITEMS = [
  { value: "pane", label: "Pane" },
  { value: "inline", label: "In place" },
];

const SCOPE_ITEMS = CYCLES.map((c) => ({ value: c.id, label: c.name }));

function countOf(cycle: Cycle): string {
  const scoped = cycle.entries.filter((x) => x.state !== "unbriefed");
  const landed = scoped.filter((x) => x.state === "joined").length;
  const unbriefed = cycle.entries.length - scoped.length;
  return `${landed}/${scoped.length}${unbriefed > 0 ? ` · ${unbriefed} to brief` : ""}`;
}

function SpikeCyclesDeckCard(): React.ReactElement {
  const [density, setDensity] = useState<Density>("titled");
  const [sharing, setSharing] = useState<Sharing>("own");
  const [where, setWhere] = useState<Where>("pane");
  const [scope, setScope] = useState<string[]>([NATIVE.id]);
  const [cardPick, setCardPick] = useState<Choice>({
    cycle: NATIVE.id,
    key: entryKey(18),
  });
  const [railPick, setRailPick] = useState<Choice>(null);
  const mapRef = useRef<HTMLDivElement | null>(null);

  // Under Shared, one pick is both surfaces'.
  const shownRail = sharing === "shared" ? cardPick : railPick;
  const pickCard = (pick: Choice): void => setCardPick(pick);
  const pickRail = (pick: Choice): void =>
    sharing === "shared" ? setCardPick(pick) : setRailPick(pick);
  const toggle = (current: Choice, cycle: string, key: string): Choice =>
    current !== null && current.cycle === cycle && current.key === key
      ? null
      : { cycle, key };

  /** The sidebar's Show in Card: bring the cycle into scope, choose the mark, and bring it into view. */
  const showInCard = (pick: NonNullable<Choice>): void => {
    setScope((s) => (s.includes(pick.cycle) ? s : [...s, pick.cycle]));
    setCardPick(pick);
    requestAnimationFrame(() => {
      mapRef.current
        ?.querySelector(`[data-cycle="${pick.cycle}"] [data-key="${pick.key}"]`)
        ?.scrollIntoView({
          block: "nearest",
          inline: "nearest",
          behavior: "smooth",
        });
    });
  };

  const densitySender = useId();
  const sharingSender = useId();
  const whereSender = useId();
  const scopeSender = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [densitySender]: (v) => setDensity(v as Density),
      [sharingSender]: (v) => setSharing(v as Sharing),
      [whereSender]: (v) => setWhere(v as Where),
    },
    setValueStringArray: {
      [scopeSender]: (v) => setScope(v),
    },
  });

  const scoped = CYCLES.filter((c) => scope.includes(c.id));
  const railEntry =
    shownRail !== null
      ? CYCLE_OF.get(shownRail.cycle)?.entries.find(
          (x) => entryKey(x.n) === shownRail.key,
        )
      : undefined;

  return (
    <ResponderScope>
      <div
        className="sp-content"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <section className="sp-section">
          <h2 className="sp-section-title">
            A Cycles &amp; Arcs card on the deck, beside the sidebar's
          </h2>
          <div className="sp-cdc-controls">
            <span className="sp-cdc-control">
              <TugLabel size="2xs" volume="calm">
                Tile
              </TugLabel>
              <TugSegmentedControl
                size="sm"
                items={DENSITY_ITEMS}
                value={density}
                senderId={densitySender}
                aria-label="Tile density"
              />
            </span>
            <span className="sp-cdc-control">
              <TugLabel size="2xs" volume="calm">
                Detail
              </TugLabel>
              <TugSegmentedControl
                size="sm"
                items={WHERE_ITEMS}
                value={where}
                senderId={whereSender}
                aria-label="Where the detail stands"
              />
            </span>
            <span className="sp-cdc-control">
              <TugLabel size="2xs" volume="calm">
                Selection
              </TugLabel>
              <TugSegmentedControl
                size="sm"
                items={SHARING_ITEMS}
                value={sharing}
                senderId={sharingSender}
                aria-label="Selection"
              />
            </span>
            <span className="sp-cdc-control">
              <TugLabel size="2xs" volume="calm">
                Card's scope
              </TugLabel>
              <TugSegmentedControl
                size="sm"
                selection="multiple"
                items={SCOPE_ITEMS}
                value={scope}
                senderId={scopeSender}
                aria-label="Cycles in the card"
              />
            </span>
          </div>

          <div className="sp-cdc-stage">
            <aside className="sp-cdc-rail">
              <span className="sp-cdc-caption">
                Sidebar card, as today: every open cycle
              </span>
              {CYCLES.map((cycle) => (
                <div key={cycle.id} className="sp-cdc-rail-cycle">
                  <span className="sp-cdc-band-head">
                    <span className="sp-cdc-band-name">{cycle.name}</span>
                    <span className="sp-cdc-band-count">{countOf(cycle)}</span>
                  </span>
                  <div className="sp-cdc-rail-map">
                    <DiscMap
                      cycle={cycle}
                      size="compact"
                      wrap
                      chosen={picksOf(shownRail, cycle.id)}
                      onPress={(key) =>
                        pickRail(toggle(shownRail, cycle.id, key))
                      }
                      onClear={() => pickRail(null)}
                    />
                  </div>
                </div>
              ))}
              {railEntry !== undefined && shownRail !== null ? (
                <div className="sp-cdc-rail-line">
                  <span className="sp-cdc-rail-line-title">
                    {railEntry.n} · {railEntry.title}
                  </span>
                  <span className="sp-cdc-rail-line-foot">
                    <span
                      className="sp-cdc-tile-standing"
                      data-state={railEntry.state}
                    >
                      {standing(railEntry)}
                    </span>
                    {sharing === "own" ? (
                      <TugPushButton
                        size="xs"
                        emphasis="outlined"
                        onClick={() => showInCard(shownRail)}
                      >
                        Show in Card
                      </TugPushButton>
                    ) : null}
                  </span>
                </div>
              ) : null}
            </aside>

            <div className="sp-cdc-frame">
              <span className="sp-cdc-caption">
                Deck card:{" "}
                {scoped.length === 0
                  ? "no cycle in scope"
                  : scoped.length === 1
                    ? scoped[0]!.name
                    : `${scoped.length} cycles`}
                . Drag the lower right corner to resize it.
              </span>
              <div className="sp-cdc-card">
                <div className="sp-cdc-card-body">
                  <div className="sp-cdc-map" ref={mapRef}>
                    {scoped.length === 0 ? (
                      <TugLabel size="sm" volume="calm">
                        Choice a cycle in the scope control.
                      </TugLabel>
                    ) : null}
                    {scoped.map((cycle) => (
                      <div
                        key={cycle.id}
                        className="sp-cdc-band"
                        data-cycle={cycle.id}
                      >
                        {scoped.length > 1 ? (
                          <span className="sp-cdc-band-head">
                            <span className="sp-cdc-band-name">
                              {cycle.name}
                            </span>
                            <span className="sp-cdc-band-count">
                              {countOf(cycle)}
                            </span>
                          </span>
                        ) : null}
                        {density === "discs" ? (
                          <DiscMap
                            cycle={cycle}
                            size="full"
                            wrap={false}
                            chosen={picksOf(cardPick, cycle.id)}
                            onPress={(key) =>
                              pickCard(toggle(cardPick, cycle.id, key))
                            }
                            onClear={() => pickCard(null)}
                          />
                        ) : (
                          <RichMap
                            cycle={cycle}
                            density={density}
                            chosen={picksOf(cardPick, cycle.id)}
                            onPress={(key) =>
                              pickCard(toggle(cardPick, cycle.id, key))
                            }
                            inline={where === "inline"}
                            onPick={pickCard}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                  {/* The discs have no room to open in place, so they keep the pane. */}
                  {where === "pane" || density === "discs" ? (
                    <div
                      className="sp-cdc-detail"
                      data-arc-lane={laneOfKey(cardPick?.key)}
                    >
                      <Detail pick={cardPick} onPick={pickCard} />
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </ResponderScope>
  );
}

export const spike: SpikeDef = {
  name: "cycles-deck-card",
  title: "Cycles Deck Card",
  blurb:
    "What does a map tile carry on a full-size Cycles & Arcs card, and whose selection is it?",
  icon: "Workflow",
  size: {
    min: { width: 640, height: 480 },
    preferred: { width: 1600, height: 1000 },
  },
  component: () => <SpikeCyclesDeckCard />,
};
