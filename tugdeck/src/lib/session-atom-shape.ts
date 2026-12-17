/**
 * session-atom-shape.ts — what a session atom's `type` and `value` are made of.
 *
 * A leaf: no imports, so the two chip renderers, the clipboard writer, and the
 * transcript walkers can all read the same rules without any of them importing
 * each other. `session-atom.ts` re-exports the whole surface, so a caller that
 * already speaks to that module keeps its one import.
 *
 * @module lib/session-atom-shape
 */

/** The atom `type` a session reference wears. */
export const SESSION_ATOM_TYPE = "session";

/** Whether an atom segment's `type` names a session. */
export function isSessionAtomType(type: string): boolean {
  return type === SESSION_ATOM_TYPE;
}

/** The separator a session pair is written with: `Code:ritzy-rowan`. */
export const SESSION_PAIR_SEPARATOR = ":";

/**
 * Write a session pair — `<project>:<callsign>` — or the bare label when
 * there is no project to name.
 *
 * The one place the separator is written. A slash read as a folder path
 * (`Code/ritzy-rowan` beside `~/Code/rechner-30/index.html`), so the pair is
 * spelled with a colon; {@link splitSessionPair} still reads the slash, so
 * nothing recorded before the colon stops resolving.
 */
export function joinSessionPair(project: string, label: string): string {
  return project.length > 0 ? `${project}${SESSION_PAIR_SEPARATOR}${label}` : label;
}

/** The prefixes a session pair can arrive wearing: the marker's and a chart ref's. */
const SESSION_PAIR_PREFIXES = ["@session:", "session:"] as const;

/**
 * The two halves of a session pair: the project half, when there is one, and
 * the callsign (or whatever the reference is when it has no project half).
 *
 * The one rule every reader of a session reference splits by, so no reader
 * keeps its own copy of it. A pair is spelled `<project>:<callsign>`, and the
 * older `<project>/<callsign>` — every transcript, marker and citation written
 * before the colon — reads the same, so the split is at the **last** `:` or
 * `/`. A callsign holds neither character, so the split is unambiguous even
 * for a project half that is a folder name with a colon in it. A leading
 * `@session:` or `session:` is dropped before the pair is read.
 *
 * A reference with no separator, or with nothing ahead of it, has no project
 * half. Pure; tugcore's `split_session_pair` is the same rule in Rust.
 */
export function splitSessionPair(reference: string): {
  project: string | null;
  callsign: string;
} {
  let pair = reference;
  for (const prefix of SESSION_PAIR_PREFIXES) {
    if (pair.startsWith(prefix)) {
      pair = pair.slice(prefix.length);
      break;
    }
  }
  const at = Math.max(pair.lastIndexOf(":"), pair.lastIndexOf("/"));
  return at > 0
    ? { project: pair.slice(0, at), callsign: pair.slice(at + 1) }
    : { project: null, callsign: at === 0 ? pair.slice(1) : pair };
}

/**
 * The callsign inside a session atom's value — `quirky-hull` out of
 * `tugtool:quirky-hull` (or the older `tugtool/quirky-hull`).
 *
 * The callsign is what the atom **resolves through**: the ledger answers a
 * callsign on `resolve_sessions`, which is how a chip holding no id reaches one
 * and so shows a live dot. It is a resolution key and never a display form:
 * what a chip SHOWS is the identity's display title ([D141]), which the
 * resolved session supplies and which is the user's own name whenever they
 * have set one. An unresolvable atom falls back to its stored label, and that
 * label is the whole `<project>:<callsign>` run rather than this half of it.
 *
 * Pure. A value with no separator is already a callsign and returns
 * unchanged. The split is {@link splitSessionPair}'s.
 */
export function sessionAtomCallsign(value: string): string {
  return splitSessionPair(value).callsign;
}

/**
 * The project leaf-name inside a session atom's value — `tugtool` out of
 * `tugtool:quirky-hull` (or `tugtool/quirky-hull`), or null for a
 * bare-callsign value.
 *
 * This is what a transcript chip hands the identity resolver as
 * `recordedProject`: an unresolvable atom still shows the project its value
 * recorded, without claiming the ledger can find the session.
 */
export function sessionAtomProject(value: string): string | null {
  return splitSessionPair(value).project;
}

/**
 * The key a session atom's verdict is asked and answered under.
 *
 * `sessionCitationStore` keys every answer by **the spelling that was asked**,
 * so a reader that spells the key differently from the asker looks under a
 * key nobody filled and gets `pending` forever. One function, exported once,
 * is what keeps the askers and the readers on the same string: everything
 * that touches that map calls this rather than restating the rule.
 *
 * The uuid when the atom carries one, because it is the spelling that cannot
 * be ambiguous; otherwise the WHOLE `<project>:<callsign>` value, never the
 * callsign half — the project half is a filter the resolver applies for
 * itself, and dropping it would ask about every session on the machine
 * wearing that callsign.
 *
 * Takes the two fields it reads rather than an `AtomSegment`, so this module
 * stays a leaf and a caller holding the pair loose — the chip baker, which is
 * handed `(type, label, value)` and no segment — asks under the same rule
 * instead of restating it. A segment satisfies the shape structurally.
 */
export function sessionVerdictAskKey(atom: {
  value: string;
  session?: { id: string };
}): string {
  return atom.session?.id ?? atom.value;
}
