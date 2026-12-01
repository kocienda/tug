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
 * A press opens the arc's steps and, under them, one foot row: the arc, the
 * session running it and the brief at its leading edge, and at its trailing
 * edge the host's own verbs, Start on a ready arc, and Drop on an arc that
 * has not started. Between the two, and only when there is one: the gate the
 * user owes, a stale-brief note, the sentence for an arc no list named, and
 * the keeper's account. An arc with no steps yet says where it stands in one
 * sentence instead.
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
 *       [L31] a Drop that is refused says why under the foot.
 *
 * @module components/tugways/cycle-surface/cycle-arc-line
 */

import "./cycle-surface.css";
import "./cycle-arc-line.css";

import React from "react";
import { Play } from "lucide-react";

import { ArcLifecycleLine } from "@/components/tugways/arc-lifecycle-line";
import { ArcStepItems } from "@/components/tugways/arc-step-list";
import { CycleEntryMark } from "@/components/tugways/cycle-entry-mark";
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
import { TugPopupListFrame } from "@/components/tugways/tug-popup-list";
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
  /** A press on the line, with the arc's key. */
  onPress: (key: string) => void;
  /**
   * The focus group the line joins, and its order there. Absent, the line is
   * a native focus stop only.
   */
  focus?: { group: string; order: number };
}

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
        onClick={() => onPress(entry.key)}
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
      {open ? <CycleArcOpen entry={entry} read={read} headed={!titled} steps={steps} record={record} /> : null}
    </div>
  );
}

export interface CycleArcOpenProps {
  entry: CycleReadEntry;
  read: CycleRead;
  /** Head the opening with the arc's title, for a line that draws none. */
  headed: boolean;
  /** The arc's steps: a running arc's from the frame, any other's from its record. */
  steps: readonly ArcStep[];
  /** The arc's record, once the server has answered for it. */
  record: ArcRecord | undefined;
}

/** What a press on an arc opens: its steps, a note where there is one, and its foot. */
export function CycleArcOpen({ entry, read, headed, steps, record }: CycleArcOpenProps): React.ReactElement {
  const { verbs, body, onStart, onDrop } = React.useContext(CycleHostPartsContext);
  // A host's own live body for the entry stands where its steps would.
  const live = body?.(entry);
  const hasLive = live !== null && live !== undefined && live !== false;
  const item = cycleDropName(entry);
  const refusal = useCycleDropRefusal(read.id, item);
  const stands = cycleArcStandsWords(entry, steps.length, record);
  const notes = cycleArcNotes(read.keeper, entry);
  const atoms = cycleArcFootAtoms(entry);
  const verbRow = verbs?.(entry);
  return (
    <div className="tug-cycle-arc-open" data-slot="cycle-arc-open">
      {headed ? <span className="tug-cycle-arc-open-title">{cycleLineTitle(entry)}</span> : null}
      {hasLive ? (
        <div className="tug-cycle-arc-steps" data-slot="cycle-surface-body">
          {live}
        </div>
      ) : steps.length > 0 ? (
        <div className="tug-cycle-arc-steps" data-slot="cycle-surface-steps">
          <TugPopupListFrame kind="item" layout="flush">
            <ArcStepItems steps={steps} live={entry.state === "running"} />
          </TugPopupListFrame>
        </div>
      ) : stands !== null ? (
        <span className="tug-cycle-surface-quiet" data-slot="cycle-arc-stands">
          {stands}
        </span>
      ) : null}
      {notes.gate !== undefined ? <span className="tug-cycle-surface-note">{notes.gate}</span> : null}
      {notes.stale !== undefined ? <span className="tug-cycle-surface-note">{notes.stale}</span> : null}
      {notes.unlisted !== undefined ? <span className="tug-cycle-surface-quiet">{notes.unlisted}</span> : null}
      <CycleKeeperBlocks read={read} on={entry.key} />
      <div className="tug-cycle-arc-foot" data-slot="cycle-arc-foot">
        <span className="tug-cycle-arc-atoms">
          {atoms.arc !== undefined ? <TugArcAtom name={atoms.arc} /> : null}
          {atoms.session !== undefined ? <CycleSessionChip session={atoms.session} /> : null}
          {"path" in atoms.brief ? (
            <TugAtomRef entity={{ kind: "file", path: atoms.brief.path }} />
          ) : (
            // A brief no longer on disk is named, and is not a link.
            <span className="tug-cycle-surface-quiet">{atoms.brief.name}</span>
          )}
        </span>
        <span className="tug-cycle-arc-verbs" data-slot="cycle-arc-verbs">
          {verbRow}
          {entry.state === "ready" && onStart !== undefined ? (
            <TugPushButton
              size="2xs"
              subtype="text"
              emphasis="outlined"
              icon={<Play size={12} />}
              onClick={() => onStart(entry)}
            >
              Start
            </TugPushButton>
          ) : null}
          {cycleMayDrop(entry) && onDrop !== undefined ? (
            <span data-slot="cycle-surface-drop">
              <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => onDrop(item)}>
                Drop
              </TugPushButton>
            </span>
          ) : null}
        </span>
      </div>
      {refusal !== null ? (
        <span className="tug-cycle-surface-note" data-slot="cycle-surface-drop-refused" role="status">
          {refusal}
        </span>
      ) : null}
    </div>
  );
}
