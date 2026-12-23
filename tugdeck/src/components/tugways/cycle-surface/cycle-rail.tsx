/**
 * CycleRail — one cycle on the Cycles & Arcs sidebar card: a section of the
 * card's accordion, whose header is the cycle's name line and whose content
 * is its map and an accordion of lines for the work in hand.
 *
 * The header is the cycle's emblem alone in a ring, on the edge the map and
 * the lines below it stand on, then two lines: an eyebrow naming the project
 * and the count (how much has landed, with what is still to brief beside
 * it), and under it the cycle's name at body size, which wraps once before it
 * is cut. A `…` button for the cycle's options follows, and the chevron ends
 * it at the far edge. The disc is the one place on the card the cycle's
 * emblem is drawn; the map's tiles carry their numbers
 * alone. A press on the header, off its live parts, toggles the
 * cycle open or closed; Option-press does every section of the card at once.
 * The header holds the top of the card's scroller while the cycle passes
 * under it (the card's accordion has sticky headers); the map does not, so a
 * cycle with a tall wrapped map never eats a short card. Under it the map,
 * the same `CycleMapWell` the Session card's shade draws, is the one drawing
 * of the cycle: every arc a tile and every sketch a seal, each drawn once.
 *
 * A press on a tile opens its arc in the map, across the card's whole width
 * under the tile's row (`CycleArcOpening`), and what is below slides down.
 * Under the map stands a line for each running arc and for no other, in number
 * order, each a section of the cycle's own arc accordion (`CycleArcItem`); a
 * press on one does what a press on its tile does. A press toggles that arc
 * and nothing else, and any number can be open. With the map put away there
 * is no tile to open under, so the lines stand for the arcs in hand (every
 * running arc, or with none the first ready, or with none the first waiting)
 * and for any arc pressed open, and each opens under itself. A press on a seal
 * raises that sketch's reading beside the sidebar, at full size, and changes
 * nothing else.
 *
 * The map's height is the card's too, per cycle: a grip under the map drags
 * it from one line of marks to the whole map, and Show Whole Map in the `…`
 * menu (or the grip's own button) takes the whole map until Limit Map Height
 * puts its own cap back.
 *
 * The `…` menu holds the cycle's options: Hide Map or Show Map, which puts
 * the map away and leaves the lines; Show Whole Map or Limit Map Height;
 * Close All Arcs, which closes every open
 * line of the cycle; Open in Card, which opens the cycle in a full-size
 * Cycles & Arcs card of its own; then Shelve and Drop All when they apply, and Move To
 * Completed last on a finished cycle. Drop All takes
 * two presses: its menu item raises a row at the cycle's foot with the words
 * for what will be dropped beside Drop All and Cancel, and Cancel, Escape or
 * a press anywhere else on the cycle takes it down. A refusal of either is
 * said in that row, in the writer's words, and stands until the refusal
 * clears. The keeper speaks in one caution line at the top of the cycle, and
 * only when its last run failed or it could not make a change.
 *
 * A finished cycle, every entry settled and something landed, stays where it
 * is until the user moves it. Under its map stands a band saying so, with the
 * cycle's count and a Move To Completed button at its lower right. The band is
 * the body's, so it stands whether the map is shown or hidden.
 *
 * What is open is the card's: it holds whether the cycle is open, which of
 * its arcs are, and whether its map is put away, and persists them. A press
 * changes what is open at once, in place, and the section animates; the card
 * fits itself to it in the press's frame. A cycle standing alone holds its
 * own, in `CycleRailAlone`.
 *
 * What the lines say and what a press does is in `cycle-lines.ts`.
 *
 * Laws: [L02] reads the drop refusal through its hook; [L06] which lines are
 *       drawn, what is open and whether the row is open are structure and
 *       are React state, while a raised reading is `data-*` and CSS; [L11]
 *       the arc accordion's presses reach the holder as `toggleSection`;
 *       [L16] pairings declared; [L19] component authoring guide; [L20]
 *       reads the surface's `--tugx-cycle-surface-*` measures and sets no
 *       token of the map (placed by `CycleMapWell`) or the line; [L31] a
 *       refused Drop All or Shelve says why where the control stands.
 *
 * @module components/tugways/cycle-surface/cycle-rail
 */

import "./cycle-surface.css";
import "./cycle-rail.css";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, FolderCheck, MoreHorizontal } from "lucide-react";

import { CycleArcItem, CycleArcOpening } from "@/components/tugways/cycle-surface/cycle-arc-line";
import { CycleFollowContext } from "@/components/tugways/cycle-surface/cycle-follow";
import { CYCLE_MAP_ORDER_ROOM } from "@/components/tugways/cycle-surface/cycle-map";
import type { CycleMapOpen } from "@/components/tugways/cycle-surface/cycle-map-opening";
import {
  cycleArcsInHand,
  cycleCardDrawn,
  cycleCardKeeps,
  cycleCardLines,
  cycleCardRunning,
  cycleKeeperTrouble,
  cycleNoArcWords,
  pressCycleCardTile,
} from "@/components/tugways/cycle-surface/cycle-lines";
import { CycleMapWell, type CycleMapWellHeight } from "@/components/tugways/cycle-surface/cycle-map-well";
import {
  CycleHostPartsContext,
  type CycleHostParts,
  type CycleProposalAnswer,
} from "@/components/tugways/cycle-surface/cycle-parts";
import {
  cycleDropAllItems,
  cycleDropAllWords,
  cycleFinishedWords,
  cycleMayShelve,
  type CycleRead,
  type CycleReadEntry,
} from "@/components/tugways/cycle-surface/cycle-read";
import { CycleSketchSide } from "@/components/tugways/cycle-surface/cycle-sketch";
import { TugAccordion, TugAccordionItem } from "@/components/tugways/tug-accordion";
import type { SectionOpener } from "@/components/tugways/tug-accordion-press";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { TugPopupMenu, type TugPopupMenuEntry } from "@/components/tugways/tug-popup-menu";
import { useFocusTrap } from "@/components/tugways/use-focus-trap";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { CycleNameAtom, cycleAtomCount } from "@/components/tugways/cycle-surface/cycle-name-atom";
import { useCycleEmblemMenu } from "@/components/tugways/cycle-surface/cycle-emblem-menu";
import { emblemById, emblemTint } from "@/lib/emblems";
import { CYCLE_ITSELF, useCycleDropRefusal } from "@/lib/cycle-drop";
import { openEmblemPicker } from "@/lib/emblem-picker-store";

/**
 * What the card holds for one cycle: whether its section is open, which of
 * its arcs are, and whether its map is put away.
 */
export interface CycleRailHold {
  /** The cycle's value in the card's accordion. */
  section: string;
  /** Whether the cycle's section is open. */
  open: boolean;
  /** The open arcs' keys. */
  arcs: readonly string[];
  /** The sender id the cycle's arc accordion dispatches `toggleSection` with. */
  arcsSender: string;
  /** A press on a tile, or Close All Arcs: the arcs to stand open, and the element pressed. */
  onArcs(next: readonly string[], subject: HTMLElement | null): void;
  /** Whether the map is put away. */
  mapHidden: boolean;
  /** Hide Map or Show Map, from the cycle's menu. */
  onMapHidden(hidden: boolean, subject: HTMLElement | null): void;
  /** The map's height set by hand. Absent, the map has its own cap. */
  mapHeight?: CycleMapWellHeight;
  /** A drag on the map's grip, or the whole-map toggle: `null` puts the map's own cap back. */
  onMapHeight?(height: CycleMapWellHeight | null, subject: HTMLElement | null): void;
  /** The focus group the cycle's arc accordion joins. */
  focusGroup?: string;
  /**
   * A press on the section, for the card's reorder: it arms a carry when it
   * lands on the section's header. Absent, the section does not move.
   */
  onPointerDown?: (event: React.PointerEvent<HTMLDivElement>) => void;
  /**
   * Move Up and Move Down, from the cycle's `…` menu: the card moves the
   * section one place. Absent, the menu has no move rows.
   */
  onMove?: (direction: "up" | "down") => void;
  /** Whether the section can move each way now: a row that cannot is disabled. */
  canMove?: { readonly up: boolean; readonly down: boolean };
}

/** What a cycle's body shows and what it does, apart from what is open. */
interface CycleRailParts {
  read: CycleRead;
  /** The keeper's changes someone has opened. It is the cycle's, so every surface shares it. */
  seen: ReadonlySet<string>;
  onSeen: (ids: readonly string[]) => void;
  /** An opened arc's verbs. They are the host's, and the arc's foot only places them. */
  verbs?: (entry: CycleReadEntry) => React.ReactNode;
  /** Start an opened ready arc. Absent, its foot has no Start. */
  onStart?: (entry: CycleReadEntry) => void;
  /** Answer a sketch's proposal as a want of its own. */
  onProposal?: (letter: string, answer: CycleProposalAnswer) => void;
  /** Drop one item: an entry by its number, a sketch by its letter. Absent, nothing has Drop. */
  onDrop?: (item: string) => void;
  /** Open the session a chip names. Absent, a chip is not pressable. */
  onOpenSession?: (session: string) => void;
  /** Show an opened arc or a sketch, by its key, in a full-size card. Absent, neither has Show in Card. */
  onShowInCard?: (key: string) => void;
}

export interface CycleRailBodyProps extends CycleRailParts {
  /** The open arcs' keys. */
  arcs: readonly string[];
  arcsSender: string;
  onArcs(next: readonly string[], subject: HTMLElement | null): void;
  mapHidden: boolean;
  /** The map's height set by hand. Absent, the map has its own cap. */
  mapHeight?: CycleMapWellHeight;
  /** A drag on the map's grip, or its whole-map toggle. Absent, the map has no grip. */
  onMapHeight?: (height: CycleMapWellHeight | null, subject: HTMLElement | null) => void;
  /** Whether the map's whole-map toggle has room, each time that changes. */
  onMapRoom?: (toggle: boolean) => void;
  focusGroup?: string;
  /**
   * The cycle is closed: every entry landed or was dropped, and it is read
   * as a record. With no arc in hand it opens to its map alone, so no
   * sentence stands under the map when no line does.
   */
  closed?: boolean;
  /** The cycle's foot: Drop All's confirm and a refusal. */
  foot?: React.ReactNode;
  /** The finished cycle's band, under the map. While it stands, no sentence says nothing is in hand. */
  band?: React.ReactNode;
  /** A press anywhere on the body. */
  onClick?: (event: React.MouseEvent<HTMLDivElement>) => void;
}

/** The sketch being read, and the seal it was raised from. */
interface Reading {
  letter: string;
  anchor: HTMLElement;
}

/**
 * What an open cycle shows: the keeper's trouble, the map with its open arcs
 * under their tiles, and an accordion of lines. A closed cycle on the card's
 * foot shows the same, read-only, under its own row.
 */
export function CycleRailBody({
  read,
  seen,
  onSeen,
  verbs,
  onStart,
  onProposal,
  onDrop,
  onOpenSession,
  onShowInCard,
  arcs,
  arcsSender,
  onArcs,
  mapHidden,
  mapHeight,
  onMapHeight,
  onMapRoom,
  focusGroup,
  closed = false,
  foot,
  band,
  onClick,
}: CycleRailBodyProps): React.ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const wellRef = useRef<HTMLDivElement | null>(null);

  const [reading, setReading] = useState<Reading | null>(null);

  // An arc that left the cycle is not open, whatever the holder still says.
  const opened = cycleCardKeeps(read, arcs);
  const lines = mapHidden ? cycleCardLines(read, opened) : cycleCardRunning(read);
  const chosen = useMemo<ReadonlySet<string>>(() => new Set(opened), [opened]);

  // The arcs drawn on the map: the open ones, and any still on its way shut,
  // which stays until its motion has landed. A map put away draws none, so it
  // comes back with the open ones alone.
  const [held, setHeld] = useState<readonly string[]>(opened);
  const drawn = mapHidden ? opened : cycleCardDrawn(read, held, opened);
  if (drawn.join(" ") !== held.join(" ")) setHeld(drawn);
  const openRef = useRef(opened);
  openRef.current = opened;
  const openOnMap = drawn.flatMap((key): CycleMapOpen[] => {
    const entry = read.entries.find((e) => e.key === key);
    if (entry === undefined) return [];
    return [
      {
        key,
        closing: !opened.includes(key),
        head: null,
        body: <CycleArcOpening entry={entry} read={read} />,
        onClosed: () => {
          if (!openRef.current.includes(key)) setHeld((was) => was.filter((one) => one !== key));
        },
      },
    ];
  });

  // A change of the keeper's is new until the arc it changed has been opened.
  useEffect(() => {
    if (opened.length === 0) return;
    const ids = read.keeper.acts.filter((a) => opened.includes(a.on) && !seen.has(a.id)).map((a) => a.id);
    if (ids.length > 0) onSeen(ids);
  }, [opened, read, seen, onSeen]);

  // A sketch shown in the full-size card is read there, so its reading here
  // comes down; what is open on this card is left as it is.
  const showInCard = useMemo(
    () =>
      onShowInCard === undefined
        ? undefined
        : (key: string): void => {
            setReading(null);
            onShowInCard(key);
          },
    [onShowInCard],
  );
  const hostParts = useMemo<CycleHostParts>(
    () => ({
      ...(verbs !== undefined ? { verbs } : {}),
      ...(onOpenSession !== undefined ? { onOpenSession } : {}),
      ...(onProposal !== undefined ? { onProposal } : {}),
      ...(onDrop !== undefined ? { onDrop } : {}),
      ...(onStart !== undefined ? { onStart } : {}),
      ...(showInCard !== undefined ? { onShowInCard: showInCard } : {}),
    }),
    [verbs, onOpenSession, onProposal, onDrop, onStart, showInCard],
  );

  // A sketch's reading. It changes no height and waits for nothing.
  const readingSketch = reading !== null ? (read.sketches.find((s) => s.letter === reading.letter) ?? null) : null;
  // A sketch that left the cycle, or a map put away, takes its reading with it.
  useLayoutEffect(() => {
    if (reading !== null && (readingSketch === null || mapHidden)) setReading(null);
  }, [reading, readingSketch, mapHidden]);
  // Another sketch read from the reading hangs from its own seal on the map.
  const readSketch = (letter: string): void => {
    const seal = wellRef.current?.querySelector<HTMLElement>(
      `.cycle-map-seal[aria-label="Sketch ${letter}"]`,
    );
    if (seal != null) setReading({ letter, anchor: seal });
  };

  // An arc a person opens brings its session with it, where the host follows.
  const follow = React.useContext(CycleFollowContext);
  const followOpened = (key: string, by: SectionOpener): void => {
    const session = read.entries.find((e) => e.key === key)?.session;
    if (session !== undefined) follow?.(session, by);
  };

  // A press on a tile toggles that arc's line, by the line's own rule; a
  // press on a seal raises its reading.
  const pressOnMap = (key: string, _shift: boolean, el: HTMLElement, by: SectionOpener): void => {
    const sketch = read.sketches.find((s) => s.key === key);
    if (sketch !== undefined) {
      setReading((was) => (was !== null && was.letter === sketch.letter ? null : { letter: sketch.letter, anchor: el }));
      return;
    }
    const next = pressCycleCardTile(read, opened, key);
    if (next === opened) return;
    onArcs(next, rootRef.current);
    if (next.includes(key)) followOpened(key, by);
  };
  // The map's ground: a press there changes nothing on the card.
  const pressGround = (): void => {};

  const trouble = cycleKeeperTrouble(read.keeper);
  return (
    <CycleHostPartsContext.Provider value={hostParts}>
      <div
        className="cycle-rail"
        // A closed cycle's body is its whole surface, under the row its host
        // draws; an open cycle's surface is its section, header and all.
        data-slot={closed ? "cycle-surface" : "cycle-surface-body"}
        data-cycle={read.id}
        data-host="rail"
        data-closed={closed || undefined}
        // Whose open arcs these are, and where they open: what the card's fit
        // finds an arc open on the map by.
        data-arcs-sender={arcsSender}
        data-opens={mapHidden ? "line" : "map"}
        ref={rootRef}
        onClick={onClick}
      >
        {trouble !== undefined ? (
          <span className="cycle-rail-keeper cycle-surface-note" data-slot="cycle-rail-keeper" role="status">
            {trouble}
          </span>
        ) : null}
        {mapHidden ? null : (
          <CycleMapWell
            read={read}
            chosen={chosen}
            onPress={pressOnMap}
            onClear={pressGround}
            open={openOnMap}
            opening="under"
            wellRef={wellRef}
            // The tiles are the door to an arc with no line, so they are stops
            // in the cycle's own walk, ahead of the lines.
            {...(focusGroup !== undefined ? { focus: { group: focusGroup, order: 0 } } : {})}
            {...(mapHeight !== undefined ? { height: mapHeight } : {})}
            {...(onMapHeight !== undefined
              ? { onHeight: (height: CycleMapWellHeight | null) => onMapHeight(height, rootRef.current) }
              : {})}
            {...(onMapRoom !== undefined ? { onRoom: onMapRoom } : {})}
          />
        )}
        {band}
        {lines.length > 0 ? (
          <TugAccordion
            type="multiple"
            value={[...opened]}
            senderId={arcsSender}
            onOpenSection={followOpened}
            variant="plain"
            density="compact"
            chevron="end"
            contentInset="none"
            className="cycle-rail-lines"
            data-slot="cycle-surface-list"
            data-accordion-sender={arcsSender}
            {...(focusGroup !== undefined ? { focusGroup, focusOrder: mapHidden ? 0 : CYCLE_MAP_ORDER_ROOM } : {})}
          >
            {lines.map((entry) => (
              <CycleArcItem key={entry.key} entry={entry} read={read} open={opened.includes(entry.key)} onMap={!mapHidden} />
            ))}
          </TugAccordion>
        ) : closed || band !== undefined || cycleArcsInHand(read, "rail").length > 0 ? null : (
          <span className="cycle-rail-rest cycle-surface-quiet" data-slot="cycle-rail-rest">
            {cycleNoArcWords(read)}
          </span>
        )}
        {foot}
        <CycleSketchSide
          read={read}
          sketch={readingSketch}
          anchor={reading?.anchor ?? null}
          seen={seen}
          onSeen={onSeen}
          onSketch={readSketch}
          onClose={() => setReading(null)}
        />
      </div>
    </CycleHostPartsContext.Provider>
  );
}

/**
 * A cycle's options menu on the card: the `…` trigger and the menu it opens.
 * Every cycle row of the card draws it the one way, its open cycles' headers
 * and its closed cycles' rows alike.
 */
export function CycleRailOptions({
  name,
  items,
  onSelect,
}: {
  /** The cycle's name, for the trigger's label. */
  name: string;
  items: TugPopupMenuEntry[];
  onSelect: (id: string) => void;
}): React.ReactElement {
  return (
    <span className="cycle-rail-options" data-slot="cycle-rail-options">
      <TugPopupMenu
        trigger={<TugIconButton icon={<MoreHorizontal />} aria-label={`Options for ${name}`} size="2xs" />}
        align="end"
        items={items}
        onSelect={onSelect}
        data-testid="cycle-rail-options-menu"
      />
    </span>
  );
}

/** A checkout's display name: the last part of its path. */
export function cycleProjectName(dir: string): string {
  return dir.split("/").filter((part) => part.length > 0).pop() ?? dir;
}

/**
 * A cycle's emblem disc, which leads its header: the emblem alone in a ring.
 * It is the one place on the card a cycle's emblem is drawn whole: the map's
 * tiles carry their numbers alone. A right-click on it offers the emblem's
 * menu, as a right-click on a tile does. The Shelved section's rows lead with
 * it too.
 */
export function CycleRailEmblem({
  read,
}: {
  read: Pick<CycleRead, "id" | "emblem" | "tint" | "landedText">;
}): React.ReactElement {
  const emblemMenu = useCycleEmblemMenu(read.id);
  const Icon = read.emblem !== undefined ? emblemById(read.emblem)?.icon : undefined;
  return (
    <span
      className="cycle-rail-emblem"
      data-slot="cycle-rail-emblem"
      data-tint={emblemTint(read.tint ?? null) ?? undefined}
      title={read.landedText}
      onContextMenu={emblemMenu.onContextMenu}
    >
      {Icon !== undefined ? (
        <span className="cycle-rail-emblem-glyph" aria-hidden="true">
          <Icon size="1em" strokeWidth={2} />
        </span>
      ) : null}
      {emblemMenu.menu}
    </span>
  );
}

/**
 * A cycle's two lines beside its disc: the eyebrow, its project and its
 * count, then its name at body size, which wraps once before it is cut.
 * `slot` prefixes the parts' `data-slot`s: `<slot>-project`, `<slot>-landed`
 * and `<slot>-name`.
 *
 * `after` rides the name's line after the name, inside the same two-line
 * cut: the Cycle:Arc shade puts the arc in hand there, after a colon.
 */
export function CycleRailHeading({
  read,
  project,
  slot = "cycle-surface",
  after,
}: {
  read: Pick<CycleRead, "id" | "name" | "projectDir" | "landed" | "total" | "unbriefed" | "landedText">;
  /** The project the name is read in. */
  project: string;
  slot?: string;
  /** What follows the name on its line. */
  after?: React.ReactNode;
}): React.ReactElement {
  const count = cycleAtomCount(read);
  const name = (
    <CycleNameAtom
      className={after !== undefined ? "cycle-rail-name-text" : "cycle-rail-name"}
      data-slot={`${slot}-name`}
      title={read.name}
      id={read.id}
      name={read.name}
      projectDir={read.projectDir}
    />
  );
  return (
    <span className="cycle-rail-stack">
      <span className="cycle-rail-eyebrow">
        <span className="cycle-rail-project" data-slot={`${slot}-project`} title={project}>
          {project}
        </span>
        <span className="cycle-rail-dot" aria-hidden="true">
          ·
        </span>
        <span className="cycle-rail-count" data-slot={`${slot}-landed`} aria-label={read.landedText} title={read.landedText}>
          {count.landed}
          {count.unbriefed !== null ? <span className="cycle-rail-unbriefed"> {count.unbriefed}</span> : null}
        </span>
      </span>
      {after !== undefined ? (
        <span className="cycle-rail-name">
          {name}
          {after}
        </span>
      ) : (
        name
      )}
    </span>
  );
}

export interface CycleRailProps extends CycleRailParts {
  /** Drop all of the cycle that has not started. Absent, the cycle has no Drop All. */
  onDropAll?: () => void;
  /** Shelve the cycle: out of view, with nothing dropped. Absent, the cycle has no Shelve. */
  onShelve?: () => void;
  /** Move the finished cycle to Completed. Absent, the cycle has no band and no Move To Completed. */
  onComplete?: () => void;
  /** Open the cycle in a full-size card of its own. Absent, the menu has no Open in Card. */
  onOpenInCard?: () => void;
  /** What the card holds for this cycle. */
  hold: CycleRailHold;
}

/**
 * One open cycle: a section of the card's accordion. Must stand inside the
 * card's `TugAccordion`, which holds whether it is open.
 */
export function CycleRail({ onDropAll, onShelve, onComplete, onOpenInCard, hold, ...parts }: CycleRailProps): React.ReactElement {
  const { read } = parts;
  const itemRef = useRef<HTMLDivElement | null>(null);
  // Whether the whole-map toggle would change what the map shows, as its
  // well last read it; the menu item is disabled when it would not.
  const [mapRoom, setMapRoom] = useState(true);

  // Drop All, and its confirm. What it would drop is read from the cycle as
  // it stands, so a confirm left up over a cycle that changed names the
  // cycle's items now, and one over a cycle Drop All no longer applies to is
  // gone.
  const dropAll = onDropAll !== undefined ? cycleDropAllItems(read) : null;
  const mayShelve = onShelve !== undefined && cycleMayShelve(read);
  const mayComplete = onComplete !== undefined && read.finished;
  // What the writer refused of the cycle itself: a Drop All, a Shelve or a
  // move to Completed.
  const refusal = useCycleDropRefusal(read.id, CYCLE_ITSELF);
  const [confirmUp, setConfirmUp] = useState(false);
  const confirming = confirmUp && dropAll !== null && hold.open;
  // A cycle closed takes its confirm down with it.
  useEffect(() => {
    if (!hold.open) setConfirmUp(false);
  }, [hold.open]);
  // Escape takes the confirm down. It is raised by a pointer and has no stops
  // to ring, so it engages no keyboard mode: stack presence alone.
  useFocusTrap({ active: confirming, onEscapeDismiss: () => setConfirmUp(false), kbf: false });
  // A press on the cycle that is not on the confirm's own buttons.
  const pressCycle = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!confirming) return;
    if (event.target instanceof Element && event.target.closest('[data-slot="cycle-surface-drop-all"]') !== null) return;
    setConfirmUp(false);
  };
  const pressDropAll = (): void => {
    setConfirmUp(false);
    onDropAll?.();
  };
  // While the confirm is up a press on the name line only takes it down: the
  // press is spent before the header reads it, so the cycle stays open.
  const pressHead = (event: React.MouseEvent<HTMLSpanElement>): void => {
    if (!confirming) return;
    event.preventDefault();
    setConfirmUp(false);
  };

  const opened = cycleCardKeeps(read, hold.arcs);
  // The project the name is read in, as a session's masthead reads a
  // callsign: the surface's own name for it, or its checkout's.
  const project = read.project ?? cycleProjectName(read.projectDir);
  // A cycle with no height set shows its whole map.
  const mapWhole = (hold.mapHeight ?? "whole") === "whole";
  // The cycle's options: the map, closing its arcs, then what can be done to
  // the cycle itself.
  const menuItems: TugPopupMenuEntry[] = [
    { id: "map", label: hold.mapHidden ? "Show Map" : "Hide Map" },
    ...(hold.onMapHeight !== undefined
      ? [{ id: "whole-map", label: mapWhole ? "Limit Map Height" : "Show Whole Map", disabled: hold.mapHidden || !mapRoom }]
      : []),
    { id: "close-arcs", label: "Close All Arcs", disabled: opened.length === 0 },
    ...(onOpenInCard !== undefined ? [{ id: "open-in-card", label: "Open in Card" }] : []),
    // The door to the cycle's look that is not a right-click on a glyph ([B05]).
    { id: "change-emblem", label: "Change Emblem…" },
    ...(hold.onMove !== undefined
      ? [
          { type: "separator" } as const,
          { id: "move-up", label: "Move Up", disabled: hold.canMove?.up !== true },
          { id: "move-down", label: "Move Down", disabled: hold.canMove?.down !== true },
        ]
      : []),
    ...(mayShelve || dropAll !== null ? [{ type: "separator" } as const] : []),
    ...(mayShelve ? [{ id: "shelve", label: "Shelve" }] : []),
    ...(dropAll !== null ? [{ id: "drop-all", label: "Drop All…" }] : []),
    ...(mayComplete ? [{ type: "separator" } as const, { id: "complete", label: "Move To Completed" }] : []),
  ];
  const chooseOption = (id: string): void => {
    if (id === "map") hold.onMapHidden(!hold.mapHidden, itemRef.current);
    else if (id === "whole-map") hold.onMapHeight?.(mapWhole ? "cap" : null, itemRef.current);
    else if (id === "close-arcs") hold.onArcs([], itemRef.current);
    else if (id === "open-in-card") onOpenInCard?.();
    else if (id === "move-up") hold.onMove?.("up");
    else if (id === "move-down") hold.onMove?.("down");
    else if (id === "shelve") onShelve?.();
    else if (id === "complete") onComplete?.();
    else if (id === "drop-all") setConfirmUp(true);
    else if (id === "change-emblem") openEmblemPicker({ cycle: read.id });
  };

  // The foot stands only for the Drop All confirm and a refusal.
  const foot =
    confirming || refusal !== null ? (
      <div className="cycle-rail-foot" data-slot="cycle-rail-foot" data-confirming={confirming || undefined}>
        {confirming ? (
          <div className="cycle-rail-foot-row">
            <span className="cycle-rail-words" data-slot="cycle-surface-drop-all-words" role="status">
              {cycleDropAllWords(dropAll)}
            </span>
            <span className="cycle-rail-drop-all" data-slot="cycle-surface-drop-all" data-confirming="true">
              <TugPushButton size="2xs" subtype="text" emphasis="outlined" role="danger" onClick={pressDropAll}>
                Drop All
              </TugPushButton>
              <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => setConfirmUp(false)}>
                Cancel
              </TugPushButton>
            </span>
          </div>
        ) : null}
        {refusal !== null ? (
          <span className="cycle-surface-note" data-slot="cycle-surface-refused" role="status">
            {refusal}
          </span>
        ) : null}
      </div>
    ) : null;

  // The finished cycle's band: what it holds, and the move.
  const band = mayComplete ? (
    <div className="cycle-rail-band" data-slot="cycle-rail-band">
      <span className="cycle-rail-band-words" data-slot="cycle-rail-band-words" role="status">
        <CheckCircle2 size={14} aria-hidden="true" className="cycle-rail-band-check" />
        <span>{cycleFinishedWords(read)}</span>
      </span>
      <TugPushButton
        size="xs"
        subtype="icon-text"
        emphasis="outlined"
        icon={<FolderCheck />}
        data-slot="cycle-rail-complete"
        onClick={() => onComplete?.()}
      >
        Move To Completed
      </TugPushButton>
    </div>
  ) : undefined;

  return (
    <TugAccordionItem
      ref={itemRef}
      value={hold.section}
      className="cycle-rail-section"
      data-slot="cycle-surface"
      data-cycle={read.id}
      data-host="rail"
      // Closed to its name line: the attribute the card's readers have
      // always read a folded cycle by.
      data-folded={!hold.open || undefined}
      // A section the card can carry by its header.
      data-section-moves={hold.onPointerDown !== undefined ? "" : undefined}
      onPointerDown={hold.onPointerDown}
      fill="trailing"
      trigger={<CycleRailEmblem read={read} />}
      trailing={
        <span className="cycle-rail-head" data-slot="cycle-surface-header" onClick={pressHead}>
          <CycleRailHeading read={read} project={project} />
          <CycleRailOptions name={read.name} items={menuItems} onSelect={chooseOption} />
        </span>
      }
    >
      <CycleRailBody
        {...parts}
        arcs={hold.arcs}
        arcsSender={hold.arcsSender}
        onArcs={hold.onArcs}
        mapHidden={hold.mapHidden}
        {...(hold.mapHeight !== undefined ? { mapHeight: hold.mapHeight } : {})}
        {...(hold.onMapHeight !== undefined ? { onMapHeight: hold.onMapHeight } : {})}
        onMapRoom={setMapRoom}
        {...(hold.focusGroup !== undefined ? { focusGroup: hold.focusGroup } : {})}
        foot={foot}
        {...(band !== undefined ? { band } : {})}
        onClick={pressCycle}
      />
    </TugAccordionItem>
  );
}

/** The section and arc-accordion senders of a cycle standing alone. */
const ALONE_SECTION = "cycle";

/**
 * A cycle standing alone, off the card: its own accordion, holding what is
 * open itself. For a gallery that mounts one cycle.
 */
export function CycleRailAlone({
  onDropAll,
  onShelve,
  onComplete,
  ...parts
}: Omit<CycleRailProps, "hold">): React.ReactElement {
  const [open, setOpen] = useState<string[]>([ALONE_SECTION]);
  const [arcs, setArcs] = useState<readonly string[]>([]);
  const [mapHidden, setMapHidden] = useState(false);
  const [mapHeight, setMapHeight] = useState<CycleMapWellHeight | null>(null);
  const outer = `${parts.read.id}-alone`;
  const arcsSender = `${parts.read.id}-alone-arcs`;
  const { ResponderScope, responderRef } = useResponderForm({
    toggleSectionMulti: { [outer]: setOpen, [arcsSender]: setArcs },
  });
  return (
    <ResponderScope>
      <div ref={responderRef as (el: HTMLDivElement | null) => void}>
        <TugAccordion type="multiple" value={open} senderId={outer} variant="plain" density="compact" chevron="end" contentInset="none" stickyHeaders>
          <CycleRail
            {...parts}
            {...(onDropAll !== undefined ? { onDropAll } : {})}
            {...(onShelve !== undefined ? { onShelve } : {})}
            {...(onComplete !== undefined ? { onComplete } : {})}
            hold={{
              section: ALONE_SECTION,
              open: open.includes(ALONE_SECTION),
              arcs,
              arcsSender,
              onArcs: (next) => setArcs(next),
              mapHidden,
              onMapHidden: (hidden) => setMapHidden(hidden),
              ...(mapHeight !== null ? { mapHeight } : {}),
              onMapHeight: (height) => setMapHeight(height),
            }}
          />
        </TugAccordion>
      </div>
    </ResponderScope>
  );
}
