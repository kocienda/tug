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
 * On both hosts the line's number is the arc's tile, drawn as the map draws
 * it (`CycleMapTileFace`). On the shade the arc's title and how it stands are
 * in the shade's head (`CycleArcMark`), so the line is the tile and then the
 * session running it and the arc, as one lockup the way a Session card's
 * masthead names its session (`CycleSessionArcLockup`).
 * The opening is one column: the work, the keeper's account, and under them
 * the brief alone, bare, a size smaller and cut in the middle so its
 * `-brief.md` end stays in view. The gate, stale-brief and unlisted notes
 * are the sidebar card's; the shade draws none. The verbs are not in the
 * opening either: the shade pins them in its own foot (`CycleArcVerbs`),
 * under whichever of its pages is showing, and the shade says which other
 * parts the opening draws (`shows`).
 *
 * A host may hold a live body for an entry (the shade does, for the arc its
 * own session runs): it stands where the steps would, and the line above it
 * and the foot under it are drawn as for any other arc, so the arc's title
 * and track are drawn once, on the shade in its head.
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
 *       [L31] a Drop that is refused says why under the foot.
 *
 * @module components/tugways/cycle-surface/cycle-arc-line
 */

import "./cycle-surface.css";
import "./cycle-arc-line.css";

import React from "react";

import { ArcLifecycleLine } from "@/components/tugways/arc-lifecycle-line";
import { ArcStepItems } from "@/components/tugways/arc-step-list";
import { CycleEntryMark } from "@/components/tugways/cycle-entry-mark";
import { CycleMapTileFace } from "@/components/tugways/cycle-map";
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
  CycleSessionArcLockup,
  CycleSessionChip,
} from "@/components/tugways/cycle-surface/cycle-parts";
import {
  cycleDropName,
  cycleMayDrop,
  type CycleRead,
  type CycleReadEntry,
} from "@/components/tugways/cycle-surface/cycle-read";
import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import { ArcSigil } from "@/components/tugways/arc-sigil";
import { arcReading } from "@/components/tugways/tug-arc-track";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugPopupListFrame, TugPopupListScroller } from "@/components/tugways/tug-popup-list";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useFocusable } from "@/components/tugways/use-focusable";
import { useArcRead, type ArcRecord } from "@/lib/arc-read-store";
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

/**
 * How an arc stands: at the trailing edge of its line on the sidebar card,
 * and in the shade's head for the arc in hand.
 */
export function CycleArcMark({ entry }: { entry: CycleReadEntry }): React.ReactElement {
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
  // The number is the arc's tile, as the map draws it. On the shade the
  // arc's title and how it stands are in the shade's head, so the line is
  // the tile and then the session running the arc and the arc.
  const shade = host === "shade";
  // A line with no title is named by its title and how the arc stands; the
  // shade's line by its number and its title.
  const named = shade
    ? `${entry.n}. ${title}`
    : titled || entry.track === null
      ? undefined
      : `${entry.n}. ${title}, ${arcReading(entry.track).word}`;
  const tile = read.tiles.find((t) => t.n === entry.n);
  const atoms = cycleArcFootAtoms(entry);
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
          {tile !== undefined ? (
            <CycleMapTileFace
              tile={dot !== undefined ? { ...tile, dot } : tile}
              hues={tile.from.map((letter) => read.hues.get(letter))}
              chosen={picked}
            />
          ) : (
            <>
              {entry.n}
              {dot !== undefined ? <span className="tug-cycle-arc-dot" data-kind={dot} aria-hidden="true" /> : null}
            </>
          )}
        </span>
        {titled && !shade ? (
          <span className="tug-cycle-arc-title" data-slot="cycle-arc-title">
            {title}
          </span>
        ) : null}
        {shade && atoms.session !== undefined ? (
          <CycleSessionArcLockup session={atoms.session} {...(atoms.arc !== undefined ? { arc: atoms.arc } : {})} />
        ) : shade && atoms.arc !== undefined ? (
          <ArcSigil name={atoms.arc} slot="cycle-arc-name" ariaLabel={`Arc ${atoms.arc}`} />
        ) : null}
        {shade ? null : <CycleArcMark entry={entry} />}
      </button>
      {open ? (
        <CycleArcOpen
          entry={entry}
          read={read}
          host={host}
          headed={!titled && !shade}
          steps={steps}
          record={record}
          shows={shows}
        />
      ) : null}
    </div>
  );
}

export interface CycleArcOpenProps {
  entry: CycleReadEntry;
  read: CycleRead;
  /**
   * The surface drawing the opening. The shade draws the brief alone under
   * the work, and no notes; the card names the arc, its session and its
   * brief, and says the notes.
   * @selector .tug-cycle-arc-open[data-host="rail"] | .tug-cycle-arc-open[data-host="shade"]
   */
  host: CycleLinesHost;
  /** Head the opening with the arc's title, for a line that draws none. */
  headed: boolean;
  /** The arc's steps: a running arc's from the frame, any other's from its record. */
  steps: readonly ArcStep[];
  /** The arc's record, once the server has answered for it. */
  record: ArcRecord | undefined;
  /** Which parts the opening draws. Absent, every part. */
  shows?: CycleArcOpenShows;
}

/**
 * An arc's verbs, one row: every verb but the next step from the leading
 * edge, the host's as icons that open into their words under the pointer and
 * Drop after them on an arc that has not started, and the next step (Start
 * on a ready arc, or the host's Stop or Resume) alone at the trailing edge.
 * Nothing at all when the arc has no verb. The sidebar card draws it at the
 * foot of an opened arc; the shade pins it in its own foot, for the arc in
 * hand.
 */
export function CycleArcVerbs({
  entry,
  read,
}: {
  entry: CycleReadEntry;
  read: CycleRead;
}): React.ReactElement | null {
  const { verbs, onStart, onDrop } = React.useContext(CycleHostPartsContext);
  const verbRow = verbs?.(entry);
  const hosted = verbRow !== null && verbRow !== undefined && verbRow !== false;
  const start = entry.state === "ready" && onStart !== undefined;
  const drop = cycleMayDrop(entry) && onDrop !== undefined;
  if (!start && !hosted && !drop) return null;
  return (
    <div className="tug-cycle-arc-verbs" data-slot="cycle-arc-verbs">
      {hosted ? <div className="tug-cycle-arc-verbs-host">{verbRow}</div> : null}
      {drop ? (
        <span className="tug-cycle-arc-drop" data-slot="cycle-surface-drop">
          <TugPushButton size="xs" subtype="text" emphasis="ghost" onClick={() => onDrop(cycleDropName(entry))}>
            Drop
          </TugPushButton>
        </span>
      ) : null}
      {start ? <CycleStartButton entry={entry} read={read} onStart={onStart} /> : null}
    </div>
  );
}

/**
 * What a press on an arc opens: its work and the keeper's account, then on
 * the shade the brief alone, and on the sidebar card the notes, what the
 * arc is made of and its verbs.
 */
export function CycleArcOpen({
  entry,
  read,
  host,
  headed,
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
  const notes = cycleArcNotes(read.keeper, entry);
  const atoms = cycleArcFootAtoms(entry);
  const briefName = "path" in atoms.brief ? (atoms.brief.path.split("/").pop() ?? atoms.brief.path) : null;
  return (
    <div className="tug-cycle-arc-open" data-slot="cycle-arc-open" data-host={host}>
      {shows.steps ? (
        <>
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
          {/* The notes are the sidebar card's: the shade draws none. */}
          {!shade && notes.gate !== undefined ? <span className="tug-cycle-surface-note">{notes.gate}</span> : null}
          {!shade && notes.stale !== undefined ? <span className="tug-cycle-surface-note">{notes.stale}</span> : null}
          {!shade && notes.unlisted !== undefined ? <span className="tug-cycle-surface-quiet">{notes.unlisted}</span> : null}
          <CycleKeeperBlocks read={read} on={entry.key} />
        </>
      ) : null}
      {shows.links || shows.verbs ? (
        <div className="tug-cycle-arc-foot" data-slot="cycle-arc-foot">
          {!shows.links ? null : shade ? (
            // The shade's line already names the arc and its session, so the
            // brief stands alone, bare: a size smaller, and cut in the middle
            // so its `-brief.md` end stays in view.
            <div className="tug-cycle-arc-brief" data-slot="cycle-arc-brief">
              {"path" in atoms.brief && briefName !== null ? (
                <TugAtomRef
                  entity={{ kind: "file", path: atoms.brief.path }}
                  label={
                    <TugLabel size="xs" maxLines={1} ellipsis="middle">
                      {briefName}
                    </TugLabel>
                  }
                />
              ) : (
                // A brief no longer on disk is named, and is not a link.
                <span className="tug-cycle-surface-quiet">{"name" in atoms.brief ? atoms.brief.name : ""}</span>
              )}
            </div>
          ) : (
            // What the arc is made of, one named row each.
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
                    <TugAtomRef entity={{ kind: "file", path: atoms.brief.path }} />
                  ) : (
                    // A brief no longer on disk is named, and is not a link.
                    <span className="tug-cycle-surface-quiet">{atoms.brief.name}</span>
                  )}
                </dd>
              </div>
            </dl>
          )}
          {/* The verbs, a row of their own, where the host does not pin them. */}
          {shows.verbs ? <CycleArcVerbs entry={entry} read={read} /> : null}
        </div>
      ) : null}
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
