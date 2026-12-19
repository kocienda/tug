/**
 * emblem-picker-store.ts — the one emblem picker a page shows, and what it
 * knows.
 *
 * Change Emblem… on any surface opens the picker here ([B05]): the owner it
 * changes (`emblem-owner.ts`), the place it stands, and the emblems the
 * rotation has used this round, asked of tugcast as it opens. A pick sends one
 * `set_emblem` write ([B09]) and applies at once in the picker; every surface
 * redraws from its own feed when the write lands, the picker included, so the
 * look shown is the written one. The picker stays open for another try, and
 * a press outside it or Escape closes it.
 *
 * The place is just under the emblem the pressed thing wears, when the press
 * landed on a row or mark that wears exactly one; otherwise where the pointer
 * last went down or asked for a menu, which is where the menu that offered
 * the item stood. A press inside a menu moves neither, so choosing the item
 * does not carry the picker to the item. The page's `EmblemPickerHost`
 * reports them, and draws the picker from this store ([L02]).
 *
 * @module lib/emblem-picker-store
 */

import { registerAction } from "../action-registry";
import { encodeEmblemMarks, encodeSetEmblem } from "../protocol";
import { getConnection } from "./connection-singleton";
import { type EmblemOwner, type EmblemTarget, emblemOwnerNow, wornEmblems, wornEmblemsNow } from "./emblem-owner";
import { emblemById, emblemTint } from "./emblems";
import { Subscribable } from "./subscribable";

/** The picker, while it is open. */
export interface EmblemPickerOpen {
  readonly owner: EmblemOwner;
  /** Where it stands, in client px: the menu's place. */
  readonly x: number;
  readonly y: number;
  /** Each emblem another open owner wears, and who, as it stood at the open. */
  readonly worn: ReadonlyMap<string, string>;
}

class EmblemPickerStore extends Subscribable {
  private open: EmblemPickerOpen | null = null;
  private used: ReadonlySet<string> = new Set();
  private point = { x: 0, y: 0 };
  private anchor: Element | null = null;

  /** The picker, or null while it is closed. */
  getOpen = (): EmblemPickerOpen | null => this.open;

  /** The emblems used this round; empty until tugcast answers, or when it cannot. */
  getUsed = (): ReadonlySet<string> => this.used;

  /**
   * Where the pointer last went down or asked for a menu, and the emblem
   * mark the pressed thing wears, if it wears one.
   */
  notePoint(x: number, y: number, anchor: Element | null = null): void {
    this.point = { x, y };
    this.anchor = anchor;
  }

  /**
   * Open the picker on `target`'s owner, at the last pointer place. False,
   * and nothing opens, when the target names nothing the deck knows.
   */
  openOn(target: EmblemTarget): boolean {
    const owner = emblemOwnerNow(target);
    if (owner === null) return false;
    return this.openOwner(owner);
  }

  /**
   * Open the picker on `owner`: for a caller that resolved it, and for tests.
   * Who wears what is read once, here: a picker is open for moments.
   */
  openOwner(owner: EmblemOwner, worn: ReadonlyMap<string, string> = wornEmblems(wornEmblemsNow(), owner)): boolean {
    const mark = this.anchor?.isConnected === true ? this.anchor.getBoundingClientRect() : null;
    const at = mark !== null && mark.width > 0 ? { x: mark.left, y: mark.bottom } : this.point;
    this.open = { owner, x: at.x, y: at.y, worn };
    const frame = encodeEmblemMarks();
    getConnection()?.send(frame.feedId, frame.payload);
    this.notify();
    return true;
  }

  close(): void {
    if (this.open === null) return;
    this.open = null;
    this.notify();
  }

  /**
   * Pick a look for the open owner: write it, and show it in the picker at
   * once. A look the set does not hold is not sent.
   */
  pick(emblem: string, tint: number | null): void {
    const open = this.open;
    if (open === null || emblemById(emblem) === undefined) return;
    const hue = emblemTint(tint);
    const owner = open.owner;
    const frame = encodeSetEmblem(
      owner.kind === "cycle" ? { cycle: owner.cycle, project_dir: owner.projectDir } : { line_id: owner.lineId },
      emblem,
      hue,
    );
    getConnection()?.send(frame.feedId, frame.payload);
    this.open = { ...open, owner: { ...owner, emblem, tint: hue } };
    this.notify();
  }

  /** What tugcast said of the round. Unknown marks nothing. */
  setUsed(used: readonly string[], known: boolean): void {
    this.used = new Set(known ? used : []);
    this.notify();
  }
}

/** The page's one picker. */
export const emblemPickerStore = new EmblemPickerStore();

/** Open the picker on what a Change Emblem… item names. */
export function openEmblemPicker(target: EmblemTarget): boolean {
  return emblemPickerStore.openOn(target);
}

/**
 * The picker's answers from tugcast: the round's marks, and a refused write,
 * which is logged; the picker already shows what was asked, and the surfaces
 * never moved, so the next look the feeds carry puts the picker right too.
 */
export function registerEmblemPickerActions(): void {
  registerAction("emblem_marks_ok", (payload) => {
    const used = Array.isArray(payload.used) ? payload.used.filter((u): u is string => typeof u === "string") : [];
    emblemPickerStore.setUsed(used, payload.known === true);
  });
  registerAction("set_emblem_err", (payload) => {
    console.warn("set_emblem refused", payload);
  });
}
