/**
 * cycles-card-detail — what an opened mark holds on the full-size Cycles &
 * Arcs card.
 *
 * An entry says everything the product knows about it, in one column: its
 * whole title beside its disc, how it stands, its verbs, its named rows
 * (`cycles-card-rows`), its steps, and the keeper's account of it. The verbs
 * and the steps are the ones every cycle surface draws, so they do and look
 * what they do and look elsewhere.
 *
 * A spike or a checklist holds the body every surface opens it to
 * (`SpikeBody`, `ChecklistBody`) under its verbs, and its rows after it.
 *
 * A sketch holds its full text, with a button that copies it, under its own
 * named rows; then what the sidebar's reading of it holds, from the same parts
 * (`cycle-sketch`): a waiting proposal and its answers, its earlier versions,
 * the keeper's account, and Drop.
 *
 * Opening a mark shows the keeper's changes to it, so they are marked seen, as
 * they are when the sidebar opens one.
 *
 * Anything with an atom is drawn as that atom, and answers a press as it does
 * anywhere: the arc, the session running it, the commit it joined as, and its
 * brief, whose text is its own document's and is not repeated here. A sketch
 * is its circled letter. Another entry is a link, `18 · Title`; that and a
 * sketch's letter open the mark they name (`onMark`), and with Shift beside
 * the ones that are open.
 *
 * The map draws the frame, the disc and the motion, and makes what stands
 * inside one selectable text (`cycle-map-opening`).
 *
 * Laws: [L02] the arc's record, a drop's refusal and the seen changes are read
 *       through their hooks; [L16] pairings declared; [L19] component authoring guide;
 *       [L20] the atoms, the verbs and the step list keep their own tokens;
 *       [L31] a Drop that is refused says why under the verbs.
 *
 * @module components/arcs/cycles-card-detail
 */

import "./cycles-card-detail.css";

import React, { useContext, useEffect, useRef } from "react";

import { ArcStepItems } from "@/components/arcs/arc-step-list";
import {
  cycleEntryNoSteps,
  cycleEntryRows,
  cycleEntryStanding,
  cycleSketchRows,
  type CycleBriefFile,
  type CycleEntryRow,
  type CycleSketchRow,
} from "@/components/arcs/cycles-card-rows";
import { BlockCopyButton } from "@/components/tugways/body-kinds/affordances/block-copy-button";
import { recordBody } from "@/components/tugways/cards/session-arc-record";
import { ChecklistBody } from "@/components/tugways/cycle-surface/checklist-body";
import { CYCLE_WORK_GONE, CycleArcVerbs, spikePlaceOf } from "@/components/tugways/cycle-surface/cycle-arc-line";
import { CycleNameAtom } from "@/components/tugways/cycle-surface/cycle-name-atom";
import { CycleHostPartsContext, CycleKeeperBlocks, CycleSessionChip, CycleSourceLine, CycleStartedFromLine, CycleWorkedByChips } from "@/components/tugways/cycle-surface/cycle-parts";
import { cycleDropName, type CycleRead, type CycleReadEntry, type CycleReadSketch } from "@/components/tugways/cycle-surface/cycle-read";
import { CYCLE_SKETCH_DROPPED, CycleSketchDrop, CycleSketchVersions, CycleSketchWant } from "@/components/tugways/cycle-surface/cycle-sketch";
import { SpikeBody } from "@/components/tugways/cycle-surface/spike-body";
import { useCycleEntrySteps } from "@/components/tugways/cycle-surface/use-cycle-entry-steps";
import { TugArcAtom } from "@/components/tugways/tug-arc-atom";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugCommitShaText } from "@/components/tugways/tug-commit-sha-text";
import { TugPopupListFrame, TugPopupListScroller } from "@/components/tugways/tug-popup-list";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugSeal } from "@/components/tugways/tug-seal";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { dataAttributesForPayload } from "@/lib/annotator/payloads";
import { ANNOTATION_CLASS } from "@/lib/annotator/types";
import { useCycleDropRefusal } from "@/lib/cycle-drop";
import { markCycleSeen, useCycleSeen } from "@/lib/cycle-seen-store";
import { requestCommitCard } from "@/lib/open-commit-in-card";

/** What stands beside the opened mark's disc: the entry's title, or what the sketch wants. */
export function CycleMarkHead({ read, mark }: { read: CycleRead; mark: string }): React.ReactElement {
  const entry = read.entries.find((e) => e.key === mark);
  const sketch = read.sketches.find((s) => s.key === mark);
  const title = entry?.title ?? (sketch !== undefined && sketch.want !== "" ? sketch.want : `Sketch ${sketch?.letter ?? ""}`);
  return (
    <span className="cycles-card-mark-title" data-slot="cycles-card-mark-title">
      {title}
    </span>
  );
}

export interface CycleMarkBodyProps {
  read: CycleRead;
  /** The opened mark's key: an entry's or a sketch's. */
  mark: string;
  /** Open another mark of this cycle, by its key. */
  onMark: (key: string, beside: boolean) => void;
  /** The body was still waiting on the arc's record when it was drawn, and now has it: it may be taller. */
  onSettled: () => void;
}

/** What stands under it. */
export function CycleMarkBody({ read, mark, onMark, onSettled }: CycleMarkBodyProps): React.ReactElement | null {
  const seen = useCycleSeen(read.id);
  useEffect(() => {
    const ids = read.keeper.acts.filter((act) => act.on === mark && !seen.has(act.id)).map((act) => act.id);
    if (ids.length > 0) markCycleSeen(read.id, ids);
  }, [read, mark, seen]);
  const entry = read.entries.find((e) => e.key === mark);
  if (entry !== undefined) return <EntryBody read={read} entry={entry} onMark={onMark} onSettled={onSettled} />;
  const sketch = read.sketches.find((s) => s.key === mark);
  return sketch !== undefined ? <SketchBody key={mark} read={read} sketch={sketch} onMark={onMark} /> : null;
}

function SketchBody({
  read,
  sketch,
  onMark,
}: Pick<CycleMarkBodyProps, "read" | "onMark"> & { sketch: CycleReadSketch }): React.ReactElement {
  return (
    <div className="cycles-card-mark" data-slot="cycles-card-mark">
      {sketch.dropped === true ? (
        <div className="cycles-card-mark-standing" data-slot="cycles-card-mark-standing">
          {CYCLE_SKETCH_DROPPED}
        </div>
      ) : null}
      <MarkRows rows={cycleSketchRows(read, sketch)} read={read} onMark={onMark} />
      <div className="cycles-card-mark-part" data-slot="cycles-card-mark-text">
        <div className="cycles-card-mark-section cycles-card-mark-section-row">
          Sketch
          {sketch.text !== "" ? (
            <BlockCopyButton data-slot="cycles-card-mark-copy" aria-label="Copy Sketch" getText={() => sketch.text} />
          ) : null}
        </div>
        {recordBody(sketch.text)}
      </div>
      <CycleSketchWant sketch={sketch} read={read} />
      <CycleSketchVersions sketch={sketch} />
      <CycleKeeperBlocks read={read} on={sketch.key} />
      <CycleSketchDrop sketch={sketch} read={read} />
    </div>
  );
}

/** A mark's named rows. */
function MarkRows({
  rows,
  read,
  onMark,
}: Pick<CycleMarkBodyProps, "read" | "onMark"> & {
  rows: readonly (CycleEntryRow | CycleSketchRow)[];
}): React.ReactElement {
  return (
    <dl className="cycles-card-mark-rows" data-slot="cycles-card-mark-rows">
      {rows.map((row) => (
        <React.Fragment key={row.name}>
          <dt>{row.name}</dt>
          <dd data-row={row.name}>
            <RowContent row={row} read={read} onMark={onMark} />
          </dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

function EntryBody({
  read,
  entry,
  onMark,
  onSettled,
}: Omit<CycleMarkBodyProps, "mark"> & { entry: CycleReadEntry }): React.ReactElement {
  const { steps, record, awaiting } = useCycleEntrySteps(entry, read, true);
  const refusal = useCycleDropRefusal(read.id, cycleDropName(entry));
  const none = cycleEntryNoSteps(entry, steps.length, record);
  // A closed cycle's record has no Drop, and nothing on it acts.
  const acts = useContext(CycleHostPartsContext).onDrop !== undefined;
  const waited = useRef(awaiting);
  useEffect(() => {
    if (waited.current && !awaiting) onSettled();
    waited.current = awaiting;
  }, [awaiting, onSettled]);
  return (
    <div className="cycles-card-mark" data-slot="cycles-card-mark" data-state={entry.state}>
      <div className="cycles-card-mark-standing" data-slot="cycles-card-mark-standing">
        {cycleEntryStanding(entry)}
        {entry.stub?.takenBy !== undefined ? <CycleSessionChip session={entry.stub.takenBy} /> : null}
      </div>
      <CycleArcVerbs entry={entry} read={read} />
      {refusal !== null ? (
        <div className="cycles-card-mark-refused" data-slot="cycles-card-mark-refused" role="status">
          {refusal}
        </div>
      ) : null}
      {entry.spike !== undefined ? (
        <SpikeBody
          spike={entry.spike}
          projectDir={read.projectDir}
          place={spikePlaceOf(entry, read)}
          titled={entry.title}
          acts={acts}
        />
      ) : entry.checklist !== undefined ? (
        <ChecklistBody list={entry.checklist} projectDir={read.projectDir} titled={entry.title} acts={acts} />
      ) : entry.kind !== undefined ? (
        <div className="cycles-card-mark-standing">{CYCLE_WORK_GONE}</div>
      ) : null}
      <MarkRows rows={cycleEntryRows(read, entry)} read={read} onMark={onMark} />
      {steps.length > 0 ? (
        <div className="cycles-card-mark-part" data-slot="cycles-card-mark-steps">
          <div className="cycles-card-mark-section">Steps</div>
          <TugPopupListFrame variant="item" layout="flush">
            <TugPopupListScroller>
              <ArcStepItems steps={steps} live={entry.state === "running"} />
            </TugPopupListScroller>
          </TugPopupListFrame>
        </div>
      ) : none !== null ? (
        <div className="cycles-card-mark-standing">{none}</div>
      ) : null}
      <CycleKeeperBlocks read={read} on={entry.key} />
    </div>
  );
}

function RowContent({
  row,
  read,
  onMark,
}: {
  row: CycleEntryRow | CycleSketchRow;
  read: CycleRead;
  onMark: (key: string, beside: boolean) => void;
}): React.ReactElement {
  switch (row.name) {
    case "Cycle":
      return (
        <CycleNameAtom
          id={read.id}
          name={read.name}
          projectDir={read.projectDir}
          atom={{
            emblem: read.emblem,
            tint: read.tint,
            landed: read.landed,
            total: read.total,
            stubs: read.stubs,
            countText: read.landedText,
          }}
        />
      );
    case "Project":
      return (
        <TugTooltip content={row.dir}>
          <span className="cycles-card-mark-words">{row.text}</span>
        </TugTooltip>
      );
    case "Arc":
      return (
        <span className="cycles-card-mark-atoms">
          {row.arc !== undefined ? (
            <TugTooltip content={row.arc} truncated=".tug-session-identity-arc-name">
              <TugArcAtom
                className={ANNOTATION_CLASS}
                name={row.arc}
                data-tug-annotation="arc"
                {...dataAttributesForPayload({
                  kind: "arc",
                  name: row.arc,
                  root: row.root,
                  ...(row.commit !== undefined ? { joinSha: row.commit } : {}),
                })}
              />
            </TugTooltip>
          ) : null}
          {row.session !== undefined ? <CycleSessionChip session={row.session} /> : null}
          {row.commit !== undefined ? <CommitAtom root={row.root} sha={row.commit} /> : null}
        </span>
      );
    case "Session":
      return (
        <span className="cycles-card-mark-atoms">
          <CycleWorkedByChips sessions={row.sessions} />
        </span>
      );
    case "Started from":
      return (
        <span className="cycles-card-mark-atoms">
          <CycleStartedFromLine from={row.from} />
        </span>
      );
    case "Brief":
    case "Promised by":
      return <BriefAtom brief={row.brief} />;
    case "From":
    case "Follows":
    case "Followed by":
      return (
        <span className="cycles-card-mark-list">
          {row.sketches.map((sketch) => (
            <SketchRef key={sketch.key} sketch={sketch} hue={read.hues.get(sketch.letter)} onMark={onMark} />
          ))}
        </span>
      );
    case "Group":
    case "Gate":
      return <span className="cycles-card-mark-words">{row.text}</span>;
    case "Source":
      return (
        <span className="cycles-card-mark-list">
          {row.sources.map((source) => (
            <span key={`${source.session}-${source.turn}`} className="cycles-card-mark-atoms">
              <CycleSourceLine source={source} />
            </span>
          ))}
        </span>
      );
    case "Waits on":
    case "Needed by":
    case "Entries":
      if (row.entries.length === 0) return <span className="cycles-card-mark-words cycles-card-mark-quiet">None yet</span>;
      return (
        <span className="cycles-card-mark-list">
          {row.entries.map((link) => (
            <span key={link.key} className="cycles-card-mark-words">
              <TugPressable
                variant="link"
                className="cycles-card-mark-link"
                data-slot="cycles-card-mark-link"
                data-to={link.key}
                onClick={(e) => onMark(link.key, e.shiftKey)}
              >
                {link.text}
              </TugPressable>
            </span>
          ))}
        </span>
      );
  }
}

/** The commit an arc joined as. A press opens its card. */
function CommitAtom({ root, sha }: { root: string; sha: string }): React.ReactElement {
  return <TugCommitShaText sha={sha} root={root} onPress={() => requestCommitCard({ root, sha })} />;
}

/** A brief, as its file's atom. One no longer on disk is named, and opens nothing. */
function BriefAtom({ brief }: { brief: CycleBriefFile }): React.ReactElement {
  if (!("path" in brief)) return <span className="cycles-card-mark-words cycles-card-mark-quiet">{brief.name}</span>;
  return <TugAtomRef entity={{ kind: "file", path: brief.path }} ellipsis="label" />;
}

/** A sketch, as its circled letter, and what it wants beside it. A press on the letter opens it. */
function SketchRef({
  sketch,
  hue,
  onMark,
}: {
  sketch: CycleReadSketch;
  hue: number | undefined;
  onMark: (key: string, beside: boolean) => void;
}): React.ReactElement {
  return (
    <span className="cycles-card-mark-sketch">
      <TugPressable
        className="cycles-card-mark-letter"
        data-slot="cycles-card-mark-sketch"
        data-to={sketch.key}
        aria-label={`Sketch ${sketch.letter}`}
        onClick={(e) => onMark(sketch.key, e.shiftKey)}
      >
        <TugSeal pressable hue={hue}>
          {sketch.letter}
        </TugSeal>
      </TugPressable>
      <span className="cycles-card-mark-want">{sketch.want}</span>
    </span>
  );
}
