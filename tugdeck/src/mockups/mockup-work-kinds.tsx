/**
 * mockup-work-kinds.tsx — how should a cycle hold spikes and checklists beside
 * its arcs, and where does each stand on the map?
 *
 * Today a cycle holds one kind of work: an arc, written up as a brief first.
 * Two kinds of work have no place on it. A **spike** is a test run to make a
 * decision, and the work behind the decision waits on it; today that wait is
 * a gate, free text on an entry that blocks nothing. A **checklist** is a set
 * of small things to do, in order or in any order, none of them worth a brief;
 * kept by the project instead of a cycle, the same list is a bug tracker.
 *
 * The mockup is a working model of one made-up cycle, and the parts are:
 *
 *   1. **The marks.** An arc keeps its disc. A spike is a diamond, the shape a
 *      decision has in a flowchart, and a checklist is a square that fills from
 *      the bottom as its items are settled. All three share one number
 *      sequence and the map's own badges.
 *   2. **The map**, with every kind on it, in three placements to choose
 *      between (`Placement` in the model). It is laid out and wired by the
 *      product's own `layoutCycleMap`, `cycleMapGeometry` and
 *      `drawCycleMapWires`; only the new marks' faces are drawn here.
 *   3. **What a mark opens to.** A spike says what was tried, a mockup or
 *      a code test, and whether it blocks work or informs it.
 *      Answering one frees what waits on it, and may suggest dropping an arc
 *      the answer makes pointless. Checking the last item of a
 *      list frees what waits on the list. An item too big for a list becomes a
 *      sketch, which is the way from a list into the chain.
 *   4. **The project** at the sidebar's width: the cycle's count, every open
 *      question, and every list, with the project's own bug list among them.
 *
 * It is not the real map: it does not fold, marks open under it rather than in
 * place, and nothing here is saved.
 */

import "./mockup.css";
import "./mockup-work-kinds.css";

import React, { useId, useMemo, useReducer, useState } from "react";
import { PenLine, RotateCcw, X } from "lucide-react";

import { CycleMapTileBadge, CycleMapTileFace } from "@/components/tugways/cycle-surface/cycle-map";
import {
  CYCLE_MAP_MEASURES,
  cycleMapGeometry,
  drawCycleMapWires,
  layoutCycleMap,
  sealCycleMap,
  type CycleMapMeasures,
} from "@/components/tugways/cycle-surface/cycle-map-layout";
import { TugCheckbox } from "@/components/tugways/tug-checkbox";
import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { TugInput } from "@/components/tugways/tug-input";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSeal } from "@/components/tugways/tug-seal";
import { TugSectionLabel } from "@/components/tugways/tug-section-label";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { getTuggraphicsSync, loadTuggraphics } from "@/lib/lazy/load-tuggraphics";

import type { MockupDef } from "./mockup-registry";
import {
  BUGS,
  CYCLE_NAME,
  ENTRIES,
  LOOSE_SPIKE,
  SKETCH_WANT,
  START,
  canCheck,
  cycleCounts,
  droppedBy,
  liveEntries,
  placeMap,
  settled,
  standings,
  work,
  type Placement,
  type Standing,
  type WorkAction,
  type WorkEntry,
  type WorkKind,
  type WorkState,
} from "./mockup-work-kinds-model";

type Send = (action: WorkAction) => void;

const BY_N = new Map(ENTRIES.map((e) => [e.n, e]));

const KIND_NAME: Record<WorkKind, string> = { arc: "Arc", spike: "Spike", list: "Checklist", stub: "Stub" };

/** How a kind says each standing: a spike is answered and a list is checked, where an arc lands. */
function standingWords(kind: WorkKind, standing: Standing): string {
  switch (standing) {
    case "joined":
      return kind === "spike" ? "Answered" : kind === "list" ? "All settled" : "Landed";
    case "ready":
      return kind === "spike" ? "Waiting for an answer" : kind === "list" ? "Open" : "Ready";
    case "running":
      return "Running";
    case "dropped":
      return "Dropped";
    case "waiting":
      return "Waiting";
    case "stub":
      return "No brief yet";
  }
}

// ---------------------------------------------------------------------------
// The marks
// ---------------------------------------------------------------------------

/** One entry's mark: the product's own disc for an arc or a stub, and the two proposed shapes. */
function KindFace({
  n,
  kind,
  standing,
  filled = 0,
  chosen = false,
}: {
  n: number;
  kind: WorkKind;
  standing: Standing;
  /** How much of a checklist is settled, from 0 to 1. */
  filled?: number;
  chosen?: boolean;
}): React.ReactElement {
  if (kind === "arc" || kind === "stub") {
    return (
      <CycleMapTileFace tile={{ n, waits: [], from: [], state: standing, label: "" }} hues={[]} size="full" chosen={chosen} />
    );
  }
  return (
    <span className="mk-wk-face" data-kind={kind} data-state={standing} data-chosen={chosen || undefined}>
      <span className="mk-wk-shape">
        {kind === "list" ? <span className="mk-wk-fill" style={{ blockSize: `${Math.round(filled * 100)}%` }} /> : null}
      </span>
      <span className="mk-wk-number">{n}</span>
      {standing === "joined" || standing === "ready" ? (
        <span className="mk-wk-badge">
          <CycleMapTileBadge state={standing} />
        </span>
      ) : null}
    </span>
  );
}

function filledOf(state: WorkState, e: WorkEntry): number {
  if (e.kind !== "list") return 0;
  const { items } = state.lists[String(e.n)]!;
  return items.filter(settled).length / items.length;
}

const KINDS: readonly { kind: WorkKind; n: number; standing: Standing; filled?: number; is: string; done: string }[] = [
  { kind: "arc", n: 1, standing: "ready", is: "Work with a brief, a worktree and an audit.", done: "It lands." },
  { kind: "spike", n: 2, standing: "ready", is: "A mockup or a code test, made to answer one question. It blocks work, or informs it.", done: "An answer is chosen." },
  { kind: "list", n: 3, standing: "ready", filled: 0.5, is: "Small things to do, in order or not, with no brief.", done: "Every item is done, dropped or made a sketch." },
];

function Kinds(): React.ReactElement {
  return (
    <div className="mk-wk-kinds">
      {KINDS.map((k) => (
        <div key={k.kind} className="mk-wk-kind">
          <KindFace n={k.n} kind={k.kind} standing={k.standing} filled={k.filled ?? 0} />
          <span className="mk-wk-words">
            <span className="mk-wk-title">{KIND_NAME[k.kind]}</span>
            <span className="mk-wk-note">{k.is}</span>
            <span className="mk-wk-note">Finished when: {k.done}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The map
// ---------------------------------------------------------------------------

type Tile = "titled" | "discs";

/** Tiles narrower than the card's, since this map does not fold. */
const TITLED: CycleMapMeasures = { ...CYCLE_MAP_MEASURES.titled, tileW: 148, seal: 148, colW: 148 + 34 };

/** The room under a row for the marks hung from it. */
const HUNG_ROOM = 22;

function measuresFor(tile: Tile, placement: Placement): CycleMapMeasures {
  const base = tile === "titled" ? TITLED : CYCLE_MAP_MEASURES.full;
  return placement === "attached" ? { ...base, rowH: base.rowH + HUNG_ROOM } : base;
}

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

/** A mark as the map and the shelf draw it: its face, and its title when titled. */
function Mark({
  e,
  state,
  standing,
  tile,
  chosen,
  onPress,
  style,
}: {
  e: WorkEntry;
  state: WorkState;
  standing: Standing;
  tile: Tile;
  chosen: boolean;
  onPress: (n: number) => void;
  style: React.CSSProperties;
}): React.ReactElement {
  return (
    <TugPressable
      className="mk-wk-mark"
      data-tile={tile}
      data-state={standing}
      data-chosen={chosen || undefined}
      aria-pressed={chosen}
      aria-label={`${e.n}, ${KIND_NAME[e.kind]}, ${e.title}, ${standingWords(e.kind, standing)}`}
      style={style}
      onClick={() => onPress(e.n)}
    >
      <KindFace n={e.n} kind={e.kind} standing={standing} filled={filledOf(state, e)} chosen={chosen} />
      {tile === "titled" ? <span className="mk-wk-mark-words">{e.title}</span> : null}
    </TugPressable>
  );
}

function KindMap({
  state,
  placement,
  tile,
  chosen,
  onPress,
}: {
  state: WorkState;
  placement: Placement;
  tile: Tile;
  chosen: number | null;
  onPress: (n: number) => void;
}): React.ReactElement {
  const stands = useMemo(() => standings(state), [state]);
  const placed = useMemo(() => placeMap(placement, state), [placement, state]);
  const measures = useMemo(() => measuresFor(tile, placement), [tile, placement]);
  const geometry = useMemo(
    () => cycleMapGeometry(layoutCycleMap(sealCycleMap(placed.graph, ["A"]).entries, { size: measures }), measures),
    [placed, measures],
  );
  const engine = useSyncExternalStore(subscribeEngine, getTuggraphicsSync);
  const drawn = useMemo(
    () => (engine === null ? null : drawCycleMapWires((source) => engine.map_wires(source), geometry.strokes, measures)),
    [engine, geometry, measures],
  );
  const stubs = ENTRIES.filter((e) => e.kind === "stub");
  const shelves = [
    ...(placed.shelf.length > 0
      ? [{ key: "beside", heading: `${placed.shelf.length} beside the work · nothing waits on ${placed.shelf.length === 1 ? "it" : "them"}`, members: placed.shelf }]
      : []),
    { key: "stubs", heading: `${stubs.length} stub`, members: stubs },
  ];
  const markOf = (e: WorkEntry, style: React.CSSProperties): React.ReactElement => (
    <Mark
      key={e.n}
      e={e}
      state={state}
      standing={stands.get(e.n)!}
      tile={tile}
      chosen={chosen === e.n}
      onPress={onPress}
      style={style}
    />
  );

  return (
    <div className="mk-wk-map">
      <div className="cycle-map" data-size="full">
        <div className="cycle-map-plane" style={{ width: geometry.width, height: geometry.height + (placement === "attached" ? HUNG_ROOM : 0) }}>
          <svg className="cycle-map-wires" width={geometry.width} height={geometry.height} aria-hidden>
            {geometry.strokes.map((s, i) => {
              const wire = drawn?.[i];
              if (wire === undefined || wire === null) return null;
              const met = s.fromAll.every((n) => stands.get(n) === "joined" || stands.get(n) === "dropped");
              return (
                <g
                  key={`${s.from}-${s.to}`}
                  className="cycle-map-wire"
                  data-sketch={s.from < 0 || undefined}
                  data-hue={s.from < 0 ? 1 : undefined}
                  data-met={met || undefined}
                  data-hot={(chosen !== null && s.toAll.includes(chosen)) || undefined}
                >
                  <circle className="cycle-map-wire-origin" cx={wire.origin[0]} cy={wire.origin[1]} r={wire.origin[2]} />
                  <path className="cycle-map-wire-line" d={wire.line} strokeWidth={wire.width} />
                  <path className="cycle-map-wire-head" d={wire.head} />
                </g>
              );
            })}
          </svg>
          {geometry.boxes.map((box) => {
            const place = { left: box.left, top: box.top, width: box.width, height: box.height };
            if (box.seal) {
              return (
                <span key={box.n} className="mk-wk-mark" data-tile={tile} style={place}>
                  <span className="mk-wk-seal">
                    <TugSeal variant="tile" hue={1}>
                      A
                    </TugSeal>
                  </span>
                  {tile === "titled" ? <span className="mk-wk-mark-words">{SKETCH_WANT}</span> : null}
                </span>
              );
            }
            const hung = placed.hung.get(box.n) ?? [];
            return (
              <React.Fragment key={box.n}>
                {markOf(BY_N.get(box.n)!, place)}
                {hung.length > 0 ? (
                  <span className="mk-wk-hung" style={{ left: box.left, top: box.top + box.height + 4 }}>
                    {hung.map((e) => (
                      <TugPressable
                        key={e.n}
                        className="mk-wk-chip"
                        data-state={stands.get(e.n)}
                        data-chosen={chosen === e.n || undefined}
                        aria-pressed={chosen === e.n}
                        aria-label={`${e.n}, ${KIND_NAME[e.kind]}, ${e.title}, ${standingWords(e.kind, stands.get(e.n)!)}`}
                        onClick={() => onPress(e.n)}
                      >
                        <span className="mk-wk-chip-shape" data-kind={e.kind} aria-hidden="true" />
                        {e.n}
                      </TugPressable>
                    ))}
                  </span>
                ) : null}
              </React.Fragment>
            );
          })}
        </div>
      </div>
      {shelves.map((shelf) => (
        <div key={shelf.key} className="mk-wk-shelf">
          <span className="mk-wk-note">{shelf.heading}</span>
          <span className="mk-wk-shelf-frame">
            {shelf.members.map((e) => markOf(e, { position: "relative", width: measures.tileW, height: measures.tileH }))}
          </span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// What a mark opens to
// ---------------------------------------------------------------------------

/** A spike opened: its question, what was found for each answer, and the choice. */
function SpikeBody({ id, state, send }: { id: string; state: WorkState; send: Send }): React.ReactElement {
  const spike = state.spikes[id]!;
  const effectSender = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [effectSender]: (v) => send({ type: "blocks", spike: id, blocks: v === "blocks" }) },
  });
  const after = ENTRIES.filter((e) => e.waits.includes(Number(id)));
  const chosen = spike.options.find((o) => o.id === spike.answer);
  const stands = standings(state);
  const suggested = (chosen?.drops ?? []).filter((n) => stands.get(n) !== "joined");
  return (
    <ResponderScope>
    <div className="mk-wk-body" ref={responderRef as (el: HTMLDivElement | null) => void}>
      <span className="mk-wk-question">{spike.question}</span>
      <span className="mk-wk-note">
        {spike.tried.by === "card" ? "Mockup" : "Code test"} · {spike.tried.name}
      </span>
      {spike.options.map((o) => {
        const isAnswer = spike.answer === o.id;
        return (
          <div key={o.id} className="mk-wk-option" data-answer={isAnswer || undefined} data-passed={(spike.answer !== null && !isAnswer) || undefined}>
            <span className="mk-wk-words">
              <span className="mk-wk-title">{o.label}</span>
              <span className="mk-wk-note">{o.found}</span>
              {o.drops !== undefined ? (
                <span className="mk-wk-note">
                  Suggests dropping {o.drops.map((n) => `${n} · ${BY_N.get(n)!.title}`).join(", ")}
                </span>
              ) : null}
            </span>
            {spike.answer === null ? (
              <TugPushButton size="2xs" subtype="text" emphasis="outlined" onClick={() => send({ type: "answer", spike: id, option: o.id })}>
                Choose
              </TugPushButton>
            ) : isAnswer ? (
              <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => send({ type: "answer", spike: id, option: null })}>
                Ask Again
              </TugPushButton>
            ) : null}
          </div>
        );
      })}
      {suggested.map((n) => (
        <div key={n} className="mk-wk-suggestion">
          <span className="mk-wk-item-text">
            {state.verdicts[n] === "drop" ? "Dropped" : state.verdicts[n] === "keep" ? "Kept" : "Drop"} {n} · {BY_N.get(n)!.title}
            {state.verdicts[n] === undefined ? "?" : ""}
          </span>
          {state.verdicts[n] !== "keep" ? (
            <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => send({ type: "verdict", n, to: "keep" })}>
              Keep
            </TugPushButton>
          ) : null}
          {state.verdicts[n] !== "drop" ? (
            <TugPushButton size="2xs" subtype="text" emphasis="outlined" onClick={() => send({ type: "verdict", n, to: "drop" })}>
              Drop
            </TugPushButton>
          ) : null}
        </div>
      ))}
      {after.length > 0 ? (
        <TugSegmentedControl size="2xs" items={EFFECTS} value={spike.blocks ? "blocks" : "informs"} senderId={effectSender} />
      ) : null}
    </div>
    </ResponderScope>
  );
}

const EFFECTS = [
  { value: "blocks", label: "Blocks" },
  { value: "informs", label: "Informs" },
];

const ORDERS = [
  { value: "any", label: "Any order" },
  { value: "ordered", label: "In order" },
];

/** A checklist opened. The project's bug list is this same component. */
function ListBody({ id, state, send }: { id: string; state: WorkState; send: Send }): React.ReactElement {
  const list = state.lists[id]!;
  const [draft, setDraft] = useState("");
  const uid = useId();
  const orderSender = `${uid}:order`;
  const senderOf = (item: string): string => `${uid}:${item}`;
  const { ResponderScope, responderRef } = useResponderForm({
    toggle: Object.fromEntries(
      list.items.map((i) => [
        senderOf(i.id),
        (on: boolean) => send({ type: "item", list: id, item: i.id, to: on ? "done" : "open" }),
      ]),
    ),
    selectValue: { [orderSender]: (v) => send({ type: "order", list: id, ordered: v === "ordered" }) },
  });
  const add = (): void => {
    const text = draft.trim();
    if (text === "") return;
    send({ type: "add", list: id, text });
    setDraft("");
  };
  return (
    <ResponderScope>
      <div className="mk-wk-body" ref={responderRef as (el: HTMLDivElement | null) => void}>
        {list.items.map((i) => (
          <div key={i.id} className="mk-wk-item" data-state={i.state}>
            <TugCheckbox
              size="sm"
              checked={i.state === "done"}
              disabled={!canCheck(list, i)}
              senderId={senderOf(i.id)}
              aria-label={i.text}
            />
            <span className="mk-wk-item-text">{i.text}</span>
            {i.state === "sketched" ? <span className="mk-wk-note">Now a sketch</span> : null}
            {i.state === "dropped" ? <span className="mk-wk-note">Dropped</span> : null}
            {i.state === "open" ? (
              <>
                <TugIconButton
                  size="2xs"
                  icon={<PenLine />}
                  aria-label={`Make a sketch of ${i.text}`}
                  tooltip="Too big for a list: make it a sketch"
                  onClick={() => send({ type: "item", list: id, item: i.id, to: "sketched" })}
                />
                <TugIconButton
                  size="2xs"
                  icon={<X />}
                  aria-label={`Drop ${i.text}`}
                  tooltip="Drop"
                  onClick={() => send({ type: "item", list: id, item: i.id, to: "dropped" })}
                />
              </>
            ) : i.state !== "done" ? (
              <TugIconButton
                size="2xs"
                icon={<RotateCcw />}
                aria-label={`Put back ${i.text}`}
                tooltip="Put back"
                onClick={() => send({ type: "item", list: id, item: i.id, to: "open" })}
              />
            ) : null}
          </div>
        ))}
        <div className="mk-wk-add">
          <TugInput
            size="sm"
            value={draft}
            placeholder="Add an item"
            aria-label="Add an item"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) add();
            }}
          />
          <TugPushButton size="sm" subtype="text" emphasis="outlined" disabled={draft.trim() === ""} onClick={add}>
            Add
          </TugPushButton>
        </div>
        {list.standing ? null : (
          <TugSegmentedControl size="2xs" items={ORDERS} value={list.ordered ? "ordered" : "any"} senderId={orderSender} />
        )}
      </div>
    </ResponderScope>
  );
}

function ArcBody({ e, standing, send }: { e: WorkEntry; standing: Standing; send: Send }): React.ReactElement {
  return (
    <div className="mk-wk-body">
      <span className="mk-wk-note">{e.about}</span>
      {standing === "ready" || standing === "running" ? (
        <span className="mk-wk-verbs">
          <TugPushButton
            size="2xs"
            subtype="text"
            emphasis="outlined"
            onClick={() => send({ type: "arc", n: e.n, to: standing === "ready" ? "running" : "joined" })}
          >
            {standing === "ready" ? "Start" : "Land"}
          </TugPushButton>
        </span>
      ) : null}
    </div>
  );
}

function Opened({ n, state, send }: { n: number; state: WorkState; send: Send }): React.ReactElement {
  const e = BY_N.get(n)!;
  const stands = standings(state);
  const standing = stands.get(n)!;
  const dropper = droppedBy(state).get(n);
  const names = (ns: readonly number[]): string => ns.map((w) => `${w} · ${BY_N.get(w)!.title}`).join(", ");
  const live = liveEntries(state);
  const unmet = live
    .find((o) => o.n === n)!
    .waits.filter((w) => stands.get(w) !== "joined" && stands.get(w) !== "dropped");
  const blocks = live.filter((o) => o.waits.includes(n) && stands.get(o.n) === "waiting").map((o) => o.n);
  const informs =
    state.spikes[String(n)]?.blocks === false ? ENTRIES.filter((o) => o.waits.includes(n)).map((o) => o.n) : [];
  return (
    <div className="mk-wk-opened">
      <div className="mk-wk-opened-head">
        <KindFace n={n} kind={e.kind} standing={standing} filled={filledOf(state, e)} />
        <span className="mk-wk-words">
          <span className="mk-wk-title">{e.title}</span>
          <span className="mk-wk-note">
            {KIND_NAME[e.kind]} · {standingWords(e.kind, standing)}
            {standing === "dropped" && dropper !== undefined ? ` on the answer to ${names([dropper])}` : ""}
          </span>
          {unmet.length > 0 ? <span className="mk-wk-note">Waits on {names(unmet)}</span> : null}
          {blocks.length > 0 ? <span className="mk-wk-note">Blocks {names(blocks)}</span> : null}
          {informs.length > 0 ? <span className="mk-wk-note">Informs {names(informs)}</span> : null}
        </span>
      </div>
      {e.kind === "spike" ? (
        <SpikeBody id={String(n)} state={state} send={send} />
      ) : e.kind === "list" ? (
        <ListBody key={n} id={String(n)} state={state} send={send} />
      ) : (
        <ArcBody e={e} standing={standing} send={send} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The project
// ---------------------------------------------------------------------------

interface ProjectRow {
  key: string;
  title: string;
  note: string;
  body: React.ReactElement;
}

/** The project at the sidebar's width: what each cycle says, then questions, then lists. */
function Project({ state, send }: { state: WorkState; send: Send }): React.ReactElement {
  const [open, setOpen] = useState<string | null>(`list:${BUGS}`);
  const cycleQuestions = ENTRIES.filter((e) => e.kind === "spike");
  const questions: ProjectRow[] = [
    ...cycleQuestions.map((e) => ({ id: String(e.n), title: state.spikes[String(e.n)]!.question, where: `${CYCLE_NAME} ${e.n}` })),
    { id: LOOSE_SPIKE, title: state.spikes[LOOSE_SPIKE]!.question, where: "On no cycle" },
  ]
    .filter((q) => state.spikes[q.id]!.answer === null)
    .map((q) => ({ key: `spike:${q.id}`, title: q.title, note: q.where, body: <SpikeBody id={q.id} state={state} send={send} /> }));
  const lists: ProjectRow[] = [
    { id: BUGS, title: "Bugs", where: "The project's own" },
    ...ENTRIES.filter((e) => e.kind === "list").map((e) => ({ id: String(e.n), title: e.title, where: `${CYCLE_NAME} ${e.n}` })),
  ].map((l) => {
    const { items } = state.lists[l.id]!;
    const left = items.filter((i) => !settled(i)).length;
    return {
      key: `list:${l.id}`,
      title: l.title,
      note: `${l.where} · ${left === 0 ? "nothing open" : `${left} open`}`,
      body: <ListBody id={l.id} state={state} send={send} />,
    };
  });
  const section = (name: string, rows: readonly ProjectRow[], none: string): React.ReactElement => (
    <div className="mk-wk-project-section">
      <TugSectionLabel className="mk-wk-project-label" label={{ name }} count={rows.length} />
      {rows.length === 0 ? <span className="mk-wk-note">{none}</span> : null}
      {rows.map((row) => (
        <div key={row.key} className="mk-wk-project-row">
          <TugPressable
            className="mk-wk-project-press"
            aria-expanded={open === row.key}
            onClick={() => setOpen((was) => (was === row.key ? null : row.key))}
          >
            <span className="mk-wk-title">{row.title}</span>
            <span className="mk-wk-note">{row.note}</span>
          </TugPressable>
          {open === row.key ? row.body : null}
        </div>
      ))}
    </div>
  );
  return (
    <div className="mk-wk-project">
      <div className="mk-wk-project-section">
        <TugSectionLabel className="mk-wk-project-label" label={{ name: "Cycles" }} count={1} />
        <span className="mk-wk-words">
          <span className="mk-wk-title">{CYCLE_NAME}</span>
          <span className="mk-wk-note">{cycleCounts(state).join(" · ")}</span>
        </span>
      </div>
      {section("Open questions", questions, "Every question has an answer.")}
      {section("Checklists", lists, "No checklists.")}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The mockup
// ---------------------------------------------------------------------------

const PLACEMENTS: readonly { value: Placement; label: string; note: string }[] = [
  {
    value: "gates",
    label: "Gates in the graph",
    note: "A spike or a checklist is in the graph while something waits on it. One that nothing waits on stands on a shelf, as stubs do.",
  },
  {
    value: "graph",
    label: "All in the graph",
    note: "Every spike and checklist is a mark in the graph, wired to what it came out of, whether or not anything waits on it.",
  },
  {
    value: "attached",
    label: "Hung from arcs",
    note: "The graph is arcs alone. A spike or a checklist hangs under the arc it blocks or informs, or the arc it came out of.",
  },
];

const TILES = [
  { value: "titled", label: "Titled" },
  { value: "discs", label: "Discs" },
];

function MockupWorkKinds(): React.ReactElement {
  const [state, send] = useReducer(work, START);
  const [placement, setPlacement] = useState<Placement>("gates");
  const [tile, setTile] = useState<Tile>("titled");
  const [chosen, setChosen] = useState<number | null>(2);
  const placementSender = useId();
  const tileSender = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [placementSender]: (v) => setPlacement(v as Placement),
      [tileSender]: (v) => setTile(v as Tile),
    },
  });
  return (
    <ResponderScope>
      <div className="mk-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="mk-section">
          <h2 className="mk-section-title">Three kinds of work, one number sequence</h2>
          <Kinds />
        </section>
        <section className="mk-section">
          <h2 className="mk-section-title">The map: where should spikes and checklists stand?</h2>
          <div className="mk-wk-controls">
            <TugSegmentedControl
              size="sm"
              items={PLACEMENTS.map(({ value, label }) => ({ value, label }))}
              value={placement}
              senderId={placementSender}
            />
            <TugSegmentedControl size="sm" items={TILES} value={tile} senderId={tileSender} />
            <TugPushButton size="sm" subtype="text" emphasis="ghost" onClick={() => send({ type: "reset" })}>
              Reset
            </TugPushButton>
          </div>
          <TugLabel size="xs" volume="calm">
            {PLACEMENTS.find((p) => p.value === placement)!.note}
          </TugLabel>
          <div className="mk-wk-host">
            <span className="mk-wk-words">
              <span className="mk-wk-title">{CYCLE_NAME}</span>
              <span className="mk-wk-note">{cycleCounts(state).join(" · ")}</span>
            </span>
            <KindMap
              state={state}
              placement={placement}
              tile={tile}
              chosen={chosen}
              onPress={(n) => setChosen((was) => (was === n ? null : n))}
            />
            {chosen !== null ? <Opened n={chosen} state={state} send={send} /> : null}
          </div>
          <TugLabel size="xs" volume="calm">
            Press a mark to open it. Answer 2 to free 3, or set it to Informs and 3 is free at once. Choosing files suggests dropping 4.
          </TugLabel>
        </section>
        <section className="mk-section">
          <h2 className="mk-section-title">The project, at the sidebar&rsquo;s width</h2>
          <Project state={state} send={send} />
        </section>
      </div>
    </ResponderScope>
  );
}

export const mockup: MockupDef = {
  name: "work-kinds",
  title: "Work Kinds",
  blurb: "How should a cycle hold spikes and checklists beside its arcs, and where does each stand on the map?",
  icon: "ListChecks",
  size: { min: { width: 440, height: 400 }, preferred: { width: 1200, height: 960 } },
  component: () => <MockupWorkKinds />,
};
