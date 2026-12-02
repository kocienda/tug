/**
 * CycleRail — one cycle on the Cycles & Arcs sidebar card: its name line,
 * its map, and lines for the work in hand.
 *
 * The name line is a ringed CYCLE badge, the cycle's name, its project, and
 * how much has landed as a count, then a `…` button for the cycle's options.
 * A press on the line, off that button, folds the cycle to that line or
 * unfolds it, through the same beat. The name line holds the top of the
 * card's scroller while the cycle passes
 * under it; the map does not, so a cycle with a tall wrapped map never eats a
 * short card. Under it the map, the same `CycleMapWell` the Session card's
 * shade draws, is the one drawing of the cycle: every arc a tile and every
 * sketch a seal, each drawn once.
 *
 * Under the map stand lines only for the arcs in hand (every running arc, or
 * with none the first ready, or with none the first waiting) and for any arc
 * whose tile was pressed open, in number order. A plain press on a tile or a
 * line opens that arc alone or closes it; Shift opens it beside the others,
 * or on an open arc closes them all. An arc not in hand keeps its line only
 * while it is open. A press in one cycle never closes an arc in another. A
 * press on a seal raises that sketch's reading beside the sidebar, at full
 * size, and changes nothing else.
 *
 * The `…` menu holds the cycle's options: Hide Map or Show Map, which puts
 * the map away and leaves the lines, then Shelve and Drop All when they
 * apply. Drop All takes two presses: its menu item raises a row at the
 * cycle's foot with the words for what will be dropped beside Drop All and
 * Cancel, and Cancel, Escape or a press anywhere else on the cycle takes it
 * down. A refusal of either is said in that row, in the writer's words, and
 * stands until the refusal clears. The keeper speaks in one
 * caution line under the name line, and only when its last run failed or it
 * could not make a change.
 *
 * Click, then adjust: a press picks at once (the tile and the line show it)
 * and what opens changes at the beat's end, through the host's `adjust`
 * port, in the frame the card starts its one movement. With no port a press
 * changes it at once.
 *
 * What the lines say and what a press does is in `cycle-lines.ts`.
 *
 * Laws: [L02] reads the drop refusal through its hook; [L06] which lines are
 *       drawn, what is open and whether the row is open are structure and
 *       are React state, while the pick and a raised reading are `data-*`
 *       and CSS; [L16] pairings declared; [L19] component authoring guide;
 *       [L20] reads the surface's `--tugx-cycle-surface-*` measures and sets
 *       no token of the map (placed by `CycleMapWell`) or the line; [L31] a
 *       refused Drop All or Shelve says why where the control stands.
 *
 * @module components/tugways/cycle-surface/cycle-rail
 */

import "./cycle-surface.css";
import "./cycle-rail.css";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";

import type { CycleAdjustPort } from "@/components/tugways/cycle-surface/cycle-adjust";
import { CycleArcLine } from "@/components/tugways/cycle-surface/cycle-arc-line";
import type { CycleLook, CycleLookHold } from "@/components/tugways/cycle-surface/cycle-look";
import {
  cycleCardKeeps,
  cycleCardLines,
  cycleCountWords,
  cycleKeeperTrouble,
  cycleNoArcWords,
  pressCycleCardLine,
  pressCycleCardTile,
} from "@/components/tugways/cycle-surface/cycle-lines";
import { CycleMapWell } from "@/components/tugways/cycle-surface/cycle-map-well";
import {
  CycleHostPartsContext,
  type CycleHostParts,
  type CycleProposalAnswer,
} from "@/components/tugways/cycle-surface/cycle-parts";
import {
  cycleDropAllItems,
  cycleDropAllWords,
  cycleMayShelve,
  type CycleRead,
  type CycleReadEntry,
} from "@/components/tugways/cycle-surface/cycle-read";
import { CycleSketchSide } from "@/components/tugways/cycle-surface/cycle-sketch";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { TugPopupMenu, type TugPopupMenuEntry } from "@/components/tugways/internal/tug-popup-menu";
import { useFocusTrap } from "@/components/tugways/use-focus-trap";
import { CycleNameAtom } from "@/components/tugways/cycle-name-atom";
import { CYCLE_ITSELF, useCycleDropRefusal } from "@/lib/cycle-drop";

export interface CycleRailProps {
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
  /** Drop all of the cycle that has not started. Absent, the cycle has no Drop All. */
  onDropAll?: () => void;
  /** Shelve the cycle: out of view, with nothing dropped. Absent, the cycle has no Shelve. */
  onShelve?: () => void;
  /** Open the session a chip names. Absent, a chip is not pressable. */
  onOpenSession?: (session: string) => void;
  /**
   * Holds what a press changes for a beat, so the lines change in the frame
   * the card starts its one movement. Absent, a press changes them at once.
   */
  adjust?: CycleAdjustPort;
  /**
   * The cycle is closed: every entry landed or was dropped, and it is read
   * as a record. With no arc in hand it opens to its map alone, so no
   * sentence stands under the map when no line does.
   */
  closed?: boolean;
  /**
   * Whether the cycle is folded and its map put away, when the host holds
   * them, so a command for the whole card can set every cycle at once. The
   * name line's press and the `…` menu's map item change it through `pick`.
   * Absent, the cycle holds its own.
   */
  look?: CycleLookHold;
}

/** The sketch being read, and the seal it was raised from. */
interface Reading {
  letter: string;
  anchor: HTMLElement;
}

/**
 * What a press picks: the open arcs, whether the cycle is folded to its name
 * line, and whether its map is put away.
 */
interface RailPick {
  open: readonly string[];
  folded: boolean;
  mapHidden: boolean;
}

/** No arc open: one array, so an unchanged choice keeps its identity. */
const NONE_OPEN: readonly string[] = [];
const REST: RailPick = { open: NONE_OPEN, folded: false, mapHidden: false };

export function CycleRail({
  read,
  seen,
  onSeen,
  verbs,
  onStart,
  onProposal,
  onDrop,
  onDropAll,
  onShelve,
  onOpenSession,
  adjust,
  closed = false,
  look,
}: CycleRailProps): React.ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const wellRef = useRef<HTMLDivElement | null>(null);
  // Two readings of each choice. What is picked shows at once, on the tile,
  // the line and the menu; what is drawn follows, at once with no
  // adjusting host and at the beat's end under one, so nothing moves under
  // the pointer a beat before the card makes room for it.
  const [picked, setPicked] = useState<RailPick>(REST);
  const [drawn, setDrawn] = useState<RailPick>(REST);
  const pickedRef = useRef<RailPick>(REST);
  // One slot for everything this cycle holds: a later press inside the beat
  // takes the earlier one's place, and the change it runs draws the whole of
  // what is picked by then.
  const slot = useRef({}).current;
  const pick = (next: RailPick): void => {
    pickedRef.current = next;
    setPicked(next);
    const draw = (): void => setDrawn(pickedRef.current);
    if (adjust === undefined) draw();
    else adjust.hold(rootRef.current, draw, slot);
  };
  // The fold and the map: the host's when it holds them, else this cycle's.
  const pickedLook: CycleLook = look?.picked ?? picked;
  const drawnLook: CycleLook = look?.drawn ?? drawn;
  const changeLook = (change: (was: CycleLook) => CycleLook): void => {
    if (look !== undefined) {
      look.pick(change, rootRef.current);
      return;
    }
    const now = pickedRef.current;
    pick({ ...now, ...change(now) });
  };

  // The read moved under the open arcs: an arc that left the cycle is closed.
  const kept = cycleCardKeeps(read, drawn.open);
  useEffect(() => {
    if (kept === drawn.open) return;
    // A pick made since is left to land at its beat, less any arc that left.
    const now = pickedRef.current;
    pickedRef.current = { ...now, open: now.open === drawn.open ? kept : cycleCardKeeps(read, now.open) };
    setPicked(pickedRef.current);
    setDrawn((was) => ({ ...was, open: kept }));
  }, [kept, drawn.open, read]);

  const opened = kept;
  const lines = cycleCardLines(read, opened);
  const chosen = useMemo<ReadonlySet<string>>(() => new Set(picked.open), [picked.open]);

  // A change of the keeper's is new until the arc it changed has been opened.
  useEffect(() => {
    if (opened.length === 0) return;
    const ids = read.keeper.acts.filter((a) => opened.includes(a.on) && !seen.has(a.id)).map((a) => a.id);
    if (ids.length > 0) onSeen(ids);
  }, [opened, read, seen, onSeen]);

  const hostParts = useMemo<CycleHostParts>(
    () => ({
      ...(verbs !== undefined ? { verbs } : {}),
      ...(onOpenSession !== undefined ? { onOpenSession } : {}),
      ...(onProposal !== undefined ? { onProposal } : {}),
      ...(onDrop !== undefined ? { onDrop } : {}),
      ...(onStart !== undefined ? { onStart } : {}),
    }),
    [verbs, onOpenSession, onProposal, onDrop, onStart],
  );

  // A sketch's reading. It changes no height and waits for nothing.
  const [reading, setReading] = useState<Reading | null>(null);
  const readingSketch = reading !== null ? (read.sketches.find((s) => s.letter === reading.letter) ?? null) : null;
  // A sketch that left the cycle takes its reading with it.
  useLayoutEffect(() => {
    if (reading !== null && readingSketch === null) setReading(null);
  }, [reading, readingSketch]);
  // Another sketch read from the reading hangs from its own seal on the map.
  const readSketch = (letter: string): void => {
    const seal = wellRef.current?.querySelector<HTMLElement>(
      `.tug-cycle-map-seal[aria-label="Sketch ${letter}"]:not([data-carried])`,
    );
    if (seal != null) setReading({ letter, anchor: seal });
  };

  const pressOnMap = (key: string, shift: boolean, el: HTMLElement): void => {
    const sketch = read.sketches.find((s) => s.key === key);
    if (sketch !== undefined) {
      setReading((was) => (was !== null && was.letter === sketch.letter ? null : { letter: sketch.letter, anchor: el }));
      return;
    }
    const now = pickedRef.current;
    const open = pressCycleCardTile(read, now.open, key, shift);
    if (open !== now.open) pick({ ...now, open });
  };
  // The map's ground: a press there changes nothing on the card.
  const pressGround = (): void => {};
  const pressLine = (key: string, shift: boolean): void => {
    const now = pickedRef.current;
    pick({ ...now, open: pressCycleCardLine(now.open, key, shift) });
  };

  // Drop All, and its confirm. What it would drop is read from the cycle as
  // it stands, so a confirm left up over a cycle that changed names the
  // cycle's items now, and one over a cycle Drop All no longer applies to is
  // gone.
  const dropAll = onDropAll !== undefined ? cycleDropAllItems(read) : null;
  const mayShelve = onShelve !== undefined && cycleMayShelve(read);
  // What the writer refused of the cycle itself: a Drop All or a Shelve.
  const refusal = useCycleDropRefusal(read.id, CYCLE_ITSELF);
  const [confirmUp, setConfirmUp] = useState(false);
  const confirming = confirmUp && dropAll !== null;
  // A press on the name line folds the cycle to that line, or unfolds it.
  // The `…` menu is a control of its own, and a press on it, or in the menu
  // it raises (whose events travel the React tree back through here), is its;
  // while Drop All is being confirmed a press here only takes the confirm
  // down, which the cycle's own press does.
  const pressHead = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (confirming) return;
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (event.target instanceof Element && event.target.closest("button") !== null) return;
    if (!pickedLook.folded) setReading(null);
    changeLook((was) => ({ ...was, folded: !was.folded }));
  };
  const folded = drawnLook.folded;
  // The map's own control: it puts the map away and leaves the lines, so a
  // cycle can stand as its name line and its arcs in hand.
  const pressMap = (): void => {
    if (!pickedLook.mapHidden) setReading(null);
    changeLook((was) => ({ ...was, mapHidden: !was.mapHidden }));
  };
  const mapHidden = drawnLook.mapHidden;
  // The cycle's options: the map, then what can be done to the cycle itself.
  const menuItems: TugPopupMenuEntry[] = [
    { id: "map", label: pickedLook.mapHidden ? "Show Map" : "Hide Map" },
    ...(mayShelve || dropAll !== null ? [{ type: "separator" } as const] : []),
    ...(mayShelve ? [{ id: "shelve", label: "Shelve" }] : []),
    ...(dropAll !== null ? [{ id: "drop-all", label: "Drop All…" }] : []),
  ];
  const chooseOption = (id: string): void => {
    if (id === "map") pressMap();
    else if (id === "shelve") onShelve?.();
    else if (id === "drop-all") setConfirmUp(true);
  };
  const pressDropAll = (): void => {
    if (!confirming) {
      setConfirmUp(true);
      return;
    }
    setConfirmUp(false);
    onDropAll?.();
  };
  // Escape takes the confirm down. It is raised by a pointer and has no stops
  // to ring, so it engages no keyboard mode: stack presence alone.
  useFocusTrap({ active: confirming, onEscapeDismiss: () => setConfirmUp(false), kbf: false });
  // A press on the cycle that is not on the confirm's own buttons.
  const pressCycle = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!confirming) return;
    if (event.target instanceof Element && event.target.closest('[data-slot="cycle-surface-drop-all"]') !== null) return;
    setConfirmUp(false);
  };

  const trouble = cycleKeeperTrouble(read.keeper);
  // The foot stands only for the Drop All confirm and a refusal.
  const foot = !folded && (confirming || refusal !== null);
  return (
    <CycleHostPartsContext.Provider value={hostParts}>
      <div
        className="tug-cycle-rail"
        data-slot="cycle-surface"
        data-cycle={read.id}
        data-host="rail"
        data-folded={folded || undefined}
        ref={rootRef}
        onClick={pressCycle}
      >
        {/* What stays put while the cycle passes under: its name line. */}
        <div className="tug-cycle-rail-pin" data-slot="cycle-surface-pin">
          <div
            className="tug-cycle-rail-head"
            data-slot="cycle-surface-header"
            data-folded={pickedLook.folded || undefined}
            title={pickedLook.folded ? "Show the cycle" : "Fold the cycle to its name"}
            onClick={pressHead}
          >
            <span className="tug-cycle-rail-kind" data-slot="cycle-rail-kind" aria-hidden="true">
              Cycle
            </span>
            <CycleNameAtom
              className="tug-cycle-rail-name"
              data-slot="cycle-surface-name"
              title={read.name}
              id={read.id}
              name={read.name}
              projectDir={read.projectDir}
            />
            {read.project !== undefined ? (
              <span className="tug-cycle-rail-project" data-slot="cycle-surface-project" title={read.project}>
                {read.project}
              </span>
            ) : (
              <span className="tug-cycle-rail-spacer" />
            )}
            <span
              className="tug-cycle-rail-count tug-cycle-rail-tally"
              data-slot="cycle-surface-landed"
              title={read.landedText}
              aria-label={read.landedText}
            >
              {cycleCountWords(read)}
            </span>
            {/* The cycle's options. The span keeps the trigger's and the
                menu's own presses from reaching the name line's fold. */}
            <span
              className="tug-cycle-rail-options"
              data-slot="cycle-rail-options"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <TugPopupMenu
                trigger={
                  <TugIconButton icon={<MoreHorizontal />} aria-label={`Options for ${read.name}`} size="2xs" />
                }
                align="end"
                items={menuItems}
                onSelect={chooseOption}
                data-testid="cycle-rail-options-menu"
              />
            </span>
          </div>
          {trouble !== undefined ? (
            <span className="tug-cycle-rail-keeper tug-cycle-surface-note" data-slot="cycle-rail-keeper" role="status">
              {trouble}
            </span>
          ) : null}
        </div>
        {folded || mapHidden ? null : (
          <CycleMapWell
            read={read}
            seen={seen}
            chosen={chosen}
            onPress={pressOnMap}
            onClear={pressGround}
            wellRef={wellRef}
          />
        )}
        {folded ? null : (
        <div className="tug-cycle-rail-lines" data-slot="cycle-surface-list">
          {lines.length > 0 ? (
            lines.map((entry) => (
              <CycleArcLine
                key={entry.key}
                entry={entry}
                read={read}
                host="rail"
                open={opened.includes(entry.key)}
                picked={chosen.has(entry.key)}
                seen={seen}
                onPress={pressLine}
              />
            ))
          ) : closed ? null : (
            <span className="tug-cycle-rail-rest tug-cycle-surface-quiet" data-slot="cycle-rail-rest">
              {cycleNoArcWords(read)}
            </span>
          )}
        </div>
        )}
        {foot ? (
          <div className="tug-cycle-rail-foot" data-slot="cycle-rail-foot" data-confirming={confirming || undefined}>
            <div className="tug-cycle-rail-foot-row">
              {confirming ? (
                <span className="tug-cycle-rail-words" data-slot="cycle-surface-drop-all-words" role="status">
                  {cycleDropAllWords(dropAll)}
                </span>
              ) : null}
              {confirming ? (
                <span className="tug-cycle-rail-drop-all" data-slot="cycle-surface-drop-all" data-confirming={confirming || undefined}>
                  <TugPushButton
                    size="2xs"
                    subtype="text"
                    emphasis="outlined"
                    role="danger"
                    onClick={pressDropAll}
                  >
                    Drop All
                  </TugPushButton>
                  <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => setConfirmUp(false)}>
                    Cancel
                  </TugPushButton>
                </span>
              ) : null}
            </div>
            {refusal !== null ? (
              <span className="tug-cycle-surface-note" data-slot="cycle-surface-refused" role="status">
                {refusal}
              </span>
            ) : null}
          </div>
        ) : null}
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
