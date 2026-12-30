/**
 * shell-statements — a shell command set out for reading, a statement a line.
 *
 * A model writes a command to be run, not read: a dozen statements on one
 * line, a loop folded onto another. {@link shellStatements} breaks it where
 * the shell would let a person break it, and changes nothing else:
 *
 *  - at each `;` and `&` between statements, the `;` giving way to the
 *    newline that means the same;
 *  - inside a loop, an `if`, a function or a `{ … }` group, whose body is
 *    indented by two;
 *  - after `|`, `&&` and `||`, only in a statement too long for a line;
 *  - with an empty line around a source line that held several statements, so
 *    the author's own grouping can still be seen.
 *
 * What it does not read, it does not touch. Quotes, `$( … )`, subshells,
 * comments and here-documents are carried through as they were written, and a
 * command holding something this does not follow (a `case`, a here-document
 * inside a substitution, an unmatched `done`) comes back whole and unchanged.
 * A last check holds the result to the source: the two may differ only in
 * white space and in `;`.
 *
 * The result is for the eye. Whatever copies or runs a command takes the
 * command.
 *
 * {@link shellPipelines} is the same reading for a program: the commands
 * themselves, word by word, or `null` where the split does not follow.
 *
 * Pure: no DOM, no state.
 *
 * @module lib/shell-statements
 */

/** A statement longer than this is broken at its `|`, `&&` and `||`. */
const LONG_STATEMENT = 80;
const INDENT = "  ";

/** Reserved words that open a body: the word ends its line. */
const OPENS = new Set(["do", "then", "else", "{"]);
/** Reserved words that close one: the word starts a line, one level out. */
const CLOSES = new Set(["done", "fi", "}", "elif", "else"]);
/** Reserved words after which another command begins. */
const LEADS = new Set(["if", "while", "until", "elif", "!", "time"]);

/** Thrown for a construct the split does not follow. */
class Unread extends Error {}

/** The index just past the quoted run or escape opening at `at`. */
function pastQuote(text: string, at: number): number {
  const open = text[at];
  if (open === "\\") return Math.min(at + 2, text.length);
  if (open === "'") {
    // `$'…'` alone gives a backslash meaning between single quotes.
    const escapes = text[at - 1] === "$";
    let i = at + 1;
    while (i < text.length && text[i] !== "'") i += escapes && text[i] === "\\" ? 2 : 1;
    return Math.min(i + 1, text.length);
  }
  // A double quote or a backtick.
  let i = at + 1;
  while (i < text.length && text[i] !== open) {
    if (text[i] === "\\") i += 2;
    else if (open === '"' && text[i] === "$" && (text[i + 1] === "(" || text[i + 1] === "{")) i = pastGroup(text, i + 1);
    else if (open === '"' && text[i] === "`") i = pastQuote(text, i);
    else i += 1;
  }
  return Math.min(i + 1, text.length);
}

/** The index just past the `( … )` or `{ … }` opening at `at`. */
function pastGroup(text: string, at: number): number {
  const open = text[at];
  const close = open === "(" ? ")" : "}";
  let depth = 0;
  let i = at;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" || ch === "'" || ch === '"' || ch === "`") {
      i = pastQuote(text, i);
      continue;
    }
    if (open === "(") {
      // A here-document's body or a `case` arm may hold a lone parenthesis.
      if (ch === "<" && text[i + 1] === "<") {
        if (text[i + 2] !== "<") throw new Unread();
        i += 3;
        continue;
      }
      if (/\s|\(|;/.test(text[i - 1] ?? " ")) {
        if (/^case\s/.test(text.slice(i, i + 5))) throw new Unread();
        if (ch === "#") {
          const end = text.indexOf("\n", i);
          i = end === -1 ? text.length : end;
          continue;
        }
      }
    }
    if (ch === open) depth += 1;
    else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return text.length;
}

/** An operator between two commands, by its offsets in the piece's text. */
interface Join {
  from: number;
  to: number;
  /** Output runs through it, so the two commands are one pipeline. */
  pipe: boolean;
}

/** One statement, or a line that opens or closes a body. */
interface Piece {
  text: string;
  indent: number;
  /** Offsets in `text` after a `|`, `&&` or `||`, where a long one may break. */
  breaks: number[];
  /** Every operator in `text` that ends one command and begins another. */
  joins: Join[];
  /** Where a here-document's body begins in `text`, or its whole length. */
  head: number;
  /** Which newline-ended run of the source it came from. */
  run: number;
  /** An empty line of the source stood before it. */
  spaced: boolean;
}

function read(source: string): Piece[] {
  const pieces: Piece[] = [];
  let text = "";
  let breaks: number[] = [];
  let joins: Join[] = [];
  let depth = 0;
  let run = 0;
  let spaced = false;
  /** The next word would be a command's first, so a reserved word counts. */
  let leading = true;
  let inTest = false;
  /** Terminators of the here-documents whose bodies follow this line. */
  let heredocs: { word: string; tabs: boolean }[] = [];
  let i = 0;

  const flush = (): void => {
    const trimmed = text.trim();
    if (trimmed !== "") {
      // `text` starts at a statement's first character, so offsets hold.
      const whole = text.trimEnd();
      pieces.push({ text: whole, indent: depth, breaks, joins, head: whole.length, run, spaced });
      spaced = false;
    }
    text = "";
    breaks = [];
    joins = [];
    leading = true;
    inTest = false;
  };
  const take = (to: number): void => {
    text += source.slice(i, to);
    i = to;
  };
  /** Take the operator of `length` here, which ends a command. */
  const join = (length: number, pipe = false): void => {
    if (!inTest) joins.push({ from: text.length, to: text.length + length, pipe });
    take(i + length);
  };

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === " " || ch === "\t" || ch === "\r") {
      // Space before a statement is the split's to set.
      if (text === "") i += 1;
      else take(i + 1);
      continue;
    }

    if (ch === "\n") {
      if (heredocs.length > 0) {
        let at = i + 1;
        for (const doc of heredocs) {
          while (at < source.length) {
            const end = source.indexOf("\n", at);
            const stop = end === -1 ? source.length : end;
            const row = source.slice(at, stop);
            at = Math.min(stop + 1, source.length);
            if ((doc.tabs ? row.replace(/^\t+/, "") : row) === doc.word) break;
          }
        }
        heredocs = [];
        const body = source.slice(i, at).replace(/\n$/, "");
        // The body is data: it is carried whole, and never trimmed.
        const head = text.trimEnd();
        pieces.push({ text: head + body, indent: depth, breaks, joins, head: head.length, run, spaced });
        spaced = false;
        text = "";
        flush();
        i = at;
        run += 1;
        continue;
      }
      i += 1;
      if (text.trim() !== "" && leading && breaks[breaks.length - 1] === text.trimEnd().length) {
        // The author broke after an operator: the statement goes on.
        text = `${text.trimEnd()} `;
        while (/\s/.test(source[i] ?? "")) i += 1;
        continue;
      }
      if (text === "") {
        const last = pieces[pieces.length - 1];
        if (last !== undefined && last.run < run) spaced = true;
      }
      flush();
      run += 1;
      continue;
    }

    if (ch === "#" && (text === "" || /\s$/.test(text))) {
      const end = source.indexOf("\n", i);
      take(end === -1 ? source.length : end);
      // A comment ends its line, so nothing may be joined after it.
      leading = false;
      continue;
    }

    if (ch === "\\" && next === "\n") {
      // A continued line keeps the author's own break and indent.
      take(i + 2);
      while (source[i] === " " || source[i] === "\t") take(i + 1);
      continue;
    }

    if (ch === ";") {
      if (next === ";" || next === "&") throw new Unread();
      if (heredocs.length > 0) {
        join(1);
        leading = true;
        continue;
      }
      i += 1;
      const follows = /^[ \t]*(do|then)(?=[\s;(]|$)/.exec(source.slice(i, i + 200));
      if (follows !== null && text !== "") {
        i += follows[0].length;
        text = text.trimEnd();
        joins.push({ from: text.length, to: text.length + 1, pipe: false });
        text = `${text}; ${follows[1]}`;
        flush();
        depth += 1;
        continue;
      }
      flush();
      continue;
    }

    if (ch === "&") {
      if (next === "&") {
        join(2);
        leading = true;
        if (heredocs.length === 0 && !inTest) breaks.push(text.length);
        continue;
      }
      const before = source[i - 1];
      if (next === ">" || before === ">" || before === "<") {
        take(i + 1);
        continue;
      }
      join(1);
      if (heredocs.length > 0) leading = true;
      else flush();
      continue;
    }

    if (ch === "|") {
      join(next === "|" || next === "&" ? 2 : 1, next !== "|");
      leading = true;
      if (heredocs.length === 0 && !inTest) breaks.push(text.length);
      continue;
    }

    if (ch === "<" && next === "<") {
      if (source[i + 2] === "<") {
        take(i + 3);
        continue;
      }
      const opener = /^<<(-?)[ \t]*((?:'[^'\n]*'|"[^"\n]*"|\\.|[^\s'"\\;&|<>()])+)/.exec(source.slice(i, i + 400));
      if (opener === null) throw new Unread();
      heredocs.push({ word: opener[2].replace(/['"\\]/g, ""), tabs: opener[1] === "-" });
      take(i + opener[0].length);
      leading = false;
      continue;
    }

    if (ch === "(") {
      // A subshell, an array, a pattern, a process substitution or a
      // function's `()`: carried whole. Only the last leaves a command due.
      const end = pastGroup(source, i);
      const functionParens = /^\(\s*\)$/.test(source.slice(i, end)) && /[\w-]\s*$/.test(text);
      take(end);
      leading = functionParens;
      continue;
    }
    if (ch === ")") throw new Unread();

    if (leading) {
      const word = /^(?:[a-z]+|[{}!]|\[\[)(?=[\s;&|()<>]|$)/.exec(source.slice(i, i + 40))?.[0];
      if (word !== undefined) {
        if (word === "case" || word === "function" || word === "select" || word === "coproc") throw new Unread();
        const closes = CLOSES.has(word);
        const opens = OPENS.has(word);
        if ((closes || opens) && heredocs.length > 0) throw new Unread();
        if (closes) {
          if (text.trim() !== "" || depth === 0) throw new Unread();
          depth -= 1;
        }
        take(i + word.length);
        if (opens) {
          flush();
          depth += 1;
          continue;
        }
        if (word === "[[") inTest = true;
        leading = LEADS.has(word);
        continue;
      }
    }

    if (ch === "'" || ch === '"' || ch === "`") {
      take(pastQuote(source, i));
    } else if (ch === "\\") {
      take(pastQuote(source, i));
    } else if (ch === "$" && (next === "(" || next === "{")) {
      take(pastGroup(source, i + 1));
    } else {
      if (ch === "]" && next === "]") inTest = false;
      take(i + 1);
    }
    // A word's rest is not a word's start.
    leading = false;
  }
  flush();
  return pieces;
}

/** One command of a pipeline, as a program would meet it. */
export interface ShellCommand {
  /**
   * Its words, quotes taken off, with no redirection and no reserved word of
   * a loop or an `if`. Empty when only a redirection is left, as on a loop's
   * `done > log`. A substitution stays in its word as written.
   */
  words: readonly string[];
  /** It sends output to a file. `/dev/null` and another stream are not one. */
  writes: boolean;
}

/** Words that stand before a command, or close a body, and name neither. */
const RESERVED = new Set([...OPENS, ...CLOSES, ...LEADS]);

/** Targets a redirection may name without writing a file. */
const NO_FILE = /^(?:&(?:\d+|-)|\/dev\/(?:null|stdout|stderr|tty|fd\/\d+))$/;

/** The command written in `text`, or `null` when nothing in it is one. */
function commandIn(text: string): ShellCommand | null {
  const words: string[] = [];
  let word: string | null = null;
  let writes = false;
  /** What the word being read is: a command's own, or a redirection's end. */
  let target: "output" | "input" | null = null;
  const end = (): void => {
    if (word === null) return;
    if (target === null) words.push(word);
    else if (target === "output" && !NO_FILE.test(word)) writes = true;
    target = null;
    word = null;
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch) || (ch === "\\" && text[i + 1] === "\n")) {
      end();
      i += ch === "\\" ? 2 : 1;
      continue;
    }
    if (ch === "#" && word === null) {
      const stop = text.indexOf("\n", i);
      i = stop === -1 ? text.length : stop;
      continue;
    }
    const redirect = /^(?:&>>?|>>|>\||>(?=&)|>(?!\()|<<<|<<-?|<>|<(?=&)|<(?!\())/.exec(text.slice(i, i + 4))?.[0];
    if (redirect !== undefined) {
      // A number against the arrow is the stream's, not a word.
      if (word !== null && /^\d+$/.test(word)) word = null;
      end();
      target = redirect.includes(">") ? "output" : "input";
      i += redirect.length;
      if (text[i] === "&") {
        i += 1;
        // `>&2` names a stream, and `>& file` a file.
        if (!/\s/.test(text[i] ?? " ")) word = "&";
      }
      continue;
    }
    if (ch === "(" && word === null && words.every((one) => RESERVED.has(one))) throw new Unread();
    let to = i + 1;
    if (ch === "'" || ch === '"' || ch === "`" || ch === "\\") to = pastQuote(text, i);
    else if (ch === "(") to = pastGroup(text, i);
    else if (/[$<>]/.test(ch) && (text[i + 1] === "(" || (ch === "$" && text[i + 1] === "{"))) to = pastGroup(text, i + 1);
    let part = text.slice(i, to);
    if (ch === "'") part = part.slice(1, -1);
    else if (ch === '"') part = part.slice(1, -1).replace(/\\(["\\$`])/g, "$1");
    else if (ch === "\\") part = part.slice(1);
    word = (word ?? "") + part;
    i = to;
  }
  end();

  while (words.length > 0 && RESERVED.has(words[0])) words.shift();
  // A loop's header names a variable and its values, and runs nothing.
  if (words[0] === "for") words.length = 0;
  return words.length === 0 && !writes ? null : { words, writes };
}

/**
 * The commands `command` runs, in order: a list of pipelines, each the list of
 * commands whose output runs from one to the next. It breaks at `;`, `&`, a
 * newline, `&&` and `||`, then at `|`, and leaves out comments and the bodies
 * of here-documents.
 *
 * `null` when the command holds something the split does not follow, or a
 * subshell, whose commands it does not look into.
 */
export function shellPipelines(command: string): readonly (readonly ShellCommand[])[] | null {
  try {
    const pipelines: ShellCommand[][] = [];
    for (const piece of read(command)) {
      let pipeline: ShellCommand[] = [];
      let from = 0;
      const ends = [...piece.joins, { from: piece.head, to: piece.head, pipe: false }];
      for (const join of ends) {
        const one = commandIn(piece.text.slice(from, join.from));
        if (one !== null) pipeline.push(one);
        from = join.to;
        if (join.pipe) continue;
        if (pipeline.length > 0) pipelines.push(pipeline);
        pipeline = [];
      }
    }
    return pipelines;
  } catch (error) {
    if (error instanceof Unread) return null;
    throw error;
  }
}


/** One piece as its lines, broken at its operators when it is long. */
function laid(piece: Piece): string {
  const pad = INDENT.repeat(piece.indent);
  const end = piece.text.indexOf("\n");
  const width = pad.length + (end === -1 ? piece.text.length : end);
  if (width <= LONG_STATEMENT || piece.breaks.length === 0) return pad + piece.text;
  const parts: string[] = [];
  let from = 0;
  for (const at of piece.breaks) {
    parts.push(piece.text.slice(from, at).trim());
    from = at;
  }
  // The last part may end in a here-document, whose end is not to be trimmed.
  parts.push(piece.text.slice(from).trimStart());
  return pad + parts.filter((part) => part !== "").join(`\n${pad}${INDENT}`);
}

/** What the split may not change: every character but white space and `;`. */
const substance = (text: string): string => text.replace(/[\s;]+/g, "");

/**
 * `command` set out a statement a line, or `command` itself when it holds
 * something the split does not follow.
 */
export function shellStatements(command: string): string {
  let pieces: Piece[];
  try {
    pieces = read(command);
  } catch (error) {
    if (error instanceof Unread) return command;
    throw error;
  }
  const perRun = new Map<number, number>();
  for (const piece of pieces) perRun.set(piece.run, (perRun.get(piece.run) ?? 0) + 1);
  let out = "";
  pieces.forEach((piece, i) => {
    const last = pieces[i - 1];
    if (last !== undefined) {
      const between =
        last.run !== piece.run &&
        last.indent === 0 &&
        piece.indent === 0 &&
        ((perRun.get(last.run) ?? 0) > 1 || (perRun.get(piece.run) ?? 0) > 1);
      out += piece.spaced || between ? "\n\n" : "\n";
    }
    out += laid(piece);
  });
  return substance(out) === substance(command) ? out : command;
}
