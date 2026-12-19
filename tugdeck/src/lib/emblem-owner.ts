/**
 * emblem-owner.ts — whose look a Change Emblem… changes, and what the open
 * owners wear.
 *
 * A look, an emblem and its tint, has one of two owners: a cycle, which every
 * arc on it wears, or a line of work, which its sessions wear while they run
 * no arc on a cycle. Which one a surface means is the resolver's answer, the
 * same answer that decides what it draws ([B06]): a ship, a cycle's head or a
 * session bound to an arc on a cycle changes the cycle; a loose session
 * changes its line. Nothing on the menu says which, because the user gets the
 * look they are looking at.
 *
 * The picker marks, beside each emblem, the open owner wearing it now, so a
 * choice that shares an emblem is made knowing it ([B10]). An open owner is a
 * cycle that is neither closed nor shelved, and a line whose emblem the deck
 * holds.
 *
 * The pure functions take what they read; the `…Now` ones read the stores, for
 * a menu's handler, which runs outside a render.
 *
 * @module lib/emblem-owner
 */

import type { CycleWire } from "./changeset-types";
import { arcPlace } from "./arc-lane";
import { arcForSessionNow } from "./arc-session-index";
import { cyclesNow } from "./cycle-store";
import { emblemTint } from "./emblems";
import { sessionEmblemStore } from "./session-emblem-store";
import { identityKeyForSession } from "./session-line-store";
import { sessionNameStore } from "./session-name-store";
import { sessionTagStore } from "./session-tag-store";

/** The owner of one look, with the look it wears now. */
export type EmblemOwner =
  | {
      readonly kind: "line";
      readonly lineId: string;
      /** What the picker calls it: the line's name, else its callsign. */
      readonly label: string;
      readonly emblem: string | null;
      readonly tint: number | null;
    }
  | {
      readonly kind: "cycle";
      readonly cycle: string;
      readonly projectDir: string;
      /** The cycle's name. */
      readonly label: string;
      readonly emblem: string | null;
      readonly tint: number | null;
    };

/** What a Change Emblem… item names: the session or the cycle it was raised on. */
export type EmblemTarget = { readonly session: string } | { readonly cycle: string };

/** Whether a value is an {@link EmblemTarget}: an action's payload, unchecked. */
export function isEmblemTarget(value: unknown): value is EmblemTarget {
  if (value === null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    (typeof v.session === "string" && v.session.length > 0) ||
    (typeof v.cycle === "string" && v.cycle.length > 0)
  );
}

/** A cycle that is open: neither closed nor shelved. */
function isOpenCycle(cycle: CycleWire): boolean {
  return cycle.closed_at === undefined && cycle.shelved === undefined;
}

/** The owner of a cycle's look. */
export function cycleEmblemOwner(cycle: CycleWire): EmblemOwner {
  return {
    kind: "cycle",
    cycle: cycle.id,
    projectDir: cycle.project_dir,
    label: cycle.name,
    emblem: cycle.emblem ?? null,
    tint: emblemTint(cycle.tint),
  };
}

/** What a session's owner is resolved from. */
export interface SessionLookFacts {
  /** The session's line. */
  readonly lineId: string;
  /** The line's name or callsign, for the picker's title. */
  readonly label: string;
  /** The line's own emblem and its tint. */
  readonly emblem: string | null;
  readonly tint: number | null;
  /** The arc the session is bound to, if any. */
  readonly arc: { readonly name: string; readonly ownerId: string } | null;
}

/**
 * The owner of the look a session wears: the cycle of the arc it is bound to,
 * when that arc is on one, else its own line.
 */
export function sessionEmblemOwner(cycles: readonly CycleWire[], facts: SessionLookFacts): EmblemOwner {
  const place = arcPlace(cycles, facts.arc?.name ?? null, facts.arc?.ownerId ?? null);
  if (place !== null) return cycleEmblemOwner(place.cycle);
  return { kind: "line", lineId: facts.lineId, label: facts.label, emblem: facts.emblem, tint: facts.tint };
}

/** Each open owner's emblem, as the picker reads it: the emblem and who wears it. */
export interface WornEmblem {
  readonly emblem: string;
  /** The wearer, as `kind:id`, to leave the owner being changed out. */
  readonly key: string;
  readonly label: string;
}

/** The key an owner is known by among the worn. */
export function emblemOwnerKey(owner: EmblemOwner): string {
  return owner.kind === "cycle" ? `cycle:${owner.cycle}` : `line:${owner.lineId}`;
}

/**
 * Who wears each emblem now, leaving out `except`: the owner whose look is
 * being changed is not another wearer of its own emblem. The first wearer
 * named for an emblem is the one its tooltip names; cycles come first.
 */
export function wornEmblems(worn: readonly WornEmblem[], except: EmblemOwner | null): ReadonlyMap<string, string> {
  const skip = except === null ? null : emblemOwnerKey(except);
  const out = new Map<string, string>();
  for (const w of worn) {
    if (w.key === skip || out.has(w.emblem)) continue;
    out.set(w.emblem, w.label);
  }
  return out;
}

/** The open cycles' emblems, as wearers. */
export function cycleWearers(cycles: readonly CycleWire[]): WornEmblem[] {
  return cycles
    .filter((c) => isOpenCycle(c) && c.emblem !== undefined && c.emblem.length > 0)
    .map((c) => ({ emblem: c.emblem as string, key: `cycle:${c.id}`, label: c.name }));
}

/** A line's name for the picker: its name, else its callsign, else nothing. */
function lineLabel(lineId: string): string {
  return sessionNameStore.getName(lineId) ?? sessionTagStore.getTag(lineId) ?? "a session";
}

/** Every wearer the deck holds now: the open cycles, then the lines. */
export function wornEmblemsNow(): WornEmblem[] {
  const lines = sessionEmblemStore
    .lines()
    .map(([lineId, emblem]) => ({ emblem, key: `line:${lineId}`, label: lineLabel(lineId) }));
  return [...cycleWearers(cyclesNow()), ...lines];
}

/**
 * The owner a Change Emblem… raised on `target` changes, as the stores hold it
 * now; null when the target names nothing the deck knows.
 */
export function emblemOwnerNow(target: EmblemTarget): EmblemOwner | null {
  const cycles = cyclesNow();
  if ("cycle" in target) {
    const cycle = cycles.find((c) => c.id === target.cycle);
    return cycle === undefined ? null : cycleEmblemOwner(cycle);
  }
  const lineId = identityKeyForSession(target.session);
  const arc = arcForSessionNow(target.session);
  return sessionEmblemOwner(cycles, {
    lineId,
    label: lineLabel(lineId),
    emblem: sessionEmblemStore.getEmblem(lineId),
    tint: sessionEmblemStore.getTint(lineId),
    arc: arc === null ? null : { name: arc.name, ownerId: arc.ownerId },
  });
}
