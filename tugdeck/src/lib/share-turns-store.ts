/**
 * share-turns-store.ts — a Session card's share mode.
 *
 * One store per card, built beside the card's other services and living as
 * long as its `codeSessionStore`. It holds whether the card is in share mode
 * and which of the shade's two steps shows — picking turns, or formatting
 * and sending them — which entries are selected (by `shareEntryKey`) and the
 * anchor a shift-click extends from, the Include choice, format and action,
 * and the last artifact made with the signature it was made for.
 *
 * The Include choice, format and action are what Share Turns used last,
 * kept app-wide ({@link ShareSettingsPort}): each choice is written as it is
 * made, and entering the mode reads them again, so a share started in any
 * card opens on the settings another card used.
 *
 * Every action acts directly, and makes its artifact only when it must. The
 * held artifact is the current one by comparison, not by a flag
 * ({@link ShareTurnsStore.holdsCurrent}): it is sent as it is exactly when
 * the current signature equals the one it was made for. A toggle that moves
 * the signature leaves nothing to clear, and toggling back makes the held
 * artifact current again.
 *
 * Leaving share mode drops the selection, the artifact and a private
 * session's confirmation, so the next visit starts clean and asks again.
 *
 * React reads the snapshot with `useSyncExternalStore` ([L02]); the snapshot
 * object is rebuilt only on a change, so it is `Object.is`-stable between
 * edits.
 *
 * @module lib/share-turns-store
 */

import { Subscribable } from "./subscribable";
import { tugbankShareSettings, type ShareSettingsPort } from "./share-settings";
import {
  extendTo as extendSelection,
  shareSignature,
  toggleTurn as toggleSelection,
  type ShareFormat,
  type ShareToolMode,
} from "./share-turns";

/** What a selection was made into, which an action shows or sends as it is. */
export interface ShareArtifact {
  format: ShareFormat;
  /** The scrubbed Markdown — the artifact itself for `markdown`, the plain-text flavour otherwise. */
  markdown: string;
  /** The rendered file, for `pdf` and `png`; `""` for `markdown`. */
  path: string;
  /** The inline-styled HTML of a rendered PDF; `""` otherwise. */
  html: string;
}

/** What the shade's one action button does: the choice of its Action menu. */
export type ShareAction = "preview" | "copy" | "save" | "share";

/** The shade's two steps: pick the turns, then format and send them. */
export type ShareStep = "pick" | "send";

/** The share mode as React reads it. */
export interface ShareTurnsSnapshot {
  active: boolean;
  /** Which step the shade shows. `pick` whenever the mode is off. */
  step: ShareStep;
  selected: ReadonlySet<string>;
  anchor: string | null;
  toolMode: ShareToolMode;
  format: ShareFormat;
  /** The action the shade's button performs. Kept app-wide, like the format. */
  action: ShareAction;
  /** The signature {@link lastArtifact} was made for, or `null`. */
  heldFor: string | null;
  /** True while an artifact is being made — the scrub and the render. */
  rendering: boolean;
  lastArtifact: ShareArtifact | null;
  /** Whether a private session's confirmation was given this visit. */
  privateConfirmed: boolean;
}

const EMPTY_SELECTION: ReadonlySet<string> = new Set<string>();

/** A card's share mode: its step, selection, choices and held artifact. */
export class ShareTurnsStore extends Subscribable {
  private snapshot: ShareTurnsSnapshot;

  constructor(private readonly settings: ShareSettingsPort = tugbankShareSettings) {
    super();
    this.snapshot = {
      active: false,
      step: "pick",
      selected: EMPTY_SELECTION,
      anchor: null,
      ...settings.read(),
      heldFor: null,
      rendering: false,
      lastArtifact: null,
      privateConfirmed: false,
    };
  }

  getSnapshot = (): ShareTurnsSnapshot => this.snapshot;

  private set(patch: Partial<ShareTurnsSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.notify();
  }

  /**
   * Enter share mode with `selected` entries selected (nothing, by default) and
   * `anchor` as the place a shift-click extends from, showing `step` (step 1,
   * by default). The Include choice, format and action are read again from
   * what Share Turns used last, app-wide. Entering while already in the mode
   * replaces the selection and the step.
   */
  enter(selected?: Iterable<string>, anchor: string | null = null, step: ShareStep = "pick"): void {
    this.set({
      active: true,
      step,
      selected: new Set(selected ?? []),
      anchor,
      ...this.settings.read(),
    });
  }

  /** Show `step`. The selection is kept either way. */
  setStep(step: ShareStep): void {
    if (this.snapshot.step !== step) this.set({ step });
  }

  /** Leave share mode, dropping the selection, the artifact and the private answer. */
  leave(): void {
    const s = this.snapshot;
    if (!s.active && s.lastArtifact === null && !s.privateConfirmed) return;
    this.set({
      active: false,
      step: "pick",
      selected: EMPTY_SELECTION,
      anchor: null,
      heldFor: null,
      rendering: false,
      lastArtifact: null,
      privateConfirmed: false,
    });
  }

  /** Toggle the entry `key` and make it the anchor. */
  toggle(key: string): void {
    const next = toggleSelection(this.snapshot, key);
    this.set({ selected: next.selected, anchor: next.anchor });
  }

  /** Select every entry from the anchor to `key`, in `order`. */
  extendTo(key: string, order: ReadonlyArray<string>): void {
    const next = extendSelection(this.snapshot, key, order);
    this.set({ selected: next.selected, anchor: next.anchor });
  }

  /**
   * Select every entry in `keys` — the transcript's entries, as the card
   * reads them — and clear the anchor, so the next shift-click starts from
   * the entry it lands on.
   */
  markAll(keys: Iterable<string>): void {
    this.set({ selected: new Set(keys), anchor: null });
  }

  /** Deselect every entry and clear the anchor. The mode stays on. */
  clearMarks(): void {
    if (this.snapshot.selected.size === 0 && this.snapshot.anchor === null) return;
    this.set({ selected: EMPTY_SELECTION, anchor: null });
  }

  setToolMode(toolMode: ShareToolMode): void {
    if (this.snapshot.toolMode === toolMode) return;
    this.set({ toolMode });
    this.settings.write("toolMode", toolMode);
  }

  setFormat(format: ShareFormat): void {
    if (this.snapshot.format === format) return;
    this.set({ format });
    this.settings.write("format", format);
  }

  setAction(action: ShareAction): void {
    if (this.snapshot.action === action) return;
    this.set({ action });
    this.settings.write("action", action);
  }

  setRendering(rendering: boolean): void {
    if (this.snapshot.rendering !== rendering) this.set({ rendering });
  }

  /** Record that a private session's turns may be rendered, until the mode is left. */
  confirmPrivate(): void {
    if (!this.snapshot.privateConfirmed) this.set({ privateConfirmed: true });
  }

  /** Hold `artifact` as what `signature` made, current while the signature matches. */
  holdArtifact(signature: string, artifact: ShareArtifact): void {
    this.set({ heldFor: signature, lastArtifact: artifact });
  }

  isSelected(key: string): boolean {
    return this.snapshot.selected.has(key);
  }

  /** The current selection's signature. */
  signature(): string {
    return shareSignature(this.snapshot);
  }

  /** Whether the artifact held is of exactly this selection, tool mode and format. */
  holdsCurrent(): boolean {
    const s = this.snapshot;
    return s.active && s.lastArtifact !== null && s.heldFor === shareSignature(s);
  }

  dispose(): void {
    this.clearListeners();
  }
}
