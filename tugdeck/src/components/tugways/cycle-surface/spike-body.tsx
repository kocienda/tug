/**
 * SpikeBody — a spike opened: its question, what was tried to answer it, the
 * answers it could have, and the one the user records.
 *
 * One body for every surface that opens a spike, on a cycle or on none. The
 * question leads. While it is open its answers are one choice, each with what
 * was found about it, and one button records the one that is marked. **Run in
 * New Session** opens a Session card with `/spike` in its composer, unsent.
 * While that session finds out, the body says so and names it. When the
 * session leans to an answer the body says why and marks that one, and the
 * answer is still the user's to record.
 *
 * Once it is answered the answer stands apart from the ones not chosen, with
 * Ask Again under them, and each entry the answer suggests dropping has Drop
 * and Keep. Asked again, the body says which entries stay dropped.
 *
 * For a spike on a cycle, Blocks or Informs stands over the entries it speaks
 * of (`cycle-relations`). It is disabled when there are none, and once the
 * question is answered.
 *
 * No press changes the record here: each is a control action, and its change
 * comes back on the changeset feed and redraws the body. A refusal is said
 * under the part that was pressed. Which answer is marked is the body's own
 * until it is recorded.
 *
 * Laws: [L02] refusals enter through their hooks; [L06] an option's standing
 *       is a `data-*` attribute and CSS; [L11] the controls emit and the
 *       body's responder sends; [L16] pairings declared; [L19] component
 *       authoring guide; [L20] the buttons, the choice, the segments and the
 *       atoms keep their own tokens; [L31] a refused press says why where it
 *       was pressed; [L40] what may be chosen or dropped is the record's to
 *       refuse.
 *
 * @module components/tugways/cycle-surface/spike-body
 */

import "./cycle-surface.css";
import "./spike-body.css";

import React, { useContext, useId, useState } from "react";
import { SquareArrowOutUpRight } from "lucide-react";

import { dispatchCommand } from "@/command-dispatch";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { SessionCitation } from "@/components/tugways/cards/session-identity";
import { CycleRelations } from "@/components/tugways/cycle-surface/cycle-entry-list";
import { CycleSessionChip } from "@/components/tugways/cycle-surface/cycle-parts";
import { spikeOpenAt, type CycleRead, type CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import { cycleRelationsAfter } from "@/components/tugways/cycle-surface/cycle-relations";
import {
  readSpike,
  spikeTriedWords,
  type SpikeOptionRead,
  type SpikeRead,
  type SpikeSuggestionRead,
} from "@/components/tugways/cycle-surface/spike-read";
import { WorkRefusal } from "@/components/tugways/cycle-surface/work-refusal";
import { FollowedCardContext } from "@/components/tugways/followed-card";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugCommitShaText } from "@/components/tugways/tug-commit-sha-text";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugRadioGroup } from "@/components/tugways/tug-radio-group";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { SPIKE_COMMAND, spikeCommandArgs } from "@/lib/arc-statement";
import type { SpikeTriedWire, SpikeWire } from "@/lib/changeset-types";
import { sendCycleDrop, useCycleDropRefusal } from "@/lib/cycle-drop";
import { requestCommitCard } from "@/lib/open-commit-in-card";
import { sendWorkPartPress, sendWorkPress, WORK_ITSELF, workEntryPart } from "@/lib/work-press";

const EFFECTS = [
  { value: "blocks", label: "Blocks", tooltip: "What it blocks cannot start until it is answered" },
  { value: "informs", label: "Informs", tooltip: "What it informs can start without the answer" },
];

/** The cycle a spike stands on, and its entry there. */
export interface SpikeBodyPlace {
  read: CycleRead;
  entry: CycleReadEntry;
}

export interface SpikeBodyProps {
  spike: SpikeWire;
  /** The checkout the record is in: where a press is sent and a commit is read. */
  projectDir: string;
  /** The cycle it stands on. Absent, it is the project's own. */
  place?: SpikeBodyPlace;
  /** A quiet line over the question: how it stands, where the host does not say. */
  lead?: string;
  /** The title its host shows in full, so a question that is the title is not said twice. */
  titled?: string;
  /** Whether the user may work it here. False on a record that is only read. */
  acts: boolean;
  /** Give the question up. Absent where the host draws Drop itself, or offers none. */
  onDrop?: () => void;
}

export function SpikeBody({ spike, projectDir, place, lead, titled, acts, onDrop }: SpikeBodyProps): React.ReactElement {
  const read = readSpike(
    spike,
    place !== undefined ? { entries: place.read.entries, suggested: place.entry.suggested ?? [] } : undefined,
  );
  const asks = spike.question !== titled;
  return (
    <div className="spike-body" data-slot="spike-body" data-spike={spike.id} data-state={spike.state}>
      <div className="spike-body-column">
        {lead !== undefined || asks || spike.tried !== undefined ? (
          <div className="spike-body-top">
            {lead !== undefined ? (
              <span className="cycle-surface-quiet" data-slot="spike-lead">
                {lead}
              </span>
            ) : null}
            {asks ? (
              <span className="spike-body-question" data-slot="spike-question">
                {spike.question}
              </span>
            ) : null}
            {spike.tried !== undefined ? <SpikeTried tried={spike.tried} projectDir={projectDir} /> : null}
          </div>
        ) : null}
        {spike.state === "open" && acts ? (
          <SpikeOpen spike={spike} read={read} projectDir={projectDir} place={place} onDrop={onDrop} />
        ) : (
          <SpikeSettled spike={spike} read={read} projectDir={projectDir} place={place} acts={acts} />
        )}
        {read.staysDropped !== undefined ? (
          <span className="cycle-surface-quiet" data-slot="spike-stays-dropped">
            {read.staysDropped}
          </span>
        ) : null}
        {place !== undefined ? <SpikeEffect spike={spike} projectDir={projectDir} place={place} acts={acts} /> : null}
        <WorkRefusal id={spike.id} part={WORK_ITSELF} />
      </div>
    </div>
  );
}

/* ---- What was tried ------------------------------------------------------ */

/** What was made to find out, and the file, commit or session it is in. */
function SpikeTried({ tried, projectDir }: { tried: SpikeTriedWire; projectDir: string }): React.ReactElement {
  const { commit } = tried;
  return (
    <span className="cycle-surface-line" data-slot="spike-tried">
      <span className="cycle-surface-quiet">{spikeTriedWords(tried)}</span>
      {tried.file_path !== undefined ? (
        <TugAtomRef entity={{ kind: "file", path: tried.file_path }} ellipsis="label" />
      ) : tried.file !== undefined ? (
        // A file no longer on disk is named, and is not a link.
        <span className="cycle-surface-quiet">{tried.file}</span>
      ) : null}
      {commit !== undefined ? (
        <TugCommitShaText
          sha={commit}
          root={projectDir}
          onPress={() => requestCommitCard({ root: projectDir, sha: commit })}
        />
      ) : null}
      {tried.session !== undefined ? <CycleSessionChip session={tried.session} /> : null}
    </span>
  );
}

/* ---- While it is open ---------------------------------------------------- */

/** The session that took the question up. It may have no card, so it is a citation: a press raises its card or resumes it. */
function SpikeSession({ spike }: { spike: SpikeWire }): React.ReactElement | null {
  if (spike.taken_by === undefined) return null;
  return <SessionCitation citedId={spike.taken_by} recordedTag={spike.taken_callsign ?? null} arc={false} />;
}

/**
 * Finding out, and the choice. Mounted only while the question is open, so an
 * answer marked and not recorded is forgotten once one is.
 */
function SpikeOpen({
  spike,
  read,
  projectDir,
  place,
  onDrop,
}: Pick<SpikeBodyProps, "spike" | "projectDir" | "place" | "onDrop"> & { read: SpikeRead }): React.ReactElement {
  const at = spikeOpenAt(spike);
  // What the user marked, else what the session leans to.
  const [marked, setMarked] = useState<number | undefined>(undefined);
  const pick = marked ?? spike.lean;
  const answerId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [answerId]: (value) => setMarked(Number(value)) },
  });
  return (
    <ResponderScope>
      <div className="spike-body-open" ref={responderRef as (el: HTMLDivElement | null) => void}>
        {/* One that waits on another entry is not begun yet, as an arc is not. */}
        {at === "asked" && place?.entry.state !== "waiting" ? <SpikeRun spike={spike} projectDir={projectDir} place={place} /> : null}
        {at === "running" ? (
          <div className="spike-body-box" data-slot="spike-running">
            <SpikeSession spike={spike} />
            <span>is finding out. What it finds is written under each answer.</span>
          </div>
        ) : null}
        {at === "leaning" ? (
          <div className="spike-body-box" data-slot="spike-leaning">
            <span className="spike-body-strong">The session marked the answer it leans to</span>
            {spike.lean_why !== undefined ? <span className="spike-body-why">{spike.lean_why}</span> : null}
            {spike.taken_by !== undefined ? (
              <span className="spike-body-why cycle-surface-line">
                <span className="cycle-surface-quiet">Talk it over in</span>
                <SpikeSession spike={spike} />
              </span>
            ) : null}
          </div>
        ) : null}
        {read.options.length > 0 ? (
          <TugRadioGroup
            size="md"
            aria-label="The answer"
            senderId={answerId}
            value={pick !== undefined ? String(pick) : ""}
            items={read.options.map((option) => ({
              value: String(option.n),
              label: <span className="spike-body-label">{option.label}</span>,
              ...(option.found !== undefined || option.drops !== undefined ? { description: <SpikeFound option={option} /> } : {}),
            }))}
          />
        ) : (
          <span className="cycle-surface-quiet" data-slot="spike-no-options">
            No answers to choose from yet
          </span>
        )}
        {read.options.length > 0 || onDrop !== undefined ? (
          <div className="spike-body-row" data-slot="spike-acts">
            {read.options.length > 0 ? (
              <TugPushButton
                size="sm"
                emphasis={at === "leaning" ? "filled" : "outlined"}
                role="action"
                disabled={pick === undefined}
                onClick={() => {
                  if (pick !== undefined) sendWorkPartPress("spike_choose", projectDir, spike.id, pick);
                }}
              >
                Record Answer
              </TugPushButton>
            ) : null}
            {onDrop !== undefined ? (
              <span className="spike-body-end" data-slot="cycle-surface-drop">
                <TugPushButton size="sm" subtype="text" emphasis="ghost" onClick={onDrop}>
                  Drop
                </TugPushButton>
              </span>
            ) : null}
          </div>
        ) : null}
        {pick !== undefined ? <WorkRefusal id={spike.id} part={pick} /> : null}
      </div>
    </ResponderScope>
  );
}

/** Opens a Session card with `/spike` and the question's address in its composer, unsent. */
function SpikeRun({ spike, projectDir, place }: Pick<SpikeBodyProps, "spike" | "projectDir" | "place">): React.ReactElement {
  const followed = useContext(FollowedCardContext);
  return (
    <div className="spike-body-row" data-slot="spike-run">
      <TugPushButton
        size="sm"
        emphasis="filled"
        role="action"
        subtype="icon-text"
        icon={<SquareArrowOutUpRight />}
        onClick={() =>
          dispatchCommand(TUG_ACTIONS.OPEN_IN_NEW_SESSION, {
            name: SPIKE_COMMAND,
            args: spikeCommandArgs({ id: spike.id, ...(place !== undefined ? { cycle: place.read.id, n: place.entry.n } : {}) }),
            ...(projectDir !== "" ? { projectDir } : {}),
            ...(followed !== null ? { originCardId: followed } : {}),
          })
        }
      >
        Run in New Session
      </TugPushButton>
    </div>
  );
}

/** What was found about an answer, and the drops it would suggest. */
function SpikeFound({ option }: { option: SpikeOptionRead }): React.ReactElement {
  return (
    <span className="spike-body-found">
      {option.found !== undefined ? <span>{option.found}</span> : null}
      {option.drops !== undefined ? <span>{option.drops}</span> : null}
    </span>
  );
}

/* ---- Once it is settled, or only read ------------------------------------- */

function SpikeSettled({
  spike,
  read,
  projectDir,
  place,
  acts,
}: Pick<SpikeBodyProps, "spike" | "projectDir" | "place" | "acts"> & { read: SpikeRead }): React.ReactElement {
  const answer = read.options.find((option) => option.standing === "answer");
  const others = read.options.filter((option) => option !== answer);
  return (
    <>
      {answer !== undefined ? (
        <div className="spike-body-answer" data-slot="spike-option" data-option={answer.n} data-standing={answer.standing}>
          <span className="spike-body-strong">{answer.label}</span>
          {answer.found !== undefined ? <span>{answer.found}</span> : null}
          <span className="cycle-surface-line">
            <span className="cycle-surface-quiet">
              {spike.taken_by !== undefined ? "You answered this. It was tried in" : "You answered this."}
            </span>
            <SpikeSession spike={spike} />
          </span>
        </div>
      ) : null}
      {others.length > 0 ? (
        <div className="spike-body-others">
          {answer !== undefined ? <span className="cycle-surface-quiet">Not chosen</span> : null}
          {others.map((option) => (
            <div key={option.n} className="spike-body-other" data-slot="spike-option" data-option={option.n} data-standing={option.standing}>
              <span>{option.label}</span>
              {option.found !== undefined || option.drops !== undefined ? (
                <span className="cycle-surface-quiet">
                  <SpikeFound option={option} />
                </span>
              ) : null}
            </div>
          ))}
        </div>
      ) : answer === undefined ? (
        <span className="cycle-surface-quiet" data-slot="spike-no-options">
          No answers were set down
        </span>
      ) : null}
      {place !== undefined
        ? read.suggestions.map((suggestion) => (
            <SpikeSuggestion
              key={suggestion.n}
              suggestion={suggestion}
              spike={spike}
              projectDir={projectDir}
              cycle={place.read.id}
              acts={acts}
            />
          ))
        : null}
      {acts && spike.state === "answered" ? (
        <div className="spike-body-row" data-slot="spike-acts">
          <TugPushButton size="sm" emphasis="outlined" onClick={() => sendWorkPress("spike_ask_again", projectDir, spike.id)}>
            Ask Again
          </TugPushButton>
        </div>
      ) : null}
    </>
  );
}

function SpikeSuggestion({
  suggestion,
  spike,
  projectDir,
  cycle,
  acts,
}: {
  suggestion: SpikeSuggestionRead;
  spike: SpikeWire;
  projectDir: string;
  cycle: string;
  acts: boolean;
}): React.ReactElement {
  const { n, text, standing, mayDrop } = suggestion;
  const dropRefusal = useCycleDropRefusal(cycle, n);
  return (
    <div className="spike-body-suggestion" data-slot="spike-suggestion" data-entry={n} data-standing={standing}>
      <span className="spike-body-words">
        <span className={standing === "suggested" ? undefined : "cycle-surface-quiet"}>{text}</span>
        {dropRefusal !== null ? (
          <span className="cycle-surface-note" role="status">
            {dropRefusal}
          </span>
        ) : null}
        <WorkRefusal id={spike.id} part={workEntryPart(n)} />
      </span>
      {acts && standing === "suggested" ? (
        <TugPushButton
          size="xs"
          subtype="text"
          emphasis="ghost"
          aria-label={`Keep ${n}`}
          onClick={() => sendWorkPartPress("spike_keep", projectDir, spike.id, n)}
        >
          Keep
        </TugPushButton>
      ) : null}
      {acts && mayDrop ? (
        <TugPushButton
          size="xs"
          subtype="text"
          emphasis="outlined"
          aria-label={`Drop ${n}`}
          onClick={() => sendCycleDrop(projectDir, cycle, n)}
        >
          Drop
        </TugPushButton>
      ) : null}
    </div>
  );
}

/* ---- What it does to other work ------------------------------------------- */

/** Blocks or Informs, over the entries it is said of. */
function SpikeEffect({
  spike,
  projectDir,
  place,
  acts,
}: {
  spike: SpikeWire;
  projectDir: string;
  place: SpikeBodyPlace;
  acts: boolean;
}): React.ReactElement | null {
  const effectId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [effectId]: (value) => sendWorkPress(value === "informs" ? "spike_informs" : "spike_blocks", projectDir, spike.id),
    },
  });
  const after = cycleRelationsAfter(place.read, place.entry);
  const sets = acts && spike.state !== "dropped";
  if (!sets && after.length === 0) return null;
  return (
    <ResponderScope>
      <div className="spike-body-effect" data-slot="spike-effect" ref={responderRef as (el: HTMLDivElement | null) => void}>
        {sets ? (
          <div className="spike-body-row">
            <TugSegmentedControl
              size="xs"
              items={EFFECTS}
              value={spike.effect}
              senderId={effectId}
              disabled={after.length === 0 || spike.state !== "open"}
              aria-label="Whether this question blocks or informs"
            />
            {after.length === 0 ? <span className="cycle-surface-quiet">Nothing here to block or inform</span> : null}
          </div>
        ) : null}
        <CycleRelations read={place.read} relations={after} />
      </div>
    </ResponderScope>
  );
}
