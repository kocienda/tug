/**
 * cycle-drop — the presses a cycle surface sends about a cycle's own
 * standing: Drop on one row, Stop on one whose brief is being written, Drop
 * All on the cycle, Shelve and Unshelve,
 * which set the cycle aside whole and bring it back, and Move To Completed
 * and Move Back, which file a finished cycle and bring it back.
 *
 * Each is a control action on the cycle's record and nothing else: it fills
 * no prompt and moves no local state. The record's change comes back on the
 * cycle feed, which is what redraws the row and takes a closed or shelved
 * cycle out of its tray. A refusal comes back as the action's `_err` reply,
 * in the cycle writer's own words, and is kept here for the row that was
 * pressed: it shows until that item is pressed again or dropped. A refused
 * Drop All, Shelve, Unshelve, Move To Completed or Move Back is kept the
 * same way, for the cycle's header.
 *
 * **Laws:** [L02] a row reads its refusal through `useCycleDropRefusal`,
 * which is `useSyncExternalStore` over the store. [L31] a press that does
 * not drop gives the reason on the row. [L40] the rule is the record's one
 * writer's: nothing here decides what may be dropped.
 *
 * @module lib/cycle-drop
 */

import type { ControlAction } from "@tugproto/control";

import { getConnection } from "@/lib/connection-singleton";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { Subscribable } from "@/lib/subscribable";

import { FeedId } from "../protocol";

/** The control action that drops one entry or sketch. */
export const CYCLE_DROP_ACTION: ControlAction = "cycle_drop";

/** The control action that drops all that is left on a cycle. */
export const CYCLE_DROP_ALL_ACTION: ControlAction = "cycle_drop_all";

/** The control action that stops the session writing an unbriefed entry's brief. */
export const CYCLE_STOP_BRIEF_ACTION: ControlAction = "cycle_stop_brief";

/** The control action that shelves a cycle: sets it aside whole. */
export const CYCLE_SHELVE_ACTION: ControlAction = "cycle_shelve";

/** The control action that brings a shelved cycle back. */
export const CYCLE_UNSHELVE_ACTION: ControlAction = "cycle_unshelve";

/** The control action that moves a finished cycle to Completed. */
export const CYCLE_COMPLETE_ACTION: ControlAction = "cycle_complete";

/** The control action that moves a Completed cycle back among the open ones. */
export const CYCLE_UNCOMPLETE_ACTION: ControlAction = "cycle_uncomplete";

/** What a drop names: the cycle's checkout, the cycle, and the item as text. */
export function cycleDropParams(
  projectDir: string,
  cycle: string,
  item: number | string,
): { project_dir: string; cycle: string; item: string } {
  return { project_dir: projectDir, cycle, item: String(item) };
}

/** What a press on the whole cycle names: the cycle's checkout and the cycle. */
export function cycleWholeParams(projectDir: string, cycle: string): { project_dir: string; cycle: string } {
  return { project_dir: projectDir, cycle };
}

/** One item of one cycle: an entry's number or a sketch's letter, as text. */
const refusalKey = (cycle: string, item: number | string): string => `${cycle}:${String(item).toUpperCase()}`;

/** The item a whole-cycle press's refusal is kept under: the cycle itself, which no entry or sketch is named. */
export const CYCLE_ITSELF = "";

/** The replies of the presses on one item, each with its words when the writer gave none. */
const ITEM_REPLIES: ReadonlyArray<[verb: string, refused: string]> = [
  ["cycle_drop", "The drop was refused."],
  ["cycle_stop_brief", "The stop was refused."],
];

/** The replies of the presses on the whole cycle, each with its words when the writer gave none. */
const WHOLE_REPLIES: ReadonlyArray<[verb: string, refused: string]> = [
  ["cycle_drop_all", "The drop was refused."],
  ["cycle_shelve", "The shelve was refused."],
  ["cycle_unshelve", "The unshelve was refused."],
  ["cycle_complete", "The move to Completed was refused."],
  ["cycle_uncomplete", "The move back was refused."],
];

/**
 * The refusals of the drops this page sent, by cycle and item. A drop that
 * succeeds needs no word here: the record's change redraws the row.
 */
export class CycleDropRefusals extends Subscribable {
  private readonly refusals = new Map<string, string>();

  /** The writer's words for the last refused drop of `item`, or null. */
  refusalFor = (cycle: string, item: number | string): string | null =>
    this.refusals.get(refusalKey(cycle, item)) ?? null;

  /** Forget what was said of `item`: it is being pressed again. */
  clear(cycle: string, item: number | string): void {
    if (this.refusals.delete(refusalKey(cycle, item))) this.notify();
  }

  /** Take one control frame's body. Anything but a drop's reply is ignored. */
  hear(body: unknown): void {
    if (typeof body !== "object" || body === null) return;
    const { action, cycle, item, message } = body as Record<string, unknown>;
    if (typeof cycle !== "string") return;
    const said = typeof message === "string" && message !== "" ? message : null;
    for (const [verb, refused] of WHOLE_REPLIES) {
      if (action === `${verb}_ok`) {
        this.clear(cycle, CYCLE_ITSELF);
      } else if (action === `${verb}_err`) {
        this.refusals.set(refusalKey(cycle, CYCLE_ITSELF), said ?? refused);
        this.notify();
      }
    }
    if (typeof item !== "string" || item === CYCLE_ITSELF) return;
    for (const [verb, refused] of ITEM_REPLIES) {
      if (action === `${verb}_ok`) {
        this.clear(cycle, item);
      } else if (action === `${verb}_err`) {
        this.refusals.set(refusalKey(cycle, item), said ?? refused);
        this.notify();
      }
    }
  }
}

export const cycleDropRefusals = new CycleDropRefusals();

let listening = false;

/** Hear the replies on this page's connection, from the first drop sent. */
function listen(): void {
  if (listening) return;
  const connection = getConnection();
  if (connection === null || connection === undefined) return;
  listening = true;
  const decoder = new TextDecoder();
  connection.onFrame(FeedId.CONTROL, (payload) => {
    try {
      cycleDropRefusals.hear(JSON.parse(decoder.decode(payload)));
    } catch {
      // Not a JSON control frame: none of ours.
    }
  });
}

/** The writer's refusal of the last drop of `item` on `cycle`, for its row; of the last press on the whole cycle, with {@link CYCLE_ITSELF}. */
export function useCycleDropRefusal(cycle: string, item: number | string): string | null {
  return useSyncExternalStore(cycleDropRefusals.subscribe, () => cycleDropRefusals.refusalFor(cycle, item));
}

/** Drop entry `item` (its number) or sketch `item` (its letter) of `cycle`. */
export function sendCycleDrop(projectDir: string, cycle: string, item: number | string): void {
  listen();
  cycleDropRefusals.clear(cycle, item);
  getConnection()?.sendControlFrame(CYCLE_DROP_ACTION, cycleDropParams(projectDir, cycle, item));
}

/** Stop the session writing the brief of entry `item` of `cycle`, which leaves the entry to be briefed or dropped. */
export function sendCycleStopBrief(projectDir: string, cycle: string, item: number | string): void {
  listen();
  cycleDropRefusals.clear(cycle, item);
  getConnection()?.sendControlFrame(CYCLE_STOP_BRIEF_ACTION, cycleDropParams(projectDir, cycle, item));
}

/** Send one press on the whole of `cycle`, forgetting what the last one was told. */
function sendWhole(action: ControlAction, projectDir: string, cycle: string): void {
  listen();
  cycleDropRefusals.clear(cycle, CYCLE_ITSELF);
  getConnection()?.sendControlFrame(action, cycleWholeParams(projectDir, cycle));
}

/** Drop all of `cycle`: every entry that has not started and every pending sketch. */
export function sendCycleDropAll(projectDir: string, cycle: string): void {
  sendWhole(CYCLE_DROP_ALL_ACTION, projectDir, cycle);
}

/** Shelve `cycle`: set it aside whole, with nothing dropped. */
export function sendCycleShelve(projectDir: string, cycle: string): void {
  sendWhole(CYCLE_SHELVE_ACTION, projectDir, cycle);
}

/** Unshelve `cycle`: bring it back into view as it was. */
export function sendCycleUnshelve(projectDir: string, cycle: string): void {
  sendWhole(CYCLE_UNSHELVE_ACTION, projectDir, cycle);
}

/** Move `cycle` to Completed: its work is finished and the user files it. */
export function sendCycleComplete(projectDir: string, cycle: string): void {
  sendWhole(CYCLE_COMPLETE_ACTION, projectDir, cycle);
}

/** Move `cycle` back among the open cycles, where its band offers the move again. */
export function sendCycleUncomplete(projectDir: string, cycle: string): void {
  sendWhole(CYCLE_UNCOMPLETE_ACTION, projectDir, cycle);
}
