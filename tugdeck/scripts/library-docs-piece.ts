/**
 * A showcase page's gallery piece, resolved to the one module it lives in.
 *
 * The showcase export mounts one gallery piece per plate, and a bundle that
 * loads one piece must not load the gallery's registrations, which import
 * every gallery page at once. So the piece is found by reading the
 * registrations file's text — the one place a page's component and card size
 * are written — and naming the module and export it comes from, the way the
 * page generator already reads the same file for its registered ids.
 *
 * This lives apart from `library-docs.ts` on purpose: that file's own bytes
 * are hashed into every generated page's inputs, so an edit there stales
 * every page.
 *
 * Two shapes register a gallery page, and both are read:
 *
 * - A `registerCard({ … })` block naming the `componentId`, whose
 *   `contentFactory` is `(cardId) => <Name />` or `<Name cardId={cardId} />`
 *   and whose `sizePolicy` names a `GALLERY_<X>_SIZE` constant.
 * - A `PRIMITIVE_CARDS` entry naming it, whose `render` is `() => <Name />`
 *   and whose size is the table loop's rule: complex cards take
 *   `GALLERY_COMPLEX_SIZE`, the rest `GALLERY_COMPONENT_SIZE`.
 *
 * Either way `Name` must be imported from a file of its own, which is the
 * module the export loads.
 */

/**
 * The source with every comment blanked to spaces, newlines kept, so a
 * commented-out registration is not read. The same rule as
 * `component-conformance.ts`'s, kept here so neither the showcase build nor
 * this resolver loads that module's graph.
 */
function blankComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|\s)\/\/.*$/gm, (m, lead: string) => lead + " ".repeat(m.length - lead.length));
}

/** Where a page's gallery piece comes from, and how big its card is. */
export interface ResolvedPiece {
  componentId: string;
  /** The component's export name, e.g. `GalleryBadge`. */
  exportName: string;
  /** Its module, relative to `tugdeck/src/components/tugways/cards/`, e.g. `./gallery-badge`. */
  module: string;
  /** True when the content factory passes `cardId={cardId}`. */
  takesCardId: boolean;
  /** The card size policy's `preferred` size. */
  size: { width: number; height: number };
}

/** The end of the brace-balanced region that opens just before `start`, skipping string literals. */
function balancedEnd(code: string, start: number): number {
  let depth = 1;
  let i = start;
  let quote: string | null = null;
  for (; i < code.length && depth > 0; i++) {
    const c = code[i];
    if (quote !== null) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
  }
  return i;
}

/** The `registerCard({ … })` block whose `componentId` is the literal `componentId`, or null. */
function registerBlock(code: string, componentId: string): string | null {
  for (const m of code.matchAll(/\bregisterCard\(\s*\{/g)) {
    const start = m.index ?? 0;
    const block = code.slice(start, balancedEnd(code, start + m[0].length));
    const id = /\bcomponentId:\s*["']([^"']+)["']/.exec(block);
    if (id !== null && id[1] === componentId) return block;
  }
  return null;
}

/** The `PRIMITIVE_CARDS` entry (`{ componentId: "…", … render: … }`) naming `componentId`, or null. */
function tableEntry(code: string, componentId: string): string | null {
  for (const m of code.matchAll(/\{\s*componentId:\s*["']([^"']+)["']/g)) {
    if (m[1] !== componentId) continue;
    const start = m.index ?? 0;
    const entry = code.slice(start, balancedEnd(code, start + 1));
    if (/\brender:/.test(entry)) return entry;
  }
  return null;
}

/** The `preferred` size of the `CardSizePolicy` constant `name`, or null. */
function sizeConstant(code: string, name: string): { width: number; height: number } | null {
  const decl = new RegExp(`\\bconst\\s+${name}\\s*:\\s*CardSizePolicy\\s*=\\s*\\{`).exec(code);
  if (decl === null) return null;
  const start = decl.index + decl[0].length;
  const body = code.slice(start, balancedEnd(code, start));
  const preferred = /\bpreferred:\s*\{\s*width:\s*(\d+)\s*,\s*height:\s*(\d+)\s*\}/.exec(body);
  if (preferred === null) return null;
  return { width: Number(preferred[1]), height: Number(preferred[2]) };
}

/** The relative module `name` is imported from as a named import, or null. */
function importedFrom(code: string, name: string): string | null {
  for (const m of code.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*["'](\.\/[^"']+)["']/g)) {
    const names = m[1].split(",").map((s) => s.trim());
    if (names.includes(name)) return m[2];
  }
  return null;
}

/** True when `name` is declared in the registrations file itself. */
function declaredHere(code: string, name: string): boolean {
  return new RegExp(`\\b(?:function|const|let|class)\\s+${name}\\b`).test(code);
}

/**
 * Resolve the gallery piece of `componentId` from the registrations file's
 * text. An error names the page and why the export cannot carry it.
 */
export function galleryPiece(registrations: string, componentId: string): { piece: ResolvedPiece } | { error: string } {
  const code = blankComments(registrations);
  const fail = (reason: string) => ({ error: `${componentId}: ${reason}` });

  let exportName: string;
  let takesCardId: boolean;
  let sizeName: string;

  const block = registerBlock(code, componentId);
  if (block !== null) {
    const factory = /\bcontentFactory:\s*\(\s*(_?cardId)\s*\)\s*=>\s*<\s*([A-Z]\w*)\b([^>]*?)\/>/.exec(block);
    if (factory === null) return fail("the content factory is not `(cardId) => <Name />`, so the export cannot read which component it draws");
    exportName = factory[2];
    const attrs = factory[3].trim();
    if (attrs === "") takesCardId = false;
    else if (attrs === "cardId={cardId}" && factory[1] === "cardId") takesCardId = true;
    else return fail(`the content factory passes props the export cannot carry (\`${attrs}\`)`);
    const policy = /\bsizePolicy:\s*(GALLERY_[A-Z_]+_SIZE)\b/.exec(block);
    if (policy === null) return fail("the registration names no `GALLERY_<X>_SIZE` size policy");
    sizeName = policy[1];
  } else {
    const entry = tableEntry(code, componentId);
    if (entry === null) return fail("is not a componentId the gallery registers");
    const render = /\brender:\s*\(\s*\)\s*=>\s*<\s*([A-Z]\w*)\s*\/>/.exec(entry);
    if (render === null) return fail("the table entry's render is not `() => <Name />`, so the export cannot read which component it draws");
    exportName = render[1];
    takesCardId = false;
    sizeName = /\bcomplex:\s*true\b/.test(entry) ? "GALLERY_COMPLEX_SIZE" : "GALLERY_COMPONENT_SIZE";
  }

  const size = sizeConstant(code, sizeName);
  if (size === null) return fail(`the size constant \`${sizeName}\` is not declared with a \`preferred\` size`);

  const module = importedFrom(code, exportName);
  if (module === null) {
    if (declaredHere(code, exportName)) {
      return fail(`\`${exportName}\` is defined in gallery-registrations.tsx; give it a file of its own to export it`);
    }
    return fail(`\`${exportName}\` is not imported from a file of its own`);
  }

  return { piece: { componentId, exportName, module, takesCardId, size } };
}
