/**
 * `CycleStartButton` — a ready entry's Start; `CycleSpikeButton` — an open
 * question's Spike; `CycleBriefButtons` — a stub's Brief, or Stop while its
 * brief is being written. All are the next step, drawn as one size and weight.
 *
 * One press, and what it does is the host's (`onStart`): the Cycles & Arcs
 * card opens a new Session card on the entry's project with the entry's arc
 * command in its prompt, unsent; a Session card's own shade leaves it in that
 * card's prompt, or opens a new card as well when the entry is another
 * project's. Either way the command waits for the user's Return, so the
 * model can be changed before it runs.
 *
 * Start carries no menu: the press is the one way to take the command.
 *
 * Brief opens a new Session card on the cycle's project with `/brief` and a
 * sentence naming the work, the entry and its cycle, ending on the entry's
 * address (`Write the brief for “…”, entry 18 of the … cycle (<cycle>/18).`),
 * in its composer, unsent, by the shell's
 * `open-in-new-session`, as every command a surface offers now opens a card
 * of its own; it needs no followed card, so it is always there. It wears the
 * open-in-new icon a prompt offer's Open in New Session wears. The press sends
 * no turn and writes no record. Once a live session has taken the entry up
 * (`tugtool brief take`, the skill's first act), the line says `Briefing…`
 * and Stop stands in Brief's place: it interrupts that session and leaves the
 * entry to be briefed or dropped, and until then neither is offered. (Until
 * 2026-12-23 Brief stood there disabled, with Drop beside it. Until
 * 2026-12-19 a Brief seeded the followed card's prompt and a smaller Brief in
 * a new session stood beside it.)
 *
 * Spike does what Brief does, with `/spike` and a sentence naming the
 * question, its entry and its cycle. It is offered while nobody is finding
 * the answer out and nothing the question waits on is open
 * (`cycleSpikeRuns`).
 *
 * @module components/tugways/cycle-surface/cycle-start-button
 */

import React from "react";
import { Play, Square, SquareArrowOutUpRight } from "lucide-react";

import { dispatchCommand } from "@/command-dispatch";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { cycleBriefCommand, cycleSpikeCommand } from "@/components/tugways/cycle-surface/cycle-lines";
import { cycleEntryBriefing, type CycleRead, type CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import { FollowedCardContext } from "@/components/tugways/followed-card";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import type { SpikeWire } from "@/lib/changeset-types";
import { sendCycleStopBrief } from "@/lib/cycle-drop";

export interface CycleStartButtonProps {
  entry: CycleReadEntry;
  onStart: (entry: CycleReadEntry) => void;
}

export function CycleStartButton({ entry, onStart }: CycleStartButtonProps): React.ReactElement {
  return (
    <span className="cycle-arc-start" data-slot="cycle-arc-start">
      <TugPushButton
        size="xs"
        subtype="icon-text"
        emphasis="outlined"
        icon={<Play />}
        onClick={() => onStart(entry)}
      >
        Start
      </TugPushButton>
    </span>
  );
}

export interface CycleSpikeButtonProps {
  spike: SpikeWire;
  /** The checkout the question is in, where the new session opens. */
  projectDir: string;
  /** The question's place, when it is on a cycle. */
  at?: { read: CycleRead; entry: CycleReadEntry };
}

export function CycleSpikeButton({ spike, projectDir, at }: CycleSpikeButtonProps): React.ReactElement {
  const followed = React.useContext(FollowedCardContext);
  return (
    <span className="cycle-arc-start" data-slot="cycle-arc-spike">
      <TugPushButton
        size="xs"
        subtype="icon-text"
        emphasis="outlined"
        icon={<SquareArrowOutUpRight />}
        onClick={() =>
          dispatchCommand(TUG_ACTIONS.OPEN_IN_NEW_SESSION, {
            ...cycleSpikeCommand(spike, at),
            ...(projectDir !== "" ? { projectDir } : {}),
            ...(followed !== null ? { originCardId: followed } : {}),
          })
        }
      >
        Spike
      </TugPushButton>
    </span>
  );
}

export interface CycleBriefButtonsProps {
  entry: CycleReadEntry;
  read: CycleRead;
}

export function CycleBriefButtons({ entry, read }: CycleBriefButtonsProps): React.ReactElement {
  const followed = React.useContext(FollowedCardContext);
  const command = cycleBriefCommand(read, entry);
  if (cycleEntryBriefing(entry)) {
    return (
      <span className="cycle-arc-brief-verbs" data-slot="cycle-arc-brief-verbs" data-briefing>
        <span className="cycle-arc-brief-new" data-slot="cycle-arc-brief-stop">
          <TugPushButton
            size="xs"
            subtype="icon-text"
            emphasis="outlined"
            icon={<Square />}
            onClick={() => sendCycleStopBrief(read.projectDir, read.id, entry.n)}
          >
            Stop
          </TugPushButton>
        </span>
      </span>
    );
  }  return (
    <span className="cycle-arc-brief-verbs" data-slot="cycle-arc-brief-verbs">
      <span className="cycle-arc-brief-new" data-slot="cycle-arc-brief-new">
        <TugPushButton
          size="xs"
          subtype="icon-text"
          emphasis="outlined"
          icon={<SquareArrowOutUpRight />}
          onClick={() =>
            dispatchCommand(TUG_ACTIONS.OPEN_IN_NEW_SESSION, {
              name: command.name,
              args: command.prompt,
              ...(read.projectDir !== "" ? { projectDir: read.projectDir } : {}),
              ...(followed !== null ? { originCardId: followed } : {}),
            })
          }
        >
          Brief
        </TugPushButton>
      </span>
    </span>
  );
}
