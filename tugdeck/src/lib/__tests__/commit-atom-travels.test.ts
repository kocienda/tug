/**
 * commit-atom-travels.test.ts — a commit atom keeps the repository it was made
 * from, from the copy through the paste and the send to the replay, and is
 * named for the project of the card it is read in.
 */

import { describe, expect, test } from "bun:test";

import { parseClipboardSidecar } from "@/components/tugways/editor-kit/clipboard-filters";
import { atomSegmentFor } from "@/lib/annotator/atom-segment";
import { payloadForAtom, type AnnotationPayload } from "@/lib/annotator/payloads";
import { createAtomBytesStore } from "@/lib/atom-bytes-store";
import { atomIdentityAttrs } from "@/lib/atom-identity-attrs";
import { buildWirePayload, type WirePayloadOptions } from "@/lib/build-wire-payload";
import { projectOfCommitAtom } from "@/lib/commit-format";
import { substrateSegments } from "@/lib/atom-text";
import { jotAtomSegments, parseJotAtom } from "@/lib/jots-doc";
import { synthesizeUserMessageFromBlocks } from "@/lib/synthesize-user-message";
import { TUG_ATOM_CHAR, type AtomSegment } from "@/lib/tug-atom-img";

const SHA = "63de5762a1b2c3d4e5f60718293a4b5c6d7e8f90";
const ARTHUR = "/work/arthur";
const TUG = "/work/tug";
const FROM_ARTHUR: AnnotationPayload = {
  kind: "commit-sha",
  sha: SHA,
  root: ARTHUR,
  paths: ["lib/a.ts"],
  project: "arthur",
};

/** The atom a menu item makes from a commit on a card. */
function atomOf(payload: AnnotationPayload): AtomSegment {
  const segment = atomSegmentFor(payload);
  if (segment === null) throw new Error("a commit makes an atom");
  return segment;
}

/** What the model is sent, and what the transcript then holds. */
function sent(atoms: AtomSegment[], options?: WirePayloadOptions) {
  const store = createAtomBytesStore();
  const { content } = buildWirePayload(
    `see ${atoms.map(() => TUG_ATOM_CHAR).join(" and ")}`,
    atoms,
    store,
    options,
  );
  return {
    texts: content.map((block) => (block.type === "text" ? block.text : "")),
    replayed: synthesizeUserMessageFromBlocks(content, store),
  };
}

const ownIsTug: WirePayloadOptions = { isOwnProject: (dir) => dir === TUG };

describe("the copy and the paste", () => {
  test("the atom a menu makes records its repository, and the clipboard keeps it", () => {
    const atom = atomOf(FROM_ARTHUR);
    expect(atom.commit).toEqual({ projectDir: ARTHUR });
    const pasted = parseClipboardSidecar(
      JSON.stringify({ version: 1, text: TUG_ATOM_CHAR, atoms: [{ position: 0, segment: atom }] }),
    );
    expect(pasted?.atoms[0]?.segment).toEqual(atom);
  });

  test("a malformed repository is dropped and the atom still pastes", () => {
    const { commit: _commit, ...bare } = atomOf(FROM_ARTHUR);
    const pasted = parseClipboardSidecar(
      JSON.stringify({
        version: 1,
        text: TUG_ATOM_CHAR,
        atoms: [{ position: 0, segment: { ...bare, commit: { projectDir: 7 } } }],
      }),
    );
    expect(pasted?.atoms[0]?.segment).toEqual(bare);
  });

  test("its element publishes the repository, and one with none publishes no attribute", () => {
    expect(atomIdentityAttrs(atomOf(FROM_ARTHUR))["data-atom-commit-project-dir"]).toBe(ARTHUR);
    expect(
      "data-atom-commit-project-dir" in atomIdentityAttrs({ type: "commit", label: "commit:63de5762", value: SHA }),
    ).toBe(false);
  });
});

describe("the stores an atom rests in", () => {
  const atom = atomOf(FROM_ARTHUR);

  test("a field's report of itself gives the atom back whole", () => {
    expect(substrateSegments([{ position: 0, ...atom }])).toEqual([atom]);
  });

  test("a jot keeps it through its file", () => {
    const { kind: _kind, ...fields } = atom;
    const stored = parseJotAtom(JSON.parse(JSON.stringify({ position: 0, ...fields })));
    expect(stored).not.toBeNull();
    expect(jotAtomSegments({ id: "jt_a", text: TUG_ATOM_CHAR, atoms: [stored!] })).toEqual([atom]);
  });
});

describe("the gesture on a placed atom", () => {
  test("opens the commit in the repository it recorded, not in the card's", () => {
    expect(payloadForAtom(atomOf(FROM_ARTHUR), { projectDir: TUG, cwd: null })).toEqual({
      kind: "commit-sha",
      sha: SHA,
      root: ARTHUR,
      paths: [],
      project: "arthur",
    });
  });

  test("one with no recorded repository is still read in the card's project", () => {
    expect(
      payloadForAtom({ type: "commit", label: "commit:63de5762", value: SHA }, { projectDir: TUG, cwd: null }),
    ).toEqual({ kind: "commit-sha", sha: SHA, root: TUG, paths: [] });
  });

  test("one that names another project and records no repository opens nothing", () => {
    const { commit: _commit, ...bare } = atomOf(FROM_ARTHUR);
    expect(payloadForAtom(bare, { projectDir: TUG, cwd: null })).toBeNull();
    expect(payloadForAtom(bare, { projectDir: ARTHUR, cwd: null })).toMatchObject({ root: ARTHUR });
  });
});

describe("the project a label names", () => {
  const own = atomOf({ kind: "commit-sha", sha: SHA, root: ARTHUR, paths: [] });

  test("is decided by the card the atom stands in", () => {
    // Made in arthur, where it needed no project.
    expect(own.label).toBe("commit:63de5762");
    expect(projectOfCommitAtom(own, ARTHUR)).toBeUndefined();
    expect(projectOfCommitAtom(own, TUG)).toBe("arthur");
    // Made in tug, where it named arthur, and pasted home.
    expect(projectOfCommitAtom(atomOf(FROM_ARTHUR), ARTHUR)).toBeUndefined();
  });

  test("another spelling of the card's own directory is not another project", () => {
    expect(projectOfCommitAtom(own, "/Users/k/Mounts/work/arthur/")).toBeUndefined();
  });

  test("two projects of one name keep the name the atom was made with", () => {
    expect(projectOfCommitAtom(atomOf(FROM_ARTHUR), "/other/arthur")).toBe("arthur");
  });
});

describe("the send", () => {
  test("a commit of another project tells the model where it is, once", () => {
    const atom = atomOf(FROM_ARTHUR);
    const { texts } = sent([atom, atom], ownIsTug);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toBe(`see \`@${SHA}\` and \`@${SHA}\``);
    expect(texts[1]).toEndWith(`- @${SHA} — project ${ARTHUR} — read: git -C ${ARTHUR} show ${SHA}`);
  });

  test("the session's own commit is sent as it always was", () => {
    const own = atomOf({ kind: "commit-sha", sha: SHA, root: TUG, paths: [] });
    expect(sent([own], ownIsTug).texts).toEqual([`see \`@${SHA}\``]);
    const { commit: _commit, ...bare } = own;
    expect(sent([bare]).texts).toEqual([`see \`@${SHA}\``]);
  });

  test("the block never reaches the transcript, and the atom there keeps its repository", () => {
    const { replayed } = sent([atomOf(FROM_ARTHUR)], ownIsTug);
    expect(replayed.text).toBe(`see ${TUG_ATOM_CHAR}`);
    expect(replayed.atoms).toEqual([
      {
        kind: "atom",
        type: "commit",
        label: "commit:arthur/63de5762",
        value: SHA,
        commit: { projectDir: ARTHUR },
      },
    ]);
  });
});
