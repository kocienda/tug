/**
 * arc-shade-controller — which of a Session card's pushup shades is raised.
 *
 * A pushup shade rises from the bottom of the transcript, above the status
 * row, and the transcript gives up its height to it. Each of the row's cells
 * has one, and at most one is up at a time. Which one is card chrome state,
 * like the Changes and History shades' view choice, so it is held the same
 * way: one subscribable store per Session card body, owned through a lazy
 * `useRef`.
 *
 * The store's value is the raised kind, or `null` when none is up. One shade
 * at a time is therefore a property of the value and not a rule kept between
 * stores: raising a kind while another is up replaces it in one commit, with
 * one listener fire, and no reader ever sees two.
 *
 * It is a store of its own rather than more `ShadeView` values because the two
 * differ on what they cover. A `ShadeView` shade stands over the status row
 * too, and the card takes the row's cells out of the Tab walk while one is
 * up; a pushup shade leaves the row in view, because the row's cell is the
 * control that lowers it. The two are not exclusive: a Changes or History
 * shade stands over a raised pushup shade without lowering it, and the pushup
 * shade is there again when that shade leaves. Find opens beside it. Only
 * share mode, which selects transcript turns the shade would cover, is
 * exclusive with it, and the card keeps that in both directions.
 *
 * Readers: the shade and the status row, through `useSyncExternalStore`
 * ([L02]), and the card's subscriptions that keep a shade and share mode
 * apart ([L22]).
 *
 * @module lib/arc-shade-controller
 */

import { Subscribable } from "./subscribable";

/** The pushup shades a Session card has, one per status-row cell. */
export const SHADE_KINDS = ["state", "time", "context", "cycle", "jobs"] as const;

/** One of a Session card's pushup shades, named for the cell that raises it. */
export type ShadeKind = (typeof SHADE_KINDS)[number];

/** The store's value: the raised shade's kind, or `null` when none is up. */
export type RaisedShade = ShadeKind | null;

/** A shade that shows a cell's reading: every kind but the cycle's. */
export type ReadingShadeKind = Exclude<ShadeKind, "cycle">;

/** The raised shade when it is a reading's, and `null` for the cycle's or none. */
export function readingShadeOf(raised: RaisedShade): ReadingShadeKind | null {
  return raised === null || raised === "cycle" ? null : raised;
}

/**
 * Per-card pushup shade store. `subscribe` and `getSnapshot` are stable,
 * pre-bound references, safe to hand straight to `useSyncExternalStore`; the
 * snapshot is a string or `null`, so it is referentially stable by value.
 */
export class ArcShadeController extends Subscribable {
  private raised: RaisedShade = null;
  private readonly rises = new Map<ShadeKind, number>();

  /** The raised shade's kind, or `null` when none is up. */
  getSnapshot = (): RaisedShade => this.raised;

  /**
   * How many times the shade of this kind has risen. A shade whose body
   * starts at a rest of its own keys that body by it, so each rise mounts it
   * afresh, in the commit the shade rises in.
   */
  risesOf(kind: ShadeKind): number {
    return this.rises.get(kind) ?? 0;
  }

  /** Whether any shade is up. */
  anyRaised(): boolean {
    return this.raised !== null;
  }

  /** Whether the shade of this kind is the one that is up. */
  isRaised(kind: ShadeKind): boolean {
    return this.raised === kind;
  }

  /**
   * Raise the shade of this kind, in place of whichever was up. A no-op, with
   * no listener fire, when it is already the one up.
   */
  raise(kind: ShadeKind): void {
    this.commit(kind);
  }

  /**
   * Lower the raised shade. With a kind, lower it only if that kind is the
   * one up, so a shade lowering itself never takes down the one that
   * replaced it. A no-op, with no listener fire, when nothing changes.
   */
  lower(kind?: ShadeKind): void {
    if (kind !== undefined && this.raised !== kind) return;
    this.commit(null);
  }

  /** Lower this kind's shade when it is up; otherwise raise it in place of any other. */
  toggle(kind: ShadeKind): void {
    this.commit(this.raised === kind ? null : kind);
  }

  private commit(next: RaisedShade): void {
    if (next === this.raised) return;
    this.raised = next;
    if (next !== null) this.rises.set(next, this.risesOf(next) + 1);
    this.notifyCatching((err) => {
      console.error("ArcShadeController listener threw:", err);
    });
  }
}
