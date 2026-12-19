/**
 * preview-request.ts — the question a card asks when it shows an image or a
 * PDF large: the app-wide preview, drawn over the whole window.
 *
 * A card's page cannot draw past its own box, so the preview is drawn in the
 * overlay page above every card. It follows the naming dialog's pattern
 * (`workspace-name-request.ts`): the shell holds one numbered question at a
 * time, relays it to the overlay as `overlay.preview`, and takes the answer
 * back as `overlay.previewAnswer`. Where the host keeps no overlay the
 * shell's page draws the preview itself, from this store.
 *
 * Three pages take part, and each has its own part of this module:
 *
 * - **The card** asks ({@link requestPreview}): the items, the item to start
 *   on, the clicked thumbnail measured in its own page, whether it can remove
 *   items, and what to do with the answer. The ask crosses to the shell as
 *   `overlay.openPreview`, named by a token the card mints, and the answer
 *   comes back to the card as `overlay.previewAnswered` under that token.
 * - **The shell** holds the question ({@link openPreview}): numbered, with
 *   the asking card's id, its token, and the thumbnail's rect in window
 *   points. A second ask while one is open replaces it, and the replaced
 *   card is told so.
 * - **The page that draws it** — the overlay, or the shell where there is
 *   none — adopts the question ({@link adoptPreviewRequest}) and answers it
 *   ({@link answerPreview}): closed on item *k*, or remove item *k*. An
 *   answer names the question's number, so one that crosses a later ask on
 *   the bus is dropped rather than taken for the new one.
 *
 * The preview zooms open from the clicked thumbnail and back to the
 * thumbnail of the item on show when it closes, which paging may have moved
 * to another item. So a close is held: the shell asks the card where that
 * thumbnail stands now ({@link answerPreviewLocate}), and waits for the
 * answer a bounded time, as the naming dialog waits for its row; a rect sets
 * the question's `to`, and none, or none in time, closes it with the fade
 * alone. The run is decoration, so nothing waits on it longer than the
 * bound ([L33]).
 *
 * Items cross as data. A path item carries its path; a pasted image has no
 * path, and its bytes live only in the card that holds them, so it crosses
 * as its atom id. Its bytes are sent when it comes up, not when the preview
 * opens, so a transcript of many pasted images does not send every one
 * across pages at once: the page that draws it asks for the item on show
 * ({@link wantPreviewBytes}), the shell asks the card
 * ({@link answerPreviewBytes}) once per question, and the card's answer is
 * kept beside the question ({@link getPreviewBytes}) until the next one.
 * Until it arrives the item shows the empty well.
 *
 * The list stays live while the preview is open. A card whose items change —
 * a Read finishes, a pasted image's bytes arrive — publishes the new list
 * under its ask's token ({@link updatePreviewItems}), which names the one
 * open question as its number does in the shell ({@link updatePreview}).
 *
 * A module-singleton subscribable store ([L02]).
 *
 * @module lib/preview-request
 */

import {
  overlayOpenPreview,
  overlayPreviewAnswered,
  overlayPreviewBytesAsk,
  overlayPreviewBytesGiven,
  overlayPreviewLocate,
  overlayPreviewLocated,
  overlayUpdatePreview,
} from "../bus/declarations/overlay";
import { page } from "../bus/page";
import { createSubscribable } from "./subscribable";
import { zoomSourceInWindow, zoomSourceOf } from "./workspace-name-zoom";

/** A rect in window points (or, in a card's ask, in the card's own page), shaped as `zoom-rects.ts` runs one. */
export interface PreviewRect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

/** Where a previewed item's pixels come from, as it crosses between pages. */
export type PreviewItemSource =
  /** An image on disk; `version` is carried on the URL, so this look at the file is its own. */
  | { readonly kind: "image-path"; readonly path: string; readonly version?: string }
  /** A PDF on disk. */
  | { readonly kind: "pdf-path"; readonly path: string }
  /** A video on disk; `version` is carried on the URL, as an image's is. */
  | { readonly kind: "video-path"; readonly path: string; readonly version?: string }
  /** A pasted image: its bytes stay in the asking card, named by `atomId`; `path` is the file behind them, when there is one. */
  | { readonly kind: "image-bytes"; readonly atomId: string; readonly path?: string };

/** One thing the preview shows. */
export interface PreviewItem {
  /** Stable identity across a list's rebuilds. */
  readonly key: string;
  /** Shown in the top bar and on the item's pager dot. */
  readonly title: string;
  /** The image's alternative text. Defaults to the title. */
  readonly alt?: string;
  readonly source: PreviewItemSource;
}

/** The question as the page that draws the preview reads it. `open: false` is no question. */
export interface PreviewRequest {
  readonly open: boolean;
  /** The question's number: what its answer names. */
  readonly seq: number;
  /** The card that asked: where the answer goes. */
  readonly cardId: string | null;
  /** The asking card's own name for its ask. */
  readonly token: string;
  readonly items: readonly PreviewItem[];
  /** The item it opens on, clamped to the items. */
  readonly startIndex: number;
  /** The asker can remove items: the preview offers Delete. */
  readonly canRemove: boolean;
  /** The clicked thumbnail, in window points: where the zoom runs from. */
  readonly from: PreviewRect | null;
  /** Answered, and waiting a bounded time for where to run back to: still drawn, answering nothing more. */
  readonly closing: boolean;
  /** The thumbnail of the item on show at the close, in window points: where the zoom runs back to. */
  readonly to: PreviewRect | null;
}

/** How the preview was answered: closed showing item `index`, or asked to remove item `index`. */
export type PreviewAnswer = { readonly kind: "closed"; readonly index: number } | { readonly kind: "remove"; readonly index: number };

/** What the asking card hears: the answer, or that a later ask took the preview over. */
export type PreviewOutcome = PreviewAnswer | { readonly kind: "superseded" };

const CLOSED: PreviewRequest = {
  open: false,
  seq: 0,
  cardId: null,
  token: "",
  items: [],
  startIndex: 0,
  canRemove: false,
  from: null,
  closing: false,
  to: null,
};

/** How long a close waits for the thumbnail to run back to, ms: the naming dialog's bound. */
export const PREVIEW_LOCATE_BOUND_MS = 250;

/** Run `fn` after `ms`. Returns the cancel. */
export type PreviewTimer = (fn: () => void, ms: number) => () => void;

const LIVE_TIMER: PreviewTimer = (fn, ms) => {
  const handle = setTimeout(fn, ms);
  return () => clearTimeout(handle);
};

/**
 * In the shell: ask the question's card where the thumbnail of item `index`
 * stands. Returns whether it asked — false when no run would plant (reduced
 * motion), and the close then goes ahead at once.
 */
export type PreviewLocator = (question: PreviewRequest, index: number) => boolean;

let snapshot: PreviewRequest = CLOSED;
let locator: PreviewLocator | null = null;
let timer: PreviewTimer = LIVE_TIMER;
/** The close a question holds for its thumbnail, run once `to` arrives or at the bound. */
let heldClose: (() => void) | null = null;
const listeners = createSubscribable();
/** In the page that draws the preview, where an answer goes when the shell is elsewhere. */
let answerSink: ((seq: number, answer: PreviewAnswer) => void) | null = null;
/** In the shell, who hears each question's outcome: the relay to its card. */
const outcomeListeners = new Set<(question: PreviewRequest, outcome: PreviewOutcome) => void>();

/** The pasted images' bytes question `seq` has been given: a `data:` URL, or `null` where the card had none. */
export interface PreviewBytes {
  readonly seq: number;
  readonly entries: ReadonlyArray<{ readonly atomId: string; readonly dataUrl: string | null }>;
}

const NO_BYTES: PreviewBytes = { seq: 0, entries: [] };
let bytesSnapshot: PreviewBytes = NO_BYTES;
const bytesListeners = createSubscribable();
/** In the shell, the pasted images the open question has asked its card for: each is asked once. */
let bytesAsked = new Set<string>();
/** In the shell, how the question's card is asked for a pasted image's bytes. */
let bytesAsker: ((question: PreviewRequest, atomId: string) => void) | null = null;
/** In the page that draws the preview for the shell, where a want for bytes goes. */
let bytesWantSink: ((seq: number, atomId: string) => void) | null = null;

function publishBytes(next: PreviewBytes): void {
  bytesSnapshot = next;
  bytesListeners.notify();
}

function publish(next: PreviewRequest): void {
  snapshot = next;
  listeners.notify();
}

function clampIndex(index: number, count: number): number {
  if (!Number.isFinite(index)) return 0;
  return Math.min(Math.max(Math.trunc(index), 0), Math.max(count - 1, 0));
}

/** Subscribe to the question opening and closing. Returns an unsubscribe function. */
export function subscribePreviewRequest(listener: () => void): () => void {
  return listeners.subscribe(listener);
}

/** The open question, or a closed snapshot (the `useSyncExternalStore` snapshot). */
export function getPreviewRequest(): PreviewRequest {
  return snapshot;
}

/** What a card's ask carries to the shell. */
export interface PreviewAsk {
  readonly cardId: string | null;
  readonly token: string;
  readonly items: readonly PreviewItem[];
  readonly startIndex: number;
  readonly canRemove: boolean;
  /** The clicked thumbnail in window points, or none. */
  readonly from: PreviewRect | null;
}

/**
 * In the shell: open the preview on `ask`, in place of any question already
 * open, whose card is told it was superseded. An ask with no items opens
 * nothing.
 */
export function openPreview(ask: PreviewAsk): void {
  if (ask.items.length === 0) return;
  const superseded = snapshot.open ? snapshot : null;
  publish({
    open: true,
    seq: snapshot.seq + 1,
    cardId: ask.cardId,
    token: ask.token,
    items: ask.items,
    startIndex: clampIndex(ask.startIndex, ask.items.length),
    canRemove: ask.canRemove,
    from: ask.from,
    closing: false,
    to: null,
  });
  heldClose = null;
  bytesAsked = new Set();
  publishBytes({ seq: snapshot.seq, entries: [] });
  if (superseded !== null) for (const listener of outcomeListeners) listener(superseded, { kind: "superseded" });
}

/**
 * Answer question `seq`, in whichever page it is drawn. The question goes
 * `closing` there at once — still drawn, answering nothing more — and the
 * answer goes on: through the sink in a page that is not the shell, and in
 * the shell to the question's card. A close then waits, bounded by
 * {@link PREVIEW_LOCATE_BOUND_MS}, for the card to say where the thumbnail of
 * the item now on show stands ({@link setPreviewDestination}), so the zoom
 * can run back to it; a removal, or a close no run would follow, closes at
 * once. Answers whether it was taken: false for a question that is not the
 * open one, or one already answered.
 */
export function answerPreview(seq: number, answer: PreviewAnswer): boolean {
  if (!snapshot.open || seq !== snapshot.seq || snapshot.closing) return false;
  const question = snapshot;
  publish({ ...snapshot, closing: true });
  const settled: PreviewAnswer = { kind: answer.kind, index: clampIndex(answer.index, question.items.length) };
  if (answerSink !== null) {
    answerSink(seq, settled);
    return true;
  }
  for (const listener of outcomeListeners) listener(question, settled);
  const close = (): void => {
    heldClose = null;
    if (snapshot.seq === seq && snapshot.open) publish({ ...snapshot, open: false, closing: false });
  };
  if (settled.kind !== "closed" || locator === null) {
    close();
    return true;
  }
  // Held before the card is asked: a card the shell draws answers in place,
  // before the locator returns.
  let done = false;
  let cancel: () => void = () => {};
  const once = (): void => {
    if (done) return;
    done = true;
    cancel();
    close();
  };
  heldClose = once;
  if (!locator(question, settled.index)) {
    once();
    return true;
  }
  if (!done) cancel = timer(once, PREVIEW_LOCATE_BOUND_MS);
  return true;
}

/**
 * In the shell: where the thumbnail of the closing question's item stands,
 * in window points, or `null` when it is not on screen. Its close goes ahead
 * either way, with `to` set for a rect. Dropped unless `token` names the
 * question that is waiting for it: an answer after the bound, or for an
 * earlier question.
 */
export function setPreviewDestination(token: string, to: PreviewRect | null): void {
  if (!snapshot.open || !snapshot.closing || snapshot.token !== token || heldClose === null) return;
  if (to !== null) publish({ ...snapshot, to });
  heldClose();
}

/** In the shell: how a closing question asks its card where to run back to. */
export function setPreviewLocator(next: PreviewLocator | null): void {
  locator = next;
}

/** Run the locate bound on `next` instead of the real clock: for tests only. */
export function setPreviewTimerForTests(next: PreviewTimer | null): void {
  timer = next ?? LIVE_TIMER;
}

/** In the page that draws the preview for the shell: where its answers go. */
export function setPreviewAnswerSink(sink: ((seq: number, answer: PreviewAnswer) => void) | null): void {
  answerSink = sink;
}

/** In the shell: hear each question's outcome, to send it on to its card. Returns the release. */
export function subscribePreviewOutcomes(listener: (question: PreviewRequest, outcome: PreviewOutcome) => void): () => void {
  outcomeListeners.add(listener);
  return () => outcomeListeners.delete(listener);
}

/**
 * In the shell: card ask `token`'s list, published again because it changed.
 * The open question takes it, unless it is answered already; its pasted
 * images keep the bytes they were given, and one the card had none for, or
 * one no longer listed, is asked for again when it next comes up. An empty
 * list closes the question, as closed on its first item. Answers whether it
 * was taken.
 */
export function updatePreview(token: string, items: readonly PreviewItem[]): boolean {
  if (!snapshot.open || snapshot.closing || snapshot.token !== token) return false;
  const question = snapshot;
  if (items.length === 0) {
    publish({ ...question, open: false, closing: false });
    for (const listener of outcomeListeners) listener(question, { kind: "closed", index: 0 });
    return true;
  }
  publish({ ...question, items, startIndex: clampIndex(question.startIndex, items.length) });
  const listed = new Set(items.flatMap((item) => (item.source.kind === "image-bytes" ? [item.source.atomId] : [])));
  const given = bytesSnapshot.seq === question.seq ? bytesSnapshot.entries : [];
  const kept = given.filter((entry) => entry.dataUrl !== null && listed.has(entry.atomId));
  const none = new Set(given.filter((entry) => entry.dataUrl === null).map((entry) => entry.atomId));
  bytesAsked = new Set([...bytesAsked].filter((atomId) => listed.has(atomId) && !none.has(atomId)));
  if (kept.length !== given.length) publishBytes({ seq: question.seq, entries: kept });
  return true;
}

/** Subscribe to the bytes the open question has been given. Returns an unsubscribe function. */
export function subscribePreviewBytes(listener: () => void): () => void {
  return bytesListeners.subscribe(listener);
}

/** The bytes the open question has been given (the `useSyncExternalStore` snapshot). */
export function getPreviewBytes(): PreviewBytes {
  return bytesSnapshot;
}

/**
 * Pasted image `atomId`'s bytes for question `seq` in `bytes`: a `data:` URL,
 * `null` where the card had none, or `undefined` while none were given.
 */
export function previewBytesOf(bytes: PreviewBytes, seq: number, atomId: string): string | null | undefined {
  if (bytes.seq !== seq) return undefined;
  return bytes.entries.find((entry) => entry.atomId === atomId)?.dataUrl;
}

/**
 * In the page that draws question `seq`: it shows pasted image `atomId`, and
 * wants its bytes. Goes to the shell from a page that is not it.
 */
export function wantPreviewBytes(seq: number, atomId: string): void {
  if (bytesWantSink !== null) bytesWantSink(seq, atomId);
  else askPreviewBytes(seq, atomId);
}

/**
 * In the shell: ask question `seq`'s card for pasted image `atomId`'s bytes,
 * once per question, and only for an item the question lists. Answers
 * whether it asked.
 */
export function askPreviewBytes(seq: number, atomId: string): boolean {
  const question = snapshot;
  if (!question.open || question.closing || question.seq !== seq || bytesAsker === null) return false;
  if (bytesAsked.has(atomId)) return false;
  if (!question.items.some((item) => item.source.kind === "image-bytes" && item.source.atomId === atomId)) return false;
  bytesAsked.add(atomId);
  bytesAsker(question, atomId);
  return true;
}

/**
 * In the shell: card ask `token`'s answer for pasted image `atomId`. Kept
 * beside the open question, unless it is not the one that asked.
 */
export function setPreviewBytes(token: string, atomId: string, dataUrl: string | null): void {
  if (!snapshot.open || snapshot.token !== token || !bytesAsked.has(atomId)) return;
  const given = bytesSnapshot.seq === snapshot.seq ? bytesSnapshot.entries.filter((entry) => entry.atomId !== atomId) : [];
  publishBytes({ seq: snapshot.seq, entries: [...given, { atomId, dataUrl }] });
}

/** In the shell: how the open question's card is asked for a pasted image's bytes. */
export function setPreviewBytesAsker(next: ((question: PreviewRequest, atomId: string) => void) | null): void {
  bytesAsker = next;
}

/** In the page that draws the preview for the shell: where its wants for bytes go. */
export function setPreviewBytesWantSink(sink: ((seq: number, atomId: string) => void) | null): void {
  bytesWantSink = sink;
}

/** Take the shell's bytes, in the page that draws the preview for it. */
export function adoptPreviewBytes(next: PreviewBytes): void {
  const same =
    next.seq === bytesSnapshot.seq &&
    next.entries.length === bytesSnapshot.entries.length &&
    next.entries.every((entry, i) => {
      const held = bytesSnapshot.entries[i];
      return held !== undefined && held.atomId === entry.atomId && held.dataUrl === entry.dataUrl;
    });
  if (!same) publishBytes(next);
}

function sameRect(a: PreviewRect | null, b: PreviewRect | null): boolean {
  if (a === null || b === null) return a === b;
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

/** Take the shell's question, in the page that draws the preview for it. */
export function adoptPreviewRequest(next: PreviewRequest): void {
  if (
    next.open === snapshot.open &&
    next.seq === snapshot.seq &&
    next.cardId === snapshot.cardId &&
    next.token === snapshot.token &&
    next.startIndex === snapshot.startIndex &&
    next.canRemove === snapshot.canRemove &&
    next.closing === snapshot.closing &&
    sameRect(next.from, snapshot.from) &&
    sameRect(next.to, snapshot.to) &&
    JSON.stringify(next.items) === JSON.stringify(snapshot.items)
  ) {
    return;
  }
  publish(next);
}

// ---------------------------------------------------------------------------
// The card's half
// ---------------------------------------------------------------------------

/** What a card asks the preview to show. */
export interface PreviewRequestOptions {
  /** The asking card. */
  readonly cardId: string;
  readonly items: readonly PreviewItem[];
  /** The item it opens on. Clamped. @default 0 */
  readonly startIndex?: number;
  /** The thumbnail that was clicked, measured now; none for a door with no place on screen. */
  readonly from?: Element | null;
  /** The card can remove items: the preview offers Delete, and answers `remove`. */
  readonly canRemove?: boolean;
  /** What the card does with the answer. */
  readonly onOutcome?: (outcome: PreviewOutcome) => void;
  /**
   * The thumbnail of item `index` as it stands now, or `null` when it is not
   * on screen: where the preview's close zooms back to. Absent, it fades.
   */
  readonly locate?: (index: number) => Element | null;
  /**
   * Pasted image `atomId`'s bytes, as a `data:` URL, or `null` while the card
   * has none: asked for only when the item comes up in the preview.
   */
  readonly bytes?: (atomId: string) => string | null | Promise<string | null>;
  /**
   * The card's list as it changes while the preview is open: each change is
   * published to the open question ({@link updatePreviewItems}) until the
   * preview closes.
   */
  readonly follow?: PreviewItemsSource;
}

/** A card's items that change while the preview is open; `getItems` returns the same array until they change. */
export interface PreviewItemsSource {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getItems: () => readonly PreviewItem[];
}

/** An ask this page is waiting to hear about. */
interface PendingAsk {
  readonly cardId: string;
  readonly onOutcome: ((outcome: PreviewOutcome) => void) | undefined;
  readonly locate: ((index: number) => Element | null) | undefined;
  readonly bytes: ((atomId: string) => string | null | Promise<string | null>) | undefined;
  /** Stops following the card's list. */
  readonly release: () => void;
}

/** The most asks a page keeps waiting at once: one is ever open, and a close the shell never located is let go here. */
const PENDING_LIMIT = 16;

/** The asks this page is waiting to hear about, by token, oldest first. */
const pending = new Map<string, PendingAsk>();
let tokenCount = 0;
let answersHandled = false;

/**
 * Hand `outcome` to the ask named `token` in this page. A closed ask stays,
 * since the shell asks next where its thumbnail stands; any other is done.
 */
export function deliverPreviewOutcome(token: string, outcome: PreviewOutcome): void {
  const ask = pending.get(token);
  if (ask === undefined) return;
  ask.release();
  if (outcome.kind !== "closed") pending.delete(token);
  ask.onOutcome?.(outcome);
}

/**
 * In the card: answer the shell's question of where the thumbnail of item
 * `index` of ask `token` stands, measured now in this page, or `null` when
 * the card cannot say or it is not on screen. The ask is done after this.
 */
export function answerPreviewLocate(token: string, index: number): void {
  const ask = pending.get(token);
  pending.delete(token);
  ask?.release();
  const el = ask?.locate?.(index) ?? null;
  const measured = el === null || ask === undefined ? null : zoomSourceOf(el, ask.cardId).rect;
  const rect = measured !== null && measured.width > 0 && measured.height > 0 ? { ...measured } : null;
  if (page.isBody) overlayPreviewLocated.dispatch({ token, rect });
  else setPreviewDestinationFromCard(ask?.cardId ?? null, token, rect);
}

/**
 * In the shell: card `cardId`'s answer for ask `token`, a rect in the card's
 * page or `null`, set as the closing question's destination in window
 * points.
 */
export function setPreviewDestinationFromCard(cardId: string | null, token: string, rect: PreviewRect | null): void {
  setPreviewDestination(token, rect === null || cardId === null ? null : zoomSourceInWindow({ cardId, rect }));
}

/**
 * Ask for the preview, from the card that shows the thumbnail. The rect of
 * the thumbnail is taken now, in the card's page, and the shell converts it
 * to window points. Returns the ask's token.
 */
export function requestPreview(options: PreviewRequestOptions): string {
  tokenCount += 1;
  const token = `${page.cardId ?? "shell"}:${tokenCount}`;
  const follow = options.follow;
  let unfollow: (() => void) | null = null;
  const release = (): void => {
    unfollow?.();
    unfollow = null;
  };
  pending.set(token, { cardId: options.cardId, onOutcome: options.onOutcome, locate: options.locate, bytes: options.bytes, release });
  for (const stale of pending.keys()) {
    if (pending.size <= PENDING_LIMIT) break;
    pending.get(stale)?.release();
    pending.delete(stale);
  }
  // A body's answers and the shell's locate arrive on the bus; the shell's
  // own cards hear both in place.
  if (page.isBody && !answersHandled) {
    answersHandled = true;
    overlayPreviewAnswered.handle(({ token: answered, kind, index }) => {
      deliverPreviewOutcome(answered, kind === "superseded" ? { kind } : { kind, index: index ?? 0 });
    });
    overlayPreviewLocate.handle(({ token: asked, index }) => answerPreviewLocate(asked, index));
    overlayPreviewBytesAsk.handle(({ token: asked, atomId }) => answerPreviewBytes(asked, atomId));
  }
  const from = options.from === undefined || options.from === null ? null : zoomSourceOf(options.from, options.cardId).rect;
  overlayOpenPreview.dispatch({
    cardId: options.cardId,
    token,
    items: options.items.map(wireItem),
    startIndex: options.startIndex ?? 0,
    canRemove: options.canRemove === true,
    from: from === null || from.width <= 0 || from.height <= 0 ? null : { ...from },
  });
  if (follow !== undefined) {
    let last = follow.getItems();
    unfollow = follow.subscribe(() => {
      const next = follow.getItems();
      if (next === last) return;
      last = next;
      updatePreviewItems(token, next);
    });
  }
  return token;
}

/**
 * In the card: publish ask `token`'s list again, because it changed while
 * the preview is open. The shell drops it unless that ask is the open one.
 */
export function updatePreviewItems(token: string, items: readonly PreviewItem[]): void {
  if (page.isBody) overlayUpdatePreview.dispatch({ token, items: items.map(wireItem) });
  else updatePreview(token, items);
}

/**
 * In the card: answer the shell's ask for pasted image `atomId`'s bytes in
 * ask `token`, from the card's provider: a `data:` URL, or `null` when it has
 * none, no provider, or the provider failed. A provider that answers at once
 * is sent at once.
 */
export function answerPreviewBytes(token: string, atomId: string): void {
  const ask = pending.get(token);
  const send = (dataUrl: string | null): void => {
    if (page.isBody) overlayPreviewBytesGiven.dispatch({ token, atomId, dataUrl });
    else setPreviewBytes(token, atomId, dataUrl);
  };
  let answer: string | null | Promise<string | null>;
  try {
    answer = ask?.bytes?.(atomId) ?? null;
  } catch {
    answer = null;
  }
  if (answer instanceof Promise) answer.then(send, () => send(null));
  else send(answer);
}

/** A previewed item as the bus's codec reads one: every optional field present, `undefined` where absent. */
export interface WirePreviewItem {
  readonly key: string;
  readonly title: string;
  readonly alt: string | undefined;
  readonly source:
    | { readonly kind: "image-path"; readonly path: string; readonly version: string | undefined }
    | { readonly kind: "pdf-path"; readonly path: string }
    | { readonly kind: "video-path"; readonly path: string; readonly version: string | undefined }
    | { readonly kind: "image-bytes"; readonly atomId: string; readonly path: string | undefined };
}

/** An item as the bus carries it: a fresh plain object, holding nothing but the item's own fields. */
export function wireItem(item: PreviewItem): WirePreviewItem {
  const source = item.source;
  return {
    key: item.key,
    title: item.title,
    alt: item.alt,
    source:
      source.kind === "image-path"
        ? { kind: "image-path", path: source.path, version: source.version }
        : source.kind === "pdf-path"
          ? { kind: "pdf-path", path: source.path }
          : source.kind === "video-path"
            ? { kind: "video-path", path: source.path, version: source.version }
            : { kind: "image-bytes", atomId: source.atomId, path: source.path },
  };
}

/** Back to no question, no sink, no listeners and no pending asks: for tests only. */
export function resetPreviewRequestForTests(): void {
  snapshot = CLOSED;
  answerSink = null;
  locator = null;
  timer = LIVE_TIMER;
  heldClose = null;
  outcomeListeners.clear();
  for (const ask of pending.values()) ask.release();
  pending.clear();
  bytesSnapshot = NO_BYTES;
  bytesAsked = new Set();
  bytesAsker = null;
  bytesWantSink = null;
}
