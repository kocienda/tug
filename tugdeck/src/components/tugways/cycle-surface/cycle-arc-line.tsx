/**
 * CycleArcLine — one arc of a cycle as one line, and what a press on it opens.
 *
 * The line is the arc's number, its title, and how it stands: a running arc's
 * complete track with its phase and fraction, or a word for any other state.
 * On the sidebar card a line that ends in the track has no room for a title,
 * so the title is the line's tooltip and accessible name and heads what the
 * line opens. A thing that needs the user is a dot by the number, and its
 * words are inside.
 *
 * A press opens three parts, laid out the same on both hosts and stepped in
 * to stand under the arc's title. First the work: the arc's steps. Then what
 * the arc is made of: a named row each for the arc, the session running it
 * and the brief. Last the verbs, a row of their own: the next step (the
 * host's Stop or Resume, or Start on a ready arc) at the leading edge with
 * its icon and word, and every other verb at the trailing edge, the host's
 * as icons that open into their words under the pointer, and Drop on an arc
 * that has not started. Between the work and the rest, and only when there
 * is one: the gate the user owes, a stale-brief note, the sentence for an
 * arc no list named, and the keeper's account. An arc with no steps yet
 * says where it stands in one sentence instead.
 *
 * On the shade the verbs are not in the opening: the shade pins them in its
 * own foot (`CycleArcVerbs`), under whichever of its pages is showing, and
 * the shade says which other parts the opening draws (`shows`). Where both
 * fit, the work stands at the leading edge and a panel holds the trailing
 * edge behind a divider: what the arc is made of, unnamed. The panel is as
 * wide as its contents, up to 45% of the width, until the divider is moved: dragged, or stepped with the arrow
 * keys, it sets the panel's share, which the card keeps
 * (`cycle-arc-split.ts`), and a double press gives the contents back their
 * width. Narrower than that the shade lays the opening as the sidebar card
 * does, one column with each link named. The brief's name is a size smaller
 * on the shade and cut in the middle, so its `-brief.md` end stays in view.
 *
 * A host may hold a live body for an entry (the shade does, for the arc its
 * own session runs): it stands where the steps would, and the line above it
 * and the foot under it are drawn as for any other arc, so the arc's title
 * and track are drawn once.
 *
 * A host that authors a Tab walk seats the line in it with `focus`.
 *
 * Both cycle surfaces mount this one part, so a feature added to an arc's
 * line or to what it opens appears on both. Which arcs have a line, which is
 * open, and when the opening shows are the surface's; the line draws what it
 * is told. What the line and its opening decide is in `cycle-lines.ts`.
 *
 * The root wears the attributes the surface's row has always worn
 * (`data-slot="cycle-surface-asset"`, `data-asset`, `data-open`,
 * `data-awaiting`), so the host's one movement finds an open arc, and waits
 * for its record, as it does today.
 *
 * Laws: [L02] reads the arc's record and a drop's refusal through their
 *       hooks; [L06] state, host, openness and the dot's kind are `data-*`
 *       and CSS; [L16] pairings declared; [L19] component authoring guide;
 *       [L20] reads the surface's `--tugx-cycle-surface-*` measures and sets
 *       no token of the track, the marks, the atoms or the step list;
 *       [L31] a Drop that is refused says why under the foot. The shade's
 *       divider: [L02] the card's share enters through
 *       `useSyncExternalStore`; [L06] a drag writes the share to the DOM
 *       and never to React state, and the store once, on release.
 *
 * @module components/tugways/cycle-surface/cycle-arc-line
 */

import "./cycle-surface.css";
import "./cycle-arc-line.css";

import React from "react";

import { ArcLifecycleLine } from "@/components/tugways/arc-lifecycle-line";
import { ArcVerbRowInsertContext } from "@/components/tugways/arc-verb-row";
import { ArcStepItems } from "@/components/tugways/arc-step-list";
import {
  clearCycleArcSplit,
  cycleArcSplitAt,
  cycleArcSplitKey,
  cycleArcSplitKeyStep,
  readCycleArcSplit,
  subscribeCycleArcSplit,
  writeCycleArcSplit,
} from "@/components/tugways/cycle-surface/cycle-arc-split";
import { CycleEntryMark } from "@/components/tugways/cycle-entry-mark";
import { CycleStartButton } from "@/components/tugways/cycle-surface/cycle-start-button";
import {
  cycleArcFootAtoms,
  cycleArcNotes,
  cycleArcStandsWords,
  cycleLineDot,
  cycleLineMark,
  cycleLineMuted,
  cycleLineShowsTitle,
  cycleLineTitle,
  type CycleLinesHost,
} from "@/components/tugways/cycle-surface/cycle-lines";
import {
  CycleHostPartsContext,
  CycleKeeperBlocks,
  CycleSessionChip,
} from "@/components/tugways/cycle-surface/cycle-parts";
import {
  cycleDropName,
  cycleMayDrop,
  type CycleRead,
  type CycleReadEntry,
} from "@/components/tugways/cycle-surface/cycle-read";
import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import { arcReading } from "@/components/tugways/tug-arc-track";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugPopupListFrame, TugPopupListScroller } from "@/components/tugways/tug-popup-list";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { captureSet } from "@/components/tugways/focus-act";
import { useFocusable } from "@/components/tugways/use-focusable";
import { useArcRead, type ArcRecord } from "@/lib/arc-read-store";
import { CardIdContext } from "@/lib/card-id-context";
import type { ArcStep } from "@/lib/changeset-types";
import { useCycleDropRefusal } from "@/lib/cycle-drop";
import { useSyncExternalStore } from "@/lib/gesture-scope";

export interface CycleArcLineProps {
  entry: CycleReadEntry;
  read: CycleRead;
  /**
   * The surface drawing the line. The card gives a running arc's line to its
   * track; the shade has room for the title beside it.
   * @selector [data-host="rail"] | [data-host="shade"]
   */
  host: CycleLinesHost;
  /**
   * Whether what the arc opens to is shown.
   * @selector [data-open]
   */
  open: boolean;
  /**
   * Picked: the press has landed and the opening may wait a beat for the
   * host. The arc's record is asked for from the pick.
   * @selector [data-chosen]
   * @default false
   */
  picked?: boolean;
  /** The keeper changes somebody has already opened: they draw no dot. */
  seen: ReadonlySet<string>;
  /** A press on the line, with the arc's key and whether Shift was held. */
  onPress: (key: string, extend: boolean) => void;
  /**
   * The focus group the line joins, and its order there. Absent, the line is
   * a native focus stop only.
   */
  focus?: { group: string; order: number };
  /** Which parts the opening draws. Absent, every part. */
  shows?: CycleArcOpenShows;
}

/**
 * Which parts of an arc's opening are drawn: the work (its steps, or the
 * host's live body, with the notes the arc owes), what it is made of (the
 * arc, its session and its brief), and its verbs. A host that places the
 * verbs elsewhere, as the shade does in its foot, leaves them out here.
 */
export interface CycleArcOpenShows {
  steps: boolean;
  links: boolean;
  verbs: boolean;
}

/** Every part of the opening, as the sidebar card draws it. */
export const CYCLE_ARC_OPEN_ALL: CycleArcOpenShows = { steps: true, links: true, verbs: true };

/** How an arc stands, at the trailing edge of its line. */
function Mark({ entry }: { entry: CycleReadEntry }): React.ReactElement {
  const mark = cycleLineMark(entry);
  if (mark.kind === "track") {
    const current = mark.track.steps?.current ?? null;
    const step = current !== null ? (entry.steps[current - 1]?.title ?? null) : null;
    return (
      <span className="tug-cycle-arc-mark" data-kind="track">
        <ArcLifecycleLine model={mark.track} stepTitle={step} align="start" />
      </span>
    );
  }
  if (mark.kind === "words") {
    return (
      <span className="tug-cycle-arc-mark tug-cycle-arc-words" data-kind="words">
        {mark.text}
      </span>
    );
  }
  return (
    <span className="tug-cycle-arc-mark" data-kind="state">
      <CycleEntryMark state={mark.state} size="row" name={entry.arc ?? entry.title} />
    </span>
  );
}

export function CycleArcLine({
  entry,
  read,
  host,
  open,
  picked = false,
  seen,
  onPress,
  focus,
  shows = CYCLE_ARC_OPEN_ALL,
}: CycleArcLineProps): React.ReactElement {
  const stopId = React.useId();
  useFocusable({ id: stopId, group: focus?.group ?? "", order: focus?.order ?? 0, register: focus !== undefined });
  const title = cycleLineTitle(entry);
  const titled = cycleLineShowsTitle(entry, host);
  const dot = cycleLineDot(read, seen, entry);
  // Every arc opens to its steps. A running one has them on the frame; any
  // other asks for its record, which for an ended arc is its archive. It is
  // asked for at the pick, so it is usually in hand when the opening shows.
  const arcName = entry.arc ?? entry.name;
  const record = useArcRead(read.projectDir, arcName, entry.arcCreated, (open || picked) && entry.state !== "running");
  const steps = entry.state === "running" ? entry.steps : (record?.steps ?? []);
  // A line with no title is named by its title and how the arc stands.
  const named =
    titled || entry.track === null ? undefined : `${entry.n}. ${title}, ${arcReading(entry.track).word}`;
  return (
    <div
      className="tug-cycle-arc"
      data-slot="cycle-surface-asset"
      data-asset={entry.key}
      data-kind="entry"
      data-host={host}
      data-state={entry.state}
      data-muted={cycleLineMuted(entry) || undefined}
      data-chosen={picked || undefined}
      data-open={open || undefined}
      // Open and still waiting on a record it asked for: its height is not
      // yet its own. An arc with no name to ask by waits on nothing.
      data-awaiting={(open && entry.state !== "running" && arcName !== undefined && record === undefined) || undefined}
    >
      <button
        type="button"
        className="tug-cycle-arc-line"
        data-slot="cycle-arc-line"
        aria-expanded={open}
        data-tug-focusable={focus !== undefined ? stopId : undefined}
        aria-label={named}
        title={titled ? undefined : title}
        onClick={(event) => onPress(entry.key, event.shiftKey)}
      >
        <span className="tug-cycle-arc-number">
          {entry.n}
          {dot !== undefined ? <span className="tug-cycle-arc-dot" data-kind={dot} aria-hidden="true" /> : null}
        </span>
        {titled ? (
          <span className="tug-cycle-arc-title" data-slot="cycle-arc-title">
            {title}
          </span>
        ) : null}
        <Mark entry={entry} />
      </button>
      {open ? (
        <CycleArcOpen
          entry={entry}
          read={read}
          host={host}
          headed={!titled}
          steps={steps}
          record={record}
          shows={shows}
          {...(focus !== undefined ? { focus } : {})}
        />
      ) : null}
    </div>
  );
}

/** The custom property the panel's share is written to, on the room. */
const SPLIT_PROPERTY = "--tugx-cycle-arc-split";

/** The panel's share of the room, as laid out now, or null when it is not beside. The panel is the links' cell. */
function measuredSplit(room: HTMLElement): number | null {
  const panel = room.querySelector<HTMLElement>(":scope > .tug-cycle-arc-foot > .tug-cycle-arc-about");
  const width = room.getBoundingClientRect().width;
  if (panel === null || width <= 0 || getComputedStyle(room).display !== "grid") return null;
  return panel.getBoundingClientRect().width / width;
}

/**
 * Write a share to the room, or take it away so the panel is as wide as its
 * contents, and say on the divider where it stands. DOM only ([L06]).
 */
function applySplit(room: HTMLElement, share: number | null): void {
  if (share === null) {
    room.style.removeProperty(SPLIT_PROPERTY);
    delete room.dataset.split;
  } else {
    room.style.setProperty(SPLIT_PROPERTY, String(share));
    room.dataset.split = "set";
  }
  const divider = room.querySelector<HTMLElement>(":scope > .tug-cycle-arc-divider");
  if (divider === null) return;
  const now = share ?? measuredSplit(room);
  if (now === null) divider.removeAttribute("aria-valuenow");
  else divider.setAttribute("aria-valuenow", String(Math.round(now * 100)));
}

interface CycleArcDividerProps {
  roomRef: React.RefObject<HTMLDivElement | null>;
  /** The card's key for the share, or null where there is no card to keep it. */
  splitKey: string | null;
  /** The card's stored share, or null for the panel's own width. */
  split: number | null;
  /** The line's seat in the host's Tab walk: the divider takes the next one. */
  focus?: { group: string; order: number };
}

/**
 * The line between the steps and the shade's panel. Dragged with the
 * pointer, or stepped with Left and Right Arrow, it sets the panel's share;
 * a double press gives the panel back its own width. The share is written to
 * the DOM as it moves and kept for the card once, when it is let go.
 */
function CycleArcDivider({ roomRef, splitKey, split, focus }: CycleArcDividerProps): React.ReactElement {
  // A step for Left or Right, kept for the card; false for any other key.
  const step = React.useCallback(
    (key: string): boolean => {
      const room = roomRef.current;
      if (room === null) return false;
      const from = split ?? measuredSplit(room);
      if (from === null) return false;
      const next = cycleArcSplitKeyStep(key, from, room.getBoundingClientRect().width);
      if (next === null) return false;
      applySplit(room, next);
      if (splitKey !== null) writeCycleArcSplit(splitKey, next);
      return true;
    },
    [roomRef, splitKey, split],
  );
  // In a host's Tab walk the engine routes keys to the key view, so the
  // divider is a stop there that captures its axis (Left and Right) from the
  // spatial plane and takes them as delegated keys. Outside one, it is a
  // native focus stop and hears its own keydown.
  const stopId = React.useId();
  const { focusableRef } = useFocusable({
    id: stopId,
    group: focus?.group ?? "",
    order: (focus?.order ?? 0) + 1,
    register: focus !== undefined,
    behavior: () => ({
      container: "none",
      captures: captureSet(["ArrowLeft", "ArrowRight"]),
      onKey: (event) => step(event.key),
    }),
  });
  const onPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const room = roomRef.current;
      if (room === null) return;
      const rect = room.getBoundingClientRect();
      if (rect.width <= 0) return;
      event.preventDefault();
      const divider = event.currentTarget;
      // Where in the divider the pointer took it: the panel's leading edge
      // follows the pointer at that distance, so the line stays under the
      // pointer rather than jumping by half the divider's width.
      const grab = divider.getBoundingClientRect().right - event.clientX;
      divider.setPointerCapture(event.pointerId);
      divider.focus({ preventScroll: true });
      let share: number | null = null;
      const onMove = (move: PointerEvent): void => {
        share = cycleArcSplitAt(move.clientX + grab, rect.left, rect.right);
        applySplit(room, share);
      };
      const onUp = (): void => {
        divider.removeEventListener("pointermove", onMove);
        divider.removeEventListener("pointerup", onUp);
        divider.removeEventListener("pointercancel", onUp);
        if (share !== null && splitKey !== null) writeCycleArcSplit(splitKey, share);
      };
      divider.addEventListener("pointermove", onMove);
      divider.addEventListener("pointerup", onUp);
      divider.addEventListener("pointercancel", onUp);
    },
    [roomRef, splitKey],
  );
  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (focus === undefined && step(event.key)) event.preventDefault();
    },
    [focus, step],
  );
  const onDoubleClick = React.useCallback(() => {
    const room = roomRef.current;
    if (room === null) return;
    applySplit(room, null);
    if (splitKey !== null) clearCycleArcSplit(splitKey);
  }, [roomRef, splitKey]);
  return (
    <div
      ref={focusableRef}
      className="tug-cycle-arc-divider"
      data-slot="cycle-arc-divider"
      role="separator"
      aria-orientation="vertical"
      aria-label="Divider between the steps and the arc's panel"
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={onDoubleClick}
    />
  );
}

export interface CycleArcOpenProps {
  entry: CycleReadEntry;
  read: CycleRead;
  /**
   * The surface drawing the opening. The shade stands the links and verbs in
   * a panel beside the steps where both fit; the card keeps one column.
   * @selector .tug-cycle-arc-open[data-host="rail"] | .tug-cycle-arc-open[data-host="shade"]
   */
  host: CycleLinesHost;
  /** Head the opening with the arc's title, for a line that draws none. */
  headed: boolean;
  /** The arc's steps: a running arc's from the frame, any other's from its record. */
  steps: readonly ArcStep[];
  /** The arc's record, once the server has answered for it. */
  record: ArcRecord | undefined;
  /** The line's seat in the host's Tab walk, which the shade's divider follows. */
  focus?: { group: string; order: number };
  /** Which parts the opening draws. Absent, every part. */
  shows?: CycleArcOpenShows;
}

/**
 * An arc's verbs, one row: the next step (Start on a ready arc, or the host's
 * Stop or Resume) at the leading edge, and every other verb at the trailing
 * edge, Drop last on an arc that has not started. Nothing at all when the arc
 * has no verb. The sidebar card draws it at the foot of an opened arc; the
 * shade pins it in its own foot, for the arc in hand.
 *
 * The shade's foot stands its pager (`pager`) after the next step: after
 * Start, or inside the host's own verb row after its Stop or Resume, which
 * the row draws through `ArcVerbRowInsertContext`. With no verb before it,
 * the pager leads; with no verb at all, the row is the pager alone.
 */
export function CycleArcVerbs({
  entry,
  read,
  pager = null,
}: {
  entry: CycleReadEntry;
  read: CycleRead;
  /** What stands after the next step: the shade's pager. Absent, nothing. */
  pager?: React.ReactNode;
}): React.ReactElement | null {
  const { verbs, onStart, onDrop } = React.useContext(CycleHostPartsContext);
  const verbRow = verbs?.(entry);
  const hosted = verbRow !== null && verbRow !== undefined && verbRow !== false;
  const start = entry.state === "ready" && onStart !== undefined;
  const drop = cycleMayDrop(entry) && onDrop !== undefined;
  const stood = pager !== null && pager !== undefined && pager !== false;
  if (!start && !hosted && !drop && !stood) return null;
  // The pager follows Start; else the host's row stands it after its own
  // next step; else it leads.
  const inRow = stood && !start && hosted;
  return (
    <div className="tug-cycle-arc-verbs" data-slot="cycle-arc-verbs">
      {start ? <CycleStartButton entry={entry} read={read} onStart={onStart} /> : null}
      {stood && !inRow ? pager : null}
      {hosted ? (
        <div className="tug-cycle-arc-verbs-host">
          {inRow ? <ArcVerbRowInsertContext.Provider value={pager}>{verbRow}</ArcVerbRowInsertContext.Provider> : verbRow}
        </div>
      ) : null}
      {drop ? (
        <span className="tug-cycle-arc-drop" data-slot="cycle-surface-drop">
          <TugPushButton size="xs" subtype="text" emphasis="ghost" onClick={() => onDrop(cycleDropName(entry))}>
            Drop
          </TugPushButton>
        </span>
      ) : null}
    </div>
  );
}

/** What a press on an arc opens: its steps, a note where there is one, and its foot. */
export function CycleArcOpen({
  entry,
  read,
  host,
  headed,
  steps,
  record,
  focus,
  shows = CYCLE_ARC_OPEN_ALL,
}: CycleArcOpenProps): React.ReactElement {
  const { body } = React.useContext(CycleHostPartsContext);
  // A host's own live body for the entry stands where its steps would.
  const live = body?.(entry);
  const hasLive = live !== null && live !== undefined && live !== false;
  const item = cycleDropName(entry);
  const refusal = useCycleDropRefusal(read.id, item);
  const stands = cycleArcStandsWords(entry, steps.length, record);
  const notes = cycleArcNotes(read.keeper, entry);
  const atoms = cycleArcFootAtoms(entry);
  // The shade's divider: where the card keeps it, and where it stands. A
  // card's stored share enters through the store ([L02]) and is written to
  // the room before paint ([L06]).
  const cardId = React.useContext(CardIdContext);
  const splitKey = host === "shade" && cardId !== null ? cycleArcSplitKey(cardId) : null;
  const readSplit = React.useCallback(() => (splitKey !== null ? readCycleArcSplit(splitKey) : null), [splitKey]);
  const split = useSyncExternalStore(subscribeCycleArcSplit, readSplit);
  const roomRef = React.useRef<HTMLDivElement | null>(null);
  React.useLayoutEffect(() => {
    if (roomRef.current !== null) applySplit(roomRef.current, split);
  }, [split]);
  const briefName = "path" in atoms.brief ? (atoms.brief.path.split("/").pop() ?? atoms.brief.path) : null;
  return (
    <div className="tug-cycle-arc-open" data-slot="cycle-arc-open" data-host={host}>
      {/* The room: on the shade, where both fit, the work and its notes lead
          and the foot's links are a panel beside them. Elsewhere both
          wrappers are transparent, and the opening is one column. Each part
          is drawn only where the host shows it. */}
      <div className="tug-cycle-arc-room" ref={roomRef}>
        {shows.steps ? (
        <div className="tug-cycle-arc-main" data-slot="cycle-arc-main">
          {/* The work: the arc's title where its line drew none, and its steps. */}
          <div className="tug-cycle-arc-work">
            {headed ? <span className="tug-cycle-arc-open-title">{cycleLineTitle(entry)}</span> : null}
            {hasLive ? (
              <div className="tug-cycle-arc-steps" data-slot="cycle-surface-body">
                {live}
              </div>
            ) : steps.length > 0 ? (
              <div className="tug-cycle-arc-steps" data-slot="cycle-surface-steps">
                {/* The rows stand in the list's scroller, as they do in the
                    shade's live ledger, so both are set in the same face. */}
                <TugPopupListFrame kind="item" layout="flush">
                  <TugPopupListScroller>
                    <ArcStepItems steps={steps} live={entry.state === "running"} />
                  </TugPopupListScroller>
                </TugPopupListFrame>
              </div>
            ) : stands !== null ? (
              <span className="tug-cycle-surface-quiet" data-slot="cycle-arc-stands">
                {stands}
              </span>
            ) : null}
          </div>
          {notes.gate !== undefined ? <span className="tug-cycle-surface-note">{notes.gate}</span> : null}
          {notes.stale !== undefined ? <span className="tug-cycle-surface-note">{notes.stale}</span> : null}
          {notes.unlisted !== undefined ? <span className="tug-cycle-surface-quiet">{notes.unlisted}</span> : null}
          <CycleKeeperBlocks read={read} on={entry.key} />
        </div>
        ) : null}
        {host === "shade" && shows.steps && shows.links ? (
          <CycleArcDivider roomRef={roomRef} splitKey={splitKey} split={split} {...(focus !== undefined ? { focus } : {})} />
        ) : null}
        {shows.links || shows.verbs ? (
        <div className="tug-cycle-arc-foot" data-slot="cycle-arc-foot">
          {/* What the arc is made of, one row each: named in one column, or
              bare in the shade's panel, where each atom says what it is. */}
          {shows.links ? (
          <dl className="tug-cycle-arc-about" data-slot="cycle-arc-about">
            {atoms.arc !== undefined ? (
              <div className="tug-cycle-arc-about-row">
                <dt className="tug-cycle-surface-eyebrow">Arc</dt>
                <dd>
                  <TugArcAtom name={atoms.arc} />
                </dd>
              </div>
            ) : null}
            {atoms.session !== undefined ? (
              <div className="tug-cycle-arc-about-row">
                <dt className="tug-cycle-surface-eyebrow">Session</dt>
                <dd>
                  <CycleSessionChip session={atoms.session} />
                </dd>
              </div>
            ) : null}
            <div className="tug-cycle-arc-about-row">
              <dt className="tug-cycle-surface-eyebrow">Brief</dt>
              <dd className="tug-cycle-arc-brief" data-slot="cycle-arc-brief">
                {"path" in atoms.brief ? (
                  host === "shade" && briefName !== null ? (
                    // The shade's brief: a size smaller, and cut in the middle
                    // so its `-brief.md` end stays in view.
                    <TugAtomRef
                      entity={{ kind: "file", path: atoms.brief.path }}
                      label={
                        <TugLabel size="xs" maxLines={1} ellipsis="middle">
                          {briefName}
                        </TugLabel>
                      }
                    />
                  ) : (
                    <TugAtomRef entity={{ kind: "file", path: atoms.brief.path }} />
                  )
                ) : (
                  // A brief no longer on disk is named, and is not a link.
                  <span className="tug-cycle-surface-quiet">{atoms.brief.name}</span>
                )}
              </dd>
            </div>
          </dl>
          ) : null}
          {/* The verbs, a row of their own, where the host does not pin them. */}
          {shows.verbs ? <CycleArcVerbs entry={entry} read={read} /> : null}
        </div>
        ) : null}
      </div>
      {/* A refused Drop is said under the verbs that pressed it: here where
          the opening draws them, and in the host's foot where it pins them. */}
      {shows.verbs && refusal !== null ? (
        <span className="tug-cycle-surface-note" data-slot="cycle-surface-drop-refused" role="status">
          {refusal}
        </span>
      ) : null}
    </div>
  );
}
