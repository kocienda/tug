/**
 * spike-cycle-map-fold.tsx — how narrow can the sidebar's tile be at the
 * sidebar's own height?
 *
 * The sidebar (the Cycles & Arcs card) and an arc's line, on the card and on
 * the shade's Arc tab, draw the map's compact size: a tile 44 × 28 px in a
 * 68 px column, a 28 px seal with its letter in the small type, and the
 * compact port, exit mark and corner dot. That height, the seals and every
 * other mark stay as they are. Only the tile narrows.
 *
 * An earlier form of this spike drew the full size, whose tile is 46 × 42.
 * It read as narrow because it is nearly square, not because it is narrower:
 * the compact tile is 44 px wide, two pixels less. So a narrower tile at
 * 28 px tall is narrower than anything the map has drawn, and the room it
 * gives up comes out of the padding inside its edge. Its number (13 px,
 * semibold) and its 10 px mark stay side by side on one line.
 *
 * Chosen: 36 px, with 4 px before the number, 1 px between it and the
 * mark, and 2 px after the mark (2 px either side set the number too close
 * to the left edge). A port in a band's first column is right-aligned in a
 * seat a tile wide, and its pill, about 43 px with a two-digit number, ran
 * past the map's edge at 36 px; its padding and gap are tightened so it fits
 * its seat and starts where the tiles above it start.
 *
 * Shipped 2026-12-16: the compact size is now the chosen tile, so the second
 * frame draws the product as it stands, and the first draws the 44 px tile
 * it replaced, its measures and padding restored here.
 *
 * Shipped 2026-12-16 too: one left edge. A band's first column held marks
 * at three different insets: a seal stood at its seat's far side, 8 px in
 * from the tiles' edge; a port's pill, right-aligned in its seat, a few px
 * in; and a shelf's heading and frame 3 px outside it. Now all three stand
 * on the tiles' left edge: the seal at its seat's near side, so the map's
 * first mark moved 8 px left; the port's pill filling its seat, as wide as
 * a tile; and the shelf's heading and frame on that edge, its dotted tiles
 * inside the frame. A block in the first column moves that column in by its
 * frame's outset, so its frame stands on the edge. Both sizes take the rule,
 * so both frames here draw it.
 *
 * Each frame draws the real map (`CycleMap`, folded, with its ports, tints,
 * exit marks and shelf) and the real tile face (`CycleMapTileFace`) on arc
 * lines, at the compact size's measures with the tile narrowed and every
 * column narrowed by the same amount, so the 24 px gaps the wires run in are
 * unchanged. The marks do not press.
 *
 * The subject is the Research bench cycle (`a65e30f4`, in the `buckaroo`
 * checkout) as `tugtool cycle show` read it on 2026-12-15, with entry 2
 * drawn running so the pulsing dot is seen at each width, and two entries
 * on the shelf to brief.
 */

import "./spike.css";
import "./spike-cycle-map-fold.css";

import React from "react";

import { CycleMap, CycleMapTileFace, type CycleMapSketch, type CycleMapTile } from "@/components/tugways/cycle-surface/cycle-map";
import {
  CYCLE_MAP_MEASURES,
  NO_PICKS,
  type CycleMapMeasures,
} from "@/components/tugways/cycle-surface/cycle-map-layout";

import type { SpikeDef } from "./spike-registry";

// ---------------------------------------------------------------------------
// The cycle
// ---------------------------------------------------------------------------

const tile = (
  n: number,
  state: CycleMapTile["state"],
  waits: number[],
  label: string,
  from: string = "A",
): CycleMapTile => ({ n, state, waits, from: [from], label });

/** Research bench, as `tugtool cycle show a65e30f4` read on 2026-12-15, with 2 running and two entries to brief. */
const TILES: readonly CycleMapTile[] = [
  tile(1, "joined", [], "Measure history"),
  tile(2, "running", [1], "Bench measure"),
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
  tile(17, "dropped", [8, 11, 12], "Ideas filings"),
  tile(18, "waiting", [8, 14], "Ideas connections"),
  tile(23, "joined", [], "Macro series", "B"),
  tile(24, "waiting", [13, 23], "Exposure links", "B"),
  tile(25, "unbriefed", [], "Sector rotation"),
  tile(26, "unbriefed", [], "Earnings calendar"),
];

const SKETCHES: readonly CycleMapSketch[] = [
  { letter: "A", want: "Research bench", hue: 1 },
  { letter: "B", want: "Macro series", hue: 2, follows: "A" },
];

const SHELVES = [{ key: "none", heading: "To brief · 2", members: [25, 26] }];

const BY_N = new Map(TILES.map((t) => [t.n, t]));
const HUE_OF = new Map(SKETCHES.map((s) => [s.letter, s.hue]));

/** The arcs and briefs drawn on lines, as the card and the shade's Arc tab lead them with a tile. */
const LINES: readonly { n: number; status: string }[] = [
  { n: 2, status: "Executing 1 / 4" },
  { n: 11, status: "Ready" },
  { n: 17, status: "Dropped" },
  { n: 24, status: "Waits on 13, 23" },
  { n: 25, status: "Needs a brief" },
];

const noop = (): void => {};

// ---------------------------------------------------------------------------
// The widths
// ---------------------------------------------------------------------------

interface Variant {
  title: string;
  note: string;
  measures: CycleMapMeasures;
  /** The tile as it was before the rollout: its padding and its ports' restored in the stylesheet. */
  before: boolean;
}

const VARIANTS: readonly Variant[] = [
  {
    title: "Before: 44 px",
    note: "The sidebar's tile until 2026-12-16, 44 × 28 in a 68 px column, 5 px inside its edge.",
    measures: { ...CYCLE_MAP_MEASURES.compact, tileW: 44, colW: 68 },
    before: true,
  },
  {
    title: "Shipped: 36 px, one left edge",
    note: "36 × 28 in a 60 px column: 4 px before the number, 1 px to the mark, 2 px after it. Seals, ports and shelves start on the tiles' left edge.",
    measures: CYCLE_MAP_MEASURES.compact,
    before: false,
  },
];

// ---------------------------------------------------------------------------
// The spike
// ---------------------------------------------------------------------------

/** The sidebar's width in the report: four columns of the shipped tile. */
const SIDEBAR = 400;

function Lines({ measures }: { measures: CycleMapMeasures }): React.ReactElement {
  return (
    <div className="sp-fold-lines">
      {LINES.map(({ n, status }) => {
        const t = BY_N.get(n)!;
        return (
          <div key={n} className="sp-fold-line">
            <CycleMapTileFace tile={t} hues={t.from.map((letter) => HUE_OF.get(letter))} size="compact" measures={measures} />
            <span className="sp-fold-line-title">{t.label}</span>
            <span className="sp-fold-line-status">{status}</span>
          </div>
        );
      })}
    </div>
  );
}

function Frame({ variant }: { variant: Variant }): React.ReactElement {
  return (
    <figure className="sp-fold-frame" style={{ width: SIDEBAR }}>
      <figcaption className="sp-fold-caption">
        <span className="sp-fold-caption-title">{variant.title}</span>
        <span className="sp-fold-caption-note">{variant.note}</span>
      </figcaption>
      <div className="sp-fold-host" data-before={variant.before || undefined}>
        <CycleMap
          tiles={TILES}
          sketches={SKETCHES}
          shelves={SHELVES}
          size="compact"
          measures={variant.measures}
          wrap
          chosen={NO_PICKS}
          onPress={noop}
          onClear={noop}
        />
      </div>
      <div className="sp-fold-host" data-before={variant.before || undefined}>
        <Lines measures={variant.measures} />
      </div>
    </figure>
  );
}

function SpikeCycleMapFold(): React.ReactElement {
  return (
    <div className="sp-content">
      <section className="sp-section">
        <h2 className="sp-section-title">The sidebar's map and arc lines, at its 28 px height</h2>
        <div className="sp-fold-row">
          {VARIANTS.map((variant) => (
            <Frame key={variant.title} variant={variant} />
          ))}
        </div>
      </section>
    </div>
  );
}

export const spike: SpikeDef = {
  name: "cycle-map-fold",
  title: "Cycle Map Fold",
  blurb: "How narrow can the sidebar's tile be at the sidebar's own height?",
  icon: "Workflow",
  size: { min: { width: 520, height: 400 }, preferred: { width: 1400, height: 1000 } },
  component: () => <SpikeCycleMapFold />,
};
