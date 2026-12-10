/**
 * `CycleStartButton` — a ready entry's Start.
 *
 * One press, and what it does is the host's (`onStart`): the Cycles & Arcs
 * card opens a new Session card on the cycle's project with the entry's arc
 * command in its prompt, unsent; a Session card's own shade leaves it in that
 * card's prompt. Either way the command waits for the user's Return, so the
 * model can be changed before it runs.
 *
 * Start carries no menu: the press is the one way to take the command.
 *
 * @module components/tugways/cycle-surface/cycle-start-button
 */

import React from "react";
import { Play } from "lucide-react";

import type { CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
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
