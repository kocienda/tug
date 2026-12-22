/**
 * open-card-registry.ts — the live index of mounted document cards, by kind.
 *
 * Each document card enters itself here while mounted (a layout effect, so it
 * is in place before any event, [L03]) and leaves on unmount. An open request
 * reads it to reuse a card already showing what it was asked for, rather than
 * spawning a duplicate; the Cards card reads it to name the files on screen;
 * the body verbs read it to drive a card in place. An entry's callbacks read
 * the card's live state at call time ([L07]).
 *
 * One map per kind, each with its own entry shape, its own version and its own
 * subscribers, so a projection of one kind re-reads on that kind's changes and
 * no other. The per-kind finders below carry each kind's matching rule.
 *
 * @module lib/open-card-registry
 */

import type { CyclesCardScope } from "./cycles-scope";
import type { DiffDescriptor } from "./git-diff-store";
import { createSubscribable } from "./subscribable";

// ---------------------------------------------------------------------------
// Entry shapes
// ---------------------------------------------------------------------------

/** What a card raised from a commit atom is seeded with, and re-pointed to. */
export interface CommitCardTarget {
  /** Repository root the commit is read in. */
  root: string;
  /** The commit's sha — eight characters or forty. */
  sha: string;
}

export interface CommitCardOpenEntry {
  /** The commit this card currently shows, or null before it is seeded. */
  getTarget(): CommitCardTarget | null;
  /** Re-point this card at another commit (fires a fresh request). */
  setTarget(target: CommitCardTarget): void;
}

export interface DiffCardOpenEntry {
  /** The card's current descriptor key (`diffDescriptorKey`), or null. */
  getKey(): string | null;
  /**
   * The descriptor itself, or null before the card is seeded.
   *
   * Beside {@link DiffCardOpenEntry.getKey} rather than replacing it: a key
   * answers "is this the same diff?" and a descriptor answers "which diff is
   * it?", and the registration's LIVE identity resolver needs the second.
   * Without it a mounted Diff card could only be named from its persisted
   * bag, which is the durable record rather than the live truth.
   */
  getDescriptor(): DiffDescriptor | null;
  /** Re-point this card at a new descriptor (fires a fresh request). */
  setDescriptor(descriptor: DiffDescriptor): void;
}

export interface FileViewOpenEntry {
  /** The card's bound path, or null before the seed restores. */
  getPath(): string | null;
  /**
   * Rebind this card to a different file (the "reuse frontmost card" open
   * target). The new path is written through to the card's persisted state,
   * so a reload re-resumes on the file the card is actually showing.
   */
  openFile(path: string): void;
}

export interface TextCardOpenEntry {
  /** The card's canonically-bound path, or null before binding. */
  getPath(): string | null;
  /**
   * The card's display name — the bound file's basename, or the buffer's
   * untitled name (`"Untitled"`, `"Untitled-2"`, …) before it binds a path.
   * Null before the buffer names itself. The Cards card Text Files list titles an
   * unbound (path-less) row from this.
   */
  getDisplayName(): string | null;
  /**
   * True when the card has unsaved in-memory edits (manual mode). The
   * `"reuse"` open target never rebinds a dirty card — rebinding tears
   * down the buffer.
   */
  isDirty(): boolean;
  /**
   * True when the card wears its unsaved-changes mark — manual mode with a
   * dirty buffer. Narrower than {@link isDirty}, which counts the transient
   * non-clean states an automatic-save buffer passes through. The Cards card Text
   * Files row paints the same dot the card header does.
   */
  hasUnsavedMark(): boolean;
  /**
   * When this buffer last saved in the app, in ms, or null when it has not
   * this run. In memory only, so it is gone after a relaunch: the Activity
   * view orders files by their time on disk and reads this only for a buffer
   * with no file on disk to have one.
   */
  getLastSavedAt(): number | null;
  /**
   * Reveal line(s) and momentarily flash them in the theme accent —
   * caret at `line` (1-based), a fading accent wash over `line`..`endLine`
   * (or just `line`). No persistent selection. A `columns` pair narrows the
   * wash to a character range within `line` — 0-based and half-open, the
   * shape a search ref's match span arrives in.
   */
  revealLine(
    line: number,
    endLine?: number,
    columns?: readonly [number, number],
  ): void;
  /**
   * Rebind this card to a different file (the "reuse frontmost card"
   * open target). Flushes any pending edits to the current file first,
   * then reads `path` and reveals `line`..`endLine` (1-based) if given,
   * narrowed to `columns` within `line` when the reference names a span.
   */
  openFile(
    path: string,
    line?: number,
    endLine?: number,
    columns?: readonly [number, number],
  ): void;
}

export interface HelpCardOpenEntry {
  /** Scroll the document to an anchor, or hold it until the page renders. */
  scrollToAnchor(anchor: string): void;
}

export interface CyclesCardOpenEntry {
  /** The cycles the card is on now, which its saved bag may trail. */
  getScope(): CyclesCardScope;
  /** Take `cycle` in if the card lacks it, open its mark `mark`, and scroll to it. */
  show(cycle: { id: string; name: string; dir: string }, mark: string): void;
}

/** Each kind of document card, and the entry it registers. */
export interface OpenCardEntries {
  commit: CommitCardOpenEntry;
  diff: DiffCardOpenEntry;
  "file-view": FileViewOpenEntry;
  text: TextCardOpenEntry;
  help: HelpCardOpenEntry;
  cycles: CyclesCardOpenEntry;
}

export type OpenCardKind = keyof OpenCardEntries;

// ---------------------------------------------------------------------------
// The registry
// ---------------------------------------------------------------------------

interface KindIndex<K extends OpenCardKind> {
  entries: Map<string, OpenCardEntries[K]>;
  listeners: ReturnType<typeof createSubscribable>;
  version: number;
}

const indexes: { [K in OpenCardKind]?: KindIndex<K> } = {};

function indexOf<K extends OpenCardKind>(kind: K): KindIndex<K> {
  let index = indexes[kind] as KindIndex<K> | undefined;
  if (index === undefined) {
    index = { entries: new Map(), listeners: createSubscribable(), version: 0 };
    (indexes as Record<string, unknown>)[kind] = index;
  }
  return index;
}

/** Subscribe to one kind's registrations, unregistrations and bindings. */
export function subscribeOpenCards(kind: OpenCardKind, listener: () => void): () => void {
  return indexOf(kind).listeners.subscribe(listener);
}

/** One kind's version, advanced on every change its subscribers hear. */
export function getOpenCardsVersion(kind: OpenCardKind): number {
  return indexOf(kind).version;
}

/**
 * Tell one kind's subscribers it changed. Registration and unregistration call
 * this themselves; a card calls it when what an entry reports moves, as a
 * fresh card binding its path after mount does.
 */
export function notifyOpenCardsChanged(kind: OpenCardKind): void {
  const index = indexOf(kind);
  index.version += 1;
  index.listeners.notify();
}

export function registerOpenCard<K extends OpenCardKind>(
  kind: K,
  cardId: string,
  entry: OpenCardEntries[K],
): void {
  indexOf(kind).entries.set(cardId, entry);
  notifyOpenCardsChanged(kind);
}

export function unregisterOpenCard(kind: OpenCardKind, cardId: string): void {
  if (indexOf(kind).entries.delete(cardId)) notifyOpenCardsChanged(kind);
}

export function getOpenCard<K extends OpenCardKind>(
  kind: K,
  cardId: string,
): OpenCardEntries[K] | null {
  return indexOf(kind).entries.get(cardId) ?? null;
}

/** The first mounted card of `kind` whose entry `matches`. */
export function findOpenCard<K extends OpenCardKind>(
  kind: K,
  matches: (entry: OpenCardEntries[K]) => boolean,
): { cardId: string; entry: OpenCardEntries[K] } | null {
  for (const [cardId, entry] of indexOf(kind).entries) {
    if (matches(entry)) return { cardId, entry };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Each kind's matching rule
// ---------------------------------------------------------------------------

/**
 * Whether two commit targets name the same commit.
 *
 * **The match is by prefix, in either direction.** Prose writes eight
 * characters and the reply returns forty, so a card opened from a `commit:<8>`
 * pill and one opened from a History row's full sha are the same commit under
 * two spellings. Exact-string keying would open a second card for the second
 * spelling and leave the reader with two cards about one commit. The root has
 * to match exactly — the same sha in two checkouts is two different commits.
 */
export function sameCommitTarget(a: CommitCardTarget, b: CommitCardTarget): boolean {
  if (a.root !== b.root) return false;
  const left = a.sha.toLowerCase();
  const right = b.sha.toLowerCase();
  if (left.length === 0 || right.length === 0) return false;
  return left.startsWith(right) || right.startsWith(left);
}

/** The mounted Commit card showing `target`, for sha-keyed reuse. */
export function findCommitCardByTarget(
  target: CommitCardTarget,
): { cardId: string; entry: CommitCardOpenEntry } | null {
  return findOpenCard("commit", (entry) => {
    const current = entry.getTarget();
    return current !== null && sameCommitTarget(current, target);
  });
}

/** The mounted Diff card whose descriptor has `key`, for descriptor-keyed reuse. */
export function findDiffCardByKey(
  key: string,
): { cardId: string; entry: DiffCardOpenEntry } | null {
  return findOpenCard("diff", (entry) => entry.getKey() === key);
}

/** The mounted file-view card bound to `path`. */
export function findFileViewCardByPath(
  path: string,
): { cardId: string; entry: FileViewOpenEntry } | null {
  return findOpenCard("file-view", (entry) => entry.getPath() === path);
}

/** The mounted Text card bound to `path`. */
export function findTextCardByPath(
  path: string,
): { cardId: string; entry: TextCardOpenEntry } | null {
  return findOpenCard("text", (entry) => entry.getPath() === path);
}
