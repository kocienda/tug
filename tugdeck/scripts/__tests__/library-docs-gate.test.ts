import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";

import { censusEntryHash, type PrimitiveSurface } from "../component-census";
import { type PageSource, sourceInputHash, stampLine, stampPage } from "../library-docs";
import { stamp } from "../library-docs-stamp";
import {
  coverageFailures,
  deadCallouts,
  formatGateFailure,
  gate,
  type GateInput,
  missingFiles,
  parseCoverage,
  readGateInput,
  recordedInputs,
  run,
  staleOutputs,
  unreviewedProse,
} from "../library-docs-gate";

const GENERATOR = "generator-hash";

function entry(over: Partial<PrimitiveSurface> = {}): PrimitiveSurface {
  return {
    path: "tugdeck/src/components/tugways/tug-thing.tsx",
    id: "tug-thing",
    tier: "primitive",
    component: "TugThing",
    refs: [],
    rootSlot: "tug-thing",
    slots: ["tug-thing-label"],
    types: [
      {
        name: "TugThingProps",
        kind: "interface",
        declaredIn: "tugdeck/src/components/tugways/tug-thing.tsx",
        heritage: "",
        members: [{ name: "size", optional: true, text: "size?: TugSize" }],
        alias: "",
      },
    ],
    ...over,
  };
}

function plate(slots: string[]): string {
  return JSON.stringify({
    tugplate: 1,
    paper: "cream",
    title: "A thing",
    window: {
      piece: { page: "gallery-thing" },
      caption: "Things",
      statement: "A thing.",
      callouts: slots.map((slot) => ({ slot, name: slot, side: "left" })),
    },
    column: [],
    colophon: "Tug",
  });
}

function source(over: Partial<PageSource> = {}): PageSource {
  return {
    id: "tug-thing",
    dir: "tugdeck/library-docs/pages/tug-thing",
    page: stampPage("TugThing does one thing.\n", censusEntryHash(entry())),
    plate: plate(["tug-thing"]),
    ...over,
  };
}

/** A page document recording `inputs`, as the generator writes one. */
function doc(inputs: string): string {
  return JSON.stringify({ tugpage: 1, id: "tug-thing", inputs }, null, 2) + "\n";
}

/** A tree whose one page is current: its document records the hash its source gives now. */
function currentTree(): GateInput {
  const surface = [entry()];
  const s = source();
  const inputs = sourceInputHash(s, surface, GENERATOR);
  if (inputs === null) throw new Error("fixture has no input hash");
  return { generator: GENERATOR, surface, sources: [s], generated: [{ id: "tug-thing", text: doc(inputs) }], coverage: "tug-thing\n" };
}

describe("recordedInputs", () => {
  test("reads the document's inputs", () => {
    expect(recordedInputs(doc("sha256:abc"))).toBe("sha256:abc");
  });

  test("is null for text that is not a document carrying inputs", () => {
    expect(recordedInputs("not json")).toBeNull();
    expect(recordedInputs("[]")).toBeNull();
    expect(recordedInputs('{"inputs": 3}')).toBeNull();
  });
});

describe("staleOutputs", () => {
  test("a document recording the current hash passes", () => {
    expect(staleOutputs(currentTree())).toEqual([]);
  });

  test("a changed census entry stales the document, naming the regenerate recipe", () => {
    const tree = currentTree();
    tree.surface = [entry({ slots: ["tug-thing-label", "tug-thing-icon"] })];
    const out = staleOutputs(tree);
    expect(out).toHaveLength(1);
    expect(out[0].file).toBe("tugdeck/library-docs/generated/tug-thing.json");
    expect(out[0].field).toBe("inputs");
    expect(out[0].message).toContain("the page is stale");
    expect(out[0].repair).toBe("just library-docs tug-thing");
  });

  test("a changed page source or generator stales the document", () => {
    const edited = currentTree();
    edited.sources = [source({ page: stampPage("TugThing does two things.\n", censusEntryHash(entry())) })];
    expect(staleOutputs(edited).map((f) => f.field)).toEqual(["inputs"]);

    const regenerated = currentTree();
    regenerated.generator = "another-generator";
    expect(staleOutputs(regenerated).map((f) => f.field)).toEqual(["inputs"]);
  });

  test("a document recording no inputs fails", () => {
    const tree = currentTree();
    tree.generated = [{ id: "tug-thing", text: "{}" }];
    expect(staleOutputs(tree)).toEqual([
      {
        file: "tugdeck/library-docs/generated/tug-thing.json",
        field: "inputs",
        message: "is not recorded; the document is not one the generator wrote",
        repair: "just library-docs tug-thing",
      },
    ]);
  });

  test("a page source with no document fails", () => {
    const tree = currentTree();
    tree.generated = [];
    const out = staleOutputs(tree);
    expect(out).toHaveLength(1);
    expect(out[0].file).toBe("tugdeck/library-docs/generated/tug-thing.json");
    expect(out[0].field).toBe("(file)");
    expect(out[0].repair).toBe("just library-docs tug-thing");
  });

  test("a document with no page source fails, naming the full run that removes it", () => {
    const tree = currentTree();
    tree.generated.push({ id: "tug-gone", text: doc("sha256:abc") });
    const out = staleOutputs(tree);
    expect(out).toHaveLength(1);
    expect(out[0].file).toBe("tugdeck/library-docs/generated/tug-gone.json");
    expect(out[0].message).toBe("has no page source (expected tugdeck/library-docs/pages/tug-gone/)");
    expect(out[0].repair).toBe("just library-docs, which removes a document no page source makes");
  });

  test("a page source with no input hash is left to the checks that name why", () => {
    const tree = currentTree();
    tree.surface = [];
    expect(staleOutputs(tree)).toEqual([]);
    const missing = currentTree();
    missing.sources = [source({ plate: null })];
    expect(staleOutputs(missing)).toEqual([]);
  });
});

describe("missingFiles", () => {
  test("names each missing file of a page source", () => {
    const out = missingFiles([source({ page: null, plate: null })]);
    expect(out.map((f) => f.file)).toEqual([
      "tugdeck/library-docs/pages/tug-thing/page.md",
      "tugdeck/library-docs/pages/tug-thing/plate.json",
    ]);
    expect(out[0].repair).toContain("just library-docs tug-thing");
  });

  test("a whole page source passes", () => {
    expect(missingFiles([source()])).toEqual([]);
  });
});

describe("unreviewedProse", () => {
  test("a page stamped with its primitive's current census entry passes", () => {
    expect(unreviewedProse(source(), [entry()])).toEqual([]);
  });

  test("an unstamped page fails, naming the re-stamp command", () => {
    expect(unreviewedProse(source({ page: "TugThing does one thing.\n" }), [entry()])).toEqual([
      {
        file: "tugdeck/library-docs/pages/tug-thing/page.md",
        field: "census stamp",
        message: "is missing; the prose has never been stamped as read against tug-thing's census entry",
        repair: "just library-docs-stamp tug-thing",
      },
    ]);
  });

  test("a changed census entry fails the page until it is re-stamped", () => {
    const changed = entry({ types: [{ ...entry().types[0], members: [{ name: "tone", optional: true, text: "tone?: TugTone" }] }] });
    const out = unreviewedProse(source(), [changed]);
    expect(out).toHaveLength(1);
    expect(out[0].field).toBe("census stamp");
    expect(out[0].message).toContain("tug-thing's census entry now hashes to");
    expect(out[0].repair).toBe("just library-docs-stamp tug-thing");
    expect(unreviewedProse(source({ page: stampPage(source().page ?? "", censusEntryHash(changed)) }), [changed])).toEqual([]);
  });

  test("the stamp is the census entry alone: another primitive's change leaves it current", () => {
    const other = entry({ id: "tug-other", path: "tugdeck/src/components/tugways/tug-other.tsx", rootSlot: "tug-other" });
    expect(unreviewedProse(source(), [entry(), other])).toEqual([]);
    expect(unreviewedProse(source(), [entry(), { ...other, slots: ["tug-other-icon"] }])).toEqual([]);
  });

  test("a stamp left by hand that is not the hash fails", () => {
    const stale = source({ page: `${stampLine(`sha256:${"0".repeat(64)}`)}\nTugThing does one thing.\n` });
    expect(unreviewedProse(stale, [entry()]).map((f) => f.field)).toEqual(["census stamp"]);
  });

  test("a page source whose primitive is gone, or with no page.md, has nothing to check against", () => {
    expect(unreviewedProse(source(), [])).toEqual([]);
    expect(unreviewedProse(source({ page: null }), [entry()])).toEqual([]);
  });
});

describe("deadCallouts", () => {
  test("callouts naming the root slot and a listed slot pass", () => {
    expect(deadCallouts(source({ plate: plate(["tug-thing", "tug-thing-label"]) }), [entry()])).toEqual([]);
  });

  test("a callout naming a slot the census no longer lists fails, naming the slots it does", () => {
    const out = deadCallouts(source({ plate: plate(["tug-thing", "tug-thing-icon"]) }), [entry()]);
    expect(out).toEqual([
      {
        file: "tugdeck/library-docs/pages/tug-thing/plate.json",
        field: "window.callouts[1].slot",
        message: "`tug-thing-icon` is not a part the census lists for tug-thing (it lists `tug-thing`, `tug-thing-label`)",
        repair: "point the callout at a listed slot or remove it, then just library-docs tug-thing",
      },
    ]);
  });

  test("a slot removed from the census kills the callout that named it", () => {
    const s = source({ plate: plate(["tug-thing-label"]) });
    expect(deadCallouts(s, [entry()])).toEqual([]);
    expect(deadCallouts(s, [entry({ slots: [] })]).map((f) => f.field)).toEqual(["window.callouts[0].slot"]);
  });

  test("a still callout, placed by `at`, names no part to check", () => {
    const still = JSON.stringify({ window: { picture: "still.png", callouts: [{ at: [0.5, 0.5], name: "Dot", side: "left" }] } });
    expect(deadCallouts(source({ plate: still }), [entry()])).toEqual([]);
  });

  test("a plate that does not parse is one failure", () => {
    const out = deadCallouts(source({ plate: "{" }), [entry()]);
    expect(out).toHaveLength(1);
    expect(out[0].field).toBe("(json)");
  });

  test("a page source whose primitive is gone has nothing to check against", () => {
    expect(deadCallouts(source({ plate: plate(["tug-nothing"]) }), [])).toEqual([]);
  });
});

describe("parseCoverage", () => {
  test("reads one id per line, skipping blanks and comments", () => {
    expect(parseCoverage("# covered\n\ntug-thing\ninternal/tug-part\n")).toEqual({ ids: ["tug-thing", "internal/tug-part"], failures: [] });
  });

  test("a line that is not an id, and an id given twice, fail at their line", () => {
    const out = parseCoverage("tug-thing\nTug Thing\ntug-thing\n");
    expect(out.ids).toEqual(["tug-thing"]);
    expect(out.failures.map((f) => `${f.field}: ${f.message}`)).toEqual(["line 2: `Tug Thing` is not a census id", "line 3: `tug-thing` is given twice"]);
  });
});

describe("coverageFailures", () => {
  const other = entry({ id: "tug-other", path: "tugdeck/src/components/tugways/tug-other.tsx", rootSlot: "tug-other" });

  test("a listed primitive with its page source passes", () => {
    expect(coverageFailures(currentTree())).toEqual([]);
  });

  test("a public primitive off the list is not a failure", () => {
    expect(coverageFailures({ ...currentTree(), surface: [entry(), other] })).toEqual([]);
  });

  test("a listed primitive with no page source fails, naming what to write", () => {
    const out = coverageFailures({ ...currentTree(), surface: [entry(), other], coverage: "tug-thing\ntug-other\n" });
    expect(out).toHaveLength(1);
    expect(out[0].file).toBe("tugdeck/library-docs/coverage.txt");
    expect(out[0].field).toBe("tug-other");
    expect(out[0].message).toContain("is covered but has no page source (expected tugdeck/library-docs/pages/tug-other/)");
    expect(out[0].repair).toBe("write tugdeck/library-docs/pages/tug-other/ (see tugdeck/library-docs/pages/README.md), then just library-docs tug-other");
  });

  test("a page source whose primitive is gone from the census fails", () => {
    expect(coverageFailures({ ...currentTree(), surface: [] })).toEqual([
      {
        file: "tugdeck/library-docs/pages/tug-thing",
        field: "(id)",
        message: "no primitive in the census is named `tug-thing`; its primitive is gone",
        repair: "remove tugdeck/library-docs/pages/tug-thing/ and its line in tugdeck/library-docs/coverage.txt, then just library-docs",
      },
    ]);
  });

  test("an internal building block is not a primitive a page documents", () => {
    const internal = entry({ id: "tug-thing", tier: "internal" });
    expect(coverageFailures({ ...currentTree(), surface: [internal] }).map((f) => f.field)).toEqual(["(id)"]);
  });

  test("a page source not on the list fails, naming the line to add", () => {
    const out = coverageFailures({ ...currentTree(), coverage: "# nothing yet\n" });
    expect(out).toEqual([
      {
        file: "tugdeck/library-docs/pages/tug-thing",
        field: "(coverage)",
        message: "is not on the coverage list",
        repair: "add `tug-thing` to tugdeck/library-docs/coverage.txt",
      },
    ]);
  });

  test("a listed id that names no primitive and no page source fails", () => {
    const out = coverageFailures({ ...currentTree(), coverage: "tug-thing\ntug-nothing\n" });
    expect(out.map((f) => `${f.field}: ${f.message}`)).toEqual(["tug-nothing: names no primitive in the census"]);
  });

  test("a missing coverage list fails", () => {
    expect(coverageFailures({ ...currentTree(), coverage: null }).map((f) => `${f.file}: ${f.field}`)).toEqual([
      "tugdeck/library-docs/coverage.txt: (file)",
    ]);
  });
});

describe("gate", () => {
  test("a current tree passes", () => {
    expect(gate(currentTree())).toEqual([]);
  });

  test("reports every failure at once, sorted by file", () => {
    const tree = currentTree();
    tree.surface = [entry({ slots: [] })];
    tree.sources = [source({ plate: plate(["tug-thing-label"]) })];
    tree.generated.push({ id: "tug-gone", text: doc("sha256:abc") });
    const out = gate(tree).map((f) => `${f.file}: ${f.field}`);
    expect(out).toEqual([
      "tugdeck/library-docs/generated/tug-gone.json: (file)",
      "tugdeck/library-docs/generated/tug-thing.json: inputs",
      "tugdeck/library-docs/pages/tug-thing/page.md: census stamp",
      "tugdeck/library-docs/pages/tug-thing/plate.json: window.callouts[0].slot",
    ]);
  });

  test("a failure's line names its repair", () => {
    const [f] = staleOutputs({ ...currentTree(), generator: "another" });
    expect(formatGateFailure(f)).toMatch(/^tugdeck\/library-docs\/generated\/tug-thing\.json: inputs: records .* — repair: just library-docs tug-thing$/);
  });
});

describe("the gate over a fixture tree", () => {
  const TW = "tugdeck/src/components/tugways";
  const PAGE = "tugdeck/library-docs/pages/tug-thing";
  const FIXTURE: Record<string, string> = {
    [`${TW}/tug-thing.tsx`]: [
      "/** TugThing: a fixture primitive. */",
      "export interface TugThingProps {",
      '  size?: "small" | "large";',
      "}",
      "export function TugThing(props: TugThingProps) {",
      '  return <div data-slot="tug-thing" data-size={props.size}><span data-slot="tug-thing-label" /></div>;',
      "}",
    ].join("\n"),
    [`${TW}/cards/gallery-registrations.tsx`]: [
      'import { GalleryThing } from "./gallery-thing";',
      "export function registerGalleryCards(): void {",
      '  registerCard({ componentId: "gallery-thing", contentFactory: () => <GalleryThing /> });',
      "}",
    ].join("\n"),
    [`${TW}/cards/gallery-thing.tsx`]: 'import { TugThing } from "../tug-thing";\nexport function GalleryThing() {\n  return <TugThing size="small" />;\n}\n',
    "tugdeck/library-docs/coverage.txt": "tug-thing\n",
    [`${PAGE}/page.md`]: "TugThing does one thing.\n\n## Props\n\n- `size`: How big it is.\n",
    [`${PAGE}/plate.json`]:
      JSON.stringify({
        tugplate: 1,
        paper: "cream",
        title: "A thing says one thing",
        window: {
          piece: { page: "gallery-thing" },
          caption: "Things",
          statement: "Each thing is one thing.",
          callouts: [
            { slot: "tug-thing", name: "Thing", side: "left" },
            { slot: "tug-thing-label", name: "Label", side: "right" },
          ],
        },
        column: [{ param: "size" }],
        colophon: "Tug component library",
      }) + "\n",
  };

  /** A checkout holding the fixture, its page stamped and generated, so the gate passes over it. */
  function tree(): string {
    const root = mkdtempSync(path.join(tmpdir(), "tug-library-docs-gate-"));
    for (const [file, text] of Object.entries(FIXTURE)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    const stamped = stamp(root, ["tug-thing"]);
    if (stamped.code !== 0) throw new Error(stamped.lines.join("\n"));
    return root;
  }

  function edit(root: string, file: string, from: string, to: string): void {
    const full = path.join(root, file);
    const text = readFileSync(full, "utf8");
    if (!text.includes(from)) throw new Error(`${file} does not hold ${from}`);
    writeFileSync(full, text.replace(from, to));
  }

  /** Run the gate over `root` and the failure lines it prints. */
  function gateOver(root: string): { code: number; lines: string[] } {
    return run(readGateInput(root));
  }

  function withTree(body: (root: string) => void): void {
    const root = tree();
    try {
      body(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  test("a current tree passes", () => {
    withTree((root) => {
      expect(gateOver(root)).toEqual({ code: 0, lines: ["library-docs-gate: 1 page(s) current"] });
    });
  });

  test("a stale output fails, naming the regenerate recipe", () => {
    withTree((root) => {
      edit(root, `${PAGE}/plate.json`, "Each thing is one thing.", "Each thing is two things.");
      const out = gateOver(root);
      expect(out.code).toBe(1);
      expect(out.lines).toHaveLength(2);
      expect(out.lines[0]).toMatch(/^tugdeck\/library-docs\/generated\/tug-thing\.json: inputs: .* — repair: just library-docs tug-thing$/);
    });
  });

  test("unreviewed prose fails, naming the re-stamp command, and the re-stamp leaves nothing stale", () => {
    withTree((root) => {
      edit(root, `${TW}/tug-thing.tsx`, '  size?: "small" | "large";', '  size?: "small" | "large";\n  tone?: string;');
      const out = gateOver(root);
      expect(out.code).toBe(1);
      expect(out.lines).toContainEqual(expect.stringMatching(/^tugdeck\/library-docs\/pages\/tug-thing\/page\.md: census stamp: .* — repair: just library-docs-stamp tug-thing$/));
      expect(stamp(root, ["tug-thing"]).code).toBe(0);
      expect(gateOver(root).code).toBe(0);
    });
  });

  test("a missing page fails: a covered primitive whose page source is gone", () => {
    withTree((root) => {
      rmSync(path.join(root, PAGE), { recursive: true });
      const out = gateOver(root);
      expect(out.code).toBe(1);
      expect(out.lines).toContainEqual(expect.stringMatching(/^tugdeck\/library-docs\/coverage\.txt: tug-thing: is covered but has no page source .* — repair: write tugdeck\/library-docs\/pages\/tug-thing\//));
    });
  });

  test("an orphaned page fails: a page source whose primitive is gone", () => {
    withTree((root) => {
      rmSync(path.join(root, `${TW}/tug-thing.tsx`));
      const out = gateOver(root);
      expect(out.code).toBe(1);
      expect(out.lines).toContainEqual(expect.stringMatching(/^tugdeck\/library-docs\/pages\/tug-thing: \(id\): .*its primitive is gone — repair: remove tugdeck\/library-docs\/pages\/tug-thing\//));
    });
  });

  test("a dead callout fails: a part the primitive no longer draws", () => {
    withTree((root) => {
      edit(root, `${TW}/tug-thing.tsx`, '<span data-slot="tug-thing-label" />', "");
      const out = gateOver(root);
      expect(out.code).toBe(1);
      expect(out.lines).toContainEqual(
        expect.stringMatching(/^tugdeck\/library-docs\/pages\/tug-thing\/plate\.json: window\.callouts\[1\]\.slot: `tug-thing-label` is not a part the census lists for tug-thing .* — repair: point the callout at a listed slot or remove it, then just library-docs tug-thing$/),
      );
    });
  });
});
