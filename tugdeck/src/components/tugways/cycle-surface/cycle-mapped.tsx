/**
 * CycleMapped — one cycle on the Session card's shade: the map, and one arc
 * line under it.
 *
 * The header is the cycle's name, then Shelve and Drop All, then how much has
 * landed as a count, then the chevron that lowers the shade, on the focus
 * seat the shade's frame keeps for it. Under it the map, `CycleMap` at its
 * compact size, whose numbers and letters sit at the scale of the shade's own
 * text, and wrapped to the shade's width, is the only drawing of the cycle:
 * every arc is a tile and every sketch a seal, and each is drawn once. The
 * map's leading pad is taken up, so its first mark starts on the gutter the
 * name and the line start on.
 *
 * Under the map is one line: the arc in hand, which is the session's own arc
 * first, then a running one, the first ready, the first waiting. A press on a
 * tile puts that arc on the line and opens its steps; a press on the tile of
 * the arc already on the line, or on the line, opens and closes them; a press
 * on the map's ground returns the line to the shade's rest. One arc is
 * selected at a time. A press on a seal raises that sketch's reading as a
 * popover hung from the seal, and leaves the line as it is.
 *
 * The rest is where the surface starts, drawn at once with no beat: the
 * session's own running arc open to its steps, or with none running the arc
 * in hand, closed. Its host mounts it afresh at each rise, so each rise
 * starts there.
 *
 * The map is the door to an arc that is not in hand, so every tile and seal
 * is a stop in the shade's Tab walk, after the header's controls and before
 * the line.
 *
 * Drop All takes two presses: the first replaces the header's spare room with
 * the words for what will be dropped, beside Drop All and Cancel, and Cancel,
 * Escape or a press anywhere else on the header puts it back. A refusal of
 * Drop All or Shelve is said under the header in the writer's words, and so
 * is the keeper's one caution line, when its last run failed or it could not
 * make a change.
 *
 * Click, then adjust: a press picks at once (the tile shows as selected) and
 * the line changes at the beat's end, through the host's `adjust` port, in
 * the frame the shade starts its one movement. With no port a press changes
 * the line at once. A sketch's reading changes no height and waits for
 * nothing.
 *
 * What the line shows and what a press does to it is in `cycle-lines.ts`.
 *
 * Laws: [L02] reads the drop refusal and an arc's record through their
 *       hooks; [L03] the map's lead is written in a layout effect, before
 *       paint; [L06] which arc is on the line and whether it is open are
 *       structure and are React state, while the selected tile, the map's
 *       lead and the confirm's state are `data-*`, a custom property and
 *       CSS; [L16] pairings declared; [L19] component authoring guide;
 *       [L20] reads the surface's `--tugx-cycle-surface-*` measures, owns
 *       `--tugx-cycle-mapped-lead`, and sets no token of the map, the line
 *       or the reading; [L31] a refused Drop All or Shelve says why under
 *       the header.
 *
 * @module components/tugways/cycle-surface/cycle-mapped
 */

import "./cycle-surface.css";
import "./cycle-mapped.css";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

import { CycleMap } from "@/components/tugways/cycle-map";
import { NO_PICKS } from "@/components/tugways/cycle-map-layout";
import type { CycleAdjustPort } from "@/components/tugways/cycle-surface/cycle-adjust";
import { CycleArcLine } from "@/components/tugways/cycle-surface/cycle-arc-line";
import {
  cycleCountWords,
  cycleKeeperTrouble,
  cycleMapLead,
  cycleNoArcWords,
  cycleShadeChosen,
  cycleShadeKeeps,
  cycleShadeLine,
  cycleShadeRest,
  pressCycleShadeGround,
  pressCycleShadeLine,
  pressCycleShadeTile,
  type CycleShadePick,
} from "@/components/tugways/cycle-surface/cycle-lines";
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
import { CycleSketchPopover } from "@/components/tugways/cycle-surface/cycle-sketch";
import { cycleMapMarks } from "@/components/tugways/cycle-surface/cycle-surface-view";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { useFocusTrap } from "@/components/tugways/use-focus-trap";
import { useArcRead } from "@/lib/arc-read-store";
import { CycleNameAtom } from "@/components/tugways/cycle-name-atom";
import { CYCLE_ITSELF, useCycleDropRefusal } from "@/lib/cycle-drop";

export interface CycleMappedProps {
  read: CycleRead;
  /** The keeper's changes someone has opened. It is the cycle's, so every surface shares it. */
  seen: ReadonlySet<string>;
  onSeen: (ids: readonly string[]) => void;
  /** An opened arc's verbs. They are the host's, and the arc's foot only places them. */
  verbs?: (entry: CycleReadEntry) => React.ReactNode;
  /** The host's own live body for an entry, standing where the opened arc's steps would. */
  body?: (entry: CycleReadEntry) => React.ReactNode;
  /** Lower the shade: the header's chevron. */
  onLower?: () => void;
  /**
   * The focus seat of the header's chevron, where the shade's frame gives it
   * one. The header's other controls, the map's marks and the line join the
   * same group after it.
   */
  lowerFocus?: { focusGroup?: string; focusOrder?: number } | null;
  /** Start an opened ready arc. Absent, its foot has no Start. */
  onStart?: (entry: CycleReadEntry) => void;
  /** Answer a sketch's proposal as a want of its own. */
  onProposal?: (letter: string, answer: CycleProposalAnswer) => void;
  /** Drop one item: an entry by its number, a sketch by its letter. Absent, nothing has Drop. */
  onDrop?: (item: string) => void;
  /** Drop all of the cycle that has not started. Absent, the header has no Drop All. */
  onDropAll?: () => void;
  /** Shelve the cycle: out of view, with nothing dropped. Absent, the header has no Shelve. */
  onShelve?: () => void;
  /** Open the session a chip names. Absent, a chip is not pressable. */
  onOpenSession?: (session: string) => void;
  /**
   * Holds what a press changes for a beat, so the line changes in the frame
   * the shade starts its one movement. Absent, a press changes it at once.
   */
  adjust?: CycleAdjustPort;
}

/** The sketch being read, and the seal it was raised from. */
interface Reading {
  letter: string;
  anchor: HTMLElement;
}

/** How far the header's other controls, the map and the line stand after the chevron's seat in the walk. */
const SHELVE_ORDER = 1;
const DROP_ALL_ORDER = 2;
const CANCEL_ORDER = 3;
const MAP_ORDER = 10;
/** Past every mark of the map, however many rows it wraps to. */
const LINE_ORDER = 1_000_000_000;

export function CycleMapped({
  read,
  seen,
  onSeen,
  verbs,
  body,
  onLower,
  lowerFocus,
  onStart,
  onProposal,
  onDrop,
  onDropAll,
  onShelve,
  onOpenSession,
  adjust,
}: CycleMappedProps): React.ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const wellRef = useRef<HTMLDivElement | null>(null);
  // Two readings of one choice. What is picked shows at once, as the selected
  // tile; what is drawn follows, at once with no adjusting host and at the
  // beat's end under one, so the line never changes under the pointer a beat
  // before the shade makes room for it.
  // Both start at the shade's rest, read once at mount: what the read does
  // after that moves nothing.
  const [rest] = useState<CycleShadePick>(() => cycleShadeRest(read));
  const [picked, setPicked] = useState<CycleShadePick>(rest);
  const [drawn, setDrawn] = useState<CycleShadePick>(rest);
  const pickedRef = useRef<CycleShadePick>(rest);
  // One slot for the line: a later press inside the beat takes the earlier
  // one's place, and the change it runs draws what is picked by then.
  const slot = useRef({}).current;
  const pick = (next: CycleShadePick): void => {
    const was = pickedRef.current;
    if (next.shown === was.shown && next.open === was.open) return;
    pickedRef.current = next;
    setPicked(next);
    const draw = (): void => setDrawn(pickedRef.current);
    if (adjust === undefined) draw();
    else adjust.hold(rootRef.current, draw, slot);
  };

  // The read moved under a picked arc: one the cycle no longer holds leaves
  // the line to the arc in hand.
  const kept = cycleShadeKeeps(read, drawn);
  useEffect(() => {
    if (kept === drawn) return;
    pickedRef.current = cycleShadeKeeps(read, pickedRef.current);
    setPicked(pickedRef.current);
    setDrawn(kept);
  }, [kept, drawn, read]);

  const line = cycleShadeLine(read, kept.shown);
  const open = kept.open && line !== null;
  // The arc the pick will put on the line. Its record is asked for at the
  // pick, so it is usually in hand when the line changes.
  const ahead = cycleShadeLine(read, picked.shown);
  useArcRead(
    read.projectDir,
    ahead?.arc ?? ahead?.name,
    ahead?.arcCreated,
    ahead !== null && picked.open && ahead.state !== "running",
  );
  const chosenKey = cycleShadeChosen(read, picked);
  const chosen = useMemo<ReadonlySet<string>>(() => (chosenKey !== null ? new Set([chosenKey]) : NO_PICKS), [chosenKey]);

  // A change of the keeper's is new until the arc it changed has been opened.
  const openKey = open ? line.key : null;
  useEffect(() => {
    if (openKey === null) return;
    const ids = read.keeper.acts.filter((a) => a.on === openKey && !seen.has(a.id)).map((a) => a.id);
    if (ids.length > 0) onSeen(ids);
  }, [openKey, read, seen, onSeen]);

  const hostParts = useMemo<CycleHostParts>(
    () => ({
      ...(verbs !== undefined ? { verbs } : {}),
      ...(body !== undefined ? { body } : {}),
      ...(onOpenSession !== undefined ? { onOpenSession } : {}),
      ...(onProposal !== undefined ? { onProposal } : {}),
      ...(onDrop !== undefined ? { onDrop } : {}),
      ...(onStart !== undefined ? { onStart } : {}),
    }),
    [verbs, body, onOpenSession, onProposal, onDrop, onStart],
  );

  // The map's marks, all from the read: each want's colour, the sketch each
  // follows, and the corner dot for a change nobody has opened, a proposal
  // waiting or a brief gone stale.
  const { tiles: mapTiles, sketches: mapSketches } = useMemo(() => cycleMapMarks(read, seen), [read, seen]);

  // A sketch's reading. It changes no height and waits for nothing, and it
  // leaves the line as it is.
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

  const pressOnMap = (key: string, _shift: boolean, el: HTMLElement): void => {
    const sketch = read.sketches.find((s) => s.key === key);
    if (sketch !== undefined) {
      setReading((was) => (was !== null && was.letter === sketch.letter ? null : { letter: sketch.letter, anchor: el }));
      return;
    }
    pick(pressCycleShadeTile(read, pickedRef.current, key));
  };
  const pressGround = (): void => pick(pressCycleShadeGround(read));
  const pressLine = (): void => pick(pressCycleShadeLine(pickedRef.current));

  // The map pads itself, and its first mark stands further in still when it
  // is a seal. The well takes that up, so the first mark starts on the
  // gutter. Read from the marks' own placement, which is inline, so nothing
  // is laid out to learn it.
  useLayoutEffect(() => {
    const well = wellRef.current;
    if (well === null) return;
    const lefts = [...well.querySelectorAll<HTMLElement>(".tug-cycle-map-tile, .tug-cycle-map-seal")]
      .map((el) => Number.parseFloat(el.style.left))
      .filter((left) => Number.isFinite(left));
    well.style.setProperty("--tugx-cycle-mapped-lead", `${cycleMapLead(lefts)}px`);
  });

  // Drop All, and its confirm. What it would drop is read from the cycle as
  // it stands, so a confirm left up over a cycle that changed names the
  // cycle's items now, and one over a cycle Drop All no longer applies to is
  // gone.
  const dropAll = onDropAll !== undefined ? cycleDropAllItems(read) : null;
  const [confirmUp, setConfirmUp] = useState(false);
  const confirming = confirmUp && dropAll !== null;
  // Shelve stands before Drop All, and gives way to its confirm.
  const shelving = onShelve !== undefined && !confirming && cycleMayShelve(read);
  // What the writer refused of the cycle itself: a Drop All or a Shelve.
  const refusal = useCycleDropRefusal(read.id, CYCLE_ITSELF);
  const pressDropAll = (): void => {
    if (!confirming) {
      setConfirmUp(true);
      return;
    }
    setConfirmUp(false);
    onDropAll?.();
  };
  // Escape takes the confirm down. While it is up it stands on the focus
  // mode stack, above the shade's own trap, so the Escape ladder spends the
  // press on it and the shade stays up for the next one. It is raised by a
  // pointer and has no stops to ring, so it engages no keyboard mode.
  useFocusTrap({ active: confirming, onEscapeDismiss: () => setConfirmUp(false), kbf: false });
  // A press on the header that is not on the confirm's own buttons.
  const pressHeader = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (!confirming) return;
    if (event.target instanceof Element && event.target.closest('[data-slot="cycle-surface-drop-all"]') !== null) return;
    setConfirmUp(false);
  };

  const trouble = cycleKeeperTrouble(read.keeper);
  const group = lowerFocus?.focusGroup;
  const seat = lowerFocus?.focusOrder ?? 0;
  const mapFocus = useMemo(() => (group !== undefined ? { group, order: seat + MAP_ORDER } : undefined), [group, seat]);
  const lineFocus = useMemo(() => (group !== undefined ? { group, order: seat + LINE_ORDER } : undefined), [group, seat]);
  return (
    <CycleHostPartsContext.Provider value={hostParts}>
      <div className="tug-cycle-mapped" data-slot="cycle-surface" data-cycle={read.id} data-host="shade" ref={rootRef}>
        {/* What stays put while the line's steps scroll: the header and the map. */}
        <div className="tug-cycle-mapped-pin" data-slot="cycle-surface-pin">
          <div
            className="tug-cycle-mapped-head"
            data-slot="cycle-surface-header"
            data-confirming={confirming || undefined}
            onClick={pressHeader}
          >
            <CycleNameAtom
              className="tug-cycle-mapped-name"
              data-slot="cycle-surface-name"
              title={read.name}
              id={read.id}
              name={read.name}
              projectDir={read.projectDir}
            />
            {confirming ? (
              <span className="tug-cycle-mapped-words" data-slot="cycle-surface-drop-all-words" role="status">
                {cycleDropAllWords(dropAll)}
              </span>
            ) : (
              <span className="tug-cycle-mapped-spacer" />
            )}
            {/* One press, and the cycle is out of view with nothing dropped. */}
            {shelving ? (
              <span className="tug-cycle-mapped-control" data-slot="cycle-surface-shelve">
                <TugPushButton
                  size="2xs"
                  subtype="text"
                  emphasis="ghost"
                  focusGroup={group}
                  focusOrder={seat + SHELVE_ORDER}
                  onClick={() => onShelve?.()}
                >
                  Shelve
                </TugPushButton>
              </span>
            ) : null}
            {/* Drop All holds its place across the two presses, so the second lands where the first did. */}
            {dropAll !== null ? (
              <span className="tug-cycle-mapped-control" data-slot="cycle-surface-drop-all" data-confirming={confirming || undefined}>
                <TugPushButton
                  size="2xs"
                  subtype="text"
                  emphasis={confirming ? "outlined" : "ghost"}
                  {...(confirming ? { role: "danger" } : {})}
                  focusGroup={group}
                  focusOrder={seat + DROP_ALL_ORDER}
                  onClick={pressDropAll}
                >
                  Drop All
                </TugPushButton>
                {confirming ? (
                  <TugPushButton
                    size="2xs"
                    subtype="text"
                    emphasis="ghost"
                    focusGroup={group}
                    focusOrder={seat + CANCEL_ORDER}
                    onClick={() => setConfirmUp(false)}
                  >
                    Cancel
                  </TugPushButton>
                ) : null}
              </span>
            ) : null}
            <span
              className="tug-cycle-mapped-count"
              data-slot="cycle-surface-landed"
              title={read.landedText}
              aria-label={read.landedText}
            >
              {cycleCountWords(read)}
            </span>
            <TugTooltip content="Lower the cycle">
              <TugPushButton
                size="xs"
                subtype="icon"
                emphasis="ghost"
                icon={<ChevronDown size={16} />}
                aria-label="Lower the cycle"
                focusGroup={group}
                focusOrder={lowerFocus?.focusOrder}
                onClick={() => onLower?.()}
              />
            </TugTooltip>
          </div>
          {refusal !== null ? (
            <span className="tug-cycle-surface-note" data-slot="cycle-surface-refused" role="status">
              {refusal}
            </span>
          ) : null}
          {trouble !== undefined ? (
            <span className="tug-cycle-surface-note" data-slot="cycle-mapped-keeper" role="status">
              {trouble}
            </span>
          ) : null}
          <div className="tug-cycle-mapped-well" data-slot="cycle-mapped-well" ref={wellRef}>
            <CycleMap
              className="tug-cycle-surface-map"
              tiles={mapTiles}
              sketches={mapSketches}
              wrap
              size="compact"
              chosen={chosen}
              onPress={pressOnMap}
              onClear={pressGround}
              {...(mapFocus !== undefined ? { focus: mapFocus } : {})}
            />
          </div>
        </div>
        <div className="tug-cycle-mapped-line" data-slot="cycle-surface-list">
          {line !== null ? (
            <CycleArcLine
              key={line.key}
              entry={line}
              read={read}
              host="shade"
              open={open}
              picked={open || (picked.open && ahead?.key === line.key)}
              seen={seen}
              onPress={pressLine}
              {...(lineFocus !== undefined ? { focus: lineFocus } : {})}
            />
          ) : (
            <span className="tug-cycle-mapped-rest tug-cycle-surface-quiet" data-slot="cycle-mapped-rest">
              {cycleNoArcWords(read)}
            </span>
          )}
        </div>
        <CycleSketchPopover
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
