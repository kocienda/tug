/**
 * wheel-turn.ts — read a Wheel stage prompt back into its clauses.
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
 * Pure. Three readers share it: the Wheel row (`session-wheel-turn.tsx`),
 * which draws the clauses as a headline and a grid of labelled facts; the
 * transcript's search index, which projects the same row as Find units
 * ({@link wheelTurnFindUnits}); and the Wheel Turns mockup. The row and the
 * index both go through {@link readWheelRow}, so they cannot disagree about
 * which rows are drawn this way.
 */

import { arcStopReading, type ArcStopReading } from "@/lib/arc-stop-reading";
import { basename } from "@/lib/display-path";
import { TUG_ATOM_CHAR } from "@/lib/tug-atom-char";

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
/** `validate_arc_name` in `tugarc-core`: a path or a sentence is never one. */
const ARC_NAME = /^[a-z][a-z0-9-]*[a-z0-9]$/;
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
    if (devise === null || !ARC_NAME.test(devise[2])) return null;
    return {
      command,
      stage,
      arc: devise[2],
      act: { kind: "devise", brief: devise[1] },
      remainder: null,
    };
  }
  if (stage === "review" || stage === "audit") {
    if (!ARC_NAME.test(rest)) return null;
    return { command, stage, arc: rest, act: { kind: stage }, remainder: null };
  }

  const space = rest.indexOf(" ");
  if (space < 0) return null;
  const arc = rest.slice(0, space);
  if (!ARC_NAME.test(arc)) return null;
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

// ---------------------------------------------------------------------------
// Which rows read
// ---------------------------------------------------------------------------

/**
 * The prompt a Wheel message carries, as it was sent. The live path mints the
 * leading `/command` into an atom, so the message's text opens with the atom
 * placeholder and the command's name rides `atoms`; a replayed prompt may
 * carry it as plain text. Any other atom means the text is not the composer's
 * alone, and there is nothing to read back.
 */
function wheelPromptText(
  text: string,
  atoms: ReadonlyArray<{ type: string; value: string }>,
): string | null {
  if (atoms.length === 0) return text.includes(TUG_ATOM_CHAR) ? null : text;
  const [command] = atoms;
  if (atoms.length !== 1 || command.type !== "command" || !text.startsWith(TUG_ATOM_CHAR)) {
    return null;
  }
  const name = command.value.startsWith("/") ? command.value : `/${command.value}`;
  return name + text.slice(TUG_ATOM_CHAR.length);
}

/**
 * The one test for "this message is drawn as a stage row": its prompt is an
 * arc stage's, composed, and it reads whole. The Wheel only ever sends a
 * composed prompt. A user row is drawn this way when it carries the composed
 * `where:` clause — a stage some other door ran on the card, labelled "You" —
 * and a command the user typed by hand (`/arc-review plan.md`) stays as it
 * was typed. The row and the search index both ask here.
 */
export function readWheelRow(message: {
  origin?: "user" | "wheel";
  text: string;
  attachments?: ReadonlyArray<{ type: string; value: string }>;
}): WheelTurn | null {
  const prompt = wheelPromptText(message.text, message.attachments ?? []);
  const turn = prompt === null ? null : parseWheelTurn(prompt);
  if (turn === null) return null;
  return message.origin === "wheel" || turn.place !== null ? turn : null;
}

// ---------------------------------------------------------------------------
// The row's content: a headline and labelled facts
// ---------------------------------------------------------------------------

/** The act in three parts: the verb, what it acts on, a caution word. */
export interface WheelHeadline {
  verb: string;
  object: string;
  flag: string | null;
}

export function wheelTurnHeadline(turn: WheelTurn): WheelHeadline {
  switch (turn.act.kind) {
    case "step":
      return { verb: "Implement", object: `Step ${turn.act.step}`, flag: null };
    case "one-step":
      return { verb: "Implement", object: "one step", flag: null };
    case "still-open":
      return { verb: "Finish", object: `Step ${turn.act.step}`, flag: "still open" };
    case "resume":
      return { verb: "Resume", object: `Step ${turn.act.step}`, flag: "from its hand-off" };
    case "devise":
      return { verb: "Devise", object: "a plan", flag: null };
    case "review":
      return { verb: "Review", object: "the plan", flag: null };
    case "audit":
      // No flag on a re-audit: the row under the headline says why.
      return { verb: turn.reaudit !== null ? "Re-audit" : "Audit", object: "the arc", flag: null };
  }
}

/** The headline as the one sentence Find reads. */
export function wheelHeadlineText({ verb, object, flag }: WheelHeadline): string {
  return flag === null ? `${verb} ${object}` : `${verb} ${object} ${flag}`;
}

/** What a fact's value is made of. The row draws it; the index reads it. */
export type WheelFactValue =
  | { kind: "text"; text: string }
  /** A stop, now past: the state's word, then where it happened. */
  | { kind: "stop"; stop: ArcStopReading }
  | { kind: "steps"; inHand: number; through: number }
  | { kind: "path"; path: string }
  | { kind: "session"; id: string }
  /** Files named side by side. */
  | { kind: "files"; paths: string[] }
  /** Citations, grouped under the directory they share, in first-seen order. */
  | { kind: "cites"; groups: Array<{ dir: string; paths: string[] }> }
  | { kind: "commits"; commits: WheelCommit[] };

export interface WheelFact {
  key: string;
  label: string;
  tone?: "caution";
  /** Not the same shape on every turn: a row that is never folded away. */
  exception: boolean;
  value: WheelFactValue;
}

function citeGroups(paths: string[]): Array<{ dir: string; paths: string[] }> {
  const groups: Array<{ dir: string; paths: string[] }> = [];
  for (const path of paths) {
    const slash = path.lastIndexOf("/");
    const dir = slash < 0 ? "./" : path.slice(0, slash + 1);
    const group = groups.find((g) => g.dir === dir);
    if (group === undefined) groups.push({ dir, paths: [path] });
    else group.paths.push(path);
  }
  return groups;
}

/** The session id as the row shows it: its eight-character short id. */
export function wheelSessionShort(id: string): string {
  return id.slice(0, 8);
}

/** A commit as the row's one line: the sha the composer gave, then the subject. */
export function wheelCommitText(commit: WheelCommit): string {
  return commit.sha === "" ? commit.subject : `${commit.sha} ${commit.subject}`;
}

/**
 * Every fact the turn carries, in the order the row lists them: what is not
 * routine first, then the facts every turn has.
 */
export function wheelTurnFacts(turn: WheelTurn): WheelFact[] {
  const facts: WheelFact[] = [];
  const text = (key: string, label: string, value: string, tone?: "caution"): void => {
    facts.push({ key, label, tone, exception: true, value: { kind: "text", text: value } });
  };
  const { place, reaudit, stop, dirty, citations, commits } = turn;

  if (place?.handOff != null) text("hand-off", "Hand-off", place.handOff);
  if (reaudit !== null) text("why", "Why", reaudit, "caution");
  if (stop !== null) {
    // The stop is over, so the label says what is happening now, and an ask
    // says where it was put rather than that it waits.
    const reading = arcStopReading({ stopped: stop.reason, stage: stop.stage });
    facts.push({
      key: "stopped",
      label: "Resuming",
      exception: true,
      value: { kind: "stop", stop: { ...reading, why: `in ${stop.stage}` } },
    });
  }
  if (stop?.answer != null) text("answer", "You said", stop.answer);
  if (dirty !== null) {
    facts.push({
      key: "dirty",
      label: "Uncommitted",
      exception: true,
      value: { kind: "files", paths: dirty.split(", ") },
    });
  }

  const routine = (key: string, label: string, value: WheelFactValue): void => {
    facts.push({ key, label, exception: false, value });
  };
  if (turn.act.kind === "devise") routine("brief", "Brief", { kind: "files", paths: [turn.act.brief] });
  const steps = selectionSteps(turn);
  if (steps !== null) routine("steps", "Steps", { kind: "steps", ...steps });
  if (place !== null) {
    routine("place", place.kind === "worktree" ? "Worktree" : "Checkout", {
      kind: "path",
      path: place.path,
    });
    routine("session", "Session", { kind: "session", id: place.session });
  }
  if (citations.length > 0) {
    routine("cites", `Cites ${citations.length}`, { kind: "cites", groups: citeGroups(citations) });
  }
  if (commits.length > 0) routine("changed", "Changed", { kind: "commits", commits });
  return facts;
}

/**
 * The row as transcript Find reads it: one unit per marked container, in the
 * order the row draws them. The headline sentence, the arc's name, then each
 * fact's value; labels are chrome, the step numerals are a figure, and the
 * session is its live atom, whose words are the ledger's, so none of them is
 * a unit. Files are a unit each: a name, or a cited path whole.
 * `session-wheel-turn.tsx` marks exactly these, and `at0602` fails on any
 * disagreement.
 */
export function wheelTurnFindUnits(turn: WheelTurn): string[] {
  // The act row: the verb in the label column, then what it acts on (with its
  // caution word), then the arc.
  const { verb, object, flag } = wheelTurnHeadline(turn);
  const units = [verb, flag === null ? object : `${object} ${flag}`, turn.arc];
  for (const { value } of wheelTurnFacts(turn)) {
    switch (value.kind) {
      case "text":
        units.push(value.text);
        break;
      case "stop":
        units.push(value.stop.word, value.stop.why);
        break;
      case "steps":
        break;
      case "path":
        units.push(value.path);
        break;
      case "session":
        break;
      case "files":
        units.push(...value.paths.map(basename));
        break;
      case "cites":
        for (const group of value.groups) units.push(...group.paths);
        break;
      case "commits":
        units.push(...value.commits.map(wheelCommitText));
        break;
    }
  }
  return units;
}
