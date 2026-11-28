/**
 * cycle-proposal — the user's answer to a proposal that a sketch is a want
 * of its own, sent from a cycle surface.
 *
 * The answer is a control action on the cycle's record and nothing else: it
 * fills no prompt and moves no local state. The record's change comes back
 * on the cycle feed, which is what redraws the row.
 *
 * @module lib/cycle-proposal
 */

import type { ControlAction } from "@tugproto/control";

import { getConnection } from "@/lib/connection-singleton";

/** A want of its own, or keep following. */
export type CycleProposalAnswer = "own" | "follows";

/** The control action that carries an answer. */
export function cycleProposalAction(answer: CycleProposalAnswer): ControlAction {
  return answer === "own" ? "cycle_confirm_want" : "cycle_keep_following";
}

/** What the action names: the cycle's checkout, the cycle, and the sketch's letter. */
export function cycleProposalParams(
  projectDir: string,
  cycle: string,
  letter: string,
): { project_dir: string; cycle: string; letter: string } {
  return { project_dir: projectDir, cycle, letter };
}

/** Send the user's answer for the sketch lettered `letter` of `cycle`. */
export function sendCycleProposal(
  projectDir: string,
  cycle: string,
  letter: string,
  answer: CycleProposalAnswer,
): void {
  getConnection()?.sendControlFrame(cycleProposalAction(answer), cycleProposalParams(projectDir, cycle, letter));
}
