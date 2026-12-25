/**
 * work-press — the presses an opened spike and an opened checklist send, on a
 * cycle or on none.
 *
 * Each is a control action on one record, named by its id, and nothing else:
 * it moves no local state. The record's change comes back on the changeset
 * feed, which is what redraws the body. A refusal comes back as the action's
 * `_err` reply, in the record's own words, and is kept here for the part that
 * was pressed: an option, an entry or an item by its number, or the record
 * itself. It shows until that part is pressed again or a press on it goes
 * through.
 *
 * Dropping an entry an answer made pointless is the cycle's own drop
 * (`@/lib/cycle-drop`).
 *
 * **Laws:** [L02] a body reads its refusal through `useWorkRefusal`, which is
 * `useSyncExternalStore` over the store. [L31] a press that does nothing
 * gives the reason where it was pressed. [L40] the rule is the record's one
 * writer's: nothing here decides what may be chosen, checked or dropped.
 *
 * @module lib/work-press
 */

import type { ControlAction } from "@tugproto/control";

import { getConnection } from "@/lib/connection-singleton";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { Subscribable } from "@/lib/subscribable";

import { FeedId } from "../protocol";

/** The presses on one part of a record, each with its words when the record gave none. */
const PART_PRESSES = {
  spike_choose: "The answer was refused.",
  spike_keep: "The keep was refused.",
  checklist_check: "The check was refused.",
  checklist_drop_item: "The drop was refused.",
  checklist_put_back: "The put back was refused.",
} as const satisfies Partial<Record<ControlAction, string>>;

/** The presses on a whole record, each with its words when the record gave none. */
const WHOLE_PRESSES = {
  spike_ask_again: "Asking again was refused.",
  spike_blocks: "The change was refused.",
  spike_informs: "The change was refused.",
  spike_drop: "The drop was refused.",
  checklist_ordered: "The change was refused.",
  checklist_unordered: "The change was refused.",
  checklist_drop: "The drop was refused.",
} as const satisfies Partial<Record<ControlAction, string>>;

/** Adding an item, which carries the item's words. */
const ADD_PRESS = "checklist_add" as const satisfies ControlAction;

/** A press on an option, an entry or an item, by its number. */
export type WorkPartPress = keyof typeof PART_PRESSES;

/** A press on the spike or the checklist itself. */
export type WorkWholePress = keyof typeof WHOLE_PRESSES;

/** Every press, for a reader that needs to know the wire takes them. */
export const WORK_PRESSES: readonly ControlAction[] = [
  ...(Object.keys(PART_PRESSES) as WorkPartPress[]),
  ...(Object.keys(WHOLE_PRESSES) as WorkWholePress[]),
  ADD_PRESS,
];

const REFUSED: ReadonlyMap<string, string> = new Map<string, string>([
  ...Object.entries(PART_PRESSES),
  ...Object.entries(WHOLE_PRESSES),
  [ADD_PRESS, "The item was refused."],
]);

/** The part a press on the whole record is kept under. */
export const WORK_ITSELF = null;

/** What a press names: the record's checkout, the record, and the part of it or the words it adds. */
export function workPressParams(
  projectDir: string,
  id: string,
  more: { item?: number; text?: string } = {},
): { project_dir: string; id: string; item?: number; text?: string } {
  return { project_dir: projectDir, id, ...more };
}

/**
 * The part an entry a spike's answer names is kept under. Its number is the
 * cycle's, so it is kept apart from the option of the same number.
 */
export const workEntryPart = (n: number): string => `entry ${n}`;

/** The part a press on `item` is kept under, by what the press's number counts. */
const partOf = (action: string, item: number): number | string => (action === "spike_keep" ? workEntryPart(item) : item);

const refusalKey = (id: string, part: number | string | null): string => `${id}:${part ?? ""}`;

/** The refusals of the presses this page sent, by record and part. */
export class WorkRefusals extends Subscribable {
  private readonly refusals = new Map<string, string>();

  /** The record's words for the last refused press on `part` of `id`, or null. */
  refusalFor = (id: string, part: number | string | null): string | null => this.refusals.get(refusalKey(id, part)) ?? null;

  /** Forget what was said of `part`: it is being pressed again. */
  clear(id: string, part: number | string | null): void {
    if (this.refusals.delete(refusalKey(id, part))) this.notify();
  }

  /** Take one control frame's body. Anything but a press's reply is ignored. */
  hear(body: unknown): void {
    if (typeof body !== "object" || body === null) return;
    const { action, id, item, message } = body as Record<string, unknown>;
    if (typeof action !== "string" || typeof id !== "string") return;
    const cut = action.lastIndexOf("_");
    const press = action.slice(0, cut);
    const refused = REFUSED.get(press);
    if (refused === undefined) return;
    const part = typeof item === "number" ? partOf(press, item) : WORK_ITSELF;
    const outcome = action.slice(cut + 1);
    if (outcome === "ok") {
      this.clear(id, part);
    } else if (outcome === "err") {
      this.refusals.set(refusalKey(id, part), typeof message === "string" && message !== "" ? message : refused);
      this.notify();
    }
  }
}

export const workRefusals = new WorkRefusals();

let listening = false;

/** Hear the replies on this page's connection, from the first press sent. */
function listen(): void {
  if (listening) return;
  const connection = getConnection();
  if (connection === null || connection === undefined) return;
  listening = true;
  const decoder = new TextDecoder();
  connection.onFrame(FeedId.CONTROL, (payload) => {
    try {
      workRefusals.hear(JSON.parse(decoder.decode(payload)));
    } catch {
      // Not a JSON control frame: none of ours.
    }
  });
}

/** The record's refusal of the last press on `part` of `id`: an option or an item by its number, an entry by {@link workEntryPart}, or {@link WORK_ITSELF}. */
export function useWorkRefusal(id: string, part: number | string | null): string | null {
  return useSyncExternalStore(workRefusals.subscribe, () => workRefusals.refusalFor(id, part));
}

function send(
  action: ControlAction,
  projectDir: string,
  id: string,
  more: { item?: number; text?: string },
): void {
  listen();
  workRefusals.clear(id, more.item !== undefined ? partOf(action, more.item) : WORK_ITSELF);
  getConnection()?.sendControlFrame(action, workPressParams(projectDir, id, more));
}

/** Press `action` on option, entry or item `item` of record `id`. */
export function sendWorkPartPress(action: WorkPartPress, projectDir: string, id: string, item: number): void {
  send(action, projectDir, id, { item });
}

/** Press `action` on the whole of record `id`. */
export function sendWorkPress(action: WorkWholePress, projectDir: string, id: string): void {
  send(action, projectDir, id, {});
}

/** Add an item saying `text` to checklist `id`. */
export function sendChecklistAdd(projectDir: string, id: string, text: string): void {
  send(ADD_PRESS, projectDir, id, { text });
}
