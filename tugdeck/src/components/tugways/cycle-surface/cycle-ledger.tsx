/**
 * CycleLedger — one cycle on the Cycles & Arcs sidebar card: a ledger of two
 * lines.
 *
 * Line one is the cycle: its name, its project, each sketch as a seal, and
 * how much has landed as a count with a chevron. Under it are the arcs in
 * hand, one line each. The count and chevron are one control: a press shows
 * a line for every arc, landed and dropped ones included, and a second press
 * returns to the arcs in hand. Whether a cycle is opened is held for as long
 * as the card is open and is stored nowhere.
 *
 * Cycles stand on the card's own ground, parted by a hairline. There is no
 * map, no strip and no box inside a box: the map is the shade's.
 *
 * A press on an arc's line opens its steps and its foot, and one arc is open
 * at a time in a cycle. A press on a seal raises that sketch's reading beside
 * the sidebar, at full size, and changes nothing else. An arc with no line of
 * its own that needs the user, or that is running, is a dot on the chevron.
 *
 * Shelve and Drop All are one quiet row at the foot of an opened cycle, and
 * a two-line cycle shows neither. Drop All takes two presses: the first
 * replaces the row with the words for what will be dropped beside Drop All
 * and Cancel, and Cancel, Escape or a press anywhere else on the cycle puts
 * the row back. A refusal of either is said there, in the writer's words.
 *
 * The keeper speaks in one caution line under the cycle's own, and only when
 * its last run failed or it could not make a change.
 *
 * Click, then adjust: a press picks at once (the line and the chevron show
 * it) and the lines change at the beat's end, through the host's `adjust`
 * port, in the frame the card starts its one movement. The cycle's own line
 * holds the top of the card's scroller while the cycle's lines pass under
 * it, so an opened arc is led to just under it. With no port a press changes
 * the lines at once.
 *
 * What the lines, the count and the caution line say is in `cycle-lines.ts`.
 *
 * Laws: [L02] reads no store but through hooks; [L06] which lines are drawn
 *       and what is open are structure and are React state, while the pick,
 *       the dot's kind and a raised reading are `data-*` and CSS; [L16]
 *       pairings declared; [L19] component authoring guide; [L20] reads the
 *       surface's `--tugx-cycle-surface-*` measures, sets the seal's size on
 *       its own line, and sets no colour of any child; [L31] a refused Drop
 *       All or Shelve says why where the control stands.
 *
 * @module components/tugways/cycle-surface/cycle-ledger
 */

import "./cycle-surface.css";
import "./cycle-ledger.css";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";

import type { CycleAdjustPort } from "@/components/tugways/cycle-surface/cycle-adjust";
import { CycleArcLine } from "@/components/tugways/cycle-surface/cycle-arc-line";
import {
  cycleChevronDot,
  cycleChevronName,
  cycleCountWords,
  cycleKeeperTrouble,
  cycleLedgerKeeps,
  cycleLedgerLines,
  cycleLedgerOpensMore,
  cycleLedgerPress,
  cycleNoArcWords,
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
import { CycleSketchSeal, CycleSketchSide } from "@/components/tugways/cycle-surface/cycle-sketch";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useFocusTrap } from "@/components/tugways/use-focus-trap";
import { CycleNameAtom } from "@/components/tugways/cycle-name-atom";
import { CYCLE_ITSELF, useCycleDropRefusal } from "@/lib/cycle-drop";

export interface CycleLedgerProps {
  read: CycleRead;
  /**
   * Every arc has a line from the start, with the housekeeping row, and the
   * count stands alone with no chevron, because it has nothing to open: a
   * closed cycle's record.
   * @selector [data-all]
   * @default false
   */
  whole?: boolean;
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
  /** Drop all of the cycle that has not started. Absent, an opened cycle has no Drop All. */
  onDropAll?: () => void;
  /** Shelve the cycle: out of view, with nothing dropped. Absent, an opened cycle has no Shelve. */
  onShelve?: () => void;
  /** Open the session a chip names. Absent, a chip is not pressable. */
  onOpenSession?: (session: string) => void;
  /**
   * Holds what a press changes for a beat, so the lines change in the frame
   * the card starts its one movement. Absent, a press changes them at once.
   */
  adjust?: CycleAdjustPort;
}

/** The sketch being read, and the seal it was raised from. */
interface Reading {
  letter: string;
  anchor: HTMLElement;
}

/** No arc open: one array, so an unchanged choice keeps its identity. */
const NONE_OPEN: readonly string[] = [];

export function CycleLedger({
  read,
  whole: wholeAlways = false,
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
}: CycleLedgerProps): React.ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Two readings of each choice. What is picked shows at once, on the chevron
  // and on the pressed line; what is drawn follows, at once with no adjusting
  // host and at the beat's end under one, so the lines never move under the
  // pointer a beat before the card makes room for them.
  const [allPicked, setAllPicked] = useState(false);
  const [all, setAll] = useState(false);
  const [chosen, setChosen] = useState<readonly string[]>(NONE_OPEN);
  const [opened, setOpened] = useState<readonly string[]>(NONE_OPEN);
  const pickedRef = useRef<{ all: boolean; open: readonly string[] }>({ all: false, open: NONE_OPEN });
  // One slot for everything this cycle holds: a later press inside the beat
  // takes the earlier one's place, and the change it runs draws the whole of
  // what is picked by then.
  const slot = useRef({}).current;
  const pick = (next: { all: boolean; open: readonly string[] }): void => {
    pickedRef.current = next;
    setAllPicked(next.all);
    setChosen(next.open);
    const draw = (): void => {
      setAll(pickedRef.current.all);
      setOpened(pickedRef.current.open);
    };
    if (adjust === undefined) draw();
    else adjust.hold(rootRef.current, draw, slot);
  };
  const pressChevron = (): void => {
    const now = pickedRef.current;
    const nextAll = !now.all;
    pick({ all: nextAll, open: cycleLedgerKeeps(cycleLedgerLines(read, nextAll), now.open) });
  };
  const pressArc = (key: string, extend: boolean): void => {
    const now = pickedRef.current;
    pick({ all: now.all, open: cycleLedgerPress(now.open, key, extend) });
  };

  // A whole ledger shows what the chevron would, from the start.
  const whole = all || wholeAlways;
  const lines = cycleLedgerLines(read, whole);
  // The read moved under the open arcs: an arc that lost its line is closed.
  const kept = cycleLedgerKeeps(lines, opened);
  useEffect(() => {
    if (kept === opened) return;
    // A pick made since is left to land at its beat, less any arc that lost its line.
    const picked = pickedRef.current.open === opened ? kept : cycleLedgerKeeps(lines, pickedRef.current.open);
    pickedRef.current = { ...pickedRef.current, open: picked };
    setChosen(picked);
    setOpened(kept);
  }, [kept, opened, lines]);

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
  const pressSeal = (letter: string, el: HTMLElement): void =>
    setReading((was) => (was !== null && was.letter === letter ? null : { letter, anchor: el }));
  // Another sketch read from the reading hangs from its own seal.
  const readSketch = (letter: string): void => {
    const seal = rootRef.current?.querySelector<HTMLElement>(`[data-slot="cycle-sketch-seal"][data-letter="${letter}"]`);
    if (seal != null) setReading({ letter, anchor: seal });
  };
  // A sketch that left the cycle takes its reading with it.
  useLayoutEffect(() => {
    if (reading !== null && readingSketch === null) setReading(null);
  }, [reading, readingSketch]);

  // Drop All, and its confirm. What it would drop is read from the cycle as
  // it stands, so a confirm left up over a cycle that changed names the
  // cycle's items now, and one over a cycle Drop All no longer applies to is
  // gone.
  const dropAll = onDropAll !== undefined ? cycleDropAllItems(read) : null;
  const [confirmUp, setConfirmUp] = useState(false);
  const confirming = confirmUp && dropAll !== null && whole;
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
  const chevronDot = cycleChevronDot(read, seen, lines);
  const housekeeping = whole && (shelving || dropAll !== null || refusal !== null);
  // The chevron is a control only while pressing it changes what shows:
  // more arcs than the ones in hand, or the Shelve and Drop All row. A cycle
  // whose one arc is running has neither, and its count stands alone.
  const opens =
    cycleLedgerOpensMore(read) ||
    (onShelve !== undefined && cycleMayShelve(read)) ||
    dropAll !== null ||
    refusal !== null;
  return (
    <CycleHostPartsContext.Provider value={hostParts}>
      <div
        className="tug-cycle-ledger"
        data-slot="cycle-surface"
        data-cycle={read.id}
        data-host="rail"
        data-all={whole || undefined}
        ref={rootRef}
        onClick={pressCycle}
      >
        {/* What stays put while the cycle's lines pass under: its own line. */}
        <div className="tug-cycle-ledger-pin" data-slot="cycle-surface-pin">
          <div className="tug-cycle-ledger-head" data-slot="cycle-surface-header">
            <CycleNameAtom
              className="tug-cycle-ledger-name"
              data-slot="cycle-surface-name"
              title={read.name}
              id={read.id}
              name={read.name}
              projectDir={read.projectDir}
            />
            {read.project !== undefined ? (
              <span className="tug-cycle-ledger-project" data-slot="cycle-surface-project" title={read.project}>
                {read.project}
              </span>
            ) : null}
            <span className="tug-cycle-ledger-seals" data-slot="cycle-ledger-seals">
              {read.sketches.map((sketch) => (
                <CycleSketchSeal
                  key={sketch.letter}
                  sketch={sketch}
                  read={read}
                  seen={seen}
                  reading={reading?.letter === sketch.letter}
                  onPress={pressSeal}
                />
              ))}
            </span>
            {wholeAlways || (!opens && !allPicked) ? (
              // Every arc has a line already, or opening would show nothing
              // more, so the count has nothing to open.
              <span className="tug-cycle-ledger-count tug-cycle-ledger-tally" data-slot="cycle-surface-landed">
                {cycleCountWords(read)}
              </span>
            ) : (
              <button
                type="button"
                className="tug-cycle-ledger-all"
                data-slot="cycle-ledger-all"
                data-picked={allPicked || undefined}
                aria-expanded={allPicked}
                aria-label={cycleChevronName(read, allPicked)}
                onClick={pressChevron}
              >
                {chevronDot !== undefined ? (
                  <span className="tug-cycle-ledger-dot" data-kind={chevronDot} aria-hidden="true" />
                ) : null}
                <span className="tug-cycle-ledger-count" data-slot="cycle-surface-landed">
                  {cycleCountWords(read)}
                </span>
                <ChevronRight className="tug-cycle-ledger-chevron" size={12} aria-hidden />
              </button>
            )}
          </div>
          {trouble !== undefined ? (
            <span className="tug-cycle-ledger-keeper tug-cycle-surface-note" data-slot="cycle-ledger-keeper" role="status">
              {trouble}
            </span>
          ) : null}
        </div>
        <div className="tug-cycle-ledger-lines" data-slot="cycle-surface-list">
          {lines.length > 0 ? (
            lines.map((entry) => (
              <CycleArcLine
                key={entry.key}
                entry={entry}
                read={read}
                host="rail"
                open={opened.includes(entry.key)}
                picked={chosen.includes(entry.key)}
                seen={seen}
                onPress={pressArc}
              />
            ))
          ) : (
            <span className="tug-cycle-ledger-rest tug-cycle-surface-quiet" data-slot="cycle-ledger-rest">
              {cycleNoArcWords(read)}
            </span>
          )}
        </div>
        {housekeeping ? (
          <div className="tug-cycle-ledger-foot" data-slot="cycle-ledger-foot" data-confirming={confirming || undefined}>
            <div className="tug-cycle-ledger-foot-row">
              {confirming ? (
                <span className="tug-cycle-ledger-words" data-slot="cycle-surface-drop-all-words" role="status">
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
                <span className="tug-cycle-ledger-drop-all" data-slot="cycle-surface-drop-all" data-confirming={confirming || undefined}>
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
