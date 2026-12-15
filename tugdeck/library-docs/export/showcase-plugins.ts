/**
 * The showcase build's two Vite plugins.
 *
 * `showcasePlates()` gives the plate page its pages without loading the
 * gallery. `virtual:showcase-plates` maps each page id under
 * `library-docs/generated/` to a dynamic import of
 * `virtual:showcase-plate/<id>`, and that module imports only the page's own
 * plate description, the one gallery component its window holds (found by
 * `galleryPiece`, which reads the registrations as text), and its picture if
 * the window is a still. Rollup puts each dynamic import in a chunk of its
 * own, so one page's plate loads its own code and nothing of another's. The
 * plugin then writes `.showcase-modules.json`, every chunk's static closure,
 * which the export reads to prove that isolation on every run.
 *
 * `showcaseFonts()` carries the faces the plate page draws in. The build has
 * no `publicDir`, so the deck's `fonts.css` and its top-level `.woff2` files
 * are emitted here, under the base, with the stylesheet's URLs made relative
 * and its link put in the page's head. Any root-absolute `/fonts/` URL left
 * in an emitted stylesheet (the folio's own faces) is rewritten to the base,
 * so no request from a plate leaves the showcase's directory.
 */

import fs from "fs";
import path from "path";
import type { Plugin, ResolvedConfig } from "vite";

import { galleryPiece } from "../../scripts/library-docs-piece";

const TUGDECK = path.resolve(__dirname, "../..");
const GENERATED = path.join(TUGDECK, "library-docs/generated");
const PAGES = path.join(TUGDECK, "library-docs/pages");
const CARDS = path.join(TUGDECK, "src/components/tugways/cards");
const REGISTRATIONS = path.join(CARDS, "gallery-registrations.tsx");
const PUBLIC = path.join(TUGDECK, "public");

const PLATES_ID = "virtual:showcase-plates";
const PLATE_PREFIX = "virtual:showcase-plate/";

/** The id a page's plate module is resolved to; the build names that chunk `plates/<id>-<hash>.js` by it. */
export const PLATE_MODULE_PREFIX = `\0${PLATE_PREFIX}`;

/** Where the site serves the bundle: fixed, because the export owns that directory. */
export const SHOWCASE_BASE = "/tug/showcase/";

/** The module map's file name, written into the build's output directory. */
export const MODULE_MAP_FILE = ".showcase-modules.json";

/** One chunk's static closure: the modules it carries and the files it loads. */
export interface Closure {
  modules: string[];
  files: string[];
}

/** The module map the export reads: the plate page's closure and each page's. */
export interface ModuleMap {
  entry: Closure;
  pages: Record<string, Closure>;
}

/** The page ids the build carries: one per generated page document, sorted. */
export function showcasePageIds(): string[] {
  return fs
    .readdirSync(GENERATED)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length))
    .sort();
}

/** The source of page `id`'s plate module. */
function plateModule(id: string, registrations: string): string {
  const docFile = path.join(GENERATED, `${id}.json`);
  const doc = JSON.parse(fs.readFileSync(docFile, "utf8")) as { plate: { window: { piece?: { page: string }; picture?: string } } };
  const win = doc.plate.window;
  const lines = [`import React from "react";`, `import { plate as described } from ${JSON.stringify(docFile)};`];
  let plate = "described";
  if (win.picture !== undefined) {
    lines.push(`import picture from ${JSON.stringify(`${path.join(PAGES, id, win.picture)}?url`)};`);
    plate = "{ ...described, window: { ...described.window, picture } }";
  }
  let piece = "null";
  if (win.piece !== undefined) {
    const result = galleryPiece(registrations, win.piece.page);
    if ("error" in result) throw new Error(`showcase page ${id}: ${result.error}`);
    const p = result.piece;
    const file = path.join(CARDS, `${p.module.replace(/^\.\//, "")}.tsx`);
    lines.push(`import { ${p.exportName} as Piece } from ${JSON.stringify(file)};`);
    const props = p.takesCardId ? "{ cardId }" : "null";
    piece = `{ componentId: ${JSON.stringify(p.componentId)}, render: (cardId) => React.createElement(Piece, ${props}), size: ${JSON.stringify(p.size)} }`;
  }
  lines.push(`export const plate = ${plate};`, `export const piece = ${piece};`);
  return `${lines.join("\n")}\n`;
}

/** Gives the plate page one lazily loaded module per page, and writes the module map. */
export function showcasePlates(): Plugin {
  return {
    name: "tug:showcase-plates",
    resolveId(id) {
      if (id === PLATES_ID) return `\0${PLATES_ID}`;
      if (id.startsWith(PLATE_PREFIX)) return `\0${id}`;
      return null;
    },
    load(id) {
      if (id === `\0${PLATES_ID}`) {
        const entries = showcasePageIds().map((page) => `  ${JSON.stringify(page)}: () => import(${JSON.stringify(PLATE_PREFIX + page)}),`);
        return `export const PLATES = {\n${entries.join("\n")}\n};\n`;
      }
      if (id.startsWith(PLATE_MODULE_PREFIX)) {
        const page = id.slice(PLATE_MODULE_PREFIX.length);
        this.addWatchFile(path.join(GENERATED, `${page}.json`));
        this.addWatchFile(REGISTRATIONS);
        return plateModule(page, fs.readFileSync(REGISTRATIONS, "utf8"));
      }
      return null;
    },
    generateBundle(_options, bundle) {
      type Chunk = { type: "chunk"; fileName: string; isEntry: boolean; name: string; facadeModuleId: string | null; moduleIds: string[]; imports: string[]; viteMetadata?: { importedCss: Set<string>; importedAssets: Set<string> } };
      const chunks = Object.values(bundle).filter((o) => o.type === "chunk") as unknown as Chunk[];
      const byFile = new Map(chunks.map((c) => [c.fileName, c]));
      const closure = (start: Chunk): Closure => {
        const modules = new Set<string>();
        const files = new Set<string>();
        const seen = new Set<string>();
        const walk = (c: Chunk) => {
          if (seen.has(c.fileName)) return;
          seen.add(c.fileName);
          files.add(c.fileName);
          for (const m of c.moduleIds) modules.add(m);
          for (const f of c.viteMetadata?.importedCss ?? []) files.add(f);
          for (const f of c.viteMetadata?.importedAssets ?? []) files.add(f);
          for (const f of c.imports) {
            const next = byFile.get(f);
            if (next !== undefined) walk(next);
          }
        };
        walk(start);
        return { modules: [...modules].sort(), files: [...files].sort() };
      };
      const entry = chunks.find((c) => c.isEntry && c.name === "plate");
      if (entry === undefined) {
        this.error("showcase: no entry chunk named `plate`");
        return;
      }
      const map: ModuleMap = { entry: closure(entry), pages: {} };
      for (const c of chunks) {
        if (c.facadeModuleId?.startsWith(PLATE_MODULE_PREFIX)) {
          map.pages[c.facadeModuleId.slice(PLATE_MODULE_PREFIX.length)] = closure(c);
        }
      }
      this.emitFile({ type: "asset", fileName: MODULE_MAP_FILE, source: `${JSON.stringify(map, null, 2)}\n` });
    },
  };
}

/** Rewrites every root-absolute `/fonts/` URL in a stylesheet to `<base>fonts/`, quoted or not. */
export function rebaseFontUrls(css: string, base: string): string {
  return css.replace(/url\(\s*(["']?)\/fonts\//g, (_m, quote: string) => `url(${quote}${base}fonts/`);
}

/** Emits the Latin faces and their stylesheet under the base, links it, and rebases font URLs in every emitted sheet. */
export function showcaseFonts(): Plugin {
  let config: ResolvedConfig;
  return {
    name: "tug:showcase-fonts",
    apply: "build",
    // After Vite's own CSS pass, so every extracted stylesheet is in the bundle to rebase.
    enforce: "post",
    configResolved(resolved) {
      config = resolved;
    },
    transformIndexHtml() {
      return [{ tag: "link", attrs: { rel: "stylesheet", href: `${config.base}fonts.css` }, injectTo: "head" }];
    },
    generateBundle(_options, bundle) {
      const fontsCss = fs.readFileSync(path.join(PUBLIC, "fonts.css"), "utf8");
      this.emitFile({ type: "asset", fileName: "fonts.css", source: fontsCss.replace(/url\(\s*(["']?)\/fonts\//g, "url($1fonts/") });
      const fontsDir = path.join(PUBLIC, "fonts");
      for (const file of fs.readdirSync(fontsDir).sort()) {
        if (!file.endsWith(".woff2")) continue;
        this.emitFile({ type: "asset", fileName: `fonts/${file}`, source: fs.readFileSync(path.join(fontsDir, file)) });
      }
      for (const output of Object.values(bundle)) {
        if (output.type !== "asset" || !output.fileName.endsWith(".css") || output.fileName === "fonts.css") continue;
        const source = typeof output.source === "string" ? output.source : new TextDecoder().decode(output.source);
        const rebased = rebaseFontUrls(source, config.base);
        if (rebased !== source) output.source = rebased;
      }
    },
  };
}
