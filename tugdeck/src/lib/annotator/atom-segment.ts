/**
 * The atom an annotation inserts as — the whole of the rule, in one function.
 *
 * An entity whose insert mints an atom names it in both directions: the menu
 * offers `Insert Atom into Prompt` to send it and `Copy as Atom` to take it.
 * An entity that inserts as text keeps the plain `Insert into Prompt` and
 * offers no atom copy. Both items read {@link atomSegmentFor}, and its `null`
 * is the predicate they are gated on — so a kind promoted to atom-insert later
 * inherits both items with no menu edit, and the two gestures cannot drift
 * apart the way two builders would.
 *
 * The inverse is `payloadForAtom` in `lib/annotator/payloads`: a placed atom
 * becoming an annotation again. Where both answer, they are meant to be each
 * other's inverse, and the unit tests pin that round trip per kind.
 *
 * @module lib/annotator/atom-segment
 */

import type { AnnotationPayload } from "./payloads";
import { formatAtomLabel, type AtomSegment } from "@/lib/tug-atom-img";
import { COMMIT_ATOM_TYPE } from "@/lib/command-atom";
import { arcAtomSegment } from "@/lib/arc-atom";
import { cycleAtomSegment } from "@/lib/cycle-atom";
import { projectLeafOf } from "@/lib/record-atom-shape";
import { atomPlainText } from "@/lib/atom-plain-text";
import { commitAtomLabel } from "@/lib/commit-format";
import {
  sessionAtomPlainTextFor,
  sessionAtomSegmentFor,
} from "@/lib/session-atom";

/**
 * A link atom's label: the host, plus the last path segment when the URL has
 * one, with an ellipsis standing in for anything between them. The full URL
 * is always the VALUE, so nothing is lost — the label is what has to fit on a
 * prompt line, and the chip's own `maxLabelWidth` does the final truncating.
 *
 * `www.` is dropped because it is never the part of a host a reader is
 * distinguishing by. A URL that will not parse falls back to itself, which is
 * honest rather than clever.
 */
export function linkAtomLabel(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const host = parsed.hostname.replace(/^www\./, "");
  const segments = parsed.pathname.split("/").filter((s) => s !== "");
  if (segments.length === 0) return host;
  const last = segments[segments.length - 1];
  return segments.length === 1 ? `${host}/${last}` : `${host}/…/${last}`;
}

/**
 * The atom segment `payload` inserts as, or `null` when its kind inserts as
 * text. A caller holding a segment mints a chip; a caller holding `null`
 * offers the plain jot insert and no atom copy.
 */
export function atomSegmentFor(payload: AnnotationPayload): AtomSegment | null {
  if (payload.kind === "file-path") {
    return {
      kind: "atom",
      type: "file",
      // The chip reads as a filename and carries the whole path underneath —
      // the same split every other file chip in the app makes, and the
      // reason one fits on a prompt line at all.
      label: formatAtomLabel(payload.path, "filename"),
      // A cited line is dropped: an atom names a file, and `path:line` is not
      // one. It is also what makes the round trip through `payloadForAtom`
      // the identity function on the path.
      value: payload.path,
    };
  }
  if (payload.kind === "directory") {
    return {
      kind: "atom",
      type: "directory",
      label: formatAtomLabel(payload.path, "filename"),
      // No trailing separator, which is what makes the round trip through
      // `payloadForAtom` the identity function: the file index's directory
      // form carries one and that function strips it on the way back in.
      value: payload.path.replace(/\/+$/, ""),
    };
  }
  if (payload.kind === "url") {
    return {
      kind: "atom",
      type: "link",
      label: linkAtomLabel(payload.url),
      value: payload.url,
    };
  }
  if (payload.kind === "session") {
    // The one kind whose atom cannot be built from the payload alone: a
    // session annotation carries an id, and the atom is written from the
    // identity record. Unresolved sessions answer `null` there, and this
    // whole function's `null` is what withholds both menu items.
    return sessionAtomSegmentFor(payload.target);
  }
  if (payload.kind === "commit-sha") {
    return {
      kind: "atom",
      type: COMMIT_ATOM_TYPE,
      // The label every commit surface shows, so what a reader copied and what
      // they were looking at are one string.
      label: commitAtomLabel(payload.sha, payload.project),
      // The sha AS THE PAYLOAD CARRIES IT — short or full, whichever the
      // reference was written with; git resolves either, and the round trip
      // through `payloadForAtom` is the identity function on this field for
      // the same reason the file arm's is on its path.
      value: payload.sha,
      // The repository, so the atom still names the commit in a card on
      // another project.
      commit: { projectDir: payload.root },
    };
  }
  if (payload.kind === "arc") {
    // The value carries the checkout's leaf and the segment its directory,
    // which is what makes the round trip through `payloadForAtom` the
    // identity function on `{ name, root }`.
    return arcAtomSegment({
      projectLeaf: projectLeafOf(payload.root),
      projectDir: payload.root,
      name: payload.name,
    });
  }
  if (payload.kind === "cycle") {
    // The id is the value and the name the label, so the round trip through
    // `payloadForAtom` is the identity function on `{ id, name, root }`.
    return cycleAtomSegment({ id: payload.id, name: payload.name, projectDir: payload.root });
  }
  return null;
}

/**
 * The `text/plain` flavor to write beside `segment` on the clipboard.
 *
 * The spelling for every kind is {@link atomPlainText}'s, which is the one
 * table the substrate copy and the editor's own copy also read. This function
 * is the arm above it that a payload — rather than a segment — can answer:
 * where the atom copy differs from `Copy Path` on a cited file, `foo.ts:14`
 * copies as written there, and an atom names a file.
 *
 * The session IS that arm, and the rule stays here rather than in the menu
 * handler so both surfaces that offer `Copy as Atom` write one string. Its
 * plain form is the CITATION: plain text is what leaves Tug, and a bare
 * callsign is a name nothing outside the app can resolve back to a session.
 * The citation needs the identity record and so the session id, which the
 * payload carries and the segment does not — which is exactly why this arm
 * cannot move down into the table, and why a copy that starts from a segment
 * writes the identity line instead.
 */
export function atomPlainTextFor(
  payload: AnnotationPayload,
  segment: AtomSegment,
): string {
  if (payload.kind === "session") {
    return sessionAtomPlainTextFor(payload.target) ?? segment.value;
  }
  return atomPlainText(segment);
}
