/**
 * The arc receipt's parser — the `/arc-run` row the shell ledger records when
 * an arc completes or stops — and, in ledgers written before the Wheel's
 * pick-up and endings became arc notes, when one picked itself back up or was
 * joined or discarded mid-stage. Those older rows still parse, so a transcript
 * recorded before the change reads the same as one recorded after ([B06]).
 *
 * Pure: `SessionArcReceiptBlock` renders what this reads and re-exports it,
 * and the transcript data source reads it to know what a row is without
 * importing the block.
 *
 * @module lib/arc-receipt
 */

/**
 * One stage line of the record: `<stage> · <model> · <claude session id>`.
 *
 * The server writes the literal `account default` where the config declared no
 * model, so the absence is already a word by the time it arrives and is never
 * reconstructed here.
 */
export interface ArcReceiptStage {
  stage: string;
  model: string;
  sessionId: string;
}

/** The display facts parsed from an arc receipt, complete or stopped. */
export interface ParsedArcReceipt {
  outcome: "complete" | "stopped" | "resumed" | "ended";
  arc: string;
  /** The document the arc opened on; absent on a record that had none. */
  document: string | null;
  stages: ArcReceiptStage[];
  /** The plan that came out; absent when the arc stopped before one existed. */
  plan: string | null;
  /**
   * A stop's stage, its sentence, whatever the stage said for itself, the
   * answers it offered, and whether the arc it stopped is over.
   *
   * `said` is the `arc ask` question a `NeedsDecision` stop carries — the
   * stage's own words, written as the record's last note and read back
   * beneath the header: the first unmarked line after it.
   *
   * `choices` are the answers the stage named with `--choice`, one
   * `choice · <label>` line each after the question, in order. A receipt
   * written before choices existed, or an ask with none, reads as `[]` — so
   * an old row and a new one parse to the same shape, and the block decides
   * what an empty set offers.
   *
   * `options` are the same choices with the rest of the decision a newer
   * receipt carries: what each does (a `does · ` line straight after its
   * choice) and whether it is the one recommended (a `recommended · <label>`
   * line). `found` and `guessed` keep what the stage verified apart from what
   * it believes, and `tried` is what it attempted before asking. A receipt
   * written with labels alone reads every option undescribed and
   * unrecommended, and the three as empty.
   *
   * `terminal` is read off the frozen sentence `there is nothing to resume`,
   * which the server writes for a discard and a join and for nothing else.
   * **No wire field carries this and none should**: the receipt is a record
   * of a past moment that has to still read correctly after a relaunch weeks
   * later, and its own text is the only thing a restored transcript has
   * ([B05]).
   */
  stop: {
    stage: string;
    reason: string;
    said: string | null;
    choices: string[];
    options: ArcAskOption[];
    found: string[];
    guessed: string[];
    tried: string | null;
    terminal: boolean;
    /**
     * When the usage limit a `usage limit` stop was refused at resets, in
     * epoch seconds — the receipt's `limit resets <epoch>` line, which the
     * server writes for that stop alone. `null` on every other stop and on
     * a limit stop whose refusal named no reset.
     */
    limitResetsAt: number | null;
  } | null;
  /**
   * A pick-up's stage and the fact that undid the stop, or `null` on the other
   * two outcomes.
   *
   * The stage is on the receipt's own header rather than looked up, and it has
   * to be: `trackModelFor` cannot build an identity strip without one, and a
   * receipt is a frozen record of a past moment with no live store to ask —
   * the same reason `terminal` is read off a frozen sentence rather than
   * carried on the wire.
   */
  resumed: { stage: string; moved: string } | null;
  /**
   * An ending's word (`joined` or `discarded`) and the retirement it
   * announced, on a row written before endings became arc notes; `null` on
   * every other outcome.
   */
  ended: { word: "joined" | "discarded"; said: string } | null;
}

// The two headers, matched exactly. `·` is U+00B7 and the em arc U+2014, so a
// hand-typed line never false-parses into a receipt — the discipline the join
// and commit receipts keep, for the same reason.
const COMPLETE_RE = /^arc complete · (.+)$/;
const STOPPED_RE = /^arc stopped · (.+?) · in (.+?) — (.+)$/;
/**
 * The third header: a silence-judged stop that the stopped stage itself
 * contradicted. Tried **before** `STOPPED_RE`, which it cannot collide with —
 * the two differ in their second word — but ordering the more specific first
 * is the discipline that keeps a fourth header from having to think about it.
 */
const RESUMED_RE = /^arc picked back up · (.+?) · in (.+?) · (.+)$/;
/**
 * The fourth header, kept for the same reason as the third: a join or discard
 * that ended an arc mid-stage used to write `arc joined · <arc> · <the
 * retirement>` as a `/arc-run` row. It differs from every other header in its
 * second word, so the order it is tried in cannot matter.
 */
const ENDED_RE = /^arc (joined|discarded) · (.+?) · (.+)$/;
/**
 * A stage line, keyed on the closed stage vocabulary rather than on the shape
 * of a session id. `ArcStage::as_str` is the whole set, and matching it is what
 * keeps `opened on …` and `plan …` from ever being read as stages — a receipt
 * cannot grow a fourth field, but a model name or an id format can change.
 */
const STAGE_RE = /^(devise|review|implement|audit) · (.+) · (\S+)$/;
/**
 * The one sentence a stop receipt writes when the arc is over. Matched
 * exactly — it is the marker, not a phrase to search within.
 */
export const TERMINAL_LINE = "there is nothing to resume";
/**
 * The line a stop receipt used to close with, before the resume became a
 * button in this block ([B01]). Recognized so that a receipt already in a
 * shell ledger — which replays on every card reload, and which nothing
 * rewrites — is not read as something the stage said, and so the command the
 * user asked never to see again does not survive in the rows that predate the
 * change.
 */
const LEGACY_RESUME_RE = /^resume with tugtool arc run \S+$/;
/**
 * The mark an ask's answer carries: `choice · <label>`, `·` U+00B7 — the same
 * bytes `format_arc_stop_receipt` writes. Marked so that the question stays
 * the first *unmarked* line, which is how a parser older than choices still
 * reads a new row as its question alone.
 */
export const CHOICE_PREFIX = "choice · ";

/**
 * The marks the rest of an ask's decision carries, the same bytes
 * `format_arc_stop_receipt` writes. Each is marked for the reason the choice
 * is: the question stays the first unmarked line, so a reader older than
 * these marks still reads a new row as its question and its choices.
 */
export const FOUND_PREFIX = "found · ";
export const GUESSED_PREFIX = "guessed · ";
export const TRIED_PREFIX = "tried · ";
/** A usage-limit stop's reset line, as the server's receipt writes it. */
export const LIMIT_RESETS_PREFIX = "limit resets ";
export const DOES_PREFIX = "does · ";
export const RECOMMENDED_PREFIX = "recommended · ";

/** One answer an ask offers, with what it does and whether it is recommended. */
export interface ArcAskOption {
  label: string;
  /** What happens if it is picked; `null` when the stage did not say. */
  does: string | null;
  recommended: boolean;
}

/**
 * The sentence a `needs a decision` stop writes as its reason — the server's
 * `ArcStopReason::NeedsDecision` description, copied, because the receipt's
 * own text is all a restored row has to tell an ask from any other stop.
 */
export const ASK_REASON =
  "it met a decision that is yours to make, so it stopped rather than asking";

/** Whether a parsed receipt is a stage's ask: a stop for a decision. */
export function isArcAsk(parsed: Pick<ParsedArcReceipt, "outcome" | "stop">): boolean {
  return parsed.outcome === "stopped" && parsed.stop?.reason === ASK_REASON;
}

export function parseArcReceipt(output: string): ParsedArcReceipt | null {
  const lines = output.split("\n");
  const head = lines[0] ?? "";
  const resumed = RESUMED_RE.exec(head);
  const ended = resumed === null ? ENDED_RE.exec(head) : null;
  const stopped = resumed === null && ended === null ? STOPPED_RE.exec(head) : null;
  const complete =
    resumed === null && ended === null && stopped === null ? COMPLETE_RE.exec(head) : null;
  if (resumed === null && ended === null && stopped === null && complete === null) return null;

  const parsed: ParsedArcReceipt = {
    outcome:
      resumed !== null
        ? "resumed"
        : ended !== null
          ? "ended"
          : stopped !== null
            ? "stopped"
            : "complete",
    arc: (resumed?.[1] ?? ended?.[2] ?? stopped?.[1] ?? complete?.[1]) ?? "",
    document: null,
    stages: [],
    plan: null,
    stop:
      stopped !== null
        ? {
            stage: stopped[2] ?? "",
            reason: stopped[3] ?? "",
            said: null,
            choices: [],
            options: [],
            found: [],
            guessed: [],
            tried: null,
            terminal: false,
            limitResetsAt: null,
          }
        : null,
    resumed:
      resumed !== null
        ? { stage: resumed[2] ?? "", moved: resumed[3] ?? "" }
        : null,
    ended:
      ended !== null
        ? { word: ended[1] === "joined" ? "joined" : "discarded", said: ended[3] ?? "" }
        : null,
  };

  for (const line of lines.slice(1)) {
    if (line.startsWith("opened on ")) {
      parsed.document = line.slice("opened on ".length);
      continue;
    }
    if (line.startsWith("plan ")) {
      parsed.plan = line.slice("plan ".length);
      continue;
    }
    const stage = STAGE_RE.exec(line);
    if (stage !== null) {
      parsed.stages.push({
        stage: stage[1] ?? "",
        model: stage[2] ?? "",
        sessionId: stage[3] ?? "",
      });
      continue;
    }
    if (parsed.stop !== null && line.startsWith(LIMIT_RESETS_PREFIX)) {
      const at = Number(line.slice(LIMIT_RESETS_PREFIX.length).trim());
      if (Number.isFinite(at) && at > 0) parsed.stop.limitResetsAt = at;
      continue;
    }
    if (parsed.stop !== null && line === TERMINAL_LINE) {
      parsed.stop.terminal = true;
      continue;
    }
    if (parsed.stop !== null && LEGACY_RESUME_RE.test(line)) continue;
    if (parsed.stop !== null && line.startsWith(CHOICE_PREFIX)) {
      const choice = line.slice(CHOICE_PREFIX.length).trim();
      if (choice.length > 0) {
        parsed.stop.choices.push(choice);
        parsed.stop.options.push({ label: choice, does: null, recommended: false });
      }
      continue;
    }
    const mark = parsed.stop === null ? null : decisionMark(line);
    if (parsed.stop !== null && mark !== null) {
      const { stop } = parsed;
      const text = mark.text;
      if (text.length === 0) continue;
      switch (mark.kind) {
        case "found":
          stop.found.push(text);
          break;
        case "guessed":
          stop.guessed.push(text);
          break;
        case "tried":
          stop.tried = text;
          break;
        case "does": {
          // What the choice just before it does; a stray one describes nothing.
          const last = stop.options[stop.options.length - 1];
          if (last !== undefined && last.does === null) last.does = text;
          break;
        }
        case "recommended":
          for (const option of stop.options) {
            if (option.label === text) option.recommended = true;
          }
          break;
      }
      continue;
    }
    // Whatever else the stop wrote after its header is the stage's own words,
    // which carry no marker — the two marked lines above and the terminal
    // sentence are all eligible to be something else first.
    if (parsed.stop !== null && parsed.stop.said === null && line.length > 0) {
      parsed.stop.said = line;
    }
  }
  return parsed;
}

type DecisionMarkKind = "found" | "guessed" | "tried" | "does" | "recommended";

const DECISION_MARKS: ReadonlyArray<readonly [DecisionMarkKind, string]> = [
  ["found", FOUND_PREFIX],
  ["guessed", GUESSED_PREFIX],
  ["tried", TRIED_PREFIX],
  ["does", DOES_PREFIX],
  ["recommended", RECOMMENDED_PREFIX],
];

/** Which decision mark a receipt line wears, and its text; `null` for none. */
function decisionMark(line: string): { kind: DecisionMarkKind; text: string } | null {
  for (const [kind, prefix] of DECISION_MARKS) {
    if (line.startsWith(prefix)) return { kind, text: line.slice(prefix.length).trim() };
  }
  return null;
}

/**
 * Claims `/arc-run`, the one command `useLandingReceipts` writes for an arc —
 * and `/dash-arc`, the command it wrote under the retired name. Those rows are
 * in the shell ledger and replay on every card reload, so dropping the retired
 * spelling would turn every arc ending already recorded back into a raw shell
 * row ([F19], `tuglaws/work-grammar.md`).
 */
export function matchesArcReceipt(command: string): boolean {
  return (
    command === "/arc-run" ||
    command.startsWith("/arc-run ") ||
    command === "/dash-arc" ||
    command.startsWith("/dash-arc ")
  );
}
