import { describe, expect, test } from "bun:test";
import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";

import type { PrimitiveSurface, SurfaceType } from "../component-census";
import { gather } from "../component-audit-gather";
import { run } from "../library-docs-generate";
import { readPlate } from "../../library-docs/live-plate/plate";
import {
  apiTable,
  type ApiType,
  currentInputHash,
  type DocsError,
  formatDocsError,
  generatorHash,
  memberType,
  type PageInputs,
  type PageMd,
  pageDocument,
  pageInputHash,
  parsePageMd,
  readStamp,
  type Plate,
  type PlateGallery,
  registeredComponentIds,
  stampLine,
  stampPage,
  validatePlate,
} from "../library-docs";

const REPO = path.resolve(import.meta.dir, "../../..");
const PAGES = path.resolve(import.meta.dir, "../../library-docs/pages");
const FILE = "tugdeck/library-docs/pages/tug-thing/page.md";

/** The real census, walked once for every test that reads it. */
let realCensus: PrimitiveSurface[] | null = null;
function census(): PrimitiveSurface[] {
  realCensus ??= gather(REPO, new Set()).primitives;
  return realCensus;
}

function page(text: string): PageMd {
  const out = parsePageMd(text, FILE);
  if ("errors" in out) throw new Error(out.errors.map(formatDocsError).join("\n"));
  return out.page;
}

function errors(text: string): DocsError[] {
  const out = parsePageMd(text, FILE);
  return "errors" in out ? out.errors : [];
}

describe("parsePageMd", () => {
  test("reads the description and the prop sentences", () => {
    const p = page(
      [
        "TugThing does one thing.",
        "",
        "### Detail",
        "",
        "It may run to two paragraphs.",
        "",
        "## Props",
        "",
        "- `size`: How big it is.",
        "- `onThingChange`: Called when it changes.",
        "",
      ].join("\n"),
    );
    expect(p.description).toBe("TugThing does one thing.\n\n### Detail\n\nIt may run to two paragraphs.");
    expect(p.props).toEqual([
      { name: "size", sentence: "How big it is." },
      { name: "onThingChange", sentence: "Called when it changes." },
    ]);
  });

  test("takes a hyphenated prop name, as an ARIA attribute is spelled", () => {
    const p = page("TugThing.\n\n## Props\n\n- `aria-label`: The name assistive technology reads.\n");
    expect(p.props).toEqual([{ name: "aria-label", sentence: "The name assistive technology reads." }]);
    expect(errors("TugThing.\n\n## Props\n\n- `aria-`: Dangling.\n")[0].field).toBe("Props: line 5");
  });

  test("skips leading comment lines, and needs no Props heading", () => {
    const p = page("<!-- stamp: abc -->\n<!-- another -->\n\nTugThing does one thing.\n");
    expect(p.description).toBe("TugThing does one thing.");
    expect(p.props).toEqual([]);
  });

  test("reads a heading inside a fenced block as prose", () => {
    const p = page("TugThing.\n\n```markdown\n## Not a heading\n```\n");
    expect(p.description).toBe("TugThing.\n\n```markdown\n## Not a heading\n```");
  });

  test("an empty description is one error", () => {
    expect(errors("<!-- only a comment -->\n\n## Props\n\n- `size`: Big.\n")).toEqual([
      { file: FILE, field: "description", message: "is empty; a page opens on its description" },
    ]);
  });

  test("a malformed Props line is one error naming its line", () => {
    const out = errors("TugThing.\n\n## Props\n\n- size: no backticks\n");
    expect(out).toHaveLength(1);
    expect(out[0].file).toBe(FILE);
    expect(out[0].field).toBe("Props: line 5");
  });

  test("a prop given twice is one error naming it", () => {
    const out = errors("TugThing.\n\n## Props\n\n- `size`: Big.\n- `size`: Small.\n");
    expect(out).toHaveLength(1);
    expect(out[0].field).toBe("Props: size");
  });

  test("an unknown second-level heading is one error naming it", () => {
    const out = errors("TugThing.\n\n## Examples\n\nSome.\n");
    expect(out).toHaveLength(1);
    expect(out[0].file).toBe(FILE);
    expect(out[0].field).toBe("heading: ## Examples");
  });

  test("an error is reported as file, field and message", () => {
    expect(formatDocsError({ file: FILE, field: "description", message: "is empty" })).toBe(`${FILE}: description: is empty`);
  });

  test("the tug-badge page source parses clean", () => {
    const file = path.join(PAGES, "tug-badge/page.md");
    const p = page(fs.readFileSync(file, "utf8"));
    expect(p.description.length).toBeGreaterThan(0);
    expect(p.props.map((s) => s.name)).toEqual(expect.arrayContaining(["emphasis", "role", "size", "copyText"]));
  });
});

const TW = "tugdeck/src/components/tugways";

function iface(name: string, declaredIn: string, heritage: string, members: [string, string][]): SurfaceType {
  return {
    name,
    kind: "interface",
    declaredIn,
    heritage,
    members: members.map(([n, text]) => ({ name: n, optional: text.startsWith(`${n}?`), text })),
    alias: "",
  };
}

function entry(id: string, types: SurfaceType[], extra: Partial<PrimitiveSurface> = {}): PrimitiveSurface {
  return { path: `${TW}/${id}.tsx`, id, tier: "primitive", component: null, refs: [], rootSlot: id, slots: [], types, ...extra };
}

function asInterface(t: ApiType) {
  if (t.kind !== "interface") throw new Error(`${t.name} is an alias`);
  return t;
}

const BASE = entry("tug-base", [
  iface("TugBaseProps", `${TW}/tug-base.tsx`, `Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'role' | 'onClick'>`, [
    ["size", "size?: TugSize"],
    ["unstyled", "unstyled?: boolean"],
    ["onPress", "onPress?: (event: MouseEvent) => void"],
  ]),
]);

function pushLike(heritage: string): PrimitiveSurface {
  return entry(
    "tug-push",
    [
      iface("TugPushProps", `${TW}/tug-push.tsx`, heritage, [
        ["pressed", "pressed?: boolean"],
        ["focus", "focus(): void"],
      ]),
      { name: "TugPushMode", kind: "type", declaredIn: `${TW}/tug-push.tsx`, heritage: "", members: [], alias: `"a" | "b"` },
    ],
    { slots: ["tug-push-label"], refs: ["HTMLButtonElement"] },
  );
}

describe("the prose stamp", () => {
  const A = `sha256:${"a".repeat(64)}`;
  const B = `sha256:${"b".repeat(64)}`;

  test("reads the stamp among the leading comment lines", () => {
    expect(readStamp(`<!-- note -->\n${stampLine(A)}\n\nTugThing.\n`)).toBe(A);
  });

  test("an unstamped page, or a stamp below the description, reads as none", () => {
    expect(readStamp("<!-- note -->\nTugThing.\n")).toBeNull();
    expect(readStamp(`TugThing.\n\n${stampLine(A)}\n`)).toBeNull();
    expect(readStamp("<!-- census: sha256:short -->\nTugThing.\n")).toBeNull();
  });

  test("stamping an unstamped page puts the stamp first and moves nothing else", () => {
    const text = "<!-- note -->\nTugThing.\n";
    expect(stampPage(text, A)).toBe(`${stampLine(A)}\n${text}`);
  });

  test("re-stamping replaces the stamp in place", () => {
    expect(stampPage(`<!-- note -->\n${stampLine(A)}\nTugThing.\n`, B)).toBe(`<!-- note -->\n${stampLine(B)}\nTugThing.\n`);
  });

  test("a stamped page parses as the page it was, the stamp skipped", () => {
    expect(page(stampPage("TugThing.\n", A))).toEqual(page("TugThing.\n"));
  });
});

describe("apiTable", () => {
  const PAGE = "tugdeck/library-docs/pages/tug-push/page.md";

  test("expands a census-held parent less the keys an Omit takes out", () => {
    const push = pushLike(`Omit<TugBaseProps, "unstyled">`);
    const { api, expanded, errors } = apiTable(push, [BASE, push], [], PAGE);
    expect(errors).toEqual([]);
    expect(api.dataSlot).toBe("tug-push");
    expect(api.slots).toEqual(["tug-push-label"]);
    expect(api.refs).toEqual(["HTMLButtonElement"]);
    const props = asInterface(api.types[0]);
    expect(Object.keys(props)).toEqual(["name", "kind", "extends", "rows", "inherited"]);
    expect(props.extends).toBe(`Omit<TugBaseProps, "unstyled">`);
    expect(props.rows.map((r) => r.name)).toEqual(["pressed", "focus"]);
    expect(props.inherited).toHaveLength(1);
    expect(props.inherited[0].from).toBe("TugBaseProps");
    expect(props.inherited[0].omit).toEqual(["unstyled"]);
    expect(props.inherited[0].rows.map((r) => r.name)).toEqual(["size", "onPress"]);
    expect(expanded.map((e) => e.id)).toEqual(["tug-base"]);
  });

  test("reads omitted keys in single quotes the same way", () => {
    const push = pushLike(`Omit<TugBaseProps, 'unstyled' | 'size'>`);
    const props = asInterface(apiTable(push, [BASE, push], [], PAGE).api.types[0]);
    expect(props.inherited[0].omit).toEqual(["unstyled", "size"]);
    expect(props.inherited[0].rows.map((r) => r.name)).toEqual(["onPress"]);
  });

  test("keeps any other heritage as text with no group", () => {
    const push = pushLike(`React.ComponentPropsWithoutRef<"div">`);
    const { api, expanded } = apiTable(push, [BASE, push], [], PAGE);
    const props = asInterface(api.types[0]);
    expect(props.extends).toBe(`React.ComponentPropsWithoutRef<"div">`);
    expect(props.inherited).toEqual([]);
    expect(expanded).toEqual([]);
  });

  test("expands a parent's own parent after it, each once, through a cycle", () => {
    const root = entry("tug-root", [
      iface("TugRootProps", `${TW}/tug-root.tsx`, "TugMidProps", [["tone", "tone?: string"]]),
    ]);
    const mid = entry("tug-mid", [
      iface("TugMidProps", `${TW}/tug-mid.tsx`, `TugRootProps, Omit<TugBaseProps, "size">`, [["gap", "gap?: number"]]),
    ]);
    const push = pushLike("TugMidProps, TugBaseProps");
    const props = asInterface(apiTable(push, [BASE, mid, root, push], [], PAGE).api.types[0]);
    expect(props.inherited.map((g) => [g.from, g.omit])).toEqual([
      ["TugMidProps", []],
      ["TugRootProps", []],
      ["TugBaseProps", ["size"]],
    ]);
  });

  test("gives a type alias as its right-hand side", () => {
    const push = pushLike("");
    expect(apiTable(push, [push], [], PAGE).api.types[1]).toEqual({ name: "TugPushMode", kind: "type", alias: `"a" | "b"` });
  });

  test("a row's type is its declaration less the head; a method keeps the whole signature", () => {
    const push = pushLike(`Omit<TugBaseProps, "unstyled">`);
    const props = asInterface(apiTable(push, [BASE, push], [], PAGE).api.types[0]);
    expect(props.rows[0]).toEqual({ name: "pressed", optional: true, type: "boolean", declaration: "pressed?: boolean", sentence: null });
    expect(props.rows[1].type).toBe("focus(): void");
    expect(props.inherited[0].rows[1].type).toBe("(event: MouseEvent) => void");
    expect(memberType({ name: "x", optional: false, text: "readonly x: string" })).toBe("string");
  });

  test("a sentence joins to its row, own or inherited", () => {
    const push = pushLike(`Omit<TugBaseProps, "unstyled">`);
    const sentences = [
      { name: "pressed", sentence: "Whether it is held down." },
      { name: "size", sentence: "How big it is." },
    ];
    const { api, errors } = apiTable(push, [BASE, push], sentences, PAGE);
    expect(errors).toEqual([]);
    const props = asInterface(api.types[0]);
    expect(props.rows[0].sentence).toBe("Whether it is held down.");
    expect(props.inherited[0].rows[0].sentence).toBe("How big it is.");
  });

  test("a sentence for a prop no row carries is an error naming it", () => {
    const push = pushLike(`Omit<TugBaseProps, "unstyled">`);
    const { errors } = apiTable(push, [BASE, push], [{ name: "unstyled", sentence: "Omitted, so not here." }], PAGE);
    expect(errors).toHaveLength(1);
    expect(errors[0].file).toBe(PAGE);
    expect(errors[0].field).toBe("Props: unstyled");
  });

  test("resolves a parent to the entry that declares it before one that re-exports it", () => {
    const reexport = entry("tug-a-reexport", [{ ...BASE.types[0], members: [["stale", "stale?: boolean"]].map(([n, text]) => ({ name: n, optional: true, text })) }]);
    const push = pushLike("TugBaseProps");
    const props = asInterface(apiTable(push, [reexport, BASE, push], [], PAGE).api.types[0]);
    expect(props.inherited[0].rows.map((r) => r.name)).toEqual(["size", "unstyled", "onPress"]);
  });
});

describe("apiTable over the real census", () => {
  const primitives = census();
  const byId = (id: string) => {
    const p = primitives.find((e) => e.id === id);
    if (p === undefined) throw new Error(`no census entry ${id}`);
    return p;
  };

  test("tug-push-button carries an inherited group from TugButtonProps", () => {
    const { api, expanded } = apiTable(byId("tug-push-button"), primitives, [], "page.md");
    const props = asInterface(api.types.find((t) => t.name === "TugPushButtonProps")!);
    const group = props.inherited.find((g) => g.from === "TugButtonProps");
    expect(group).toBeDefined();
    expect(group!.omit).toEqual(["unstyled"]);
    expect(group!.rows.length).toBeGreaterThan(0);
    expect(group!.rows.some((r) => r.name === "unstyled")).toBe(false);
    // TugButton is a building block under internal/, and declares the interface there.
    expect(expanded.map((e) => e.id)).toContain("internal/tug-button");
  });

  test("every tug-badge prop sentence joins to a row", () => {
    const out = parsePageMd(fs.readFileSync(path.join(PAGES, "tug-badge/page.md"), "utf8"), "page.md");
    if ("errors" in out) throw new Error("tug-badge page.md does not parse");
    expect(apiTable(byId("tug-badge"), primitives, out.page.props, "page.md").errors).toEqual([]);
  });
});

const REGISTRATIONS = `
import { GalleryThing } from "./gallery-thing";

const TEMPLATES = [
  { id: "template", componentId: "gallery-template-only", title: "Not a page" },
];

function ThingDemo() {
  return <div data-testid="thing-demo" />;
}

export function registerGalleryCards(): void {
  registerCard({
    componentId: "gallery-thing",
    contentFactory: (_cardId) => <GalleryThing />,
    defaultMeta: { title: "TugThing", icon: "Tag", closable: true },
  });

  // registerCard({ componentId: "gallery-commented-out" });

  registerCard({
    componentId: 'gallery-thing-demo',
    contentFactory: (_cardId) => <ThingDemo />,
    defaultMeta: { title: "Demo", closable: true },
  });

  const CARDS = [
    { componentId: "gallery-tabled", title: "TugTabled", icon: "Tag", category: CATEGORIES.layout, render: () => <GalleryTabled /> },
  ];
  for (const card of CARDS) {
    registerCard({ componentId: card.componentId, contentFactory: (_cardId) => card.render() });
  }
}
`;

describe("registeredComponentIds", () => {
  test("reads the componentId of each registerCard block and each table entry it renders, and nothing else", () => {
    expect(registeredComponentIds(REGISTRATIONS)).toEqual(["gallery-thing", "gallery-thing-demo", "gallery-tabled"]);
  });

  test("reads every page the real gallery registers", () => {
    const real = fs.readFileSync(path.join(import.meta.dir, "../../src/components/tugways/cards/gallery-registrations.tsx"), "utf8");
    const ids = registeredComponentIds(real);
    expect(ids).toContain("gallery-buttons");
    expect(ids).toContain("gallery-tug-tabs");
    expect(ids).not.toContain("gallery-template-only");
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("validatePlate", () => {
  const PLATE_FILE = "tugdeck/library-docs/pages/tug-thing/plate.json";
  const THING = entry("tug-thing", [], { rootSlot: "tug-thing", slots: ["tug-thing-label"] });
  const GALLERY: PlateGallery = { registrations: REGISTRATIONS, pictureExists: (p) => p === "still.png" };
  const LIVE = {
    tugplate: 1,
    paper: "cream",
    title: "A thing says one thing",
    window: {
      piece: { page: "gallery-thing" },
      caption: "Things",
      statement: "Each thing is one thing.",
      callouts: [
        { slot: "tug-thing", name: "Thing", note: "the whole thing", side: "left" },
        { slot: "tug-thing-label", name: "Label", side: "right" },
      ],
    },
    column: [{ heading: "Size" }, { legend: "small to large" }, { key: "k" }, { param: "size" }, { notes: { head: "Notes", lines: ["one"] } }],
    colophon: "Tug component library",
  };
  type Doc = Record<string, unknown>;
  const edit = (change: (d: Doc & { window: Doc }) => void): string => {
    const d = structuredClone(LIVE) as unknown as Doc & { window: Doc };
    change(d);
    return JSON.stringify(d);
  };
  const fields = (text: string): string[] => {
    const out = validatePlate(text, PLATE_FILE, THING, GALLERY);
    return "errors" in out ? out.errors.map((e) => e.field) : [];
  };

  test("a live plate validates, its keys in the description's order", () => {
    const out = validatePlate(JSON.stringify(LIVE), PLATE_FILE, THING, GALLERY);
    if ("errors" in out) throw new Error(out.errors.map(formatDocsError).join("\n"));
    expect(Object.keys(out.plate)).toEqual(["tugplate", "paper", "title", "window", "column", "colophon"]);
    expect(Object.keys(out.plate.window)).toEqual(["piece", "caption", "statement", "callouts"]);
    expect(Object.keys(out.plate.window.callouts[0])).toEqual(["slot", "name", "note", "side"]);
    expect(out.plate.window.piece).toEqual({ page: "gallery-thing" });
  });

  test("a still plate validates with callouts placed by at", () => {
    const text = edit((d) => {
      d.window = { picture: "still.png", caption: "Still", statement: "It holds still.", callouts: [{ at: [0.5, 1], name: "Edge", side: "right" }] };
    });
    const out = validatePlate(text, PLATE_FILE, THING, GALLERY);
    if ("errors" in out) throw new Error(out.errors.map(formatDocsError).join("\n"));
    expect(Object.keys(out.plate.window)).toEqual(["picture", "caption", "statement", "callouts"]);
    expect(out.plate.window.callouts[0]).toEqual({ at: [0.5, 1], name: "Edge", side: "right" });
  });

  test("a live callout may count which part wearing its slot it names, as the live plate reads it", () => {
    const text = edit((d) => (((d.window.callouts as Doc[])[1]).nth = 3));
    const out = validatePlate(text, PLATE_FILE, THING, GALLERY);
    if ("errors" in out) throw new Error(out.errors.map(formatDocsError).join("\n"));
    expect(out.plate.window.callouts[1]).toEqual({ slot: "tug-thing-label", nth: 3, name: "Label", side: "right" });
    expect(readPlate(out.plate).plate?.window.callouts[1].nth).toBe(3);
    expect(fields(edit((d) => (((d.window.callouts as Doc[])[1]).nth = 0)))).toEqual(["window.callouts[1].nth"]);
    expect(fields(edit((d) => (((d.window.callouts as Doc[])[1]).nth = 1.5)))).toEqual(["window.callouts[1].nth"]);
    const still = edit((d) => {
      d.window = { picture: "still.png", caption: "Still", statement: "It holds still.", callouts: [{ at: [0.5, 1], nth: 2, name: "Edge", side: "right" }] };
    });
    expect(fields(still)).toEqual(["window.callouts[0].nth"]);
  });

  test("callouts are optional", () => {
    const out = validatePlate(edit((d) => delete d.window.callouts), PLATE_FILE, THING, GALLERY);
    expect("plate" in out && out.plate.window.callouts).toEqual([]);
  });

  test("a parse failure is one error on the whole file", () => {
    const out = validatePlate("{ nope", PLATE_FILE, THING, GALLERY);
    expect("errors" in out && out.errors.map((e) => [e.file, e.field])).toEqual([[PLATE_FILE, "(json)"]]);
  });

  test("an unknown key is an error at every level", () => {
    expect(fields(edit((d) => (d.extra = 1)))).toEqual(["extra"]);
    expect(fields(edit((d) => (d.window.extra = 1)))).toEqual(["window.extra"]);
    expect(fields(edit((d) => ((d.window.piece as Doc).part = "badge-row")))).toEqual(["window.piece.part"]);
    expect(fields(edit((d) => (((d.window.callouts as Doc[])[0]).extra = 1)))).toEqual(["window.callouts[0].extra"]);
    expect(fields(edit((d) => (((d.column as Doc[])[4].notes as Doc).extra = 1)))).toEqual(["column[4].notes.extra"]);
  });

  test("tugplate must be the number 1", () => {
    expect(fields(edit((d) => delete d.tugplate))).toEqual(["tugplate"]);
    expect(fields(edit((d) => (d.tugplate = 2)))).toEqual(["tugplate"]);
  });

  test("a paper not on the list is an error", () => {
    expect(fields(edit((d) => (d.paper = "blue")))).toEqual(["paper"]);
  });

  test("an empty required word is an error naming it", () => {
    expect(fields(edit((d) => (d.title = "  ")))).toEqual(["title"]);
    expect(fields(edit((d) => (d.window.caption = "")))).toEqual(["window.caption"]);
    expect(fields(edit((d) => delete d.window.statement))).toEqual(["window.statement"]);
    expect(fields(edit((d) => (d.colophon = "")))).toEqual(["colophon"]);
    expect(fields(edit((d) => ((d.window.callouts as Doc[])[1].name = "")))).toEqual(["window.callouts[1].name"]);
  });

  test("a window must hold exactly one of piece and picture", () => {
    expect(fields(edit((d) => (d.window.picture = "still.png")))).toEqual(["window"]);
    expect(fields(edit((d) => delete d.window.piece))).toEqual(["window"]);
  });

  test("a callout's slot must be one the census lists for the primitive", () => {
    expect(fields(edit((d) => ((d.window.callouts as Doc[])[1].slot = "tug-thing-icon")))).toEqual(["window.callouts[1].slot"]);
  });

  test("the piece's page must be a registered gallery page", () => {
    expect(fields(edit((d) => ((d.window.piece as Doc).page = "gallery-nonesuch")))).toEqual(["window.piece.page"]);
    expect(fields(edit((d) => ((d.window.piece as Doc).page = "gallery-template-only")))).toEqual(["window.piece.page"]);
  });

  test("a picture must be a file inside the page source directory", () => {
    const still = (picture: string) =>
      edit((d) => {
        d.window = { picture, caption: "Still", statement: "It holds still." };
      });
    expect(fields(still("missing.png"))).toEqual(["window.picture"]);
    expect(fields(still("../still.png"))).toEqual(["window.picture"]);
  });

  test("a still callout's at must be two fractions, and it takes no slot", () => {
    const still = (callout: Doc) =>
      edit((d) => {
        d.window = { picture: "still.png", caption: "Still", statement: "It holds still.", callouts: [callout] };
      });
    expect(fields(still({ at: [0.5, 1.2], name: "Edge", side: "left" }))).toEqual(["window.callouts[0].at"]);
    expect(fields(still({ at: [0.5], name: "Edge", side: "left" }))).toEqual(["window.callouts[0].at"]);
    expect(fields(still({ slot: "tug-thing", at: [0, 0], name: "Edge", side: "left" }))).toEqual(["window.callouts[0].slot"]);
  });

  test("a live callout takes no at, and its side is left or right", () => {
    expect(fields(edit((d) => ((d.window.callouts as Doc[])[0].at = [0, 0])))).toEqual(["window.callouts[0].at"]);
    expect(fields(edit((d) => ((d.window.callouts as Doc[])[0].side = "top")))).toEqual(["window.callouts[0].side"]);
  });

  test("a column item holds exactly one kind", () => {
    expect(fields(edit((d) => ((d.column as Doc[])[0] = { heading: "Size", legend: "and more" })))).toEqual(["column[0]"]);
    expect(fields(edit((d) => ((d.column as Doc[])[4] = { notes: { head: "Notes", lines: [] } })))).toEqual(["column[4].notes.lines"]);
  });

  test("every error is collected, each naming the file", () => {
    const out = validatePlate(
      edit((d) => {
        d.paper = "blue";
        d.title = "";
      }),
      PLATE_FILE,
      THING,
      GALLERY,
    );
    expect("errors" in out && out.errors.map((e) => [e.file, e.field])).toEqual([
      [PLATE_FILE, "paper"],
      [PLATE_FILE, "title"],
    ]);
  });
});

describe("the tug-badge plate", () => {
  test("validates against the real census entry and the real registrations", () => {
    const badge = census().find((p) => p.id === "tug-badge")!;
    const dir = path.join(PAGES, "tug-badge");
    const registrations = fs.readFileSync(path.join(REPO, "tugdeck/src/components/tugways/cards/gallery-registrations.tsx"), "utf8");
    const out = validatePlate(fs.readFileSync(path.join(dir, "plate.json"), "utf8"), "plate.json", badge, {
      registrations,
      pictureExists: (p) => fs.existsSync(path.join(dir, p)),
    });
    if ("errors" in out) throw new Error(out.errors.map(formatDocsError).join("\n"));
    expect(out.plate.window.piece).toEqual({ page: "gallery-badge" });
  });
});

describe("pageDocument", () => {
  const PLATE: Plate = {
    tugplate: 1,
    paper: "cream",
    title: "A thing says one thing",
    window: { piece: { page: "gallery-thing" }, caption: "Things", statement: "One.", callouts: [] },
    column: [],
    colophon: "Tug",
  };
  const API = { dataSlot: "tug-thing", slots: [], refs: [], types: [] };

  test("writes the keys in the document's order, whatever order they were given in", () => {
    const text = pageDocument({
      api: API,
      plate: PLATE,
      description: "TugThing does one thing.",
      source: "tugdeck/library-docs/pages/tug-thing",
      inputs: "sha256:00",
      component: "TugThing",
      id: "tug-thing",
    });
    expect(Object.keys(JSON.parse(text))).toEqual([
      "tugpage",
      "id",
      "component",
      "inputs",
      "source",
      "description",
      "plate",
      "api",
    ]);
    expect(text.endsWith("}\n")).toBe(true);
  });

  test("two calls give identical text", () => {
    const doc = {
      id: "tug-thing",
      component: "TugThing",
      inputs: "sha256:00",
      source: "tugdeck/library-docs/pages/tug-thing",
      description: "TugThing does one thing.",
      plate: PLATE,
      api: API,
    };
    expect(pageDocument(doc)).toBe(pageDocument({ ...doc }));
  });
});

describe("pageInputHash", () => {
  const ONE = entry("tug-thing", [iface("TugThingProps", `${TW}/tug-thing.tsx`, "", [["size", "size?: TugSize"]])]);
  const TWO = entry("tug-other", []);
  const BASE_INPUTS: PageInputs = { generator: "abc", census: [ONE, TWO], page: "Says one thing.\n", plate: "{}\n" };

  test("is a sha256 string, and does not depend on the census order", () => {
    const h = pageInputHash(BASE_INPUTS);
    expect(h).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(pageInputHash({ ...BASE_INPUTS, census: [TWO, ONE] })).toBe(h);
  });

  test("changes when any one of its four inputs changes", () => {
    const h = pageInputHash(BASE_INPUTS);
    const changedEntry = entry("tug-thing", [iface("TugThingProps", `${TW}/tug-thing.tsx`, "", [["size", "size?: string"]])]);
    const variants: PageInputs[] = [
      { ...BASE_INPUTS, generator: "abd" },
      { ...BASE_INPUTS, census: [changedEntry, TWO] },
      { ...BASE_INPUTS, page: "Says two things.\n" },
      { ...BASE_INPUTS, plate: "{ }\n" },
    ];
    for (const v of variants) expect(pageInputHash(v)).not.toBe(h);
  });

  test("the generator's own hash is the hex SHA-256 of library-docs.ts", () => {
    expect(generatorHash()).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("the generator over a fixture tree", () => {
  const FIXTURE: Record<string, string> = {
    [`${TW}/tug-thing.tsx`]: [
      "/** TugThing: a fixture primitive. */",
      "export interface TugThingProps {",
      "  /** How big it is. */",
      '  size?: "small" | "large";',
      "}",
      "export function TugThing(props: TugThingProps) {",
      '  return <div data-slot="tug-thing" data-size={props.size} />;',
      "}",
    ].join("\n"),
    [`${TW}/cards/gallery-registrations.tsx`]: REGISTRATIONS,
    [`${TW}/cards/gallery-thing.tsx`]: [
      'import { TugThing } from "../tug-thing";',
      "export function GalleryThing() {",
      '  return <TugThing size="small" />;',
      "}",
    ].join("\n"),
    "tugdeck/library-docs/pages/tug-thing/page.md": "TugThing does one thing.\n\n## Props\n\n- `size`: How big it is.\n",
    "tugdeck/library-docs/pages/tug-thing/plate.json":
      JSON.stringify(
        {
          tugplate: 1,
          paper: "cream",
          title: "A thing says one thing",
          window: {
            piece: { page: "gallery-thing" },
            caption: "Things",
            statement: "Each thing is one thing.",
            callouts: [{ slot: "tug-thing", name: "Thing", side: "left" }],
          },
          column: [{ param: "size" }],
          colophon: "Tug component library",
        },
        null,
        2,
      ) + "\n",
  };
  const DOC = "tugdeck/library-docs/generated/tug-thing.json";

  function tree(): string {
    const root = mkdtempSync(path.join(tmpdir(), "tug-library-docs-"));
    for (const [file, source] of Object.entries(FIXTURE)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), source);
    }
    return root;
  }

  test("writes the page, then reports it current, and records the current input hash", () => {
    const root = tree();
    try {
      const first = run(root, []);
      expect(first).toEqual({ code: 0, lines: [`wrote ${DOC}`] });
      const written = fs.readFileSync(path.join(root, DOC), "utf8");
      const doc = JSON.parse(written);
      expect(doc.id).toBe("tug-thing");
      expect(doc.component).toBe("TugThing");
      expect(doc.source).toBe("tugdeck/library-docs/pages/tug-thing");
      expect(doc.api.types[0].rows[0]).toMatchObject({ name: "size", sentence: "How big it is." });

      expect(run(root, [])).toEqual({ code: 0, lines: [`current ${DOC}`] });
      expect(run(root, ["tug-thing"])).toEqual({ code: 0, lines: [`current ${DOC}`] });
      expect(fs.readFileSync(path.join(root, DOC), "utf8")).toBe(written);
      expect(currentInputHash(root, "tug-thing")).toBe(doc.inputs);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a broken plate.json fails the run, naming the file, and writes nothing", () => {
    const root = tree();
    try {
      writeFileSync(path.join(root, "tugdeck/library-docs/pages/tug-thing/plate.json"), "{ not json");
      const out = run(root, []);
      expect(out.code).toBe(1);
      expect(out.lines[0]).toStartWith("tugdeck/library-docs/pages/tug-thing/plate.json: (json): ");
      expect(out.lines.at(-1)).toBe("library-docs: 1 error(s); nothing written");
      expect(fs.existsSync(path.join(root, DOC))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a narrowed run naming no page source is refused, naming it", () => {
    const root = tree();
    try {
      const out = run(root, ["tug-nonesuch"]);
      expect(out.code).toBe(1);
      expect(out.lines.join("\n")).toContain("tug-nonesuch");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a run given more than one primitive is refused, naming them", () => {
    const root = tree();
    try {
      const out = run(root, ["tug-thing", "tug-other"]);
      expect(out.code).toBe(1);
      expect(out.lines.join("\n")).toContain("tug-thing tug-other");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a page source that names no primitive is an error", () => {
    const root = tree();
    try {
      const dir = path.join(root, "tugdeck/library-docs/pages/tug-ghost");
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "page.md"), "A ghost.\n");
      writeFileSync(path.join(dir, "plate.json"), "{}\n");
      const out = run(root, []);
      expect(out.code).toBe(1);
      expect(out.lines[0]).toBe("tugdeck/library-docs/pages/tug-ghost: (id): no primitive in the census is named `tug-ghost`");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a full run removes the document of a page source that is gone", () => {
    const root = tree();
    try {
      expect(run(root, []).code).toBe(0);
      rmSync(path.join(root, "tugdeck/library-docs/pages/tug-thing"), { recursive: true });
      expect(run(root, [])).toEqual({ code: 0, lines: [`removed ${DOC}`] });
      expect(fs.existsSync(path.join(root, DOC))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
