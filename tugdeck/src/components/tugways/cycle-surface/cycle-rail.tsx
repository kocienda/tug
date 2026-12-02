/**
 * CycleRail — one cycle on the Cycles & Arcs sidebar card: its name line,
 * its map, and lines for the work in hand.
 *
 * The name line is the cycle's name, its project, and how much has landed as
 * a count. It holds the top of the card's scroller while the cycle passes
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
 * The count wears a chevron only when Shelve or Drop All applies, or a
 * refusal of either stands, and the chevron opens one quiet row holding
 * them. Drop All takes two presses: the first replaces the row with the
 * words for what will be dropped beside Drop All and Cancel, and Cancel,
 * Escape or a press anywhere else on the cycle puts the row back. A refusal
 * of either is said there, in the writer's words. The keeper speaks in one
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
import { ChevronRight } from "lucide-react";

import type { CycleAdjustPort } from "@/components/tugways/cycle-surface/cycle-adjust";
import { CycleArcLine } from "@/components/tugways/cycle-surface/cycle-arc-line";
import {
  cycleCardChevronName,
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
}

/** The sketch being read, and the seal it was raised from. */
interface Reading {
  letter: string;
  anchor: HTMLElement;
}

/** What a press picks: the open arcs, and whether the Shelve and Drop All row is open. */
interface RailPick {
  open: readonly string[];
  foot: boolean;
}

/** No arc open: one array, so an unchanged choice keeps its identity. */
const NONE_OPEN: readonly string[] = [];
const REST: RailPick = { open: NONE_OPEN, foot: false };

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
}: CycleRailProps): React.ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const wellRef = useRef<HTMLDivElement | null>(null);
  // Two readings of each choice. What is picked shows at once, on the tile,
  // the line and the chevron; what is drawn follows, at once with no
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
  // The chevron stands only while it has a row to open.
  const opens = mayShelve || dropAll !== null || refusal !== null;
  const foot = drawn.foot && opens;
  const [confirmUp, setConfirmUp] = useState(false);
  const confirming = confirmUp && dropAll !== null && foot;
  const shelving = mayShelve && !confirming;
  const pressChevron = (): void => {
    const now = pickedRef.current;
    pick({ ...now, foot: !now.foot });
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
  const footPicked = picked.foot && opens;
  return (
    <CycleHostPartsContext.Provider value={hostParts}>
      <div
        className="tug-cycle-rail"
        data-slot="cycle-surface"
        data-cycle={read.id}
        data-host="rail"
        ref={rootRef}
        onClick={pressCycle}
      >
        {/* What stays put while the cycle passes under: its name line. */}
        <div className="tug-cycle-rail-pin" data-slot="cycle-surface-pin">
          <div className="tug-cycle-rail-head" data-slot="cycle-surface-header">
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
            {opens ? (
              <button
                type="button"
                className="tug-cycle-rail-more"
                data-slot="cycle-rail-more"
                data-picked={footPicked || undefined}
                aria-expanded={footPicked}
                aria-label={cycleCardChevronName(read, footPicked)}
                onClick={pressChevron}
              >
                <span className="tug-cycle-rail-count" data-slot="cycle-surface-landed">
                  {cycleCountWords(read)}
                </span>
                <ChevronRight className="tug-cycle-rail-chevron" size={12} aria-hidden />
              </button>
            ) : (
              <span
                className="tug-cycle-rail-count tug-cycle-rail-tally"
                data-slot="cycle-surface-landed"
                title={read.landedText}
                aria-label={read.landedText}
              >
                {cycleCountWords(read)}
              </span>
            )}
          </div>
          {trouble !== undefined ? (
            <span className="tug-cycle-rail-keeper tug-cycle-surface-note" data-slot="cycle-rail-keeper" role="status">
              {trouble}
            </span>
          ) : null}
        </div>
        <CycleMapWell
          read={read}
          seen={seen}
          chosen={chosen}
          onPress={pressOnMap}
          onClear={pressGround}
          wellRef={wellRef}
        />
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
        {foot ? (
          <div className="tug-cycle-rail-foot" data-slot="cycle-rail-foot" data-confirming={confirming || undefined}>
            <div className="tug-cycle-rail-foot-row">
              {confirming ? (
                <span className="tug-cycle-rail-words" data-slot="cycle-surface-drop-all-words" role="status">
                  {cycleDropAllWords(dropAll)}
                </span>
              ) : null}
              {/* One press, and the cycle is out of view with nothing dropped. */}
              {shelving ? (
                <span data-slot="cycle-surface-shelve">
                  <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => onShelve?.()}>
                    Shelve
                  </TugPushButton>
                </span>
              ) : null}
              {dropAll !== null ? (
                <span className="tug-cycle-rail-drop-all" data-slot="cycle-surface-drop-all" data-confirming={confirming || undefined}>
                  <TugPushButton
                    size="2xs"
                    subtype="text"
                    emphasis={confirming ? "outlined" : "ghost"}
                    {...(confirming ? { role: "danger" } : {})}
                    onClick={pressDropAll}
                  >
                    Drop All
                  </TugPushButton>
                  {confirming ? (
                    <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => setConfirmUp(false)}>
                      Cancel
                    </TugPushButton>
                  ) : null}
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
