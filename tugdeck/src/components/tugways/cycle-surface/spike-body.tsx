/**
 * SpikeBody — a spike opened: its question, what was tried to answer it, each
 * option with what was found, and the choice.
 *
 * One body for every surface that opens a spike, on a cycle or on none. While
 * the question is open each option has Choose. Once it is answered the chosen
 * option has Ask Again, and each entry the answer suggests dropping has Drop
 * and Keep; asked again, the body says which entries stay dropped. Blocks or
 * Informs is set here for a spike on a cycle, where it says whether what waits
 * on it waits.
 *
 * No press changes anything here: each is a control action on the record, and
 * its change comes back on the changeset feed and redraws the body. A refusal
 * is said under the part that was pressed.
 *
 * Laws: [L02] refusals enter through their hooks; [L06] an option's standing
 *       is a `data-*` attribute and CSS; [L11] the segmented control emits and
 *       the body's responder sends; [L16] pairings declared; [L19] component
 *       authoring guide; [L20] the buttons, the segments and the atoms keep
 *       their own tokens; [L31] a refused press says why where it was pressed;
 *       [L40] what may be chosen or dropped is the record's to refuse.
 *
 * @module components/tugways/cycle-surface/spike-body
 */

import "./cycle-surface.css";
import "./spike-body.css";

import React, { useId } from "react";

import { CycleSessionChip } from "@/components/tugways/cycle-surface/cycle-parts";
import {
  readSpike,
  spikeTriedWords,
  type SpikeOptionRead,
  type SpikePlace,
  type SpikeSuggestionRead,
} from "@/components/tugways/cycle-surface/spike-read";
import { WorkRefusal } from "@/components/tugways/cycle-surface/work-refusal";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugCommitShaText } from "@/components/tugways/tug-commit-sha-text";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import type { SpikeTriedWire, SpikeWire } from "@/lib/changeset-types";
import { sendCycleDrop, useCycleDropRefusal } from "@/lib/cycle-drop";
import { requestCommitCard } from "@/lib/open-commit-in-card";
import { sendWorkPartPress, sendWorkPress, WORK_ITSELF, workEntryPart } from "@/lib/work-press";

const EFFECTS = [
  { value: "blocks", label: "Blocks", tooltip: "What waits on it waits for the answer" },
  { value: "informs", label: "Informs", tooltip: "It holds nothing back" },
];

/** The cycle a spike stands on: what its drops name, and the cycle they are dropped on. */
export interface SpikeBodyPlace extends SpikePlace {
  cycle: string;
}

export interface SpikeBodyProps {
  spike: SpikeWire;
  /** The checkout the record is in: where a press is sent and a commit is read. */
  projectDir: string;
  /** The cycle it stands on. Absent, it is the project's own. */
  place?: SpikeBodyPlace;
  /** The title its host shows in full, so a question that is the title is not said twice. */
  titled?: string;
  /** Whether the user may work it here. False on a record that is only read. */
  acts: boolean;
}

export function SpikeBody({ spike, projectDir, place, titled, acts }: SpikeBodyProps): React.ReactElement {
  const read = readSpike(spike, place);
  const effectId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [effectId]: (value) => sendWorkPress(value === "informs" ? "spike_informs" : "spike_blocks", projectDir, spike.id),
    },
  });
  return (
    <ResponderScope>
      <div
        className="spike-body"
        data-slot="spike-body"
        data-spike={spike.id}
        data-state={spike.state}
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        {spike.question !== titled ? (
          <span className="spike-body-question" data-slot="spike-question">
            {spike.question}
          </span>
        ) : null}
        {spike.tried !== undefined ? <SpikeTried tried={spike.tried} projectDir={projectDir} /> : null}
        {read.options.length > 0 ? (
          read.options.map((option) => (
            <SpikeOption key={option.n} option={option} spike={spike} projectDir={projectDir} acts={acts} />
          ))
        ) : (
          <span className="cycle-surface-quiet" data-slot="spike-no-options">
            No options yet
          </span>
        )}
        {place !== undefined
          ? read.suggestions.map((suggestion) => (
              <SpikeSuggestion
                key={suggestion.n}
                suggestion={suggestion}
                spike={spike}
                projectDir={projectDir}
                cycle={place.cycle}
                acts={acts}
              />
            ))
          : null}
        {read.staysDropped !== undefined ? (
          <span className="cycle-surface-quiet" data-slot="spike-stays-dropped">
            {read.staysDropped}
          </span>
        ) : null}
        {place !== undefined && acts && spike.state !== "dropped" ? (
          <div className="spike-body-effect" data-slot="spike-effect">
            <TugSegmentedControl
              size="2xs"
              items={EFFECTS}
              value={spike.effect}
              senderId={effectId}
              aria-label="Whether what waits on this question waits"
            />
          </div>
        ) : null}
        <WorkRefusal id={spike.id} part={WORK_ITSELF} />
      </div>
    </ResponderScope>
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

/* ---- The options, and what the answer suggests --------------------------- */

function SpikeOption({
  option,
  spike,
  projectDir,
  acts,
}: {
  option: SpikeOptionRead;
  spike: SpikeWire;
  projectDir: string;
  acts: boolean;
}): React.ReactElement {
  return (
    <div className="spike-body-option" data-slot="spike-option" data-option={option.n} data-standing={option.standing}>
      <span className="spike-body-words">
        <span className="spike-body-label">{option.label}</span>
        {option.found !== undefined ? <span className="cycle-surface-quiet">{option.found}</span> : null}
        {option.drops !== undefined ? <span className="cycle-surface-quiet">{option.drops}</span> : null}
        <WorkRefusal id={spike.id} part={option.n} />
      </span>
      {!acts ? null : spike.state === "open" ? (
        <TugPushButton
          size="2xs"
          subtype="text"
          emphasis="outlined"
          aria-label={`Choose ${option.label}`}
          onClick={() => sendWorkPartPress("spike_choose", projectDir, spike.id, option.n)}
        >
          Choose
        </TugPushButton>
      ) : option.standing === "answer" ? (
        <TugPushButton
          size="2xs"
          subtype="text"
          emphasis="ghost"
          onClick={() => sendWorkPress("spike_ask_again", projectDir, spike.id)}
        >
          Ask Again
        </TugPushButton>
      ) : null}
    </div>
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
          size="2xs"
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
          size="2xs"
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
