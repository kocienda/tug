/**
 * mockup-cycle-completion.tsx — when a cycle has no open work left, should it
 * stay where it is until the user moves it to Completed?
 *
 * Today a cycle closes on its own once every entry has landed or been
 * dropped, and the Cycles & Arcs card files it under Completed at once: the
 * block of work the user just finished is pulled out from under them the
 * moment it is done. The idea here: a finished cycle stays among the open
 * cycles, says it is finished, and offers Move To Completed. Moving it is
 * the user's step.
 *
 * "No open work of any sort" means nothing running, nothing ready or
 * waiting, nothing queued, and no stubs left: every entry landed or
 * was dropped. While any of that remains the cycle offers nothing, and the
 * second section draws why.
 *
 * Each option draws the same mock card at a sidebar's width: the finished
 * cycle, open, with its map; another open cycle under it; and the Completed
 * fold at the card's foot. Move To Completed moves the cycle into the fold;
 * Move Back in the fold row's `…` brings it back; Reset puts the card back.
 * The map, the cycle disc and the `…` menu are the product's own.
 */

import "./mockup.css";
import "./mockup-cycle-header-fit.css";
import "./mockup-cycle-completion.css";

import React, { useState } from "react";
import { ArchiveRestore, CheckCircle2, ChevronDown, ChevronRight, FolderCheck } from "lucide-react";

import { CycleMap, type CycleMapShelf, type CycleMapSketch, type CycleMapTile } from "@/components/tugways/cycle-surface/cycle-map";
import { CYCLE_DISC, CYCLE_MAP_MEASURES, NO_PICKS, cycleMapCols, type CycleMapMeasures } from "@/components/tugways/cycle-surface/cycle-map-layout";
import { CycleRailOptions } from "@/components/tugways/cycle-surface/cycle-rail";
import { CycleRailEmblem } from "@/components/tugways/cycle-surface/cycle-rail-emblem";
import "@/components/tugways/cycle-surface/cycle-rail.css";
import "@/components/tugways/cycle-surface/cycle-surface.css";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSlider } from "@/components/tugways/tug-slider";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { createNumberFormatter } from "@/lib/tug-format";

import { FitStack, fitRead, type FitCycle } from "./mockup-cycle-header-fit";
import type { MockupDef } from "./mockup-registry";

// ---------------------------------------------------------------------------
// The cycles
// ---------------------------------------------------------------------------

/** The cycle just finished: eight entries landed, one dropped, no stubs. */
const DONE: FitCycle = { id: "d0000001", project: "tug", name: "Native drawing layer", emblem: "flag", tint: null, landed: 8, total: 9, stubs: 0 };

/** Another open cycle, still under way, under the finished one. */
const UNDERWAY: FitCycle = { id: "d0000002", project: "tug", name: "Slim and slak in the lab", emblem: "telescope", tint: 6, landed: 3, total: 7, stubs: 2 };

/** Cycles already filed under Completed. */
const FILED: readonly FitCycle[] = [
  { id: "d0000003", project: "tug", name: "Cycles & Arcs card accordion", emblem: "map", tint: 4, landed: 12, total: 12, stubs: 0 },
  { id: "d0000004", project: "liven", name: "Material patterns", emblem: "bulb", tint: null, landed: 3, total: 3, stubs: 0 },
];

const tile = (n: number, state: CycleMapTile["state"], waits: number[], label: string, from = "A"): CycleMapTile => ({
  n,
  state,
  waits,
  from: [from],
  label,
});

/** The finished cycle's map: every entry joined but one, dropped. */
const TILES: readonly CycleMapTile[] = [
  tile(1, "joined", [], "Display list"),
  tile(2, "joined", [1], "Metal pipelines"),
  tile(3, "joined", [1], "Slak in AppKit"),
  tile(4, "joined", [2], "Text runs"),
  tile(5, "dropped", [2], "Blur pass"),
  tile(6, "joined", [3], "Event trace"),
  tile(7, "joined", [4, 6], "Oracle diff"),
  tile(8, "joined", [], "Gallery", "B"),
  tile(9, "joined", [7, 8], "Reading report", "B"),
];

const SKETCHES: readonly CycleMapSketch[] = [
  { letter: "A", want: "Native drawing layer", hue: 1 },
  { letter: "B", want: "A gallery to read it by", hue: 3, follows: "A" },
];

const noop = (): void => {};

/** The finished cycle in words, as the band and the fold row say it. */
const DONE_WORDS = `${DONE.landed} landed, ${DONE.total - DONE.landed} dropped`;

// ---------------------------------------------------------------------------
// The card's state
// ---------------------------------------------------------------------------

function useCard(): {
  filed: boolean;
  said: string | null;
  move: () => void;
  back: () => void;
  reset: () => void;
} {
  const [filed, setFiled] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  return {
    filed,
    said,
    move: () => {
      setFiled(true);
      setSaid(`${DONE.name} is under Completed.`);
    },
    back: () => {
      setFiled(false);
      setSaid(`${DONE.name} is back among the open cycles.`);
    },
    reset: () => {
      setFiled(false);
      setSaid(null);
    },
  };
}

type Card = ReturnType<typeof useCard>;

// ---------------------------------------------------------------------------
// The parts
// ---------------------------------------------------------------------------

/** The `…` on the finished cycle's header: the map's rows, then Move To Completed. */
function DoneMenu({ card }: { card: Card }): React.ReactElement {
  return (
    <CycleRailOptions
      name={DONE.name}
      items={[
        { id: "map", label: "Hide Map" },
        { id: "change-emblem", label: "Change Emblem…" },
        { type: "separator" },
        { id: "move-to-completed", label: "Move To Completed" },
      ]}
      onSelect={(id) => (id === "move-to-completed" ? card.move() : undefined)}
    />
  );
}

function MoveButton({ card, size = "xs" }: { card: Card; size?: "2xs" | "xs" }): React.ReactElement {
  return (
    <TugPushButton size={size} subtype="icon-text" emphasis="outlined" icon={<FolderCheck />} onClick={card.move}>
      Move To Completed
    </TugPushButton>
  );
}

/** An open cycle's header: the chevron, the disc, the eyebrow and the name, then what the header ends on. */
function Header({ c, open, end, eyebrow }: { c: FitCycle; open: boolean; end?: React.ReactNode; eyebrow?: React.ReactNode }): React.ReactElement {
  return (
    <div className="mk-done-head">
      <span className="mk-done-chevron" aria-hidden="true">
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </span>
      <CycleRailEmblem read={fitRead(c)} />
      <span className="mk-done-stack">
        <FitStack c={c} count size="md" />
        {eyebrow}
      </span>
      {end}
    </div>
  );
}

/** The finished cycle's map, on the map's well. */
function DoneMap(): React.ReactElement {
  return (
    <div className="mk-done-well">
      <CycleMap tiles={TILES} sketches={SKETCHES} size="compact" wrap chosen={NO_PICKS} onPress={noop} onClear={noop} />
    </div>
  );
}

/** A: under the map, a band says the cycle is finished and holds the button. */
function DoneAsBand({ card }: { card: Card }): React.ReactElement {
  return (
    <div className="mk-done-cycle">
      <Header c={DONE} open end={<DoneMenu card={card} />} />
      <DoneMap />
      <div className="mk-done-band">
        <span className="mk-done-band-words">
          <CheckCircle2 size={14} aria-hidden="true" className="mk-done-check" />
          <span>
            Finished: {DONE_WORDS}. Nothing is running or waiting, and no stubs are left.
          </span>
        </span>
        <MoveButton card={card} />
      </div>
    </div>
  );
}

/** B: the header says Finished, and the button stands at its end beside the `…`. */
function DoneInHeader({ card }: { card: Card }): React.ReactElement {
  return (
    <div className="mk-done-cycle">
      <Header
        c={DONE}
        open
        eyebrow={<span className="mk-done-finished">Finished</span>}
        end={
          <span className="mk-done-head-end">
            <MoveButton card={card} size="2xs" />
            <DoneMenu card={card} />
          </span>
        }
      />
      <DoneMap />
    </div>
  );
}

type Placement = "band" | "header";

const PLACEMENTS: readonly { key: Placement; label: string; note: string; Done: (p: { card: Card }) => React.ReactElement }[] = [
  {
    key: "band",
    label: "A · A band under the map",
    note: "The cycle stays open where it was. Under its map, a band says it is finished and why, and holds Move To Completed. The same verb is the last row of its ….",
    Done: DoneAsBand,
  },
  {
    key: "header",
    label: "B · In the header",
    note: "Finished rides under the name, and Move To Completed stands at the header's end beside the …, so it is there with the cycle folded too.",
    Done: DoneInHeader,
  },
];

/** The Completed fold at the card's foot, open. */
function CompletedFold({ card }: { card: Card }): React.ReactElement {
  const rows = card.filed ? [DONE, ...FILED] : FILED;
  return (
    <div className="mk-done-fold">
      <div className="mk-done-fold-head">
        <ChevronDown size={14} aria-hidden="true" />
        <span className="mk-fit-eyebrow">Completed</span>
        <span className="mk-done-fold-count">{rows.length}</span>
      </div>
      {rows.map((c) => (
        <div key={c.id} className="mk-done-fold-row" data-new={c.id === DONE.id || undefined}>
          <CycleRailEmblem read={fitRead(c)} />
          <span className="mk-done-stack">
            <FitStack c={c} count size="md" />
          </span>
          <CycleRailOptions
            name={c.name}
            items={[{ id: "back", label: "Move Back", disabled: c.id !== DONE.id }]}
            onSelect={(id) => (id === "back" ? card.back() : undefined)}
          />
        </div>
      ))}
    </div>
  );
}

/** The mock card, in one placement. */
function CompletionCard({ placement }: { placement: (typeof PLACEMENTS)[number] }): React.ReactElement {
  const card = useCard();
  const { Done } = placement;
  return (
    <div className="mk-emblem-block">
      <span className="mk-cs-join-label">{placement.label}</span>
      <span className="mk-emblem-label">{placement.note}</span>
      <div className="mk-done-card">
        {card.filed ? null : <Done card={card} />}
        <div className="mk-done-cycle">
          <Header c={UNDERWAY} open={false} end={<CycleRailOptions name={UNDERWAY.name} items={[{ id: "map", label: "Hide Map" }]} onSelect={noop} />} />
        </div>
        <CompletedFold card={card} />
      </div>
      <div className="mk-done-foot">
        {card.said !== null ? <span className="mk-emblem-label">{card.said}</span> : <span />}
        <TugPushButton size="2xs" subtype="icon-text" emphasis="ghost" icon={<ArchiveRestore />} onClick={card.reset}>
          Reset
        </TugPushButton>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Not yet: what keeps the button away
// ---------------------------------------------------------------------------

const NOT_YET: readonly { c: FitCycle; why: string }[] = [
  {
    c: { ...DONE, id: "n1", landed: 8, total: 9, stubs: 1 },
    why: "Every scoped entry is settled, but one stub is left.",
  },
  {
    c: { ...DONE, id: "n2", landed: 7, total: 9, stubs: 0 },
    why: "An arc is running.",
  },
  {
    c: { ...DONE, id: "n3", landed: 7, total: 9, stubs: 0 },
    why: "An entry is ready, or waits on one that is.",
  },
];

function NotYet(): React.ReactElement {
  return (
    <div className="mk-done-card">
      {NOT_YET.map(({ c, why }) => (
        <div key={c.id} className="mk-done-cycle">
          <Header c={c} open={false} end={<CycleRailOptions name={c.name} items={[{ id: "map", label: "Hide Map" }]} onSelect={noop} />} />
          <span className="mk-done-why">{why} No Move To Completed.</span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Column gap: room between the map's columns, tuned live
// ---------------------------------------------------------------------------

/** The busy cycle from the sidebar: seven sketches, nine entries in the graph, ten on the shelf. */
const GAP_SKETCHES: readonly CycleMapSketch[] = [
  { letter: "A", want: "Native drawing layer", hue: 1 },
  { letter: "B", want: "Text on the native layer", hue: 2, follows: "A" },
  { letter: "C", want: "Slak foundation", hue: 3, follows: "A" },
  { letter: "D", want: "Slak controls", hue: 4, follows: "C" },
  { letter: "G", want: "Readings in the lab", hue: 5, follows: "A" },
  { letter: "E", want: "AppKit beside slak", hue: 6, follows: "G" },
  { letter: "F", want: "The gallery read", hue: 7, follows: "E" },
];

const GAP_SHELF_MEMBERS = [5, 6, 7, 8, 9, 10, 11, 14, 15, 18];

const GAP_TILES: readonly CycleMapTile[] = [
  tile(1, "joined", [], "Display list"),
  tile(2, "joined", [], "Metal pipelines"),
  tile(3, "joined", [], "Event trace"),
  tile(4, "joined", [1, 2], "Text runs"),
  tile(12, "joined", [], "Glyph cache", "B"),
  tile(13, "joined", [], "Buttons", "D"),
  tile(16, "joined", [], "Reference window", "E"),
  tile(19, "running", [1], "Slim and slak in the lab", "G"),
  tile(17, "ready", [13, 19], "Oracle report", "F"),
  ...GAP_SHELF_MEMBERS.map((n) => tile(n, "stub", [], `Piece ${n}`, "C")),
];

const GAP_SHELVES: readonly CycleMapShelf[] = [
  { key: "gate", heading: "After the slak foundation gate · 10 stubs · any order", members: GAP_SHELF_MEMBERS },
];

const SLIDER_PX = createNumberFormatter({ decimals: 0, grouping: false, suffix: "px" });

/** The compact size's gap between columns today: its column less the tile. */
const COMPACT_GAP = CYCLE_MAP_MEASURES.compact.colW - CYCLE_DISC;

function GapSection(): React.ReactElement {
  const [gap, setGap] = useState(COMPACT_GAP);
  const [width, setWidth] = useState(360);
  const gapId = React.useId();
  const widthId = React.useId();
  const { ResponderScope, responderRef } = useResponderForm({
    setValueNumber: { [gapId]: setGap, [widthId]: setWidth },
  });
  const measures: CycleMapMeasures = { ...CYCLE_MAP_MEASURES.compact, colW: CYCLE_DISC + gap };
  const held = cycleMapCols(width, measures);
  const heldNow = cycleMapCols(width, "compact");
  return (
    <section className="mk-section">
      <h2 className="mk-section-title">Room between the map&rsquo;s columns</h2>
      <span className="mk-emblem-label">
        The compact map draws a {COMPACT_GAP}px gap between columns. Widen it and the map holds fewer columns at the
        same width, folding sooner. The well below is the card&rsquo;s map at the width you set.
      </span>
      <ResponderScope>
        <div className="mk-done-gap" ref={responderRef as (el: HTMLDivElement | null) => void}>
          <div className="mk-done-gap-sliders">
            <TugSlider value={gap} senderId={gapId} min={14} max={56} step={1} label="Gap between columns" layout="stacked" size="sm" formatter={SLIDER_PX} />
            <TugSlider value={width} senderId={widthId} min={280} max={560} step={10} label="Map width" layout="stacked" size="sm" formatter={SLIDER_PX} />
          </div>
          <span className="mk-emblem-label">
            Gap {gap}px, column {CYCLE_DISC + gap}px: {held} columns at {width}px ({heldNow} at today&rsquo;s {COMPACT_GAP}px)
          </span>
          <div className="mk-done-well mk-done-gap-well" style={{ "--mk-done-gap-w": `${width}px` } as React.CSSProperties}>
            <CycleMap
              tiles={GAP_TILES}
              sketches={GAP_SKETCHES}
              shelves={GAP_SHELVES}
              emblem="flag"
              size="compact"
              measures={measures}
              wrap
              chosen={NO_PICKS}
              onPress={noop}
              onClear={noop}
            />
          </div>
        </div>
      </ResponderScope>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The mockup
// ---------------------------------------------------------------------------

function MockupCycleCompletion(): React.ReactElement {
  return (
    <div className="mk-content">
      <GapSection />
      <section className="mk-section">
        <h2 className="mk-section-title">A finished cycle stays put until it is moved</h2>
        <span className="mk-emblem-label">
          Today a cycle whose entries have all landed or been dropped is filed under Completed at once. Here it stays
          among the open cycles, says it is finished, and offers Move To Completed. Each option is live: move the
          cycle, then bring it back with Move Back in its row&rsquo;s ….
        </span>
        {PLACEMENTS.map((p) => (
          <CompletionCard key={p.key} placement={p} />
        ))}
      </section>
      <section className="mk-section">
        <h2 className="mk-section-title">Not offered while any work is open</h2>
        <span className="mk-emblem-label">
          Anything still to do keeps the button away: a stub, an arc running, or an entry ready or
          waiting.
        </span>
        <NotYet />
      </section>
    </div>
  );
}

export const mockup: MockupDef = {
  name: "cycle-completion",
  title: "Cycle Completion",
  blurb: "Should a finished cycle stay where it is until the user moves it to Completed?",
  icon: "FolderCheck",
  size: {
    min: { width: 420, height: 350 },
    preferred: { width: 520, height: 760 },
  },
  component: () => <MockupCycleCompletion />,
};
