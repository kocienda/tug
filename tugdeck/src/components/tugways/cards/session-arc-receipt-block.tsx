/**
 * `SessionArcReceiptBlock` — the bespoke `/arc-run` command-block renderer
 * ([P12]).
 *
 * An arc's ending leaves one shell-exchange row whose `output` is the
 * server-formatted record — `format_arc_receipt` for an arc that finished,
 * `format_arc_stop_receipt` for one that stopped. This renderer parses that
 * string and presents it as a receipt instead of the generic fenced
 * `ShellExchangeBlock`.
 *
 * **One row, two shapes, decided by outcome** ([B04], [F08]). An arc that
 * *finished* paints a quiet line — `<arc> Finished · N stages` under the ship
 * wheel, at the transcript's body inset, in the arc-note register every other
 * arc gesture reads in — because the record it used to carry now folds behind
 * the `Joined` boundary once the arc lands ([B02]), and a second full report
 * of one event is the doubling this whole report ended. An arc that *stopped*
 * keeps the receipt below, because it carries the stage's own words and the
 * Resume offer, which a line cannot hold — the only Wheel row that does
 * ([B01]). A pick-up or a mid-stage join or discard is an arc note now; a row
 * of either written before that change still parses here and renders as the
 * same quiet line the note would ([B06]). The seat follows the shape:
 * `arcReceiptPresentation` is what the registry reads.
 *
 * **The header wears {@link ArcLifecycleBlock} in its row layout**, which is
 * the whole design: the same block the Arcs card, the Changes shade's
 * collapsed row and the masthead placard wear stacked, set on one line
 * because here it captions a body rather than being the thing read. So a
 * reader who learned the identities and the strip on any of those has learned
 * this header for free, and there is no second composition of an arc's
 * identity to keep in step. The stages the arc actually walked go underneath,
 * one row each.
 *
 * The row is attributed to the **wheel**, not to the shell that carried it and
 * not to git: an arc ends on a server tick, having shelled nothing and having
 * committed nothing on the base. That attribution is what takes away the
 * `Shell` identifier and the `exit 0 · 0ms` end-state, neither of which was
 * ever true of this row.
 *
 * Everything on screen is parsed from the row itself, so the live append and
 * the ledger restore render byte-identically, and a parse miss falls back to
 * the generic block — the same discipline the commit and join receipts keep.
 * The summary string is the single source: formatted once, on the server, and
 * never rebuilt here.
 *
 * @module components/tugways/cards/session-arc-receipt-block
 */

import type React from "react";
import { useCallback, useContext, useMemo, useRef } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { GitBranch, Play } from "lucide-react";

import { BlockChrome } from "@/components/tugways/blocks/block-chrome";
import { ToolBlockHistoryCollapse } from "@/components/tugways/blocks/collapse-context";
import { ArcLifecycleBlock } from "@/components/arcs/arc-lifecycle-block";
import { arcTrackModel } from "@/components/tugways/tug-arc-track";
import { formatDurationMs } from "@/lib/session-telemetry-format";
import { TugInlineDialog } from "@/components/tugways/tug-inline-dialog";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { transportPendingWord } from "@/lib/arc-verbs";
import { QuestionWizard } from "@/components/tugways/chrome/session-question-dialog";
import { arcPressStore, type ArcPressActor } from "@/lib/arc-press-store";
import {
  ARC_ASK_STOP_WORD,
  arcAskAnswer,
  arcAskEvidenceLead,
  arcAskRoute,
} from "@/lib/arc-ask-question";
import {
  NO_ARC_ANSWER,
  PendingArcQuestionContext,
  nextArcAnswerLatch,
  resumeRefusalSeq,
  type ArcAnswerLatch,
} from "@/lib/arc-pending-question";
import { arcStopOffer, type ArcStopOffer } from "@/lib/arc-stop-offer";
import { arcStopKind } from "@/lib/arc-stop-reading";
import { useArcForSession } from "@/lib/arc-session-index";
import { arcNoteParts } from "@/lib/arc-note-command";
import { CardIdContext } from "@/lib/card-id-context";
import { cardSessionBindingStore } from "@/lib/card-session-binding-store";
import { formatTokensApprox } from "@/lib/code-session-store/compaction";
import { useCitedSession } from "@/lib/session-citation-store";
import { useSessionUsage } from "@/lib/session-usage-store";
import type { ShellExchangeMessage } from "@/lib/code-session-store/types";
import {
  registerCommandBlock,
  type CommandBlockProps,
  type CommandBlockPresentation,
} from "./session-command-block-registry";
import { ArcNoteLine } from "./session-arc-note-block";
import { ShellExchangeBlock } from "./shell-exchange-block";
import "./session-arc-receipt-block.css";

import {
  isArcAsk,
  matchesArcReceipt,
  parseArcReceipt,
  TERMINAL_LINE,
  type ArcReceiptStage,
  type ParsedArcReceipt,
} from "@/lib/arc-receipt";
import type { AutoResumeEntry } from "@/lib/auto-resume-store";
import { AutoResumeOffer } from "./auto-resume-offer";

// The parser lives in `lib/arc-receipt.ts`; re-exported as part of this
// block's vocabulary.
export { matchesArcReceipt, parseArcReceipt };
export type { ArcReceiptStage, ParsedArcReceipt };

/**
 * The tone the block wears, one arm per outcome.
 *
 * Keyed on `stopped` rather than on `complete`, so a third outcome is not an
 * error by default: `error` says *do something about this*, and an arc that
 * picked itself back up needs nothing done about it. A demoted stop is `idle`
 * because the row has been answered and there is nothing left to do either.
 *
 * An ask is not an error ([B10]): a stage that stopped to put a question is
 * waiting on the reader, which is the `awaiting` tone every other question in
 * the transcript wears. Nor is a stop the user made: it is `idle`, since
 * nothing went wrong.
 *
 * Pure and exported, so the tone is a table test rather than a rendering.
 */
export function arcReceiptPhase(
  parsed: ParsedArcReceipt,
  demoted: boolean,
): "idle" | "error" | "success" | "awaiting" {
  if (demoted) return "idle";
  if (isArcAsk(parsed)) return "awaiting";
  if (parsed.outcome !== "stopped") return "success";
  return arcStopKind(receiptStopWord(parsed)) === "yours" ? "idle" : "error";
}

/**
 * The log word behind a receipt's stop. The receipt carries the word's
 * sentence, and the two stops the user makes and the ask are the only ones a
 * face reads as anything but a fault; every other is `stopped`, with its
 * sentence as the why. Pure.
 */
function receiptStopWord(parsed: ParsedArcReceipt): string {
  if (isArcAsk(parsed)) return ARC_ASK_STOP_WORD;
  switch (parsed.stop?.reason) {
    case "you stopped it":
      return "stopped by user";
    case "you took the card back":
      return "card taken";
    default:
      return "stopped";
  }
}

/**
 * The strip the receipt leads with.
 *
 * A finished arc reads as arrived — its last stage is behind it and the join
 * is what is left — so it is driven by `audited`, the stage the audit's mark
 * leaves. A stopped arc rests on the stage it stopped in and carries the
 * reason, which is what paints the strip's stopped tone.
 *
 * Exported for the same reason `arcStopOffer` is: the deck's tests are
 * pure-logic `bun:test` with no fake DOM, so a reader only the JSX reaches is
 * a reader nothing can assert.
 */
export function trackModelFor(parsed: ParsedArcReceipt): ReturnType<typeof arcTrackModel> {
  const documents = recordDocuments(parsed.document, parsed.plan);
  if (parsed.outcome === "stopped") {
    return arcTrackModel({
      documents,
      arc: {
        stage: parsed.stop?.stage ?? "review",
        stopped: receiptStopWord(parsed),
        stopped_why: parsed.stop?.reason,
      },
    });
  }
  return finishedArcTrackModel(parsed.document, parsed.plan);
}

/**
 * Which of the two documents an arc's record names, keyed on the filename the
 * devise stage writes. A `brief.md` is a brief and anything else is not — the
 * same reading `trackModelFor` has always taken, lifted out so the finished
 * arm below and the caller above cannot spell it two ways.
 */
function recordDocuments(
  document: string | null,
  plan: string | null,
): { brief?: string; plan?: string } {
  return document !== null && document.endsWith("brief.md")
    ? { brief: document, plan: plan ?? undefined }
    : { plan: plan ?? undefined };
}

/**
 * The strip for an arc that **finished** — rested on the audit, done, with
 * the audit's own mark as the stage.
 *
 * Exported because the join boundary folds the same record and wears the same
 * strip over it ([B02]), and it has no `ParsedArcReceipt` to hand
 * `trackModelFor`: a join receipt is a join receipt. An arc that reached a
 * join is finished by construction, so the complete arm is the whole of what
 * that caller needs.
 */
export function finishedArcTrackModel(
  document: string | null,
  plan: string | null,
): ReturnType<typeof arcTrackModel> {
  return arcTrackModel({
    documents: recordDocuments(document, plan),
    arc: { stage: "audit", done: true },
    stage: "audited",
  });
}

/**
 * A stage's trailing cell: what the stage cost, as tokens and active time.
 *
 * The cell used to print the stage's claude session id. That id is a join key
 * — nobody's name for anything — and even resolved it would read the same on
 * every row of an arc, naming the card the reader is already looking at. So it
 * stays exactly where it was in the record, in the log and in the receipt's
 * own text, and becomes the *lookup* instead of the ink: `sessions` is keyed by
 * segment, a stage IS a segment, and the two facts that differ per stage are
 * how much the model consumed and how long the agent worked. The pair is the
 * app's own idiom for a finished unit of agent work — the agent footer prints
 * it, and both figures are formatted by the same functions it uses.
 *
 * The ask goes through the citation store, which batches the receipt's several
 * ids into one `resolve_sessions` and never re-asks an answered one; the answer
 * lands in `sessionUsageStore`, which the live telemetry push keeps current
 * while a stage is still running.
 *
 * **A missing figure is a state, not a gap.** Until the ledger answers, and for
 * a segment that genuinely recorded no telemetry, the cell is empty — the stage
 * and the model stand as they always did. A `0 tokens` here would be a claim
 * the app cannot make.
 *
 * Its own component because of the hooks, the same reason `ArcResumeOffer` is.
 */
function ArcReceiptStageUsage({ sessionId }: { sessionId: string }): React.ReactElement {
  // Asking is the citation store's job. The answer also hands back the FULL id
  // for an ask that was short — the receipt writes full ones, but reading the
  // resolved id rather than the asked one is what keeps that a fact about the
  // record rather than an assumption.
  const cited = useCitedSession(sessionId);
  const usage = useSessionUsage(
    cited.status === "found" ? cited.sessionId : sessionId,
  );
  return (
    <span className="arc-receipt-stage-session" data-type-role="measure" data-slot="arc-receipt-stage-usage">
      {usage === undefined
        ? null
        : `${formatTokensApprox(usage.tokens)} · ${formatDurationMs(usage.activeMs)}`}
    </span>
  );
}

/**
 * The arc's record as rows: the document it opened on, one row per stage with
 * its model and what it cost, and the plan that came out.
 *
 * **One spelling, two seats.** This is the body of the `/arc-run` receipt and
 * it is also what folds behind the `Joined` boundary once the arc lands
 * ([B02]) — the record does not change because it moved, so a second
 * composition of it would be the same rows drifting apart one edit at a time.
 * The class names come with it, which is what keeps `session-arc-receipt-block.css`
 * the one stylesheet either seat reads.
 *
 * The three parts are independently optional, exactly as the record's own
 * lines are: an arc that opened on nothing, walked no stage, or produced no
 * plan writes the rest and omits that one.
 */
export function ArcRecordBlock({
  document,
  stages,
  plan,
}: {
  document: string | null;
  stages: ArcReceiptStage[];
  plan: string | null;
}): React.ReactElement {
  return (
    <>
      {document !== null ? (
        <p className="arc-receipt-doc" data-type-role="aside" data-tugx-findable="">
          opened on <code data-type-role="literal">{document}</code>
        </p>
      ) : null}
      <ul className="arc-receipt-stages">
        {stages.map((stage) => (
          <li className="arc-receipt-stage" key={stage.sessionId}>
            <span className="arc-receipt-stage-word" data-type-role="name">
              {stage.stage}
            </span>
            <span className="arc-receipt-stage-model" data-type-role="aside">
              {stage.model}
            </span>
            <ArcReceiptStageUsage sessionId={stage.sessionId} />
          </li>
        ))}
      </ul>
      {plan !== null ? (
        <p className="arc-receipt-doc" data-type-role="aside" data-tugx-findable="">
          plan <code data-type-role="literal">{plan}</code>
        </p>
      ) : null}
    </>
  );
}

/**
 * The record's searchable text, in render order — the two lines
 * {@link ArcRecordBlock} marks findable.
 *
 * The stage rows are deliberately absent, on the landed-files list's terms:
 * a row's third cell is resolved asynchronously from the session ledger and is
 * empty until it answers, so a projected string carrying it would be a match
 * the painter reaches only sometimes.
 */
export function arcRecordFindParts({
  document,
  plan,
}: {
  document: string | null;
  plan: string | null;
}): string[] {
  const parts: string[] = [];
  if (document !== null) parts.push(`opened on ${document}`);
  if (plan !== null) parts.push(`plan ${plan}`);
  return parts;
}

/**
 * The offer's title. Exported so it can be pinned without rendering — the
 * deck's tests are pure-logic `bun:test` with no fake DOM, so a string only
 * the JSX holds is a string nothing can assert.
 */
export const ARC_RESUME_OFFER_TITLE = "Resume this arc";

/**
 * What the question dialog's cancel does on an arc's ask, pinned for the same
 * reason the title is: it leaves the arc stopped and says so on the record.
 */
export const ARC_ASK_KEEP_STOPPED = "Keep Stopped";

/*
 * Whether a stop offers anything, and what — Resume or the question dialog —
 * is `arcStopOffer` in `lib/arc-stop-offer.ts`, shared with the transcript's
 * supersession walk so the two read one predicate. This block renders it.
 */

/** `N stages`, singular when there is one. */
export function arcStagesPhrase(count: number): string {
  return `${count} ${count === 1 ? "stage" : "stages"}`;
}

/** The `data-slot` the finish's quiet line wears. */
export const ARC_FINISH_SLOT = "arc-finish-line";

/**
 * The `data-slot` a legacy pick-up or ending row wears — the arc note's own,
 * because it is the same line the note paints today.
 */
export const ARC_NOTE_SLOT = "session-arc-note-line";

/**
 * A quiet `/arc-run` row as an arc gesture: the synthetic command its line is
 * read from, and the sentence beside it ([B04], [B06]). `null` for a stop,
 * the one outcome that keeps the receipt.
 *
 * **The shape is composed, the words are not invented.** `Finished · N
 * stages` is what the lifecycle strip said on this row before it became a
 * line, and what the join boundary's strip still says over the same record
 * ([B02]) — so the finish reads the same wherever the reader meets it.
 * A legacy pick-up or ending is recomposed into exactly the command and
 * sentence tugcast writes for one now, from the words its own header carries,
 * so an old row and a new one are one line.
 *
 * It goes through `arcNoteParts` rather than around it because the row is now
 * in the arc-note register, and a second composition of a register's row is
 * how two seats of one line come to disagree. `arc done <name>` is a command
 * nothing writes to the shell ledger: the finish already HAS its row — this
 * one — and admitting it to the arc-notes feed as well would paint a second
 * line for one event ([F09]).
 *
 * Pure and exported: the deck's tests are `bun:test` with no fake DOM.
 */
export function arcQuietNote(
  parsed: ParsedArcReceipt,
): { command: string; sentence: string; slot: string } | null {
  switch (parsed.outcome) {
    case "complete":
      return {
        command: `arc done ${parsed.arc}`,
        sentence: `${parsed.arc}: finished · ${arcStagesPhrase(parsed.stages.length)}`,
        slot: ARC_FINISH_SLOT,
      };
    case "resumed":
      return {
        command: `arc resume ${parsed.arc}`,
        sentence: `${parsed.arc}: picked back up · ${parsed.resumed?.moved ?? ""}`,
        slot: ARC_NOTE_SLOT,
      };
    case "ended": {
      const word = parsed.ended?.word ?? "joined";
      return {
        command: `arc ${word} ${parsed.arc}`,
        sentence: `${parsed.arc}: ${word} · ${parsed.ended?.said ?? ""}`,
        slot: ARC_NOTE_SLOT,
      };
    }
    case "stopped":
      return null;
  }
}

/**
 * Which seat a `/arc-run` row takes, read off the row ([B04], [F08]).
 *
 * A finished arc, and a legacy pick-up or ending, is one derived sentence and
 * takes the quiet seat every other arc gesture has; a stop keeps the entry,
 * because it carries the stage's own words and the Resume offer, which a
 * quiet line cannot hold. A row whose output does not parse falls through to
 * `ShellExchangeBlock` and takes the entry it would have had anyway.
 */
export function arcReceiptPresentation(
  message: ShellExchangeMessage,
): CommandBlockPresentation {
  const parsed = parseArcReceipt(message.output);
  return parsed !== null && arcQuietNote(parsed) !== null ? "quiet" : "entry";
}

/**
 * Whether an auto-resume entry belongs to this receipt ([B10]): an arc's
 * entry for this arc, waiting on the reset this stop names. A receipt from an
 * earlier limit names an earlier reset and stays plain. Pure and exported for
 * the deck's tests.
 */
export function receiptOwnsAutoResume(entry: AutoResumeEntry, parsed: ParsedArcReceipt): boolean {
  return (
    entry.kind === "arc" &&
    entry.arc === parsed.arc &&
    entry.resetsAt !== null &&
    entry.resetsAt === parsed.stop?.limitResetsAt
  );
}

/**
 * The offer itself: `TugInlineDialog` carrying one **Resume**.
 *
 * **The title says what the button does** ([P11]). "Resume this arc" and a
 * `Resume` button are one gesture named once; the older "Pick this arc back
 * up" made the reader translate the title into the button before pressing it.
 *
 * **The primitive, not the scope** ([B02]). No `useInlineDialogScope`, and so
 * no focus trap, no scrim, no card-modality, no `CANCEL_DIALOG` responder. A
 * permission prompt blocks a turn and earns all of that; a stopped arc blocks
 * nothing, so the composer stays live and the button is an ordinary focusable
 * in the card's normal order.
 *
 * **One button, and no dismissal** ([B03]). A `Not now` would be mount-local
 * state for a row that scrolls away on its own, and the only exits from the
 * offer are pressing it and leaving it alone.
 *
 * **A press in flight is reported over the button, never in it.** From the
 * click's frame until the answer lands, the button keeps its `Play` and its
 * word, reads as unavailable, and its bubble stands pinned over it with the
 * deck's wave glyph and "Resuming…" — the same report the verb row's Resume
 * makes for the same press (`briefs/stable-verb-buttons-brief.md` [B04],
 * [B09]) — so the button never changes width. A second press is refused by
 * the button and by the press store.
 *
 * Its own component because of the hooks: the block returns early on a row
 * that does not parse, and hooks may not be reached conditionally.
 */
function ArcResumeOffer({ arc }: { arc: string }): React.ReactElement {
  const cardId = useContext(CardIdContext);
  // The press, and nothing else — see `arcPressStore`'s own header on why a
  // receipt may subscribe to this and to nothing that would tell it whether
  // the arc is still stopped.
  const pending = useSyncExternalStore(
    arcPressStore.subscribe,
    () => arcPressStore.isPending(arc, "resume"),
    () => false,
  );
  const resume = useCallback((): void => {
    // The frame is out; a second press would be a second act.
    if (pending) return;
    // The `/arc-bind` precedent: a surface that needs a binding returns
    // silently when the store has none.
    const binding = cardId === null ? undefined : cardSessionBindingStore.getBinding(cardId);
    if (binding === undefined) return;
    // The store raises the press only once the frame is actually going out,
    // and on the shell, where the answer arrives: a press held here and
    // answered there was the "no answer" this offer used to speak over an
    // arc that had resumed.
    arcPressStore.send(arc, "resume", binding);
  }, [arc, cardId, pending]);
  return (
    <TugInlineDialog
      icon={<GitBranch />}
      title={ARC_RESUME_OFFER_TITLE}
      className="arc-receipt-resume"
      trailing={
        <TugPushButton
          emphasis="primary"
          role="action"
          size="xs"
          subtype="icon-text"
          icon={<Play />}
          activity={pending ? "busy" : undefined}
          activityIcon={
            <TugProgressIndicator
              variant="wave"
              state="running"
              tone="inherit"
              size={12}
            />
          }
          activityLabel={`${transportPendingWord("resume", "Resume")}…`}
          onClick={resume}
        >
          Resume
        </TugPushButton>
      }
    />
  );
}

/**
 * The binding a press acts as, read at press time — the `/arc-bind`
 * precedent: a surface that needs one returns silently when the store has
 * none.
 */
function pressActor(cardId: string | null): ArcPressActor | undefined {
  return cardId === null ? undefined : cardSessionBindingStore.getBinding(cardId);
}

/** The card's bound session, read from the binding store ([L02]). */
function useCardSession(cardId: string | null): string | null {
  return useSyncExternalStore(
    cardSessionBindingStore.subscribe,
    () =>
      cardId === null ? null : (cardSessionBindingStore.getBinding(cardId)?.tugSessionId ?? null),
    () => null,
  );
}

/**
 * An ask's offer: the stage's question in the app's question dialog
 * ([B06], [B08]).
 *
 * The dialog is the same `QuestionWizard` an `AskUserQuestion` is drawn by,
 * hosted here with one question built from the receipt's own text. A chosen
 * option and a typed reply are both the answer, sent through the answer act —
 * the resume press carrying words — and the dialog's cancel is Keep Stopped.
 *
 * **Pending is read beside the record, never into it.** The receipt's text is
 * the frozen record of what was asked, and it stays byte-identical; whether
 * the dialog over it is still waiting is the card's pending arc question
 * (`PendingArcQuestionContext`), the one fact the card also stands its
 * composer down on. This row mounts the dialog pending exactly when that fact
 * names its own exchange, so a question answered elsewhere — a terminal's
 * `arc answer`, the Arcs card — stops being offered here without this row
 * being rewritten, an earlier ask of the same arc never mounts a second
 * dialog, and a press in flight stands the dialog down so the same answer
 * cannot be sent twice.
 *
 * When the dialog is not pending the question stays on the receipt as text,
 * so a folded or answered record still says what was asked.
 */
function ArcAskQuestion({
  arc,
  exchangeId,
  offer,
  requestId,
}: {
  arc: string;
  exchangeId: string;
  offer: Extract<ArcStopOffer, { kind: "ask" }>;
  requestId: string;
}): React.ReactElement {
  const cardId = useContext(CardIdContext);
  const fact = useArcForSession(useCardSession(cardId));
  const held = useContext(PendingArcQuestionContext);
  const pending = held !== null && held.arc === arc && held.exchangeId === exchangeId;
  // The receipt's text is frozen for the row's life, so the question built
  // from it is one value; holding it keeps the dialog's question list one
  // identity across the renders a live store beat causes.
  const questionKey = JSON.stringify(offer.question);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `questionKey` is the question's identity
  const questions = useMemo(() => [offer.question], [questionKey]);

  const answer = useCallback(
    (words: string): void => {
      const actor = pressActor(cardId);
      const trimmed = words.trim();
      if (actor === undefined || trimmed === "") return;
      arcPressStore.send(arc, "resume", actor, trimmed);
    },
    [arc, cardId],
  );
  const onSubmit = useCallback(
    (answers: Record<string, string>): void => {
      const chosen = arcAskAnswer(answers, offer.question);
      if (chosen !== null) answer(chosen);
    },
    [answer, offer.question],
  );
  const keepStopped = useCallback((): void => {
    const actor = pressActor(cardId);
    if (actor !== undefined) arcPressStore.send(arc, "keep", actor);
  }, [arc, cardId]);

  return (
    <div className="arc-receipt-ask" data-slot="arc-receipt-ask" data-pending={pending ? "" : undefined}>
      <p className="arc-receipt-ask-caption" data-type-role="aside">
        {offer.caption}
      </p>
      {/* What stands between the arc and its join, read live while the
          question is up, so the answer reads as a step toward a land ([B10]).
          The attention tone, because the asked arc is waiting through it. */}
      {pending && fact !== null ? (
        <p
          className="arc-receipt-ask-route"
          data-type-role="aside"
          data-type-tone="caution"
          data-slot="arc-receipt-ask-route"
        >
          {arcAskRoute(fact)}
        </p>
      ) : null}
      {pending ? null : (
        <p className="arc-receipt-tail" data-type-role="aside" data-tugx-findable="">
          {offer.question.question}
        </p>
      )}
      {offer.evidence.length > 0 ? (
        <ul className="arc-receipt-ask-evidence" data-slot="arc-receipt-ask-evidence">
          {offer.evidence.map((line, index) => (
            <li key={index} className="arc-receipt-ask-evidence-line" data-kind={line.kind}>
              <span className="arc-receipt-ask-evidence-lead" data-type-role="aside">
                {arcAskEvidenceLead(line.kind)}
              </span>{" "}
              <span data-type-role="line" data-tugx-findable="">
                {line.text}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <QuestionWizard
        requestId={requestId}
        questions={questions}
        isPending={pending}
        onSubmit={onSubmit}
        onDecline={answer}
        onCancel={keepStopped}
      />
    </div>
  );
}

/**
 * Whether a resume of this row's stop has been accepted, from the answer until
 * the transcript's own pick-up row supersedes the stop.
 *
 * The pick-up is written when the Wheel speaks to the stage, a settle window
 * (five seconds) after the server took the resume. The press lets go well
 * before that, as soon as the arc reads unstopped, so a row that waited for
 * the pick-up offered a live Resume again over an arc already resumed. This is
 * the ask dialog's latch ({@link nextArcAnswerLatch}) read for every stop: a
 * press that ends without a refusal has answered the row, and one that ends
 * with a refusal gives the offer back.
 *
 * It remembers this row's own press and reads nothing of the arc. An arc that
 * stops again says so in a receipt of its own, and a press already out when
 * that receipt mounts was made on the stop before it, so it answers nothing
 * here: folding a stop nobody answered would lose the way back into the work.
 */
function useResumeAccepted(arc: string | null, exchangeId: string): boolean {
  const resuming = useSyncExternalStore(
    arcPressStore.subscribe,
    () => arc !== null && arcPressStore.isPending(arc, "resume"),
    () => false,
  );
  const refusalSeq = useSyncExternalStore(
    arcPressStore.subscribe,
    () => (arc === null ? 0 : resumeRefusalSeq(arcPressStore.state(), arc)),
    () => 0,
  );
  // Advanced in render from the beat's primitives, as the card's latch is: a
  // second render of one beat lands on the same latch.
  const latchRef = useRef<ArcAnswerLatch>(NO_ARC_ANSWER);
  const earlierPressRef = useRef(resuming);
  if (!resuming) earlierPressRef.current = false;
  latchRef.current = nextArcAnswerLatch(latchRef.current, {
    exchangeId: arc === null ? null : exchangeId,
    live: true,
    resuming: resuming && !earlierPressRef.current,
    refusalSeq,
  });
  return latchRef.current.answered === exchangeId;
}

export function SessionArcReceiptBlock(props: CommandBlockProps): React.ReactElement {
  // Read before any early return so the hook order holds for every row.
  const held = useContext(PendingArcQuestionContext);
  const parsed = parseArcReceipt(props.message.output);
  const resumeAccepted = useResumeAccepted(
    parsed !== null && arcStopOffer(parsed, props.superseded) !== null ? parsed.arc : null,
    props.message.exchangeId,
  );
  if (parsed === null) return <ShellExchangeBlock {...props} />;
  // A finished arc is a quiet line, not a receipt ([B04]). The record it used
  // to carry is not lost: it folds behind the `Joined` boundary once the arc
  // lands ([B02]), and until then it is the Arcs card's. What is left here is
  // the moment itself, in the register every other arc gesture reads in.
  //
  // A legacy pick-up or ending is the same quiet line the arc note paints
  // today ([B06]). None of the three carries an act: a standing join offer
  // already has its doors, and the Resume offer belongs to the stop alone.
  const quiet = arcQuietNote(parsed);
  if (quiet !== null) {
    return (
      <ArcNoteLine
        command={quiet.command}
        sentence={quiet.sentence}
        atMs={props.message.startedAtMs}
        className="session-arc-note-line"
        slot={quiet.slot}
      />
    );
  }
  // A stop a later row in this transcript has already answered ([P08]). The
  // row is **demoted, never rewritten**: `copyText`, the stage list, the
  // document lines and the stop's own tail are byte-identical to what the
  // server wrote, sitting in a body that arrives folded. A receipt is a frozen
  // record of that moment, so what changes is how loudly it is offered —
  // `error` says *do something about this*, and there is nothing left to do.
  // A resume the server accepted answers it just as well, and seconds sooner.
  const answered = props.superseded === true || resumeAccepted;
  const demoted = answered && parsed.outcome === "stopped";
  const offer = arcStopOffer(parsed, answered);
  // The row whose question holds the card cannot be folded away, as a turn's
  // live question cannot: a held card always shows what holds it.
  const holdsCard =
    held !== null && held.arc === parsed.arc && held.exchangeId === props.message.exchangeId;
  const identity = (
    <span className="arc-receipt-identity">
      <ArcLifecycleBlock
        name={parsed.arc}
        worker={null}
        model={trackModelFor(parsed)}
        layout="row"
      />
    </span>
  );
  return (
    // Keyed on the demotion so a row answered while it is on screen folds
    // then: the collapse reads its default once, at mount. A fold the user
    // set themselves is held by exchange id and survives the key.
    <ToolBlockHistoryCollapse
      key={demoted ? "answered" : "standing"}
      toolUseId={props.message.exchangeId}
      defaultCollapsed={demoted}
    >
      <BlockChrome
        rootSlot="arc-receipt-block"
        variant="receipt"
        identity={identity}
        phase={arcReceiptPhase(parsed, demoted)}
        status="ready"
        copyText={props.message.output}
        forceExpanded={holdsCard}
      >
        <div className="arc-receipt-body" data-type-depth="inner">
          <ArcRecordBlock
            document={parsed.document}
            stages={parsed.stages}
            plan={parsed.plan}
          />
          {/* An offered ask's question is the dialog's title ([B02]); a
              demoted one keeps it here, so the folded record still says what
              was asked. */}
          {parsed.stop?.said != null && offer?.kind !== "ask" ? (
            <p className="arc-receipt-tail" data-type-role="aside" data-tugx-findable="">
              {parsed.stop.said}
            </p>
          ) : null}
          {parsed.stop?.terminal === true ? (
            <p className="arc-receipt-tail" data-type-role="aside" data-tugx-findable="">
              {TERMINAL_LINE}
            </p>
          ) : null}
          {offer?.kind === "ask" ? (
            <ArcAskQuestion
              arc={parsed.arc}
              exchangeId={props.message.exchangeId}
              offer={offer}
              requestId={`arc-ask/${props.message.exchangeId}`}
            />
          ) : offer?.kind === "resume" ? (
            parsed.stop?.limitResetsAt != null ? (
              <AutoResumeOffer
                matches={(entry) => receiptOwnsAutoResume(entry, parsed)}
                fallback={<ArcResumeOffer arc={parsed.arc} />}
              />
            ) : (
              <ArcResumeOffer arc={parsed.arc} />
            )
          ) : null}
        </div>
      </BlockChrome>
    </ToolBlockHistoryCollapse>
  );
}

/**
 * The arc receipt's searchable text, in render order: the arc, the stage
 * words, then the document lines — exactly the containers this block marks
 * findable. `null` when the output does not parse, because the row renders as
 * a plain exchange then and projects as one.
 *
 * The session atoms are deliberately absent: a truncated id is not text
 * anybody searches for, and projecting it would put eight hex characters into
 * the index for every stage of every arc.
 *
 * A **quiet** row — a finish, a legacy pick-up or ending — projects the line
 * instead, and projects it the way {@link ArcNoteLine} paints it: one unit for
 * the label node, whose bytes are the name and the verb with one space
 * between them, and the subject when there is one — the declare-both-halves
 * rule read off the same `arcNoteParts` the row renders from.
 */
export function arcReceiptFindParts(message: ShellExchangeMessage): string[] | null {
  const parsed = parseArcReceipt(message.output);
  if (parsed === null) return null;
  const quiet = arcQuietNote(parsed);
  if (quiet !== null) {
    const { name, label, subject } = arcNoteParts(quiet.command, quiet.sentence);
    return [[name, label].filter((part) => part !== null).join(" "), subject ?? ""].filter(
      (part) => part !== "",
    );
  }
  const parts = [parsed.arc, ...parsed.stages.map((stage) => stage.stage)];
  if (parsed.stop !== null) {
    // An ask's header says `Asked`, not the reason sentence ([B10]).
    parts.push(isArcAsk(parsed) ? "Asked" : parsed.stop.reason);
    if (parsed.stop.said !== null) parts.push(parsed.stop.said);
    if (parsed.stop.terminal) parts.push(TERMINAL_LINE);
  }
  if (parsed.document !== null) parts.push(parsed.document);
  if (parsed.plan !== null) parts.push(parsed.plan);
  return parts.filter((part) => part !== "");
}

// Registration is a side effect of importing this module — the import sits
// beside the commit and join blocks' in `session-card-transcript.tsx`, so all
// three are registered before the first resolve.
registerCommandBlock("arc-run-receipt", matchesArcReceipt, SessionArcReceiptBlock, {
  attribution: "wheel",
  presentation: arcReceiptPresentation,
  findParts: arcReceiptFindParts,
});
