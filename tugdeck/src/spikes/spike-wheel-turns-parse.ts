/**
 * spike-wheel-turns-parse.ts — read a Wheel stage prompt back into its clauses.
 *
 * A Wheel turn's text is composed by `wheel::prompt::compose`
 * (`tugrust/crates/tugcast/src/wheel/prompt.rs`) from at most seven clauses,
 * each a paragraph of its own: the ask, the `where:` line, an audit's
 * `re-audit:` line, `citations:`, what changed since the document was
 * written, the stop the arc is resuming from, and what its worktree holds
 * uncommitted. The wording is a contract with tests behind it, so the row can
 * read it back mechanically. Anything that does not read is returned as
 * `null`, and the row falls back to the prose it shows today.
 *
 * Pure, so the spike's treatments are all drawn from the same reading of the
 * same bytes a real turn carries.
 */

export type WheelStage = "devise" | "review" | "implement" | "audit";

/** What the ask tells the stage to do, as the sentence's own verb. */
export type WheelAct =
  /** `implement Step N and end the turn` */
  | { kind: "step"; step: number }
  /** `implement one step and end the turn` — no selector yet. */
  | { kind: "one-step" }
  /** `Step N is still open: finish it, close it, and end the turn` */
  | { kind: "still-open"; step: number }
  /** `resume Step N from its yield: hand-off in the arc record, …` */
  | { kind: "resume"; step: number }
  /** `a plan for <brief>, honoring every [B##] decision it records` */
  | { kind: "devise"; brief: string }
  | { kind: "review" }
  | { kind: "audit" };

/** What remains of the arc after this turn's one step. */
export type WheelRemainder =
  | { kind: "range"; from: number; through: number }
  | { kind: "last" };

export interface WheelPlace {
  kind: "worktree" | "checkout";
  path: string;
  session: string;
  stage: string;
  /** The implement stage's step coordinates. */
  step: { inHand: number; through: number } | null;
  /** A yielded step's waiting hand-off, verbatim. */
  handOff: string | null;
}

export interface WheelCommit {
  sha: string;
  subject: string;
}

export interface WheelTurn {
  /** The slash command, as sent: `/tugplug:arc-implement`. */
  command: string;
  stage: WheelStage;
  arc: string;
  act: WheelAct;
  remainder: WheelRemainder | null;
  place: WheelPlace | null;
  /** An audit's `re-audit:` sentence, without its label. */
  reaudit: string | null;
  citations: string[];
  commits: WheelCommit[];
  /** The stop this arc is resuming from. */
  stop: { stage: string; reason: string; answer: string | null } | null;
  /** What the worktree holds uncommitted, as the prompt lists it. */
  dirty: string | null;
}

const COMMAND = /^\/tugplug:arc-(devise|review|implement|audit)\s+([\s\S]*)$/;
const WHERE =
  /^where: (worktree|checkout) (.+?) · session (\S+) bound · stage (\S+)(?: · Step (\d+) in hand, through (\d+))?(?: · its hand-off: ([\s\S]+))?$/;
const COMMITS_LABEL = "what changed in those files since this document was written:\n";
const STOP = /^this arc was stopped in (\S+) — ([\s\S]+?)(?:; the user answered: ([\s\S]+?))?; it is resuming$/;
const DIRTY_LABEL =
  "the arc's worktree has uncommitted changes — they are this arc's own, from the step it was stopped in: ";

function readRemainder(tail: string | undefined): WheelRemainder | null {
  if (tail === undefined) return null;
  if (tail === "it is the arc's last step") return { kind: "last" };
  const range = /^Steps (\d+)-(\d+) remain on this arc$/.exec(tail);
  if (range === null) return null;
  return { kind: "range", from: Number(range[1]), through: Number(range[2]) };
}

function readAsk(
  ask: string,
): Pick<WheelTurn, "command" | "stage" | "arc" | "act" | "remainder"> | null {
  const read = COMMAND.exec(ask);
  if (read === null) return null;
  const stage = read[1] as WheelStage;
  const command = `/tugplug:arc-${stage}`;
  const rest = read[2].trim();

  if (stage === "devise") {
    // The target is the arc name after the arrow; the brief is what it opens.
    const devise = /^a plan for (.+?), honoring every \[B##\] decision it records 🢂 (\S+)$/.exec(rest);
    if (devise === null) return null;
    return {
      command,
      stage,
      arc: devise[2],
      act: { kind: "devise", brief: devise[1] },
      remainder: null,
    };
  }
  if (stage === "review" || stage === "audit") {
    if (rest === "" || /\s/.test(rest)) return null;
    return { command, stage, arc: rest, act: { kind: stage }, remainder: null };
  }

  const space = rest.indexOf(" ");
  if (space < 0) return null;
  const arc = rest.slice(0, space);
  const [sentence, tail] = rest.slice(space + 1).split("; ");
  const remainder = readRemainder(tail);

  if (sentence === "implement one step and end the turn") {
    return { command, stage, arc, act: { kind: "one-step" }, remainder };
  }
  const step = /^implement Step (\d+) and end the turn$/.exec(sentence);
  if (step !== null) {
    return { command, stage, arc, act: { kind: "step", step: Number(step[1]) }, remainder };
  }
  const open = /^Step (\d+) is still open: finish it, close it, and end the turn$/.exec(sentence);
  if (open !== null) {
    return { command, stage, arc, act: { kind: "still-open", step: Number(open[1]) }, remainder };
  }
  const resume =
    /^resume Step (\d+) from its yield: hand-off in the arc record, close it, and end the turn$/.exec(
      sentence,
    );
  if (resume !== null) {
    return { command, stage, arc, act: { kind: "resume", step: Number(resume[1]) }, remainder };
  }
  return null;
}

function readCommit(line: string): WheelCommit {
  const space = line.indexOf(" ");
  const sha = space < 0 ? line : line.slice(0, space);
  return /^[0-9a-f]{7,40}$/.test(sha)
    ? { sha, subject: space < 0 ? "" : line.slice(space + 1) }
    : { sha: "", subject: line };
}

/**
 * Read a Wheel prompt. `null` when the ask is not one the Wheel composes, or
 * when any later paragraph is not a clause this reader knows: a row drawn from
 * half a reading would silently drop what it did not understand.
 */
export function parseWheelTurn(text: string): WheelTurn | null {
  const [askText, ...clauses] = text.trim().split("\n\n");
  const ask = readAsk(askText.trim());
  if (ask === null) return null;

  const turn: WheelTurn = {
    ...ask,
    place: null,
    reaudit: null,
    citations: [],
    commits: [],
    stop: null,
    dirty: null,
  };

  for (const clause of clauses) {
    const where = WHERE.exec(clause);
    if (where !== null) {
      turn.place = {
        kind: where[1] as WheelPlace["kind"],
        path: where[2],
        session: where[3],
        stage: where[4],
        step:
          where[5] !== undefined
            ? { inHand: Number(where[5]), through: Number(where[6]) }
            : null,
        handOff: where[7] ?? null,
      };
      continue;
    }
    if (clause.startsWith("re-audit: ")) {
      turn.reaudit = clause.slice("re-audit: ".length);
      continue;
    }
    if (clause.startsWith("citations: ")) {
      turn.citations = clause.slice("citations: ".length).split(", ");
      continue;
    }
    if (clause.startsWith(COMMITS_LABEL)) {
      turn.commits = clause.slice(COMMITS_LABEL.length).split("\n").map(readCommit);
      continue;
    }
    const stop = STOP.exec(clause);
    if (stop !== null) {
      turn.stop = { stage: stop[1], reason: stop[2], answer: stop[3] ?? null };
      continue;
    }
    if (clause.startsWith(DIRTY_LABEL)) {
      turn.dirty = clause.slice(DIRTY_LABEL.length);
      continue;
    }
    return null;
  }
  return turn;
}

/** The steps this turn's selection still holds, the one in hand first. */
export function selectionSteps(turn: WheelTurn): { inHand: number; through: number } | null {
  if (turn.place?.step != null) return turn.place.step;
  if (turn.remainder?.kind === "range") {
    return { inHand: turn.remainder.from, through: turn.remainder.through };
  }
  const step = "step" in turn.act ? turn.act.step : null;
  return step !== null && turn.remainder?.kind === "last" ? { inHand: step, through: step } : null;
}
