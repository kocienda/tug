/**
 * CycleMapped — one cycle on the Session card's shade: a pinned head, the
 * panels between, and a pinned foot.
 *
 * The head is the cycle's own, and the foot is the verbs of the arc in hand;
 * both stand on every page. Between them stand the panels the card's page
 * shows (`cycle-shade-pages.ts`): the map, the arc's line, its steps with the
 * notes it owes, and its links. Overview is the compact map alone; Work is
 * the arc in hand with no map; Map is the full-scale map, where a tile press
 * opens that arc under it and a second press closes it; Everything is the
 * shade as it was before pages. The card keeps the page it last showed, and
 * one that has kept none shows Work. Which arc is in hand, and whether it is
 * open, is the shade's own, so a page change keeps the user's place.
 *
 * The pager stands in the foot, between the next step and the icon verbs:
 * one dot per page, one stop in the Tab walk, Left and Right Arrow turning
 * the page. A press picks the page at once (its dot fills), and the page
 * turns at the beat's end through the host's `adjust` port, like any other
 * press: the new page slides in from the side its dot stands on, and the
 * shade moves to the new page's height in the one movement that starts in
 * that frame. The card keeps the page when it turns.
 *
 * The map stands in the part that stays put, whatever its scale: an arc
 * opened under it squeezes it as it always has, and the full-scale map is
 * held under a height of its own so a page never stands taller than the
 * shade can. Each page is as tall as what it holds, up to the shade's cap.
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
 * The foot pins the arc in hand's verbs at the bottom of the shade, whether
 * or not the arc is open, so the next step and every other verb stand in one
 * place on every page: the next step (Start, or the host's Stop or Resume) at
 * the leading edge and the rest at the trailing edge. A refused Drop is said
 * under it. A cycle with no arc in hand, or an arc with no verb, has no foot.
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
 * Laws: [L02] reads the drop refusal, an arc's record and the card's page
 *       through their hooks; [L06] which arc is on the line, whether it is
 *       open and which page is drawn are structure and are React state,
 *       while the selected tile, the current dot and the confirm's state are
 *       `data-*` and CSS, and the page's slide is an animation on the DOM;
 *       [L16] pairings declared;
 *       [L19] component authoring guide; [L20] reads the surface's
 *       `--tugx-cycle-surface-*` measures and sets no token of the map
 *       (placed by `CycleMapWell`), the line or the reading; [L31] a
 *       refused Drop All or Shelve says why under the header.
 *
 * @module components/tugways/cycle-surface/cycle-mapped
 */

import "./cycle-surface.css";
import "./cycle-mapped.css";

import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

import { NO_PICKS } from "@/components/tugways/cycle-map-layout";
import type { CycleAdjustPort } from "@/components/tugways/cycle-surface/cycle-adjust";
import { CYCLE_ADJUST_MOVE_MS } from "@/components/tugways/cycle-surface/cycle-adjust-model";
import { CycleArcLine, CycleArcVerbs, type CycleArcOpenShows } from "@/components/tugways/cycle-surface/cycle-arc-line";
import { CycleMapWell } from "@/components/tugways/cycle-surface/cycle-map-well";
import {
  cycleCountWords,
  cycleKeeperTrouble,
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
  cycleDropName,
  cycleMayShelve,
  type CycleRead,
  type CycleReadEntry,
} from "@/components/tugways/cycle-surface/cycle-read";
import {
  CYCLE_SHADE_DEFAULT_PAGE,
  cycleShadeOfferedPage,
  cycleShadePage,
  cycleShadePageKey,
  cycleShadeShownPages,
  cycleShadeShows,
  parseCycleShadePageSetting,
  readCycleShadePage,
  readCycleShadePagesRaw,
  subscribeCycleShadePage,
  writeCycleShadePage,
  type CycleShadePageName,
} from "@/components/tugways/cycle-surface/cycle-shade-pages";
import { CycleShadePager } from "@/components/tugways/cycle-surface/cycle-shade-pager";
import { CycleSketchPopover } from "@/components/tugways/cycle-surface/cycle-sketch";
import { animate } from "@/components/tugways/tug-animator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { useFocusTrap } from "@/components/tugways/use-focus-trap";
import { useArcRead } from "@/lib/arc-read-store";
import { CardIdContext } from "@/lib/card-id-context";
import { CycleNameAtom } from "@/components/tugways/cycle-name-atom";
import { CYCLE_ITSELF, useCycleDropRefusal } from "@/lib/cycle-drop";
import { useSyncExternalStore } from "@/lib/gesture-scope";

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
/** Past the line and everything its opening seats after it. */
const PAGER_ORDER = LINE_ORDER + 100;
/** How far a page that turns slides in from, in px. */
const PAGE_SLIDE_PX = 24;

/**
 * The shade's foot: the arc in hand's verbs with the pager after its next
 * step, and a refused Drop under them. With no arc in hand it is the pager
 * alone; empty, and drawn as nothing, when there is nothing.
 */
function CycleShadeFoot({
  entry,
  read,
  pager,
}: {
  entry: CycleReadEntry | null;
  read: CycleRead;
  pager: React.ReactNode;
}): React.ReactElement {
  const refusal = useCycleDropRefusal(read.id, entry !== null ? cycleDropName(entry) : "");
  return (
    <div className="tug-cycle-mapped-foot" data-slot="cycle-shade-foot">
      {entry !== null ? (
        <CycleArcVerbs entry={entry} read={read} pager={pager} />
      ) : pager !== null ? (
        <div className="tug-cycle-arc-verbs" data-slot="cycle-arc-verbs">
          {pager}
        </div>
      ) : null}
      {entry !== null && refusal !== null ? (
        <span className="tug-cycle-surface-note" data-slot="cycle-surface-drop-refused" role="status">
          {refusal}
        </span>
      ) : null}
    </div>
  );
}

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
  // The card's page, which enters through its store ([L02]); a card that
  // kept none shows Work.
  const cardId = useContext(CardIdContext);
  const pageKey = cardId !== null ? cycleShadePageKey(cardId) : null;
  const readPage = useCallback(() => (pageKey !== null ? readCycleShadePage(pageKey) : null), [pageKey]);
  const keptPage = useSyncExternalStore(subscribeCycleShadePage, readPage);
  // Two readings of one choice, as with the line: the dot picked shows at
  // once, and the page drawn follows at the beat's end. Both start at the
  // page the card kept.
  const [pagePicked, setPagePicked] = useState<CycleShadePageName>(() => keptPage ?? CYCLE_SHADE_DEFAULT_PAGE);
  const [pageDrawn, setPageDrawn] = useState<CycleShadePageName>(pagePicked);
  const pagePickedRef = useRef(pagePicked);
  const pageDrawnRef = useRef(pageDrawn);
  const pageSlot = useRef({}).current;
  // Which side the page drawn next slides in from: 1 from the right, -1 from
  // the left, 0 not at all.
  const slideRef = useRef(0);
  // Whether the shade's own turn drew the page it shows; a change from
  // elsewhere (the deck's setting, the kept page) is not one.
  const turnedRef = useRef(false);
  // The kept page changed from elsewhere: the shade turns to it, with no
  // slide. Its own turn writes the page it already draws, so this is still.
  useEffect(() => {
    if (keptPage === null || keptPage === pagePickedRef.current) return;
    pagePickedRef.current = keptPage;
    pageDrawnRef.current = keptPage;
    setPagePicked(keptPage);
    setPageDrawn(keptPage);
  }, [keptPage]);
  // The pages the deck offers, in its order. A kept page that is hidden shows
  // as the first page offered, and is still the card's for when it returns.
  const pagesRaw = useSyncExternalStore(subscribeCycleShadePage, readCycleShadePagesRaw);
  const pages = useMemo(() => cycleShadeShownPages(parseCycleShadePageSetting(pagesRaw)), [pagesRaw]);
  const offered = (name: CycleShadePageName): CycleShadePageName => cycleShadeOfferedPage(name, pages);
  const turnTo = (index: number): void => {
    const to = pages[index]?.name;
    if (to === undefined || to === offered(pagePickedRef.current)) return;
    pagePickedRef.current = to;
    setPagePicked(to);
    const draw = (): void => {
      const next = pagePickedRef.current;
      const was = offered(pageDrawnRef.current);
      if (next === was) return;
      const from = pages.findIndex((p) => p.name === was);
      const at = pages.findIndex((p) => p.name === next);
      slideRef.current = Math.sign(at - from);
      turnedRef.current = true;
      pageDrawnRef.current = next;
      setPageDrawn(next);
      if (pageKey !== null) writeCycleShadePage(pageKey, next);
    };
    if (adjust === undefined) draw();
    else adjust.hold(rootRef.current, draw, pageSlot);
  };
  // The page drawn slides in from the side its dot stands on, over the
  // shade's own movement. Only what the page holds moves: the head and the
  // foot stand still.
  useLayoutEffect(() => {
    const dir = slideRef.current;
    slideRef.current = 0;
    const root = rootRef.current;
    if (dir === 0 || root === null) return;
    const panels = root.querySelectorAll<HTMLElement>(
      ':scope > [data-slot="cycle-surface-pin"] > [data-slot="cycle-map-well"], :scope > [data-slot="cycle-surface-list"]',
    );
    for (const panel of panels) {
      animate(
        panel,
        [
          { transform: `translateX(${dir * PAGE_SLIDE_PX}px)`, opacity: 0 },
          { transform: "translateX(0)", opacity: 1 },
        ],
        { duration: CYCLE_ADJUST_MOVE_MS, easing: "cubic-bezier(0.2, 0, 0, 1)", key: "cycle-shade-page", fill: "none" },
      );
    }
  }, [pageDrawn]);
  const page = cycleShadePage(offered(pageDrawn));
  // What the shade shows changed from elsewhere: the setting hid the page it
  // drew, or took away the pager. The host measures it again, as it does
  // after a press; the shade's own turn already went through the port.
  const drawnKey = `${page.name}:${pages.length > 1}`;
  const drawnKeyRef = useRef(drawnKey);
  useLayoutEffect(() => {
    if (drawnKeyRef.current === drawnKey) return;
    drawnKeyRef.current = drawnKey;
    if (!turnedRef.current) adjust?.press(rootRef.current);
    turnedRef.current = false;
  }, [drawnKey, adjust]);
  const shows = cycleShadeShows(page, open);
  // What the arc's opening draws: the panels this page shows, and never its
  // verbs, which the foot pins.
  const opens = useMemo<CycleArcOpenShows>(
    () => ({ steps: shows.steps, links: shows.links, verbs: false }),
    [shows.steps, shows.links],
  );
  // The pager, where there is more than one page to turn to. It seats after
  // the line in the Tab walk.
  const pagerFocus = useMemo(() => (group !== undefined ? { group, order: seat + PAGER_ORDER } : undefined), [group, seat]);
  const pager =
    pages.length > 1 ? (
      <CycleShadePager
        pages={pages}
        current={offered(pagePicked)}
        onPick={turnTo}
        {...(pagerFocus !== undefined ? { focus: pagerFocus } : {})}
      />
    ) : null;
  return (
    <CycleHostPartsContext.Provider value={hostParts}>
      <div
        className="tug-cycle-mapped"
        data-slot="cycle-surface"
        data-cycle={read.id}
        data-host="shade"
        data-page={page.name}
        ref={rootRef}
      >
        {/* What stays put while the line's steps scroll: the head, and the map where it is shown. */}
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
          {shows.map ? (
            <CycleMapWell
              read={read}
              seen={seen}
              chosen={chosen}
              onPress={pressOnMap}
              onClear={pressGround}
              wellRef={wellRef}
              size={page.mapSize}
              {...(mapFocus !== undefined ? { focus: mapFocus } : {})}
            />
          ) : null}
        </div>
        <div className="tug-cycle-mapped-line" data-slot="cycle-surface-list">
          {!shows.line ? null : line !== null ? (
            <CycleArcLine
              key={line.key}
              entry={line}
              read={read}
              host="shade"
              open={open}
              picked={open || (picked.open && ahead?.key === line.key)}
              seen={seen}
              onPress={pressLine}
              shows={opens}
              {...(lineFocus !== undefined ? { focus: lineFocus } : {})}
            />
          ) : (
            <span className="tug-cycle-mapped-rest tug-cycle-surface-quiet" data-slot="cycle-mapped-rest">
              {cycleNoArcWords(read)}
            </span>
          )}
        </div>
        {/* The foot: the arc in hand's verbs, pinned on every page. */}
        {line !== null || pager !== null ? (
          <CycleShadeFoot key={line?.key ?? ""} entry={line} read={read} pager={pager} />
        ) : null}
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
