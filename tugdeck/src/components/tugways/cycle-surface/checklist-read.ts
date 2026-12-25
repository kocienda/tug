/**
 * checklist-read — what an opened checklist says of each item, and the prompt
 * that makes an item a sketch.
 *
 * Which items can be checked is the server's to say (`can_check`); this names
 * the item that comes first when one cannot.
 *
 * Pure: no React, no DOM, and no store.
 *
 * @module components/tugways/cycle-surface/checklist-read
 */

import type { ChecklistItemWire, ChecklistWire } from "@/lib/changeset-types";

/** One item, as its row draws it. */
export interface ChecklistItemRead {
  n: number;
  text: string;
  state: ChecklistItemWire["state"];
  /** What a press on its checkbox does; absent when the checkbox is not live. */
  press?: "check" | "put-back";
  /** Why an open item cannot be checked yet. */
  held?: string;
  /** What became of an item that is settled and not done. */
  became?: string;
}

export function readChecklist(list: Pick<ChecklistWire, "items" | "state">): ChecklistItemRead[] {
  const first = list.items.find((item) => item.state === "open");
  // Nothing undrops, so no item of a dropped list has anything to press.
  const dropped = list.state === "dropped";
  return list.items.map((item): ChecklistItemRead => {
    const { n, text, state } = item;
    const read = { n, text, state };
    switch (state) {
      case "open":
        if (dropped) return read;
        if (item.can_check === true) return { ...read, press: "check" };
        return first !== undefined && first.n !== n ? { ...read, held: `Item ${first.n} comes first` } : read;
      case "done":
        return dropped ? read : { ...read, press: "put-back" };
      case "dropped":
        return { ...read, became: "Dropped" };
      case "sketched":
        return { ...read, became: item.sketch !== undefined ? `Now sketch ${item.sketch}` : "Now a sketch" };
    }
  });
}

/**
 * The prompt a new session opens with to make item `n` a sketch: the item's
 * own words, then where they came from and the verb that settles the item.
 */
export function checklistSketchPrompt(
  list: Pick<ChecklistWire, "id" | "name">,
  item: Pick<ChecklistItemWire, "n" | "text">,
): string {
  return `${item.text}\n\nThis is item ${item.n} of the checklist “${list.name}”, and it is too big for a list. Work it out with me as a sketch, then record that with \`tugtool sketch record --item ${list.id}/${item.n}\`, which settles the item.`;
}
