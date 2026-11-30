/**
 * cycle-drop — the two presses that settle what will not run on a cycle,
 * sent from a cycle surface: Drop on one row, and Close on the cycle.
 *
 * Each is a control action on the cycle's record and nothing else: it fills
 * no prompt and moves no local state. The record's change comes back on the
 * cycle feed, which is what redraws the row and takes a closed cycle off the
 * surface. A refusal comes back as the action's `_err` reply, in the cycle
 * writer's own words, and is kept here for the row that was pressed: it shows
 * until that item is pressed again or dropped. A refused Close is kept the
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

/** The control action that closes a cycle by dropping all that is left. */
export const CYCLE_CLOSE_ACTION: ControlAction = "cycle_close";

/** What a drop names: the cycle's checkout, the cycle, and the item as text. */
export function cycleDropParams(
  projectDir: string,
  cycle: string,
  item: number | string,
): { project_dir: string; cycle: string; item: string } {
  return { project_dir: projectDir, cycle, item: String(item) };
}

/** What a close names: the cycle's checkout and the cycle. */
export function cycleCloseParams(projectDir: string, cycle: string): { project_dir: string; cycle: string } {
  return { project_dir: projectDir, cycle };
}

/** One item of one cycle: an entry's number or a sketch's letter, as text. */
const refusalKey = (cycle: string, item: number | string): string => `${cycle}:${String(item).toUpperCase()}`;

/** The item a Close's refusal is kept under: the cycle itself, which no entry or sketch is named. */
export const CYCLE_ITSELF = "";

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
    if (action === "cycle_close_ok") {
      this.clear(cycle, CYCLE_ITSELF);
    } else if (action === "cycle_close_err") {
      this.refusals.set(refusalKey(cycle, CYCLE_ITSELF), said ?? "The close was refused.");
      this.notify();
    }
    if (typeof item !== "string" || item === CYCLE_ITSELF) return;
    if (action === "cycle_drop_ok") {
      this.clear(cycle, item);
    } else if (action === "cycle_drop_err") {
      this.refusals.set(refusalKey(cycle, item), said ?? "The drop was refused.");
      this.notify();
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

/** The writer's refusal of the last drop of `item` on `cycle`, for its row; of the last Close, with {@link CYCLE_ITSELF}. */
export function useCycleDropRefusal(cycle: string, item: number | string): string | null {
  return useSyncExternalStore(cycleDropRefusals.subscribe, () => cycleDropRefusals.refusalFor(cycle, item));
}

/** Drop entry `item` (its number) or sketch `item` (its letter) of `cycle`. */
export function sendCycleDrop(projectDir: string, cycle: string, item: number | string): void {
  listen();
  cycleDropRefusals.clear(cycle, item);
  getConnection()?.sendControlFrame(CYCLE_DROP_ACTION, cycleDropParams(projectDir, cycle, item));
}

/** Close `cycle`: drop every entry that has not started and every pending sketch. */
export function sendCycleClose(projectDir: string, cycle: string): void {
  listen();
  cycleDropRefusals.clear(cycle, CYCLE_ITSELF);
  getConnection()?.sendControlFrame(CYCLE_CLOSE_ACTION, cycleCloseParams(projectDir, cycle));
}
