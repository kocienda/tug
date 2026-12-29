/**
 * cycles-card.tsx — the full-size **Cycles & Arcs** card: chosen cycles, each
 * drawn as its map at full size.
 *
 * It stands on the deck beside the sidebar card of the same title, which
 * lists every cycle and every arc. This card is for looking closely at the
 * cycles the user chose: one, several, or all open. The choice is the card's
 * own, saved with it, so two cards can hold different cycles
 * (`cycles-card-scope`). So is its tile: every mark a card saying its words,
 * or its disc alone. The row at the top holds both and is always in view.
 *
 * The card's title bar is three lines: which cycle, what it is for and how it
 * stands, whichever tile the map draws (`cycles-card-header`). With one cycle
 * the card is that cycle; with more the header is the card's choice, and each
 * stands under a head naming it. A cycle that finishes or closes stays where
 * it is until the user takes it out, and a closed one is a record: it is given
 * no verb and no act.
 *
 * A press on a mark opens it across the card, under the mark's row, and shuts
 * any other; a Shift-press leaves the others open (`cycles-card-opened`).
 * The card scrolls to show the whole of it. A press on an open mark closes it,
 * and Escape closes them all. Which marks are open is this card's
 * alone, saved with it: no press here moves another surface, nor one there
 * this one. The one crossing is Show in Card, on what is opened in the
 * sidebar: the card takes the cycle in if it lacks it, opens the mark and
 * scrolls to it (`open-cycles-in-card`).
 *
 * Folded, the card is a line of discs for each cycle, and neither choice
 * (`cycles-card-folded`).
 *
 * Each cycle is the one reading every surface draws (`readCycle`), and what a
 * press on it may do comes from the one set of host parts (`cycle-hosting`).
 *
 * Laws: [L02] the aggregate, the closed pages and the session lines enter
 *       through `useSyncExternalStore`; [L03] the card is registered for Show
 *       in Card in a layout effect; [L11] the choice dispatches a value
 *       and the card's responder holds it; [L19] component authoring guide;
 *       [L23] the choice is saved in the card's bag and read back at restore.
 *
 * @module components/arcs/cycles-card
 */

import "./cycles-card.css";

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

import { ArcVerbsHost, useFollowedSessionId } from "@/components/arcs/arc-row-verbs";
import {
  hasMark,
  markClosing,
  markShut,
  NOTHING_OPENED,
  parseOpenedMarks,
  pressMark,
  sameMark,
  settleOpened,
  wantMarks,
  type CyclesCardMark,
  type CyclesCardMarkStanding,
  type CyclesCardOpened,
} from "@/components/arcs/cycles-card-opened";
import { projectArcsCard, type ClosedCycle } from "@/components/arcs/arcs-projection";
import { CycleOpenedMark } from "@/components/arcs/cycles-card-detail";
import { cycleAbsentWords, cyclesEmptyWords, foldedCycles, foldedDiscSlots } from "@/components/arcs/cycles-card-folded";
import { CyclesCardFoldedFace } from "@/components/arcs/cycles-card-folded-face";
import { cyclesCardHeader, CYCLES_CARD_TITLE } from "@/components/arcs/cycles-card-header";
import { useCycleHosting } from "@/components/arcs/cycle-hosting";
import {
  chooseCycles,
  cyclesCardAsks,
  cyclesCardItems,
  cyclesCardTitle,
  cyclesChoiceLabel,
  CYCLES_CARD_TILES,
  cyclesChoiceRows,
  CYCLES_SCOPE_ALL,
  holdCycle,
  parseCyclesScope,
  parseCyclesTile,
  settleCyclesScope,
  withoutClosedCycles,
  type CyclesCardItem,
  type CyclesCardScope,
  type CyclesCardTile,
} from "@/components/arcs/cycles-card-scope";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { CycleHostPartsContext, type CycleHostParts } from "@/components/tugways/cycle-surface/cycle-parts";
import { CYCLE_MAP_ORDER_ROOM } from "@/components/tugways/cycle-surface/cycle-map";
import { entryKey, NO_PICKS } from "@/components/tugways/cycle-surface/cycle-map-layout";
import type { CycleMapOpen } from "@/components/tugways/cycle-surface/cycle-map-opening";
import { revealWhole } from "@/components/tugways/cycle-surface/cycle-map-reveal";
import { CycleMapWell } from "@/components/tugways/cycle-surface/cycle-map-well";
import { CycleRailHeading } from "@/components/tugways/cycle-surface/cycle-rail";
import { CycleRailEmblem } from "@/components/tugways/cycle-surface/cycle-rail-emblem";
import { cycleArcLookup, cycleProjectName, cycleWhenText, readCycle, type CycleRead } from "@/components/tugways/cycle-surface/cycle-read";
import { FollowedCardContext, useTrackFollowedCard } from "@/components/tugways/followed-card";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugPopupButton } from "@/components/tugways/tug-popup-button";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import { useCardChromeTeardown } from "@/components/tugways/use-card-chrome-teardown";
import { useCardStatePreservation } from "@/components/tugways/use-card-state-preservation";
import { useMeasure } from "@/components/tugways/use-measure";
import { useOptionalResponder } from "@/components/tugways/use-responder";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { cardTitleStore } from "@/lib/card-title-store";
import { useChangesetAll } from "@/lib/changeset-all-store";
import { closedCyclePagesStore, useClosedCyclePages } from "@/lib/closed-cycle-pages-store";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { notifyOpenCardsChanged, registerOpenCard, unregisterOpenCard } from "@/lib/open-card-registry";
import { openCitedSession } from "@/lib/session-open";
import { sessionLineStore } from "@/lib/session-line-store";

/** What the card saves in its bag. */
interface CyclesCardBag {
  scope: CyclesCardScope;
  tile: CyclesCardTile;
  /** The marks that are open, in the order they were opened. */
  open: readonly CyclesCardMark[];
  /** In the bag Show in Card makes a card with, never saved: scroll to the open mark. */
  show?: true;
}

const noPress = (): void => {};
const TILE_ITEMS = CYCLES_CARD_TILES.map((one) => ({ ...one }));
/** The card's one Tab walk: the row's controls, then each map's marks. */
const CARD_FOCUS_GROUP = "cycles-card";
/** The first map's first mark, past every control of the row. */
const MAPS_ORDER = 10;

/** What a cycle's map is given to open its marks with. */
interface CycleOpening {
  /** The marks of this cycle that are wanted. */
  wanted: readonly string[];
  /** The marks of this cycle that are drawn open. */
  drawn: readonly {
    key: string;
    closing: boolean;
    /** It was asked for from the sidebar, and has not been shown yet. */
    announced: boolean;
  }[];
  press: (key: string, beside: boolean) => void;
  goTo: (key: string, beside: boolean) => void;
  /** A mark has opened, and the card has scrolled to it. */
  shown: () => void;
  shut: (key: string) => void;
  /** Where the map's marks start in the card's Tab walk. */
  order: number;
}

/** Whether a cycle the card holds has a mark with this key. */
function drawsMark(read: Pick<CycleRead, "tiles" | "sketches">, key: string): boolean {
  return read.tiles.some((t) => entryKey(t.n) === key) || read.sketches.some((s) => s.key === key);
}

/** What a mark the card has open opened, or null while it is shut. */
function openedFrame(card: HTMLElement | null, { cycle, key }: CyclesCardMark): HTMLElement | null {
  return (
    card?.querySelector<HTMLElement>(
      `[data-slot="cycles-card-cycle"][data-cycle="${CSS.escape(cycle)}"] [data-slot="cycle-map-under"][data-key="${CSS.escape(key)}"]`,
    ) ?? null
  );
}

export interface CyclesCardContentProps {
  cardId: string;
}

export function CyclesCardContent({ cardId }: CyclesCardContentProps): React.ReactElement {
  const followedCardId = useTrackFollowedCard(cardId);
  return (
    <FollowedCardContext value={followedCardId}>
      <ArcVerbsHost verbKey={`cycles-card:${cardId}`}>
        <CyclesCardBody cardId={cardId} />
      </ArcVerbsHost>
    </FollowedCardContext>
  );
}

function CyclesCardBody({ cardId }: CyclesCardContentProps): React.ReactElement {
  const snapshot = useChangesetAll();
  const followedSession = useFollowedSessionId();
  const lines = useSyncExternalStore(sessionLineStore.subscribe, sessionLineStore.getVersion);
  const pages = useClosedCyclePages();
  const source = useMemo(
    () => projectArcsCard(snapshot, { session: followedSession }, pages),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `lines` is the invalidation key: here and elsewhere are read from the line store
    [snapshot, followedSession, lines, pages],
  );

  const [saved, setScope] = useState<CyclesCardScope>(CYCLES_SCOPE_ALL);
  // What is drawn and saved is always the scope as the latest frame settles
  // it; the state follows, so a cycle met once is held from then on.
  const scope = useMemo(() => settleCyclesScope(saved, source), [saved, source]);
  useEffect(() => {
    if (scope !== saved) setScope(scope);
  }, [scope, saved]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [tile, setTile] = useState<CyclesCardTile>(() => parseCyclesTile(undefined));
  const tileRef = useRef(tile);
  tileRef.current = tile;
  const items = useMemo(() => cyclesCardItems(scope, source), [scope, source]);
  // The open marks are settled as the scope is: what is drawn and saved is read
  // against the latest frame, and the state follows.
  const [savedOpened, setOpened] = useState<CyclesCardOpened>(NOTHING_OPENED);
  const opened = useMemo(
    () =>
      settleOpened(savedOpened, ({ cycle, key }): CyclesCardMarkStanding => {
        if (!scope.held.some((one) => one.id === cycle)) return "gone";
        const item = items.find((one) => one.id === cycle);
        if (item?.kind === "open") return drawsMark(item.read, key) ? "here" : "gone";
        return item?.kind === "closed" ? "here" : "unread";
      }),
    [savedOpened, scope, items],
  );
  useEffect(() => {
    if (opened !== savedOpened) setOpened(opened);
  }, [opened, savedOpened]);
  const openedRef = useRef(opened);
  openedRef.current = opened;
  // The mark the sidebar asked for, until it has been scrolled to: its cycle
  // may be new to the card, or not read yet, and then its map mounts with the
  // mark already open.
  const [asked, setAsked] = useState<CyclesCardMark | null>(null);
  useCardStatePreservation<CyclesCardBag>({
    onSave: () => ({ scope: scopeRef.current, tile: tileRef.current, open: openedRef.current.wanted }),
    onRestore: (state) => {
      const bag = state as Partial<CyclesCardBag> | null;
      const restored = parseCyclesScope(bag?.scope);
      if (restored !== null) setScope(restored);
      setTile(parseCyclesTile(bag?.tile));
      const marks = parseOpenedMarks(bag?.open);
      setOpened({ wanted: marks, drawn: marks });
      if (bag?.show === true) setAsked(marks[0] ?? null);
    },
  });

  // Show in Card, from the sidebar.
  useLayoutEffect(() => {
    registerOpenCard("cycles", cardId, {
      getScope: () => scopeRef.current,
      show: (cycle, key) => {
        const mark = { cycle: cycle.id, key };
        setScope((was) => holdCycle(was, cycle));
        const frame = openedFrame(cardRef.current, mark);
        if (frame !== null && hasMark(openedRef.current.wanted, mark)) {
          revealWhole(frame);
          return;
        }
        setAsked(mark);
        setOpened((was) => wantMarks(was, [mark]));
      },
    });
    return () => unregisterOpenCard("cycles", cardId);
  }, [cardId]);

  // The page publishes the cycles the card is on, for Open in Card to match.
  useLayoutEffect(() => notifyOpenCardsChanged("cycles"), [scope]);

  const title = cyclesCardTitle(scope);
  const header = useMemo(() => cyclesCardHeader(scope, items), [scope, items]);
  useLayoutEffect(() => {
    cardTitleStore.set(cardId, title ?? CYCLES_CARD_TITLE, header);
  }, [cardId, title, header]);
  useCardChromeTeardown(cardId, "title");

  // A held cycle that closed long ago may be past what the frame sends, so
  // its project's closed cycles are read on, a page at a time, until it is
  // met or there are no more.
  useEffect(() => {
    for (const ask of cyclesCardAsks(scope, source)) closedCyclePagesStore.request(ask.dir, ask.read);
  }, [scope, source]);

  const rows = useMemo(
    () => cyclesChoiceRows(scope, source).map((row) => ({ ...row, action: TUG_ACTIONS.SET_VALUE })),
    [scope, source],
  );
  const cleared = withoutClosedCycles(scope, source);

  const choiceSender = useId();
  const tileSender = useId();
  const tileCaption = useId();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const cardResponder = useId();
  // Escape closes every open mark. With none open the card has no answer to
  // it, so it goes on to whatever else would take it.
  const { ResponderScope, responderRef } = useOptionalResponder({
    id: cardResponder,
    actions:
      opened.wanted.length === 0 ? {} : { [TUG_ACTIONS.CANCEL_DIALOG]: () => setOpened((was) => wantMarks(was, [])) },
  });
  const { ResponderScope: BarScope, responderRef: barRef } = useResponderForm({
    parentId: cardResponder,
    setValueString: {
      [choiceSender]: (value) => setScope(chooseCycles(scopeRef.current, value, source)),
    },
    selectValue: {
      [tileSender]: (value) => setTile(parseCyclesTile(value)),
    },
  });

  const openingOf = (cycle: string, i: number): CycleOpening => ({
    wanted: opened.wanted.filter((mark) => mark.cycle === cycle).map((mark) => mark.key),
    drawn: opened.drawn
      .filter((mark) => mark.cycle === cycle)
      .map((mark) => ({ key: mark.key, closing: markClosing(opened, mark), announced: sameMark(asked, mark) })),
    press: (key, beside) => setOpened((was) => pressMark(was, { cycle, key }, beside)),
    goTo: (key, beside) => {
      const mark = { cycle, key };
      if (!hasMark(openedRef.current.wanted, mark)) {
        setOpened((was) => pressMark(was, mark, beside));
        return;
      }
      const frame = openedFrame(cardRef.current, mark);
      if (frame !== null) revealWhole(frame);
    },
    shown: () => setAsked(null),
    shut: (key) => setOpened((was) => markShut(was, { cycle, key })),
    order: MAPS_ORDER + i * CYCLE_MAP_ORDER_ROOM,
  });

  // The folded face. The card's own box is measured, which the fold leaves in
  // layout, so the face is right before it is ever shown.
  const folded = useMemo(() => foldedCycles(items), [items]);
  const [slots, setSlots] = useState(0);
  const named = folded.lines.some((line) => line.kind === "discs" && line.name !== null);
  const more = folded.more > 0;
  useMeasure(cardRef, (el) => setSlots(foldedDiscSlots(el.clientWidth, { named, more })), [named, more]);

  const hosting = useCycleHosting(source.rows);
  return (
    <ResponderScope>
      <div
        className="cycles-card"
        data-slot="cycles-card"
        ref={(el) => {
          cardRef.current = el;
          (responderRef as (node: HTMLDivElement | null) => void)(el);
        }}
      >
        <CyclesCardFoldedFace folded={folded} slots={slots} all={scope.all} />
        <BarScope>
          <div className="cycles-card-bar" data-slot="cycles-card-bar" ref={barRef as (el: HTMLDivElement | null) => void}>
            <div className="cycles-card-bar-choice">
              <TugLabel id={tileCaption} size="sm" volume="calm">
                Tile
              </TugLabel>
              <TugSegmentedControl
                size="sm"
                items={TILE_ITEMS}
                value={tile}
                senderId={tileSender}
                focusGroup={CARD_FOCUS_GROUP}
                focusOrder={0}
                aria-labelledby={tileCaption}
                data-testid="cycles-card-tile"
              />
            </div>
            <div className="cycles-card-bar-choice">
              <TugLabel size="sm" volume="calm">
                Cycles
              </TugLabel>
              <TugPopupButton
                size="sm"
                label={cyclesChoiceLabel(scope)}
                items={rows}
                senderId={choiceSender}
                focusGroup={CARD_FOCUS_GROUP}
                focusOrder={1}
                menuTestId="cycles-card-choice-menu"
                data-testid="cycles-card-choice"
              />
            </div>
            {cleared !== scope ? (
              <TugPushButton size="sm" emphasis="ghost" focusGroup={CARD_FOCUS_GROUP} focusOrder={2} onClick={() => setScope(cleared)}>
                Remove Closed
              </TugPushButton>
            ) : null}
          </div>
        </BarScope>
        <div className="cycles-card-scroll" data-slot="cycles-card-scroll" data-tug-scroll-key="cycles-card">
          {items.length === 0 ? (
            <TugStateLine layout="fill" data-slot="cycles-card-empty">
              {cyclesEmptyWords(scope.all)}
            </TugStateLine>
          ) : (
            items.map((item, i) => (
              <CyclesCardCycle
                key={item.id}
                item={item}
                tile={tile}
                headed={items.length > 1}
                hosting={hosting}
                opening={openingOf(item.id, i)}
              />
            ))
          )}
        </div>
      </div>
    </ResponderScope>
  );
}

/** One cycle the card holds, in whichever state the frame has it. */
function CyclesCardCycle({
  item,
  tile,
  headed,
  hosting,
  opening,
}: {
  item: CyclesCardItem;
  tile: CyclesCardTile;
  headed: boolean;
  hosting: ReturnType<typeof useCycleHosting>;
  opening: CycleOpening;
}): React.ReactElement {
  if (item.kind === "open") {
    return <OpenCycle read={item.read} tile={tile} headed={headed} hosting={hosting} opening={opening} />;
  }
  if (item.kind === "closed") return <ClosedCycleRecord cycle={item.cycle} tile={tile} headed={headed} opening={opening} />;
  return (
    <section className="cycles-card-cycle" data-slot="cycles-card-cycle" data-cycle={item.id} data-standing={item.kind}>
      <TugStateLine align="start">{cycleAbsentWords(item)}</TugStateLine>
    </section>
  );
}

function OpenCycle({
  read,
  tile,
  headed,
  hosting,
  opening,
}: {
  read: CycleRead;
  tile: CyclesCardTile;
  headed: boolean;
  hosting: ReturnType<typeof useCycleHosting>;
  opening: CycleOpening;
}): React.ReactElement {
  const parts = useMemo<CycleHostParts>(() => hosting(read), [hosting, read]);
  return <CycleFigure read={read} tile={tile} standing="open" headed={headed} parts={parts} opening={opening} />;
}

/** What a closed cycle's parts may do: a session chip still goes to its session, and nothing else acts. */
const RECORD_PARTS: CycleHostParts = { onOpenSession: openCitedSession };

function ClosedCycleRecord({
  cycle,
  tile,
  headed,
  opening,
}: {
  cycle: ClosedCycle;
  tile: CyclesCardTile;
  headed: boolean;
  opening: CycleOpening;
}): React.ReactElement {
  const snapshot = useChangesetAll();
  const session = useFollowedSessionId();
  const read = useMemo(
    () => readCycle(cycle.cycle, { session, project: cycle.project, lookup: cycleArcLookup(snapshot) }),
    [cycle, session, snapshot],
  );
  return (
    <CycleFigure
      read={read}
      tile={tile}
      standing="closed"
      headed={headed}
      parts={RECORD_PARTS}
      opening={opening}
      note={`Closed ${cycleWhenText(cycle.closedAt)}`}
    />
  );
}

/** A cycle's head, when the card holds more than one, and its map. */
function CycleFigure({
  read,
  tile,
  standing,
  headed,
  parts,
  opening,
  note,
}: {
  read: CycleRead;
  tile: CyclesCardTile;
  standing: "open" | "closed";
  headed: boolean;
  parts: CycleHostParts;
  opening: CycleOpening;
  note?: string;
}): React.ReactElement {
  const { wanted, drawn, shown: onShown } = opening;
  // The open marks are the chosen ones, so the wires into them are lit.
  const wantedKeys = wanted.join(" ");
  const chosen = useMemo<ReadonlySet<string>>(
    () => (wantedKeys === "" ? NO_PICKS : new Set(wantedKeys.split(" "))),
    [wantedKeys],
  );
  // The frame the card scrolled to last. A detail that grows after that, when
  // its arc's record arrives late, is scrolled to again once it has its new
  // height; one the card was restored with is left where it is.
  const shown = useRef<HTMLElement | null>(null);
  const onSettled = useCallback((key: string) => {
    // The map takes the new height at the end of one frame, so it is read in the next.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (shown.current?.isConnected && shown.current.dataset.key === key) revealWhole(shown.current);
      }),
    );
  }, []);
  const onOpened = (frame: HTMLElement): void => {
    shown.current = frame;
    revealWhole(frame);
    onShown();
  };
  const open = drawn.map(
    ({ key, closing, announced }): CycleMapOpen => ({
      key,
      closing,
      body: <CycleOpenedMark read={read} mark={key} onMark={opening.goTo} onSettled={() => onSettled(key)} />,
      onClosed: () => opening.shut(key),
      announced,
      onOpened,
    }),
  );
  return (
    <CycleHostPartsContext.Provider value={parts}>
      <section className="cycles-card-cycle" data-slot="cycles-card-cycle" data-cycle={read.id} data-standing={standing}>
        {headed ? (
          <div className="cycles-card-head" data-slot="cycles-card-head">
            <CycleRailEmblem read={read} />
            <CycleRailHeading read={read} project={read.project ?? cycleProjectName(read.projectDir)} slot="cycles-card" />
          </div>
        ) : null}
        {note !== undefined ? (
          <TugLabel size="xs" volume="calm" data-slot="cycles-card-note">
            {note}
          </TugLabel>
        ) : null}
        <CycleMapWell
          read={read}
          size={tile === "titled" ? "titled" : "full"}
          height="whole"
          chosen={chosen}
          onPress={opening.press}
          onClear={noPress}
          open={open}
          sealsOpen
          onGoTo={opening.goTo}
          focus={{ group: CARD_FOCUS_GROUP, order: opening.order }}
        />
      </section>
    </CycleHostPartsContext.Provider>
  );
}
