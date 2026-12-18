/**
 * The record switch — the deck's motion instruments, on and off by hand.
 *
 * Every per-frame record the settle and the switch write (`settle-frames`,
 * `settle-land`, `settle-beat`, `space-switch-frames`, and a card page's own
 * `body-land`) sits behind the deck trace, and nothing in the product turns
 * the trace on: the instruments are
 * off by default, by the user's ruling, and the release deck records nothing
 * until a hand asks it to. This is that hand's switch, reached from the shell
 * as `tugtool deck motion record on|off` and from the Session card as
 * `/motion-record on|off`.
 *
 * `on` does what it can live and arranges the rest for the next load:
 *
 * - **Live:** the deck trace and the four recording kinds, and the commit
 *   census's walk where the census is in the page.
 * - **Next load:** the lead recorder and the commit census install only in a
 *   page that loaded with a flag set, because each has to be in place before
 *   React evaluates (`index.html`). `on` sets the `tug-motion-record`
 *   sessionStorage flag, so the next load carries both; a relaunch sheds it,
 *   and nothing persists it across instances.
 *
 * - **The render-cost probe:** armed only while the switch is on and
 *   something holds motion (`probe-arming.ts`).
 *
 * `off` takes all of it back and leaves the trace as `on` found it. Every row
 * already recorded stays readable.
 */

import { deckTrace, type DeckTraceEvent } from "@/deck-trace";

/** The sessionStorage flag `index.html` reads at load. */
export const MOTION_RECORD_FLAG = "tug-motion-record";

/** The `sessionStorage` flag that arms `index.html`'s lead recorder by hand. */
export const LEAD_RECORDER_FLAG = "tug-lead-recorder";

/**
 * Clear both recorder flags, so the next load of this page arms neither
 * `index.html` recorder. The Diagnostics switch's off edge calls it.
 */
export function clearRecorderFlags(): void {
  const store = storage();
  store?.removeItem(MOTION_RECORD_FLAG);
  store?.removeItem(LEAD_RECORDER_FLAG);
}

/** The recording kinds the switch arms. */
export const RECORDED_KINDS: readonly DeckTraceEvent["kind"][] = [
  "settle-frames",
  "settle-land",
  "settle-beat",
  "space-switch-frames",
  "body-land",
];

/** What the switch armed, and what waits on a reload. */
export interface RecordReading {
  /** Whether the switch is on. */
  recording: boolean;
  /** The kinds armed now. */
  kinds: DeckTraceEvent["kind"][];
  /** Whether the deck trace is recording. */
  trace: boolean;
  /** Whether the commit census walks every commit now; `false` when it is not in this page. */
  census: boolean;
  /** Whether the lead recorder is in this page. */
  leadRecorder: boolean;
  /** Whether the next load carries the recorder and the census. */
  flagged: boolean;
  /** What is not in this page and comes with the next load, while recording. */
  nextLoad: string[];
  /**
   * The cards whose body pages stand in this page's deck — the shell's body
   * placeholders, so a hand switching the shell knows which card pages to
   * switch beside it. Empty in a body page.
   */
  bodies: string[];
}

interface CensusSwitch {
  record?: (on: boolean) => boolean;
}

/** The trace's state before `on`, so `off` can put it back. */
let traceBefore: boolean | null = null;

type RecordListener = (recording: boolean) => void;
const recordListeners = new Set<RecordListener>();

/** Whether the switch is on in this page. */
export function isRecording(): boolean {
  return traceBefore !== null;
}

/**
 * Hear the switch move. Called with the new state on each change, never on a
 * throw that leaves it where it was. Returns an unsubscribe. The render-cost
 * probe's arming is the listener (`probe-arming.ts`).
 */
export function onRecordSwitch(listener: RecordListener): () => void {
  recordListeners.add(listener);
  return () => {
    recordListeners.delete(listener);
  };
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function census(): CensusSwitch | undefined {
  return typeof window === "undefined"
    ? undefined
    : (window.__tugCommits as CensusSwitch | undefined);
}

/** The cards whose body placeholders stand in this page; reads no layout. */
function bodyCards(): string[] {
  if (typeof document === "undefined") return [];
  const ids = new Set<string>();
  for (const el of document.querySelectorAll<HTMLElement>("[data-body-placeholder][data-card-id]")) {
    if (el.dataset.cardId !== undefined) ids.add(el.dataset.cardId);
  }
  return [...ids];
}

function leadInstalled(): boolean {
  return (
    typeof window !== "undefined" &&
    (window as unknown as { __tugLead?: unknown }).__tugLead !== undefined
  );
}

/** Turn the instruments on or off; with no argument, report where they stand. */
export function recordSwitch(on?: boolean): RecordReading {
  let censusWalks = false;
  const wasRecording = isRecording();
  if (on === true) {
    if (traceBefore === null) traceBefore = deckTrace.isEnabled();
    deckTrace.enable(true);
    for (const kind of RECORDED_KINDS) deckTrace.enableKind(kind, true);
    storage()?.setItem(MOTION_RECORD_FLAG, "1");
    censusWalks = census()?.record?.(true) ?? false;
  } else if (on === false) {
    for (const kind of RECORDED_KINDS) deckTrace.enableKind(kind, false);
    if (traceBefore !== null) deckTrace.enable(traceBefore);
    traceBefore = null;
    storage()?.removeItem(MOTION_RECORD_FLAG);
    censusWalks = census()?.record?.(false) ?? false;
  }
  const recording = isRecording();
  if (recording !== wasRecording) {
    for (const listener of Array.from(recordListeners)) listener(recording);
  }
  if (on === undefined) {
    // A report only: the census walks if this page loaded flagged and nobody
    // has turned it off since; asking it costs a call that changes nothing.
    censusWalks = recording && census()?.record !== undefined;
  }
  const kinds = RECORDED_KINDS.filter((kind) => deckTrace.isKindEnabled(kind));
  const nextLoad: string[] = [];
  if (recording && census()?.record === undefined) nextLoad.push("commit census");
  if (recording && !leadInstalled()) nextLoad.push("lead recorder");
  return {
    recording,
    kinds,
    trace: deckTrace.isEnabled(),
    census: censusWalks,
    leadRecorder: leadInstalled(),
    flagged: storage()?.getItem(MOTION_RECORD_FLAG) === "1",
    nextLoad,
    bodies: bodyCards(),
  };
}

/**
 * A page that loaded with the flag set is recording from its first frame:
 * the census already walks, so the switch's own state has to say so, or the
 * first `off` would leave the trace on.
 */
export function adoptRecordFlagAtLoad(): void {
  if (storage()?.getItem(MOTION_RECORD_FLAG) === "1") recordSwitch(true);
}
