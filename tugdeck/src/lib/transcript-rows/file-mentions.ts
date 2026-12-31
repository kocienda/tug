/**
 * file-mentions — where a row's line names one of the files behind it.
 *
 * The line is one string wherever it is read: on screen, by Find, in a copy.
 * So the names are found in it rather than carried beside it, which serves the
 * counted line and the line a side model wrote alike.
 *
 * Pure.
 *
 * @module lib/transcript-rows/file-mentions
 */

/** A run of a line's characters, and the file they name. */
export interface LineRun<F> {
  text: string;
  file?: F;
}

const escaped = (name: string): string => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `line` cut into runs, which joined are the line again. A file is named by
 * the end of its path, from its name alone up to the whole of it. A name that
 * two of the files share names neither.
 */
export function fileMentions<F extends { path: string }>(line: string, files: readonly F[]): LineRun<F>[] {
  const fileOf = new Map<string, F | undefined>();
  for (const file of files) {
    const parts = file.path.split("/");
    for (let from = 0; from < parts.length; from += 1) {
      const name = parts.slice(from).join("/");
      if (name !== "") fileOf.set(name, fileOf.has(name) ? undefined : file);
    }
  }
  if (fileOf.size === 0) return [{ text: line }];
  const names = [...fileOf.keys()].sort((a, b) => b.length - a.length).map(escaped);
  // Whole names only, and a full stop after one ends its sentence.
  const named = new RegExp(`(?<![\\p{L}\\p{N}_./@-])(?:${names.join("|")})(?![\\p{L}\\p{N}_/-]|\\.[\\p{L}\\p{N}_])`, "gu");
  const runs: LineRun<F>[] = [];
  let at = 0;
  for (const match of line.matchAll(named)) {
    const file = fileOf.get(match[0]);
    if (file === undefined) continue;
    if (match.index > at) runs.push({ text: line.slice(at, match.index) });
    runs.push({ text: match[0], file });
    at = match.index + match[0].length;
  }
  if (at < line.length) runs.push({ text: line.slice(at) });
  return runs;
}
