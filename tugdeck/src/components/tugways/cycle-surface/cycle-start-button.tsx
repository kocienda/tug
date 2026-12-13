/**
 * `CycleStartButton` — a ready entry's Start; `CycleBriefButtons` — an
 * unbriefed entry's Brief and Brief in a new session.
 *
 * One press, and what it does is the host's (`onStart`): the Cycles & Arcs
 * card opens a new Session card on the cycle's project with the entry's arc
 * command in its prompt, unsent; a Session card's own shade leaves it in that
 * card's prompt. Either way the command waits for the user's Return, so the
 * model can be changed before it runs.
 *
 * Start carries no menu: the press is the one way to take the command.
 *
 * Brief leaves `/brief <cycle>/<n>` in the prompt of the Session card the
 * surface follows, unsent: the shade's own card, or the card the sidebar card
 * follows, reached by `seedCommandInCard`. With no card followed there is no
 * Brief. Brief in a new session, smaller beside it, opens a new Session card
 * on the cycle's project with the same command in its composer, unsent, by
 * the shell's `run-command-in-new-session`; it needs no followed card, so it
 * is always there. Neither press sends a turn or writes a record.
 *
 * @module components/tugways/cycle-surface/cycle-start-button
 */

import React from "react";
import { FilePen, Play } from "lucide-react";

import { dispatchCommand } from "@/command-dispatch";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { cycleBriefCommand } from "@/components/tugways/cycle-surface/cycle-lines";
import type { CycleRead, CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import { FollowedCardContext } from "@/components/tugways/followed-card";
import { seedCommandInCard } from "@/components/tugways/seed-command-in-card";
import { TugPushButton } from "@/components/tugways/tug-push-button";

export interface CycleStartButtonProps {
  entry: CycleReadEntry;
  onStart: (entry: CycleReadEntry) => void;
}

export function CycleStartButton({ entry, onStart }: CycleStartButtonProps): React.ReactElement {
  return (
    <span className="tug-cycle-arc-start" data-slot="cycle-arc-start">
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

export interface CycleBriefButtonsProps {
  entry: CycleReadEntry;
  read: CycleRead;
}

export function CycleBriefButtons({ entry, read }: CycleBriefButtonsProps): React.ReactElement {
  const followed = React.useContext(FollowedCardContext);
  const command = cycleBriefCommand(read, entry);
  return (
    <span className="tug-cycle-arc-brief-verbs" data-slot="cycle-arc-brief-verbs">
      {followed !== null ? (
        <span className="tug-cycle-arc-brief-here" data-slot="cycle-arc-brief-here">
          <TugPushButton
            size="xs"
            subtype="icon-text"
            emphasis="outlined"
            icon={<FilePen />}
            onClick={() => seedCommandInCard(followed, command.name, command.args)}
          >
            Brief
          </TugPushButton>
        </span>
      ) : null}
      <span className="tug-cycle-arc-brief-new" data-slot="cycle-arc-brief-new">
        <TugPushButton
          size="2xs"
          subtype="text"
          emphasis="ghost"
          onClick={() =>
            dispatchCommand(TUG_ACTIONS.RUN_COMMAND_IN_NEW_SESSION, {
              name: command.name,
              args: command.args,
              seed: true,
              ...(read.projectDir !== "" ? { projectDir: read.projectDir } : {}),
              ...(followed !== null ? { originCardId: followed } : {}),
            })
          }
        >
          Brief in a new session
        </TugPushButton>
      </span>
    </span>
  );
}
