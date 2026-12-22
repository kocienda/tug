/**
 * cycle-hosting — what a card gives the cycles it draws: an entry's verbs
 * from the row behind its owner key, the session a chip goes to, and the
 * acts a press sends (a proposal's answer, Drop, Drop All, Shelve, Move To
 * Completed, Start).
 *
 * A drawing of a cycle holds none of these; it takes them from its host
 * (`CycleHostPartsContext`). They are built here once, so every card that
 * draws cycles presses the same verbs with the same refusals and confirms.
 * The Session card's shade takes the verbs and the acts from here too, and
 * keeps its own Start, which fills its own prompt.
 *
 * A host mounts its cycles inside an `ArcVerbsHost`, which owns the one
 * confirm the verbs raise, and under a `FollowedCardContext`, which is the
 * card a Bind aims at and a new Session card is placed beside.
 *
 * Laws: [L02] reads no store but through hooks; [L11] each act is a control
 *       action or a command, and the record's change comes back on the cycle
 *       feed; [L31] a refusal is kept by `cycle-drop` and said on the cycle.
 *
 * @module components/arcs/cycle-hosting
 */

import React, { useCallback, useContext } from "react";

import { CycleEntryVerbs } from "@/components/arcs/arc-row-verbs";
import type { CycleEntryRows } from "@/components/arcs/arcs-projection";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import type { CycleProposalAnswer } from "@/components/tugways/cycle-surface/cycle-parts";
import type { CycleRead, CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import { FollowedCardContext } from "@/components/tugways/followed-card";
import { dispatchCommand } from "@/command-dispatch";
import { ARC_COMMAND, arcCommandArgs, entryStatedArc } from "@/lib/arc-statement";
import { sendCycleComplete, sendCycleDrop, sendCycleDropAll, sendCycleShelve } from "@/lib/cycle-drop";
import { sendCycleProposal } from "@/lib/cycle-proposal";
import { openCitedSession } from "@/lib/session-open";

/** The acts a press on a cycle sends, each naming the cycle and its checkout. */
export interface CycleActs {
  /** Answer a sketch's proposal. */
  onProposal: (letter: string, answer: CycleProposalAnswer) => void;
  /** Drop one item: an entry by its number, a sketch by its letter. */
  onDrop: (item: string) => void;
  /** Drop everything of the cycle that has not started. */
  onDropAll: () => void;
  /** Put the cycle out of view, with nothing dropped. */
  onShelve: () => void;
  /** Move the finished cycle to Completed. */
  onComplete: () => void;
}

/** The acts of the cycle `id` in the checkout `projectDir`. */
export function cycleActs(projectDir: string, id: string): CycleActs {
  return {
    onProposal: (letter, answer) => sendCycleProposal(projectDir, id, letter, answer),
    onDrop: (item) => sendCycleDrop(projectDir, id, item),
    onDropAll: () => sendCycleDropAll(projectDir, id),
    onShelve: () => sendCycleShelve(projectDir, id),
    onComplete: () => sendCycleComplete(projectDir, id),
  };
}

/**
 * An open entry's verbs: the ones its arc has as a loose row, from the row
 * behind the entry's owner key. An entry with no arc has none.
 */
export function useCycleEntryVerbs(rows: CycleEntryRows): (entry: CycleReadEntry) => React.ReactNode {
  return useCallback(
    (entry: CycleReadEntry): React.ReactNode => {
      const owner = entry.ownerId;
      if (owner === undefined) return null;
      const arc = rows.arcs.get(owner) ?? null;
      const plan = rows.plans.get(owner) ?? null;
      return arc !== null || plan !== null ? <CycleEntryVerbs arc={arc} plan={plan} /> : null;
    },
    [rows],
  );
}

/** Everything a card gives one open cycle it draws. */
export interface CycleHosting extends CycleActs {
  verbs: (entry: CycleReadEntry) => React.ReactNode;
  onOpenSession: (session: string) => void;
  onStart: (entry: CycleReadEntry) => void;
}

/**
 * What a card gives each open cycle it draws. Each call builds a new object,
 * so a host that puts it in a context memoizes it by cycle.
 *
 * Start opens a new Session card on the cycle's project with the ready
 * entry's arc command in its prompt, unsent, on the deck's default model: the
 * user reads it, changes the model if they want, and presses Return. The card
 * is rung where it lands ([P04]), placed from the card the host follows when
 * there is one.
 */
export function useCycleHosting(rows: CycleEntryRows): (read: CycleRead) => CycleHosting {
  const followedCardId = useContext(FollowedCardContext);
  const verbs = useCycleEntryVerbs(rows);
  return useCallback(
    (read: CycleRead): CycleHosting => ({
      ...cycleActs(read.projectDir, read.id),
      verbs,
      onOpenSession: openCitedSession,
      onStart: (entry) => {
        dispatchCommand(TUG_ACTIONS.OPEN_IN_NEW_SESSION, {
          name: ARC_COMMAND,
          args: arcCommandArgs(entryStatedArc(entry)),
          ...(read.projectDir !== "" ? { projectDir: read.projectDir } : {}),
          ...(followedCardId !== null ? { originCardId: followedCardId } : {}),
        });
      },
    }),
    [verbs, followedCardId],
  );
}
