/**
 * arc-press-store.ts — one pressed transport control, from the press to the
 * answer.
 *
 * **Start**, **Resume** and **Stop** are one gesture wearing three verbs: each
 * sends a broadcast CONTROL frame whose answer comes back through
 * `action-dispatch`, nowhere near the row that asked. Two things need it.
 *
 * The **press** has to hold the button until something answers, or a slow
 * server reads as a dead button and the user presses again. That is parked
 * here by `verb:arc` rather than by session, because the arc is what the row
 * knows — a card can show more than one arc, and a press on one must not grey
 * the other. The verb rides the key beside it for the same reason at a
 * smaller scale: the Arcs card's row and a stop receipt below it can be about
 * one arc at once, and a pending Stop must not grey a Start.
 *
 * The **refusal** has nothing to move on success's behalf: an `_ok` seats the
 * arc and the chip and the lane follow it, but a refusal would land in
 * silence. So it is parked by session for the card's
 * {@link ArcPressNoticeController} to speak through a pane bulletin — the
 * same shape {@link arcBindErrorStore} uses, for the same reason ([L22]: a
 * bulletin is a direct DOM update and must not round-trip through render).
 *
 * **One store for the whole deck, and the shell holds it** (`arc.presses`).
 * A press is made on whichever page holds the button — a stop receipt's
 * Resume in its Session card's body, the Arcs card's row in the Arcs card's,
 * the shade and the popover in theirs — and the refusal is spoken on another
 * page as often as not: the Arcs card presses as the card it follows. A store
 * per page left each half talking to itself. The answers arrive at the shell
 * only, so a body's press never settled, and its horizon spoke "no answer"
 * over an arc that had resumed; and a refusal parked on the Arcs card's page
 * named a card whose page never read it. So the shell owns the presses, the
 * refusals, the horizons and the answers, and every body reads the replica
 * and proposes to it ({@link shareArcPresses}).
 *
 * **The shell sends the frame.** A body proposes the whole press, frame
 * included, and the shell records the press and only then sends it. A body
 * that sent its own frame and proposed only the press would race its answer
 * to the shell — a fast server's `_ok` arriving before the proposal settles
 * nothing, and the press that lands after it waits out its horizon. The
 * replica shows the press at once, so the button greys on the click.
 *
 * **A refusal stands until it is seen or superseded.** The shell holds it
 * past any one page's life, so the bulletin that speaks it clears it when it
 * goes ({@link ArcPressStore.clearRefusal} with its sequence) — or a card
 * that reloads, or wakes, would speak an old refusal again. A later press
 * that lands clears it too.
 *
 * **This store says nothing about whether an arc is still stopped**, and it
 * must not grow a field that does. A receipt is a frozen record of a past
 * moment, and a renderer that read live arc state into one would stop being a
 * record ([F05]). What lives here is the block's own press — the present tense
 * of a gesture the user just made, which is the one live thing a receipt row
 * is entitled to know. The transport control on a live row reads its face
 * from the entry it is handed, which is a different fact from this one and
 * arrives by a different road.
 *
 * An ask's receipt is the one row that reads more, and it reads it from that
 * other road: whether its question dialog is still pending comes from the
 * live arc model, read beside the receipt's frozen text and never into it, so
 * the record of what was asked stays byte-identical while the dialog over it
 * stands down once the arc has moved on. That fact still does not live here.
 *
 * **The press's horizon is not such a field either.** A pending press holds a
 * one-shot timer and the id of the card that made it, and both are the press's
 * own present tense rather than a reading of the arc: the timer observes
 * nothing and fires once, and it is cleared the moment an answer lands. The
 * ban above is on a field that says whether the *arc* is stopped, which is a
 * fact this store must always have to ask somebody else for. Read it no
 * wider than that, or the next reader deletes the one thing keeping a
 * permanently greyed button from being the answer to a frame nobody sent.
 *
 * **An answered press holds until the arc has moved.** The answer is not the
 * change the user sees: `arc_resume_ok` follows a ledger write and a bind,
 * and the arc reads stopped until its stage rotates at the card's next idle.
 * A press released on the answer flashed busy and then read "Resume" again
 * over an arc a moment from running — a button that looked as if it had not
 * heard. So in the shell a transport press whose answer lands while the arc
 * still *wants* the verb pressed ({@link arcWantsVerb}: no run for Start, a
 * stop for Resume, a live run for Stop) stays pending until it no longer
 * does, or {@link HOLD_HORIZON_MS} passes. Whether the arc wants it is asked
 * of the aggregate through the reader {@link shareArcPresses} attaches, each
 * time it is needed; nothing here records what the arc is. A press the arc
 * no longer wanted when its answer landed — a receipt's Resume over an arc
 * already running — releases on the answer, as every press used to.
 *
 * @module lib/arc-press-store
 */

import type { ControlAction } from "@tugproto/control";

import {
  arcPresses,
  arcPressKey as pressKey,
  type ArcPressActor,
  type ArcPressPatch,
  type ArcPressRefusal,
  type ArcPressState,
  type ArcPressVerb,
  type ArcRefusedVerb,
  type ArcTransportVerb,
} from "../bus/declarations/relays";
import { pageBus, type PageBus } from "../bus/page-bus";
import type { StoreView } from "../bus/shared-store";
import { getChangesetAllStore, whenChangesetAllStoreAttached } from "./changeset-all-store";
import {
  ARC_STAGE_AUDIT_STALE,
  type ArcRunState,
  type WorkspacesChangesetSnapshot,
} from "./changeset-types";
import { getConnection } from "./connection-singleton";
import { Subscribable } from "./subscribable";

export type {
  ArcPressActor,
  ArcPressPatch,
  ArcPressRefusal,
  ArcPressState,
  ArcPressVerb,
  ArcRefusedVerb,
  ArcTransportVerb,
};

/**
 * The CONTROL action each press sends. A resume that carries an answer sends
 * {@link ANSWER_ACTION} instead, and is answered on the resume's own pair.
 */
export const ACTION_FOR: Record<ArcPressVerb, ControlAction> = {
  start: "arc_run",
  resume: "arc_resume",
  stop: "arc_stop",
  keep: "arc_keep_stopped",
};

/** The CONTROL action a resume carrying the user's answer to an ask sends. */
export const ANSWER_ACTION: ControlAction = "arc_answer";

/**
 * How long a press waits for an answer before it releases itself.
 *
 * Set from the server's own ceiling plus margin — a stop waits up to
 * `arc_stop_ceiling_secs` (30s by default) for the stage to go quiet before it
 * answers at all — so a healthy slow stop is never called dead. It is a
 * one-shot per press, not a clock anybody reads: it observes nothing and fires
 * once.
 */
export const PRESS_HORIZON_MS = 45_000;

/**
 * How long an answered press holds for the arc to move ({@link
 * ArcPressStore.settle}). The answer says the act was taken, so a hold that
 * runs out is not a failure to speak: the button returns to the face the arc
 * reads. Thirty seconds covers a resume's rotation on a card that was idle,
 * with room; a card still busy when the answer lands rotates later still,
 * and its button reads its true face rather than waiting on it.
 */
export const HOLD_HORIZON_MS = 30_000;

/**
 * Does the arc named `arc` still want `verb`, as the aggregate shows it now?
 * Answered by the shell's reader; `false` whenever it cannot tell, so a
 * press never holds on a reading nobody has.
 */
export type ArcWantsReader = (arc: string, verb: ArcTransportVerb) => boolean;

/**
 * Whether `snapshot` shows arc `arc` still wanting `verb` — the question the
 * row's transport face answers, asked of the run state the face reads
 * ([T01] in `arc-transport.ts`): Start while no run exists, Resume while the
 * arc is stopped or done with a stale audit, Stop while a run is live. An
 * arc's name is unique within a project; across projects any match wants it,
 * as the press itself is keyed by name alone.
 */
export function arcWantsVerb(
  snapshot: Pick<WorkspacesChangesetSnapshot, "projects">,
  arc: string,
  verb: ArcTransportVerb,
): boolean {
  const entries: { run: ArcRunState | undefined; stage: string | undefined }[] = [];
  for (const project of snapshot.projects) {
    for (const entry of project.changesets) {
      if (entry.kind === "arc" && entry.display_name === arc) {
        entries.push({ run: entry.arc, stage: entry.stage });
      }
    }
    for (const entry of project.document_arcs ?? []) {
      if (entry.display_name === arc) entries.push({ run: entry.arc, stage: undefined });
    }
  }
  switch (verb) {
    case "start":
      return entries.every((e) => e.run === undefined);
    case "resume":
      return entries.some(
        (e) =>
          e.run !== undefined &&
          (e.run.stopped !== undefined ||
            (e.run.done === true && e.stage === ARC_STAGE_AUDIT_STALE)),
      );
    case "stop":
      return entries.some(
        (e) => e.run !== undefined && e.run.stopped === undefined && e.run.done !== true,
      );
  }
}

/**
 * The horizon's clock, injectable so a test can reach the far side of
 * forty-five seconds without waiting through them. Production is `globalThis`.
 */
export interface PressTimerSource {
  setTimeout: (cb: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

const DEFAULT_TIMERS: PressTimerSource = {
  setTimeout: (cb, ms) => globalThis.setTimeout(cb, ms),
  clearTimeout: (handle) =>
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Where a press's frame goes: the page's connection, or null when it has
 * none. Injectable beside the clock, so a test reads the frames a shell sent
 * without reaching for the connection singleton other suites mock.
 */
export interface PressFrameSink {
  sendControlFrame: (action: ControlAction, payload: Record<string, unknown>) => void;
}

export class ArcPressStore extends Subscribable {
  private _pending = new Set<string>();
  private _refusals = new Map<string, ArcPressRefusal>();
  private _seq = 0;
  private _timers = new Map<string, unknown>();
  private _voices = new Map<string, string>();
  /** Answered presses holding for their arc to move: key → arc and verb. */
  private _held = new Map<string, { arc: string; verb: ArcTransportVerb }>();
  /** The shell's reader of what an arc wants; null where nobody attached one. */
  private _wants: ArcWantsReader | null = null;
  private _clock: PressTimerSource = DEFAULT_TIMERS;
  private _sink: () => PressFrameSink | null = getConnection;
  /** A body: the shell's store, which this page reads and proposes to. */
  private _replica: StoreView<ArcPressState, ArcPressPatch> | null = null;
  /** The shell: where every change is published. */
  private _publish: ((state: ArcPressState) => void) | null = null;

  /** Whether a `verb` press on `arc` is still waiting for its answer. */
  isPending = (arc: string, verb: ArcPressVerb): boolean => {
    const key = pressKey(arc, verb);
    if (this._replica !== null) return this._replica.getSnapshot().pending.includes(key);
    return this._pending.has(key);
  };

  /**
   * Press `verb` on `arc` as `actor`: hold the button and send the frame.
   *
   * The press is raised only once the frame is actually going out. A held
   * button waits for an answer, and a frame nobody sent is answered by
   * nothing — so with no connection the press is not made, and the button
   * stays pressable so a reconnect makes the same press work ([L31]). Returns
   * whether the press was made.
   *
   * In a body the press is the shell's to make ({@link ArcPressStore}'s header
   * says why): it is proposed whole, and the replica shows it at once.
   */
  send = (
    arc: string,
    verb: ArcPressVerb,
    actor: ArcPressActor,
    answer?: string,
  ): boolean => {
    if (this.isPending(arc, verb)) return false;
    if (this._replica !== null) {
      this._replica.propose(
        answer === undefined
          ? { op: "press", arc, verb, actor }
          : { op: "press", arc, verb, actor, answer },
      );
      return true;
    }
    const connection = this._sink();
    if (connection === null) {
      console.warn(`arc ${verb} not sent: no connection`, { arc });
      return false;
    }
    this.press(arc, verb, actor.tugSessionId);
    // An answer is a resume that carries the user's words ([B06]): its own
    // action, the resume's press and the resume's answer pair.
    const answering = verb === "resume" && answer !== undefined;
    connection.sendControlFrame(answering ? ANSWER_ACTION : ACTION_FOR[verb], {
      tug_session_id: actor.tugSessionId,
      project_dir: actor.projectDir,
      arc,
      ...(answering ? { answer } : {}),
    });
    return true;
  };

  /**
   * The button was pressed — the press alone, with no frame. {@link send} is
   * the door a surface uses; this is the half of it the horizon hangs on.
   *
   * `sessionId` is the card the press acts as — the followed card on the Arcs
   * surface, the card itself in a popover. The store cannot work it out and
   * the refusal needs it twice over: the horizon below has no frame to read a
   * session off, and a refusal frame naming a session no card holds has
   * nowhere else to be spoken. Pass null only where there is genuinely no
   * card, in which case a refusal on this press is silent.
   */
  press = (
    arc: string,
    verb: ArcPressVerb,
    sessionId: string | null,
  ): void => {
    const key = pressKey(arc, verb);
    if (this._pending.has(key)) return;
    this._pending.add(key);
    if (sessionId !== null) this._voices.set(key, sessionId);
    this._timers.set(
      key,
      this._clock.setTimeout(() => {
        this._timers.delete(key);
        this.refuse(null, arc, verb, "no answer");
      }, PRESS_HORIZON_MS),
    );
    this._changed();
  };

  /**
   * The press was answered — either way. A refusal calls this too, through
   * {@link refuse}: the button stops waiting whatever the answer was, and a
   * button still greyed over a refusal the bulletin already spoke is a
   * control the user cannot retry. The answers are the shell's, so a body
   * settles nothing.
   *
   * A transport press answered while its arc still wants the verb holds
   * instead of releasing (the header's *An answered press holds until the
   * arc has moved*): its horizon is replaced by {@link HOLD_HORIZON_MS}, and
   * {@link observeRuns} releases it once the arc has moved.
   */
  settle = (arc: string, verb: ArcPressVerb): void => {
    if (this._replica !== null) return;
    const key = pressKey(arc, verb);
    if (
      verb !== "keep" &&
      this._pending.has(key) &&
      !this._held.has(key) &&
      this._wants !== null &&
      this._wants(arc, verb)
    ) {
      this._forget(key);
      this._held.set(key, { arc, verb });
      this._timers.set(
        key,
        this._clock.setTimeout(() => {
          this._timers.delete(key);
          this._release(key);
        }, HOLD_HORIZON_MS),
      );
      return;
    }
    this._forget(key);
    if (this._pending.delete(key)) this._changed();
  };

  /**
   * Release every held press whose arc no longer wants its verb. The shell
   * calls this on each aggregate frame; a press still out is untouched,
   * since {@link settle} asks the same question when its answer lands.
   */
  observeRuns = (): void => {
    if (this._replica !== null || this._wants === null || this._held.size === 0) return;
    for (const [key, { arc, verb }] of [...this._held]) {
      if (!this._wants(arc, verb)) this._release(key);
    }
  };

  /** The last refusal for `sessionId`, or null. */
  refusalFor = (sessionId: string): ArcPressRefusal | null => {
    if (this._replica !== null) return this._replica.getSnapshot().refusals[sessionId] ?? null;
    return this._refusals.get(sessionId) ?? null;
  };

  /**
   * Record a refusal, release the button, and wake the readers.
   *
   * A null `sessionId` falls back to the card the press was made from, which
   * is the whole reason {@link press} carries one. Two answers arrive that
   * way: the horizon's own, which has no frame at all, and a refusal frame
   * naming a session no card holds — what a segment-addressed refusal is on
   * any rotated arc. Neither is worth dropping on the floor, and with neither
   * id nor press there is nowhere to speak and the button is released alone.
   *
   * In a body only a named refusal is proposed — a surface's own, refused
   * before any frame went out — since a null one is an answer, and the
   * answers are the shell's.
   */
  refuse = (
    sessionId: string | null,
    arc: string,
    verb: ArcRefusedVerb,
    reason: string,
  ): void => {
    if (this._replica !== null) {
      if (sessionId !== null) {
        this._replica.propose({ op: "refuse", voice: sessionId, arc, verb, reason });
      }
      return;
    }
    const key = pressKey(arc, verb);
    const voice = sessionId ?? this._voices.get(key) ?? null;
    this._forget(key);
    this._pending.delete(key);
    if (voice === null) {
      this._changed();
      return;
    }
    this._seq += 1;
    this._refusals.set(voice, { arc, verb, reason, seq: this._seq });
    this._changed();
  };

  /**
   * Forget a session's refusal — a later success is not still a failure, and
   * a refusal the bulletin has spoken and let go is not still news. `seq`
   * names the refusal being let go, so a bulletin that closes does not take a
   * newer refusal down with it; omit it to forget whatever stands.
   */
  clearRefusal = (sessionId: string, seq: number | null = null): void => {
    if (this._replica !== null) {
      if (this.refusalFor(sessionId) !== null) {
        this._replica.propose({ op: "clear", sessionId, seq });
      }
      return;
    }
    const refusal = this._refusals.get(sessionId);
    if (refusal === undefined || (seq !== null && refusal.seq !== seq)) return;
    this._refusals.delete(sessionId);
    this._changed();
  };

  /** Everything the store holds, as the shell publishes it. */
  state = (): ArcPressState => {
    if (this._replica !== null) return this._replica.getSnapshot();
    return {
      pending: [...this._pending],
      refusals: Object.fromEntries(this._refusals),
    };
  };

  /** @internal The horizon's clock, replaced by the store's own tests. */
  _setTimersForTests = (clock: PressTimerSource): void => {
    this._clock = clock;
  };

  /** @internal The frame sink, replaced by the store's own tests. */
  _setFrameSinkForTests = (sink: () => PressFrameSink | null): void => {
    this._sink = sink;
  };

  /**
   * Attach the reader a held press asks ({@link shareArcPresses} attaches the
   * aggregate's in the shell). Returns the release; a press held when it is
   * released lets go, since nothing is left to say when its arc moves.
   */
  _attachWants(wants: ArcWantsReader): () => void {
    this._wants = wants;
    return () => {
      if (this._wants !== wants) return;
      this._wants = null;
      for (const key of [...this._held.keys()]) this._release(key);
    };
  }

  /** @internal {@link shareArcPresses}: this page reads the shell's store. */
  _attachReplica(replica: StoreView<ArcPressState, ArcPressPatch>): () => void {
    this._replica = replica;
    const release = replica.subscribe(() => this.notify());
    this.notify();
    return () => {
      release();
      if (this._replica === replica) this._replica = null;
      this.notify();
    };
  }

  /** @internal {@link shareArcPresses}: this page is the shell, and publishes. */
  _attachPublisher(publish: (state: ArcPressState) => void): () => void {
    this._publish = publish;
    publish(this.state());
    return () => {
      if (this._publish === publish) this._publish = null;
    };
  }

  private _changed(): void {
    this._publish?.(this.state());
    this.notify();
  }

  /** Let a press go: its horizon, its hold, its voice and its pending bit. */
  private _release(key: string): void {
    this._forget(key);
    if (this._pending.delete(key)) this._changed();
  }

  /**
   * Retire a press's horizon and its voice. Called on every exit, because a
   * settled press whose timer still stands fires a phantom refusal at the
   * horizon over an arc that answered long ago.
   */
  private _forget(key: string): void {
    const timer = this._timers.get(key);
    if (timer !== undefined) {
      this._clock.clearTimeout(timer);
      this._timers.delete(key);
    }
    this._voices.delete(key);
    this._held.delete(key);
  }
}

export const arcPressStore = new ArcPressStore();

/**
 * Hold the deck's presses with the shell (`arc.presses`).
 *
 * In the shell, `store` is the one store: every change is published, and a
 * body's proposal is the same call the shell's own surfaces make — a press
 * made and its frame sent, a surface's refusal recorded, a seen refusal let
 * go. In a body, `store` becomes the replica's reader and proposer. Returns
 * the release.
 *
 * The shell also answers what a held press asks: the aggregate's reading of
 * what each arc wants ({@link arcWantsVerb}), attached as the store's reader,
 * and every aggregate frame re-asked through {@link ArcPressStore.observeRuns}
 * — adopted when the aggregate attaches, if it is not here yet.
 */
export function shareArcPresses(
  bus: PageBus = pageBus(),
  store: ArcPressStore = arcPressStore,
): () => void {
  const shared = arcPresses.on(bus);
  if (bus.page.role !== "shell") return store._attachReplica(shared);
  const releases = [
    store._attachPublisher((state) => shared.set(state)),
    store._attachWants((arc, verb) => {
      const aggregate = getChangesetAllStore();
      return aggregate !== null && arcWantsVerb(aggregate.getSnapshot(), arc, verb);
    }),
    watchAggregate(() => store.observeRuns()),
    shared.onProposal((patch) => {
      switch (patch.op) {
        case "press":
          // A body showed the press at once. One the shell could not send has
          // to come back as a refusal, or it ends looking like an answer.
          if (
            !store.send(patch.arc, patch.verb, patch.actor, patch.answer) &&
            !store.isPending(patch.arc, patch.verb)
          ) {
            store.refuse(patch.actor.tugSessionId, patch.arc, patch.verb, "not connected");
          }
          return;
        case "refuse":
          store.refuse(patch.voice, patch.arc, patch.verb, patch.reason);
          return;
        case "clear":
          store.clearRefusal(patch.sessionId, patch.seq);
          return;
      }
    }),
  ];
  return () => {
    for (const release of releases.splice(0)) release();
  };
}

/**
 * Call `onFrame` on every aggregate frame: at once when the aggregate store is
 * attached, else from when it is. Returns the release, which also cancels a
 * wait for the attach.
 */
function watchAggregate(onFrame: () => void): () => void {
  let release: (() => void) | null = null;
  let released = false;
  const adopt = (): void => {
    const aggregate = getChangesetAllStore();
    if (released || aggregate === null) return;
    release = aggregate.subscribe(onFrame);
    onFrame();
  };
  const aggregate = getChangesetAllStore();
  if (aggregate !== null) {
    release = aggregate.subscribe(onFrame);
    return () => {
      released = true;
      release?.();
    };
  }
  const cancel = whenChangesetAllStoreAttached(adopt);
  return () => {
    released = true;
    cancel();
    release?.();
  };
}
