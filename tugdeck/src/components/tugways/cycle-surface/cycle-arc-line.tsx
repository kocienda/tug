/**
 * CycleArcLine — one arc of a cycle as one line, and what a press on it opens.
 *
 * The line is the arc's number, its short name, and how it stands: a running
 * arc's complete track with its phase and fraction, on a row of its own
 * under the name so the name has the line's whole width, or a word for any
 * other state, beside the name. The short name is what stands before the
 * title's colon, with the whole title on hover. A thing that needs the user
 * is a dot by the number, and its words are inside.
 *
 * A press opens one column, laid out the same on both hosts and stepped in to
 * stand under the line's name. First the session running the arc and the
 * arc, as one lockup the way a Session card's masthead names its session
 * (`CycleSessionArcLockup`); then the work, the arc's steps; the keeper's
 * account; the brief alone, bare, a size smaller and cut in the middle so its
 * `-brief.md` end stays in view; and last the verbs: Drop, on an arc that has
 * not started, alone at the leading edge, and one cluster at the trailing
 * edge with the next step (the host's Stop or Resume, Start on a ready arc,
 * or Brief on a stub) last, every other verb before it as an
 * icon that opens into its word under the pointer. An arc
 * with no steps yet says where it stands in one sentence instead.
 *
 * A stub has no arc and no brief, so it opens to
 * named rows saying where it came from (`Promised by`, `Group`,
 * `after`), then the command that briefs it, as text that can be copied.
 * Its verbs are Brief, which opens a new session, at the leading edge, and
 * Drop at the trailing edge.
 *
 * A spike opens to its question, its options and the choice (`SpikeBody`),
 * with the brief it was written up in, where there is one, and Drop while it
 * is open. A checklist opens to its items, a field to add one and its order
 * (`ChecklistBody`), with Drop while it is unfinished. Neither is ever
 * offered Start, since an arc is never opened on one, and each wears its own
 * shape for its number on both hosts.
 *
 * On the card the line's number is the arc's tile, drawn as the map draws it
 * (`CycleMapTileFace`); on the shade it is the arc's lane in a disc the size
 * of the cycle's emblem disc in the shade's head (`CycleArcLaneDisc`). Both
 * wear the badge the map's tile does on the circle's rim: a running arc's is
 * its session's live dot, which the lockup after it then leaves out, or a "!"
 * while that session waits for an answer. Beside it are
 * the same two lines: on the card the
 * arc's short name over its track, and on the shade, which names the arc in
 * its own head, the session running it and the arc as one lockup over its
 * track (`CycleArcMark`). So the shade's opening starts at the work. Nor are
 * the verbs in the shade's opening: it pins them in its own foot
 * (`CycleArcVerbs`), under whichever of its pages is showing, and says which
 * other parts the opening draws (`shows`).
 *
 * A host may hold a live body for an entry (the shade does, for the arc its
 * own session runs): it stands where the steps would, and the line above it
 * and the foot under it are drawn as for any other arc, so the arc's title
 * and track are drawn once, on its line.
 *
 * A host that authors a Tab walk seats the line in it with `focus`.
 *
 * The shade mounts the line as a button of its own (`CycleArcLine`). The
 * sidebar card mounts it as a section of the cycle's arc accordion
 * (`CycleArcItem`): the same face is the section's header, and what the arc
 * opens to is its content, so a press toggles that arc and nothing else. While
 * the card shows the cycle's map, the arc opens there instead, under its tile
 * (`CycleArcOpening`), and the line only toggles it.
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
 *       [L31] a Drop that is refused says why under the foot.
 *
 * @module components/tugways/cycle-surface/cycle-arc-line
 */

import "./cycle-surface.css";
import "./cycle-rail-emblem.css";
import "./cycle-arc-line.css";

import React from "react";
import { AppWindow } from "lucide-react";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";

import { ArcLifecycleLine } from "@/components/arcs/arc-lifecycle-line";
import { ArcStepItems } from "@/components/arcs/arc-step-list";
import { ChecklistBody } from "@/components/tugways/cycle-surface/checklist-body";
import { CycleEntryMark } from "@/components/tugways/cycle-surface/cycle-entry-mark";
import { useFollowMark } from "@/components/tugways/cycle-surface/cycle-follow";
import {
  CycleMapTileBadge,
  CycleMapTileFace,
  cycleTileLabel,
  type CycleMapTileState,
  useCycleSessionWaits,
  wantBarsTell,
} from "@/components/tugways/cycle-surface/cycle-map";
import { CycleBriefButtons, CycleStartButton } from "@/components/tugways/cycle-surface/cycle-start-button";
import {
  cycleArcFootAtoms,
  cycleArcStubRows,
  cycleArcStandsWords,
  cycleLineStacked,
  cycleBriefCommand,
  cycleLineMark,
  cycleLineMuted,
  cycleLineShortTitle,
  cycleLineTitle,
  type CycleLinesHost,
  type CycleArcFootAtoms,
} from "@/components/tugways/cycle-surface/cycle-lines";
import {
  CycleHostPartsContext,
  CycleKeeperBlocks,
  CycleSessionArcLockup,
  CycleStartedFromLine,
  CycleWorkedByChips,
} from "@/components/tugways/cycle-surface/cycle-parts";
import {
  cycleDropName,
  cycleEntryElsewhere,
  cycleKindLead,
  cycleMayDrop,
  cycleProjectName,
  cycleTileState,
  type CycleRead,
  type CycleReadEntry,
} from "@/components/tugways/cycle-surface/cycle-read";
import { CycleRelations } from "@/components/tugways/cycle-surface/cycle-entry-list";
import { cycleRelationsAfter, cycleRelationsBefore } from "@/components/tugways/cycle-surface/cycle-relations";
import { SpikeBody } from "@/components/tugways/cycle-surface/spike-body";
import { TugArcSigil } from "@/components/tugways/tug-arc-sigil";
import { useCycleEmblemMenu } from "@/components/tugways/cycle-surface/cycle-emblem-menu";
import { arcReading } from "@/components/tugways/tug-arc-track";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugCommitShaText } from "@/components/tugways/tug-commit-sha-text";
import { requestCommitCard } from "@/lib/open-commit-in-card";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugPopupListFrame, TugPopupListScroller } from "@/components/tugways/tug-popup-list";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { TugAccordionItem } from "@/components/tugways/tug-accordion";
import { laneHue } from "@/lib/arc-lane";
import { useFocusable } from "@/components/tugways/use-focusable";
import { useCycleEntrySteps } from "@/components/tugways/cycle-surface/use-cycle-entry-steps";
import type { ArcRecord } from "@/lib/arc-read-store";
import type { ArcStep } from "@/lib/changeset-types";
import { useCycleDropRefusal } from "@/lib/cycle-drop";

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

/**
 * An arc's name, where no session is bound to name it. Its lane and its
 * cycle's emblem are said once, by the line's number and the cycle's head,
 * so the name stands bare.
 */
function CycleArcNameRun({ arc }: { arc: string }): React.ReactElement {
  return (
    <span className="cycle-arc-name-run">
      <TugTooltip content={arc} truncated=".tug-session-identity-arc-name">
        <TugArcSigil name={arc} data-slot="cycle-arc-name" aria-label={`Arc ${arc}`} />
      </TugTooltip>
    </span>
  );
}

/**
 * The shade's number: the arc's lane in a disc the size of the cycle's
 * emblem disc in the shade's head, so the two discs and the text after
 * them stand on one vertical. It wears the cycle's emblem nowhere, since
 * the head says it, but a right-click on it offers Change Emblem… for the
 * cycle, as a right-click on a tile does ([B05], [B06]).
 *
 * On its rim it wears the badge the card's tile does: the bound session's
 * live dot, or its "!", and with no session bound its state's.
 */
function CycleArcLaneDisc({
  n,
  read,
  session,
  state,
}: {
  n: number;
  read: { id: string };
  /** The session running the arc, whose live dot or "!" is the badge. */
  session: string | undefined;
  /** The entry's tile state, whose badge stands when no session is bound. */
  state: CycleMapTileState | undefined;
}): React.ReactElement {
  const emblemMenu = useCycleEmblemMenu(read.id);
  const badge =
    session !== undefined ? (
      <CycleMapTileBadge state="running" sessionId={session} />
    ) : state !== undefined ? (
      <CycleMapTileBadge state={state} />
    ) : null;
  return (
    <span
      className="cycle-rail-emblem cycle-arc-lane"
      data-slot="cycle-arc-lane"
      aria-label={`Arc ${n}`}
      onContextMenu={emblemMenu.onContextMenu}
    >
      <span className="cycle-rail-emblem-glyph">{n}</span>
      {badge !== null ? (
        <span className="cycle-arc-lane-badge" data-slot="cycle-arc-lane-badge" aria-hidden="true">
          {badge}
        </span>
      ) : null}
      {emblemMenu.menu}
    </span>
  );
}

/**
 * How an arc stands, beside the name on the arc's line, or a row of its own
 * under it when it is a track: the short title on the sidebar card, the
 * session and arc lockup on the shade.
 */
export function CycleArcMark({ entry }: { entry: CycleReadEntry }): React.ReactElement {
  const mark = cycleLineMark(entry);
  if (mark.kind === "track") {
    const current = mark.track.steps?.current ?? null;
    const step = current !== null ? (entry.steps[current - 1]?.title ?? null) : null;
    return (
      <span className="cycle-arc-mark" data-kind="track">
        <ArcLifecycleLine model={mark.track} stepTitle={step} align="start" />
      </span>
    );
  }
  if (mark.kind === "words") {
    return (
      <TugTooltip content={mark.text} truncated>
        <span className="cycle-arc-mark cycle-arc-words" data-kind="words">
          {mark.text}
        </span>
      </TugTooltip>
    );
  }
  return (
    <span className="cycle-arc-mark" data-kind="state">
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
  onPress,
  focus,
  shows = CYCLE_ARC_OPEN_ALL,
}: CycleArcLineProps): React.ReactElement {
  const stopId = React.useId();
  useFocusable({ id: stopId, group: focus?.group ?? "", order: focus?.order ?? 0, register: focus !== undefined });
  // Every arc opens to its steps. A record is asked for at the pick, so it is
  // usually in hand when the opening shows.
  const { steps, record, awaiting } = useCycleEntrySteps(entry, read, open || picked);
  const waits = useCycleSessionWaits(cycleTileState(entry), entry.session);
  return (
    <div
      className="cycle-arc"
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
      data-awaiting={(open && awaiting) || undefined}
    >
      <TugFoldHeader
        className="cycle-arc-line"
        data-slot="cycle-arc-line"
        // A focus stop: a click places the key view here, as it always did.
        stealsFocusOnClick
        open={open}
        // The line's face is the whole of what it draws; the open reading
        // below it is the fold's sign.
        chevron="none"
        data-tug-focusable={focus !== undefined ? stopId : undefined}
        aria-label={cycleLineNamed(entry, waits)}
        onClick={(event) => onPress(entry.key, event.shiftKey)}
      >
        <CycleArcLineFace entry={entry} read={read} host={host} chosen={picked} />
      </TugFoldHeader>
      {open ? (
        <CycleArcOpen
          entry={entry}
          read={read}
          host={host}
          steps={steps}
          record={record}
          shows={shows}
        />
      ) : null}
    </div>
  );
}

/**
 * What a line shows, on either host: the arc's tile, then its name and how it
 * stands. The shade draws it in its line's button; the card, as the header of
 * the arc's section.
 */
export function CycleArcLineFace({
  entry,
  read,
  host,
  chosen,
}: {
  entry: CycleReadEntry;
  read: CycleRead;
  host: CycleLinesHost;
  /** Whether the tile is drawn chosen: the arc is open, or picked on the shade. */
  chosen: boolean;
}): React.ReactElement {
  const tile = read.tiles.find((t) => t.n === entry.n);
  const atoms = cycleArcFootAtoms(entry);
  return (
    <>
      <span className="cycle-arc-number">
        {host === "shade" && entry.kind === undefined ? (
          <CycleArcLaneDisc n={entry.n} read={read} session={atoms.session} state={tile?.state} />
        ) : tile !== undefined ? (
          <CycleMapTileFace
            tile={tile}
            hues={wantBarsTell(read.hues.values()) ? tile.from.map((letter) => read.hues.get(letter)) : []}
            chosen={chosen}
            {...(host !== "shade" ? { copyLook: { emblem: read.emblem ?? null, tint: read.tint ?? null } } : {})}
          />
        ) : (
          entry.n
        )}
      </span>
      <CycleArcHead entry={entry} host={host} />
    </>
  );
}

/**
 * An arc's name and how it stands. They share the line, except a track, which
 * takes a row of its own under the name so the name has the whole width. On
 * the card the name is the arc's short title; on the shade it is the session
 * running the arc and the arc.
 */
function CycleArcHead({ entry, host }: { entry: CycleReadEntry; host: CycleLinesHost }): React.ReactElement {
  const atoms = cycleArcFootAtoms(entry);
  return (
    <span
      className="cycle-arc-head"
      data-slot="cycle-arc-head"
      data-stacked={cycleLineStacked(entry) || undefined}
      data-work={entry.kind}
    >
      {host !== "shade" ? (
        <TugTooltip content={cycleLineTitle(entry)}>
          <span className="cycle-arc-title" data-slot="cycle-arc-title">
            {cycleLineShortTitle(entry)}
          </span>
        </TugTooltip>
      ) : atoms.session !== undefined ? (
        <CycleSessionArcLockup session={atoms.session} dot={false} {...(atoms.arc !== undefined ? { arc: atoms.arc } : {})} />
      ) : atoms.arc !== undefined ? (
        <CycleArcNameRun arc={atoms.arc} />
      ) : null}
      <CycleArcMark entry={entry} />
    </span>
  );
}

/**
 * One arc open on the sidebar card's map, under its tile: what its line and
 * its line's section hold, from the same parts. The arc's record is asked for
 * while it is open.
 */
export function CycleArcOpening({ entry, read }: { entry: CycleReadEntry; read: CycleRead }): React.ReactElement {
  const waits = useCycleSessionWaits(cycleTileState(entry), entry.session);
  return (
    <div
      className="cycle-arc cycle-arc-opening"
      data-slot="cycle-surface-asset"
      data-host="rail"
      data-asset={entry.key}
      data-kind="entry"
      data-entry-state={entry.state}
      data-open
      data-on-map
      data-muted={cycleLineMuted(entry) || undefined}
      role="group"
      aria-label={cycleLineNamed(entry, waits)}
    >
      <div className="cycle-arc-opening-head" data-slot="cycle-arc-opening-head">
        <span className="cycle-arc-number">{entry.n}</span>
        <CycleArcHead entry={entry} host="rail" />
      </div>
      <CycleArcItemOpen entry={entry} read={read} />
    </div>
  );
}

/**
 * One arc on the sidebar card: a section of its cycle's arc accordion, whose
 * header is the arc's line and whose content is what the arc opens to. Must
 * stand inside a `TugAccordion`; the cycle's accordion holds which are open.
 *
 * The item wears the line's own attributes — `data-asset` (the entry's key),
 * `data-kind`, `data-entry-state`, `data-open` and `data-chosen` — beside
 * the accordion's `data-state` (open or closed).
 */
export function CycleArcItem({
  entry,
  read,
  open,
  onMap = false,
}: {
  entry: CycleReadEntry;
  read: CycleRead;
  /** Whether the section is open, so its tile is drawn chosen. */
  open: boolean;
  /** The arc opens on the cycle's map (`CycleArcOpening`), so the line opens nothing under itself. */
  onMap?: boolean;
}): React.ReactElement {
  const waits = useCycleSessionWaits(cycleTileState(entry), entry.session);
  const follow = useFollowMark(entry.session, open);
  return (
    <TugAccordionItem
      {...follow}
      value={entry.key}
      elsewhere={onMap}
      className="cycle-arc"
      data-slot="cycle-surface-asset"
      data-host="rail"
      // The arc's lane, drawn as the stripe down the card's leading edge. A
      // spike or a checklist has none: no session is ever bound to one.
      data-arc-lane={entry.kind === undefined ? laneHue(entry.n) : undefined}
      data-asset={entry.key}
      data-kind="entry"
      data-entry-state={entry.state}
      data-muted={cycleLineMuted(entry) || undefined}
      data-open={open || undefined}
      data-chosen={open || undefined}
      trigger={
        <span className="cycle-arc-face" data-slot="cycle-arc-line" aria-label={cycleLineNamed(entry, waits)}>
          <CycleArcLineFace entry={entry} read={read} host="rail" chosen={open} />
        </span>
      }
    >
      <CycleArcItemOpen entry={entry} read={read} />
    </TugAccordionItem>
  );
}

/**
 * What an open arc section holds. Mounted only while the section is open, so
 * the arc's record is asked for while it is.
 */
function CycleArcItemOpen({ entry, read }: { entry: CycleReadEntry; read: CycleRead }): React.ReactElement {
  const { steps, record } = useCycleEntrySteps(entry, read, true);
  return <CycleArcOpen entry={entry} read={read} host="rail" steps={steps} record={record} />;
}

/**
 * A line's name for a reader: its number and whole title, a running line's
 * track reading too, and that its session waits for an answer when it does.
 */
function cycleLineNamed(entry: CycleReadEntry, waits: boolean): string {
  const title = `${cycleKindLead(entry.kind)}${cycleLineTitle(entry)}`;
  const named =
    entry.state === "running" && entry.track !== null
      ? `${entry.n}. ${title}, ${arcReading(entry.track).word}`
      : `${entry.n}. ${title}`;
  return cycleTileLabel(named, waits);
}

export interface CycleArcOpenProps {
  entry: CycleReadEntry;
  read: CycleRead;
  /**
   * The surface drawing the opening. The card leads it with the session and
   * the arc; the shade names them on its line.
   * @selector .cycle-arc-open[data-host="rail"] | .cycle-arc-open[data-host="shade"]
   */
  host: CycleLinesHost;
  /** The arc's steps: a running arc's from the frame, any other's from its record. */
  steps: readonly ArcStep[];
  /** The arc's record, once the server has answered for it. */
  record: ArcRecord | undefined;
  /** Which parts the opening draws. Absent, every part. */
  shows?: CycleArcOpenShows;
}

/**
 * An arc's verbs, one row: Drop, on an arc that has not started, always
 * alone at the leading edge, then Show in Card, on the sidebar card alone,
 * then the host's verbs as icons that open into
 * their words under the pointer, and the next step (Start on a ready arc,
 * Brief on a stub, which opens a new session, or Stop while a
 * session writes that brief, which has no Drop until it is stopped, or the host's Stop
 * or Resume) last at the trailing edge. Nothing at all when the arc has no verb. The
 * sidebar card draws it at the foot of an opened arc; the shade pins it in
 * its own foot, for the arc in hand.
 */
export function CycleArcVerbs({
  entry,
  read,
  drops = true,
}: {
  entry: CycleReadEntry;
  read: CycleRead;
  /** False where the entry's own body draws Drop. */
  drops?: boolean;
}): React.ReactElement | null {
  const { verbs, onStart, onDrop, onShowInCard } = React.useContext(CycleHostPartsContext);
  const verbRow = verbs?.(entry);
  const hosted = verbRow !== null && verbRow !== undefined && verbRow !== false;
  const start = entry.state === "ready" && entry.kind === undefined && onStart !== undefined;
  const drop = drops && cycleMayDrop(entry) && onDrop !== undefined;
  const brief = entry.state === "stub";
  if (!start && !hosted && !drop && !brief && onShowInCard === undefined) return null;
  return (
    <div className="cycle-arc-verbs" data-slot="cycle-arc-verbs">
      {drop ? (
        <span className="cycle-arc-drop" data-slot="cycle-surface-drop">
          <TugPushButton size="xs" subtype="text" emphasis="ghost" onClick={() => onDrop(cycleDropName(entry))}>
            Drop
          </TugPushButton>
        </span>
      ) : null}
      {onShowInCard !== undefined ? (
        <span className="cycle-arc-show" data-slot="cycle-arc-show">
          <TugPushButton
            size="xs"
            subtype="icon"
            emphasis="ghost"
            icon={<AppWindow />}
            tip="Show in Card"
            aria-label="Show in Card"
            onClick={() => onShowInCard(entry.key)}
          />
        </span>
      ) : null}
      {hosted ? <div className="cycle-arc-verbs-host">{verbRow}</div> : null}
      {brief ? <CycleBriefButtons entry={entry} read={read} /> : null}
      {start ? <CycleStartButton entry={entry} onStart={onStart} /> : null}
    </div>
  );
}

/** What stands in place of a spike or a checklist whose record is gone. */
export const CYCLE_WORK_GONE = "Its record is gone, so only its place on the cycle is left.";

/**
 * What a press on a spike or a checklist opens, on the shade and the sidebar
 * card: its own body in place of an arc's work, then the brief a spike was
 * written up in and, where the host does not pin them, its verbs.
 */
function CycleWorkOpen({ entry, read, host, shows = CYCLE_ARC_OPEN_ALL }: CycleArcOpenProps): React.ReactElement {
  // A host with no Drop draws a record of the cycle, which nothing acts on.
  const { onDrop } = React.useContext(CycleHostPartsContext);
  const acts = onDrop !== undefined;
  const refusal = useCycleDropRefusal(read.id, cycleDropName(entry));
  const { spike, checklist } = entry;
  // The card's line says the title whole; the shade's line has none.
  const titled = host === "rail" ? { titled: cycleLineTitle(entry) } : {};
  return (
    <div className="cycle-arc-open" data-slot="cycle-arc-open" data-host={host}>
      {shows.steps && spike !== undefined ? (
        <SpikeBody
          spike={spike}
          projectDir={read.projectDir}
          place={{ read, entry }}
          {...titled}
          acts={acts}
          // Where the host pins the verbs, Drop is among them.
          {...(shows.verbs && onDrop !== undefined && cycleMayDrop(entry) ? { onDrop: () => onDrop(cycleDropName(entry)) } : {})}
        />
      ) : null}
      {shows.steps && checklist !== undefined ? (
        <ChecklistBody list={checklist} projectDir={read.projectDir} {...titled} acts={acts} />
      ) : null}
      {shows.steps && spike === undefined && checklist === undefined ? (
        <span className="cycle-surface-quiet">{CYCLE_WORK_GONE}</span>
      ) : null}
      {shows.links && spike?.brief !== undefined ? (
        <CycleArcBrief brief={spike.brief_path !== undefined ? { path: spike.brief_path } : { name: spike.brief }} />
      ) : null}
      {host === "rail" ? (
        <CycleRelations
          read={read}
          relations={[...cycleRelationsBefore(read, entry), ...(spike === undefined ? cycleRelationsAfter(read, entry) : [])]}
        />
      ) : null}
      {shows.verbs ? <CycleArcVerbs entry={entry} read={read} drops={spike === undefined} /> : null}
      {shows.verbs && refusal !== null ? (
        <span className="cycle-surface-note" data-slot="cycle-surface-drop-refused" role="status">
          {refusal}
        </span>
      ) : null}
    </div>
  );
}

/** What a press on an entry's line opens, by what the entry is. */
export function CycleArcOpen(props: CycleArcOpenProps): React.ReactElement {
  return props.entry.kind !== undefined ? <CycleWorkOpen {...props} /> : <CycleArcWorkOpen {...props} />;
}

/**
 * What a press on an arc opens: on the sidebar card the session and the arc
 * first, then its work, the keeper's account, the brief alone and, where the
 * host does not pin them, its verbs.
 */
function CycleArcWorkOpen({
  entry,
  read,
  host,
  steps,
  record,
  shows = CYCLE_ARC_OPEN_ALL,
}: CycleArcOpenProps): React.ReactElement {
  const { body } = React.useContext(CycleHostPartsContext);
  // A host's own live body for the entry stands where its steps would.
  const live = body?.(entry);
  const hasLive = live !== null && live !== undefined && live !== false;
  const item = cycleDropName(entry);
  const refusal = useCycleDropRefusal(read.id, item);
  const stands = cycleArcStandsWords(entry, steps.length, record);
  const shade = host === "shade";
  const atoms = cycleArcFootAtoms(entry);
  const promised = cycleArcStubRows(entry);
  return (
    <div className="cycle-arc-open" data-slot="cycle-arc-open" data-host={host}>
      {shows.steps ? (
        <>
          {/* The work: on the card the session and the arc first, as the
              shade's line names them, then the arc's steps. */}
          <div className="cycle-arc-work">
            {shade ? null : atoms.session !== undefined ? (
              <CycleSessionArcLockup
                session={atoms.session}
                pressable
                {...(atoms.arc !== undefined ? { arc: atoms.arc } : {})}
              />
            ) : atoms.arc !== undefined ? (
              <CycleArcNameRun arc={atoms.arc} />
            ) : null}
            {/* A joined arc names the commit it landed as, in the repository
                it landed in: the arc's project, which may not be the cycle's. */}
            {entry.joinedAs !== undefined ? (
              <span className="cycle-arc-joined" data-slot="cycle-arc-joined">
                <TugCommitShaText
                  sha={entry.joinedAs}
                  root={entry.arcProject ?? read.projectDir}
                  onPress={() =>
                    requestCommitCard({ root: entry.arcProject ?? read.projectDir, sha: entry.joinedAs as string })
                  }
                />
              </span>
            ) : null}
            {hasLive ? (
              <div className="cycle-arc-steps" data-slot="cycle-surface-body">
                {live}
              </div>
            ) : steps.length > 0 ? (
              <div className="cycle-arc-steps" data-slot="cycle-surface-steps">
                {/* The rows stand in the list's scroller, as they do in the
                    shade's live ledger, so both are set in the same face. */}
                <TugPopupListFrame variant="item" layout="flush">
                  <TugPopupListScroller>
                    <ArcStepItems steps={steps} live={entry.state === "running"} />
                  </TugPopupListScroller>
                </TugPopupListFrame>
              </div>
            ) : stands !== null ? (
              <span className="cycle-surface-quiet" data-slot="cycle-arc-stands">
                {stands}
              </span>
            ) : null}
          </div>
          <CycleKeeperBlocks read={read} on={entry.key} />
          {shade ? null : (
            <CycleRelations read={read} relations={[...cycleRelationsBefore(read, entry), ...cycleRelationsAfter(read, entry)]} />
          )}
        </>
      ) : null}
      {shows.links || shows.verbs ? (
        <div className="cycle-arc-foot" data-slot="cycle-arc-foot">
          {!shows.links ? null : (
            <CycleArcSessions atoms={atoms} />
          )}
          {!shows.links ? null : (
            promised.length > 0 ? (
              <CycleArcStub entry={entry} read={read} rows={promised} />
            ) : (
            <CycleArcBrief brief={atoms.brief} elsewhere={cycleEntryElsewhere(entry)} />
            )
          )}
          {/* The verbs, a row of their own, where the host does not pin them. */}
          {shows.verbs ? <CycleArcVerbs entry={entry} read={read} /> : null}
        </div>
      ) : null}
      {/* A refused Drop is said under the verbs that pressed it: here where
          the opening draws them, and in the host's foot where it pins them. */}
      {shows.verbs && refusal !== null ? (
        <span className="cycle-surface-note" data-slot="cycle-surface-drop-refused" role="status">
          {refusal}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Who worked a landed arc, and who queued it, as named rows. Nothing when
 * neither is known: an arc from before sessions were recorded, or a private one.
 */
function CycleArcSessions({ atoms }: { atoms: CycleArcFootAtoms }): React.ReactElement | null {
  if (atoms.workedBy === undefined && atoms.startedFrom === undefined) return null;
  return (
    <dl className="cycle-arc-named" data-slot="cycle-arc-sessions">
      {atoms.workedBy !== undefined ? (
        <>
          <dt>Session</dt>
          <dd className="cycle-arc-named-chips">
            <CycleWorkedByChips sessions={atoms.workedBy} />
          </dd>
        </>
      ) : null}
      {atoms.startedFrom !== undefined ? (
        <>
          <dt>Started from</dt>
          <dd>
            <CycleStartedFromLine from={atoms.startedFrom} />
          </dd>
        </>
      ) : null}
    </dl>
  );
}

/**
 * The brief, alone and bare: the arc and its session are named above it, so
 * it is a size smaller, and cut in the middle so its `-brief.md` end stays in
 * view. After it stands the project the work is in, when that is not the
 * cycle's own.
 */
function CycleArcBrief({
  brief,
  elsewhere,
}: {
  brief: { path: string } | { name: string };
  elsewhere?: string | undefined;
}): React.ReactElement {
  return (
    <div className="cycle-arc-brief" data-slot="cycle-arc-brief">
      {"path" in brief ? (
        <TugAtomRef
          entity={{ kind: "file", path: brief.path }}
          ellipsis="label"
          label={
            <TugLabel size="xs" maxLines={1} ellipsis="middle" className="cycle-arc-brief-name">
              {brief.path.split("/").pop() ?? brief.path}
            </TugLabel>
          }
        />
      ) : (
        // A brief no longer on disk is named, and is not a link.
        <span className="cycle-surface-quiet">{brief.name}</span>
      )}
      {elsewhere !== undefined ? (
        <TugTooltip content={elsewhere}>
          <span className="cycle-surface-quiet cycle-arc-brief-project" data-slot="cycle-arc-project">
            in {cycleProjectName(elsewhere)}
          </span>
        </TugTooltip>
      ) : null}
    </div>
  );
}

/** A file a named row opens, set as an opened arc sets its brief: bare, a size smaller, cut in the middle. */
function CycleArcFileAtom({ file }: { file: { path: string } | { name: string } }): React.ReactElement {
  if (!("path" in file)) return <span className="cycle-surface-quiet">{file.name}</span>;
  return (
    <TugAtomRef
      entity={{ kind: "file", path: file.path }}
      label={
        <TugLabel size="xs" maxLines={1} ellipsis="middle">
          {file.path.split("/").pop() ?? file.path}
        </TugLabel>
      }
    />
  );
}

/**
 * What a stub names in place of its brief: where it came from,
 * as named rows, and the command that briefs it, as text that can be copied,
 * so the next step is written down even where no button stands.
 */
function CycleArcStub({
  entry,
  read,
  rows,
}: {
  entry: CycleReadEntry;
  read: CycleRead;
  rows: ReturnType<typeof cycleArcStubRows>;
}): React.ReactElement {
  const command = cycleBriefCommand(read, entry);
  return (
    <div className="cycle-arc-stub" data-slot="cycle-arc-stub">
      <dl className="cycle-arc-named">
        {rows.map((row) => (
          <React.Fragment key={row.name}>
            <dt>{row.name}</dt>
            <dd>{"brief" in row ? <CycleArcFileAtom file={row.brief} /> : row.text}</dd>
          </React.Fragment>
        ))}
      </dl>
      <TugLabel className="cycle-arc-command" data-slot="cycle-arc-brief-command" size="xs" mono>
        {command.text}
      </TugLabel>
    </div>
  );
}
