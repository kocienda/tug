/**
 * spike-cycle-map-fold.tsx — once a deep cycle's map folds into bands, how
 * does the lower band say what it waits on without a tangle of gray wires?
 *
 * The subject is the Research bench cycle (`a65e30f4`, in the `buckaroo`
 * checkout) as `tugtool cycle show` read it on 2026-12-15: two sketches, B
 * following A, 20 briefed entries and five on the shelf, which is left out
 * of every drawing here since nothing here changes it. At the sidebar's
 * width, about 400 px, the map holds four columns and folds once.
 *
 * Settled so far, by eye on this spike:
 *
 *   - **D. A port stands beside what reads it.** The shipping map seats every
 *     port in its band's first column, so a wait read two columns on crosses
 *     the column between, holds a seat under its tiles, and loops down past
 *     the band and back up. Seated the way a seal is (`late`), in the column
 *     just before the first entry that waits on it, a port's wire is one gap
 *     long. Chosen over writing the waits above each tile with no wire.
 *
 * Open: D still draws every wire still waited on in the one muted ink, and
 * a band whose entries wait on several things is a run of gray lines that
 * cross and are hard to tell apart. The proposal drawn here:
 *
 *   - **Tint by what a wire leaves.** Each entry with a wire still waited on
 *     takes a tint of its own, for the whole map, from the chart series no
 *     want wears, so a tint never reads as a want's colour. Every wire out of
 *     it wears the tint, its port on a later band wears it on its dashed
 *     edge, and its exit mark wears it too, so a port reads as the tile it
 *     stands for. A met wire stays in the success tone and a sketch's wire
 *     in its want's colour; neither takes a tint. Drawn at the series' full
 *     strength and softened toward the muted ink.
 *
 * The planes are drawn by the map's own fold (`cycleMapBands`), layout,
 * geometry, wire pen and tile face, so only the port's seating and the tint
 * are new. The marks do not press, light or take focus.
 *
 * The fold itself, the narrow tile and the pulsing dot were chosen on an
 * earlier form of this spike and shipped by the `narrow-cycle-map` arc
 * (brief `a99f8269`).
 */

import "./spike.css";
import "./spike-cycle-map-fold.css";

import React, { useMemo } from "react";
import { CornerDownRight, CornerRightDown } from "lucide-react";

import { CycleMap, CycleMapTileFace, type CycleMapSketch, type CycleMapTile } from "@/components/tugways/cycle-surface/cycle-map";
import {
  cycleMapBands,
  cycleMapCols,
  cycleMapFollows,
  cycleMapGeometry,
  cycleMapPortEntry,
  drawCycleMapWires,
  isCycleMapPort,
  layoutCycleMap,
  NO_PICKS,
  sealCycleMap,
  type CycleMapBand,
  type CycleMapSize,
} from "@/components/tugways/cycle-surface/cycle-map-layout";
import { TugSeal } from "@/components/tugways/tug-seal";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { getTuggraphicsSync, loadTuggraphics } from "@/lib/lazy/load-tuggraphics";

import type { SpikeDef } from "./spike-registry";

// ---------------------------------------------------------------------------
// The cycle
// ---------------------------------------------------------------------------

const SIZE: CycleMapSize = "full";

const tile = (
  n: number,
  state: CycleMapTile["state"],
  waits: number[],
  label: string,
  from: string = "A",
): CycleMapTile => ({ n, state, waits, from: [from], label });

/** Research bench, as `tugtool cycle show a65e30f4` read on 2026-12-15, less its five unbriefed entries. */
const TILES: readonly CycleMapTile[] = [
  tile(1, "joined", [], "Measure history"),
  tile(2, "ready", [1], "Bench measure"),
  tile(3, "waiting", [2], "Bench guard"),
  tile(4, "joined", [], "Forecast calibration"),
  tile(5, "waiting", [3, 4], "Idea forecasts"),
  tile(6, "waiting", [3, 4], "Beliefs"),
  tile(7, "waiting", [3, 4], "Opportunities"),
  tile(8, "waiting", [3, 4], "Ideas known"),
  tile(9, "joined", [], "Series measures"),
  tile(10, "joined", [], "Neglect measures"),
  tile(11, "ready", [], "Text history"),
  tile(12, "ready", [], "Reading backfill"),
  tile(13, "ready", [], "Links history"),
  tile(14, "waiting", [13], "Link measures"),
  tile(15, "waiting", [8, 10], "Ideas combined"),
  tile(16, "waiting", [8, 9], "Ideas industry"),
  tile(17, "waiting", [8, 11, 12], "Ideas filings"),
  tile(18, "waiting", [8, 14], "Ideas connections"),
  tile(23, "joined", [], "Macro series", "B"),
  tile(24, "waiting", [13, 23], "Exposure links", "B"),
];

const SKETCHES: readonly CycleMapSketch[] = [
  { letter: "A", want: "Research bench", hue: 1 },
  { letter: "B", want: "Macro series", hue: 2, follows: "A" },
];
const LETTERS = SKETCHES.map((s) => s.letter);
const FOLLOWS = cycleMapFollows(SKETCHES);
const BY_N = new Map(TILES.map((t) => [t.n, t]));
const HUE_OF = new Map(SKETCHES.map((s) => [s.letter, s.hue]));
const huesOf = (t: CycleMapTile): (number | undefined)[] => t.from.map((letter) => HUE_OF.get(letter));
const joined = (n: number): boolean => BY_N.get(n)?.state === "joined";

/** The chart series a tint may take: the eight, less every want's. */
const TINTS = [1, 2, 3, 4, 5, 6, 7, 8].filter((h) => !SKETCHES.some((s) => s.hue === h));

const noop = (): void => {};

// ---------------------------------------------------------------------------
// Tints
// ---------------------------------------------------------------------------

/** How the wires still waited on are inked. */
type Tint = "none" | "full" | "soft";

/**
 * A tint for each entry with a wire still waited on, for the whole map: in
 * the order the bands meet them, ports before entries, each taking the next
 * series in turn. An entry keeps its tint on every band, so its port below
 * and its exit mark above wear the same one.
 */
function tintsOf(bands: readonly CycleMapBand[]): ReadonlyMap<number, number> {
  const out = new Map<number, number>();
  for (const band of bands) {
    for (const s of band.sources) {
      for (const w of s.waits) {
        const n = cycleMapPortEntry(w);
        if (joined(n) || out.has(n)) continue;
        out.set(n, TINTS[out.size % TINTS.length]!);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// One band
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

function BandPlane({
  band,
  cols,
  tints,
}: {
  band: CycleMapBand;
  cols: number;
  tints: ReadonlyMap<number, number> | null;
}): React.ReactElement {
  const { geometry, letters } = useMemo(() => {
    const sealed = sealCycleMap(band.sources, band.sketches, FOLLOWS);
    // D: a port is seated as a seal is, just before what reads it.
    const entries = sealed.entries.map((e) => (isCycleMapPort(e.n) ? { ...e, late: true } : e));
    return { geometry: cycleMapGeometry(layoutCycleMap(entries, { cols, size: SIZE }), SIZE), letters: sealed.letters };
  }, [band, cols]);
  const met = useMemo(() => geometry.strokes.map((s) => s.fromAll.every((n) => joined(cycleMapPortEntry(n)))), [geometry]);
  const engine = useSyncExternalStore(subscribeEngine, getTuggraphicsSync);
  const drawn = useMemo(
    () => (engine === null ? null : drawCycleMapWires((source) => engine.map_wires(source), geometry.strokes, SIZE)),
    [engine, geometry],
  );
  const carried = new Set(band.carried);
  const tintOf = (n: number): number | undefined => tints?.get(cycleMapPortEntry(n));

  return (
    <div className="sp-fold-band" style={{ width: geometry.width, height: geometry.height }}>
      <div className="cycle-map-plane" style={{ width: geometry.width, height: geometry.height }}>
        {geometry.blocks.map((block) => (
          <div
            key={block.members[0]}
            className="cycle-map-block"
            aria-hidden
            style={{ left: block.left, top: block.top, width: block.width, height: block.height }}
          />
        ))}
        <svg className="cycle-map-wires" width={geometry.width} height={geometry.height} aria-hidden>
          {geometry.strokes.map((stroke, i) => {
            const wire = drawn?.[i];
            if (wire === undefined || wire === null) return null;
            const [cx, cy, r] = wire.origin;
            const sketch = stroke.from < 0;
            return (
              <g
                key={`${stroke.from}-${stroke.to}`}
                className="cycle-map-wire"
                data-sketch={sketch || undefined}
                data-lineage={stroke.to < 0 || undefined}
                data-met={met[i] || undefined}
                data-hue={sketch ? HUE_OF.get(letters.get(stroke.from)!) : undefined}
                data-tint={sketch || met[i] ? undefined : tintOf(stroke.from)}
              >
                <circle className="cycle-map-wire-origin" cx={cx} cy={cy} r={r} />
                <path className="cycle-map-wire-line" d={wire.line} strokeWidth={wire.width} />
                <path className="cycle-map-wire-head" d={wire.head} />
              </g>
            );
          })}
        </svg>
        {geometry.boxes.map((box) => {
          const place = { left: box.left, top: box.top, width: box.width, height: box.height };
          if (box.seal) {
            const letter = letters.get(box.n)!;
            return (
              <span key={box.n} className="cycle-map-seal" style={place} data-carried={carried.has(letter) || undefined}>
                <TugSeal variant="tile" hue={HUE_OF.get(letter)} className="cycle-map-seal-face">
                  {letter}
                </TugSeal>
              </span>
            );
          }
          if (isCycleMapPort(box.n)) {
            const n = cycleMapPortEntry(box.n);
            return (
              <span key={box.n} className="sp-fold-port" style={place} title={`Waits on ${n}, on the band above`}>
                <span className="sp-fold-port-chip" data-tint={tintOf(n)}>
                  <CornerDownRight size={12} aria-hidden />
                  {n}
                </span>
              </span>
            );
          }
          const t = BY_N.get(box.n)!;
          return (
            <React.Fragment key={box.n}>
              <span className="sp-fold-tile" style={{ left: box.left, top: box.top }}>
                <CycleMapTileFace tile={t} hues={huesOf(t)} size={SIZE} />
              </span>
              {band.exits.has(box.n) ? (
                <span
                  className="sp-fold-exit"
                  data-tint={tintOf(box.n)}
                  style={{ left: box.left + box.width - 12, top: box.top + box.height + 2 }}
                  title={`Feeds ${band.exits.get(box.n)!.join(", ")} on the band below`}
                >
                  <CornerRightDown size={10} aria-hidden />
                </span>
              ) : null}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

/** D: the shipping fold with every port seated beside what reads it, inked as `tint` says. */
function FoldedMap({ width, tint }: { width: number; tint: Tint }): React.ReactElement {
  const cols = cycleMapCols(width, SIZE);
  const bands = useMemo(() => cycleMapBands(TILES, LETTERS, FOLLOWS, cols, SIZE), [cols]);
  const tints = useMemo(() => (tint === "none" ? null : tintsOf(bands)), [bands, tint]);
  return (
    <div className="cycle-map sp-fold-map" data-size={SIZE} data-soft={tint === "soft" || undefined}>
      {bands.map((band, i) => (
        <BandPlane key={i} band={band} cols={cols} tints={tints} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The spike
// ---------------------------------------------------------------------------

function Frame({
  title,
  note,
  width,
  children,
}: {
  title: string;
  note: string;
  width: number;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <figure className="sp-fold-frame" style={{ width }}>
      <figcaption className="sp-fold-caption">
        <span className="sp-fold-caption-title">{title}</span>
        <span className="sp-fold-caption-note">{note}</span>
      </figcaption>
      <div className="sp-fold-host">{children}</div>
    </figure>
  );
}

function Shipped(): React.ReactElement {
  return <CycleMap tiles={TILES} sketches={SKETCHES} wrap size={SIZE} chosen={NO_PICKS} onPress={noop} onClear={noop} />;
}

/** The sidebar's width in the report, which holds four columns, and one that holds five. */
const SIDEBAR = 400;
const WIDER = 490;

function Row({ width }: { width: number }): React.ReactElement {
  return (
    <div className="sp-fold-row">
      <Frame title="Shipped" note="Every port in the band's first column, every wire waited on in one gray." width={width}>
        <Shipped />
      </Frame>
      <Frame title="D" note="Each port beside what reads it; every wire waited on still in one gray." width={width}>
        <FoldedMap width={width} tint="none" />
      </Frame>
      <Frame
        title="D, tinted"
        note="Each entry's wires waited on, its port and its exit mark in a tint of its own. Met stays green."
        width={width}
      >
        <FoldedMap width={width} tint="full" />
      </Frame>
      <Frame title="D, soft tints" note="The same tints, mixed halfway toward the wires' gray." width={width}>
        <FoldedMap width={width} tint="soft" />
      </Frame>
    </div>
  );
}

function SpikeCycleMapFold(): React.ReactElement {
  return (
    <div className="sp-content">
      <section className="sp-section">
        <h2 className="sp-section-title">At the sidebar's width: four columns</h2>
        <Row width={SIDEBAR} />
      </section>
      <section className="sp-section">
        <h2 className="sp-section-title">Wider: five columns</h2>
        <Row width={WIDER} />
      </section>
    </div>
  );
}

export const spike: SpikeDef = {
  name: "cycle-map-fold",
  title: "Cycle Map Fold",
  blurb: "Once a cycle's map folds, how does the lower band say what it waits on without a tangle of wires?",
  icon: "Workflow",
  size: { min: { width: 520, height: 400 }, preferred: { width: 1800, height: 1100 } },
  component: () => <SpikeCycleMapFold />,
};
