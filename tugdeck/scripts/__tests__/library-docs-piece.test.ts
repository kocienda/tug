import { describe, expect, test } from "bun:test";
import fs from "fs";
import path from "path";

import { galleryPiece, type ResolvedPiece } from "../library-docs-piece";

const CARDS = path.resolve(import.meta.dir, "../../src/components/tugways/cards");
const REGISTRATIONS = fs.readFileSync(path.join(CARDS, "gallery-registrations.tsx"), "utf8");
const PAGES = path.resolve(import.meta.dir, "../../library-docs/pages");

function resolved(registrations: string, componentId: string): ResolvedPiece {
  const result = galleryPiece(registrations, componentId);
  if ("error" in result) throw new Error(result.error);
  return result.piece;
}

function errorOf(registrations: string, componentId: string): string {
  const result = galleryPiece(registrations, componentId);
  if ("piece" in result) throw new Error(`${componentId} resolved; expected an error`);
  return result.error;
}

/** The gallery page each page source's live window names, by page source directory. */
function sourcePieces(): { source: string; page: string }[] {
  const out: { source: string; page: string }[] = [];
  for (const dir of fs.readdirSync(PAGES).sort()) {
    const file = path.join(PAGES, dir, "plate.json");
    if (!fs.existsSync(file)) continue;
    const plate = JSON.parse(fs.readFileSync(file, "utf8")) as { window?: { piece?: { page?: string } } };
    const page = plate.window?.piece?.page;
    if (page !== undefined) out.push({ source: dir, page });
  }
  return out;
}

/** The `preferred` size a `GALLERY_<X>_SIZE` constant declares, read straight from the file. */
function declaredSize(name: string): { width: number; height: number } {
  const m = new RegExp(`const ${name}: CardSizePolicy = \\{[\\s\\S]*?preferred: \\{ width: (\\d+), height: (\\d+) \\}`).exec(REGISTRATIONS);
  if (m === null) throw new Error(`no ${name} in the registrations`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

describe("galleryPiece against the real registrations", () => {
  test("every page source's live piece resolves to a module that exists and exports it", () => {
    const pieces = sourcePieces();
    expect(pieces.length).toBeGreaterThan(0);
    for (const { page } of pieces) {
      const piece = resolved(REGISTRATIONS, page);
      const file = path.join(CARDS, `${piece.module.replace(/^\.\//, "")}.tsx`);
      expect(fs.existsSync(file)).toBe(true);
      expect(fs.readFileSync(file, "utf8")).toMatch(new RegExp(`export function ${piece.exportName}\\b`));
    }
  });

  test("the pilot pages resolve as the registrations write them", () => {
    const want: Record<string, { module: string; exportName: string; sizeName: string }> = {
      "gallery-badge": { module: "./gallery-badge", exportName: "GalleryBadge", sizeName: "GALLERY_COMPLEX_SIZE" },
      "gallery-buttons": { module: "./gallery-push-button", exportName: "GalleryPushButton", sizeName: "GALLERY_ENTRY_SIZE" },
      "gallery-switch": { module: "./gallery-switch", exportName: "GallerySwitch", sizeName: "GALLERY_COMPONENT_SIZE" },
      "gallery-box": { module: "./gallery-box", exportName: "GalleryBox", sizeName: "GALLERY_COMPONENT_SIZE" },
      "gallery-tug-tabs": { module: "./gallery-tug-tabs", exportName: "GalleryTugTabs", sizeName: "GALLERY_COMPONENT_SIZE" },
      "gallery-file-chooser": { module: "./gallery-file-chooser", exportName: "GalleryFileChooser", sizeName: "GALLERY_COMPONENT_SIZE" },
    };
    for (const [componentId, w] of Object.entries(want)) {
      expect(resolved(REGISTRATIONS, componentId)).toEqual({
        componentId,
        module: w.module,
        exportName: w.exportName,
        takesCardId: false,
        size: declaredSize(w.sizeName),
      });
    }
  });

  test("a factory that passes the card id resolves with takesCardId", () => {
    expect(resolved(REGISTRATIONS, "gallery-text-editor").takesCardId).toBe(true);
  });
});

const SIZES = `
const GALLERY_COMPONENT_SIZE: CardSizePolicy = {
  min: { width: 300, height: 250 },
  preferred: { width: 500, height: 400 },
};
const GALLERY_COMPLEX_SIZE: CardSizePolicy = {
  min: { width: 400, height: 350 },
  preferred: { width: 640, height: 520 },
};
`;

function fixture(body: string): string {
  return `import { GalleryOne } from "./gallery-one";
import { GalleryTwo, GalleryThree } from "./gallery-two";
${SIZES}
function GalleryLocal() { return null; }
export function registerGalleryCards(): void {
${body}
}
`;
}

describe("galleryPiece over fixture registrations", () => {
  test("a block that passes cardId={cardId} takes the card id", () => {
    const text = fixture(`  registerCard({
    componentId: "one",
    contentFactory: (cardId) => <GalleryOne cardId={cardId} />,
    sizePolicy: GALLERY_COMPLEX_SIZE,
  });`);
    expect(resolved(text, "one")).toEqual({
      componentId: "one",
      exportName: "GalleryOne",
      module: "./gallery-one",
      takesCardId: true,
      size: { width: 640, height: 520 },
    });
  });

  test("a component imported beside others resolves to its module", () => {
    const text = fixture(`  registerCard({
    componentId: "three",
    contentFactory: (_cardId) => <GalleryThree />,
    sizePolicy: GALLERY_COMPONENT_SIZE,
  });`);
    expect(resolved(text, "three").module).toBe("./gallery-two");
  });

  test("a block that passes another prop is refused", () => {
    const text = fixture(`  registerCard({
    componentId: "one",
    contentFactory: (_cardId) => <GalleryOne mode="dark" />,
    sizePolicy: GALLERY_COMPONENT_SIZE,
  });`);
    expect(errorOf(text, "one")).toContain("passes props the export cannot carry");
  });

  test("a factory that is not one element is refused", () => {
    const text = fixture(`  registerCard({
    componentId: "one",
    contentFactory: (_cardId) => (cond ? <GalleryOne /> : null),
    sizePolicy: GALLERY_COMPONENT_SIZE,
  });`);
    expect(errorOf(text, "one")).toContain("content factory");
  });

  test("a component declared in the registrations file is refused, naming the remedy", () => {
    const text = fixture(`  registerCard({
    componentId: "local",
    contentFactory: (_cardId) => <GalleryLocal />,
    sizePolicy: GALLERY_COMPONENT_SIZE,
  });`);
    expect(errorOf(text, "local")).toContain("give it a file of its own to export it");
  });

  test("an unknown size constant is refused", () => {
    const text = fixture(`  registerCard({
    componentId: "one",
    contentFactory: (_cardId) => <GalleryOne />,
    sizePolicy: GALLERY_HUGE_SIZE,
  });`);
    expect(errorOf(text, "one")).toContain("GALLERY_HUGE_SIZE");
  });

  test("a table entry takes the component size, or the complex size when it says so", () => {
    const text = fixture(`  const PRIMITIVE_CARDS = [
    { componentId: "plain", title: "Plain", render: () => <GalleryOne /> },
    { componentId: "big", title: "Big", complex: true, render: () => <GalleryTwo /> },
  ];`);
    expect(resolved(text, "plain")).toEqual({
      componentId: "plain",
      exportName: "GalleryOne",
      module: "./gallery-one",
      takesCardId: false,
      size: { width: 500, height: 400 },
    });
    expect(resolved(text, "big").size).toEqual({ width: 640, height: 520 });
  });

  test("a commented-out registration does not count", () => {
    const text = fixture(`  // registerCard({ componentId: "gone", contentFactory: (_cardId) => <GalleryOne />, sizePolicy: GALLERY_COMPONENT_SIZE });`);
    expect(errorOf(text, "gone")).toContain("is not a componentId the gallery registers");
  });

  test("an unknown id is refused by name", () => {
    expect(errorOf(fixture(""), "nowhere")).toBe("nowhere: is not a componentId the gallery registers");
  });
});
