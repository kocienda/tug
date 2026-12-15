/**
 * The component showcase's build: an embeddable bundle served from
 * `/tug/showcase/` on the site, written to `dist-showcase/`.
 *
 * It is the deck's own Vite config with one page, `showcase-plate.html`, in
 * place of `index.html`, so a plate here is styled and bundled exactly as it
 * is in the app: the PostCSS colour pass, the theme entries (written as
 * `assets/themes/<name>.css`, which the theme menu loads), the aliases and the
 * CodeMirror dedupe. Beside the page it emits `embed.js`, the loader a site
 * imports to put a plate in a frame, at a stable name, and one chunk per page
 * under `plates/`, so a page's plate loads its own code alone.
 *
 * `publicDir` is off: the plate draws only the Latin faces, which
 * `showcaseFonts()` carries, and the deck's CJK faces stay behind.
 * `bunx vite build --config vite.showcase.config.ts` builds it; the
 * `library-docs-export` recipe builds it and copies it into the site.
 */

import path from "path";
import deckConfig from "./vite.config";
import { PLATE_MODULE_PREFIX, SHOWCASE_BASE, showcaseFonts, showcasePlates } from "./library-docs/export/showcase-plugins";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default (env: any = {}) => {
  const base = deckConfig(env);
  const { index: _deckPage, ...themeInputs } = base.build.rollupOptions.input;
  return {
    ...base,
    base: SHOWCASE_BASE,
    publicDir: false,
    plugins: [...base.plugins, showcasePlates(), showcaseFonts()],
    build: {
      ...base.build,
      outDir: "dist-showcase",
      rollupOptions: {
        ...base.build.rollupOptions,
        // An app build drops its entries' exports; embed.js exists for its exports.
        preserveEntrySignatures: "exports-only",
        // `showcaseFonts()` owns every `/fonts/` URL and rebases it after the CSS
        // pass, so Vite is told to leave them rather than warn it cannot find them.
        external: (id: string) => id.startsWith("/fonts/"),
        input: {
          plate: path.resolve(__dirname, "showcase-plate.html"),
          embed: path.resolve(__dirname, "library-docs/export/embed.ts"),
          ...themeInputs,
        },
        output: {
          ...base.build.rollupOptions.output,
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          entryFileNames: (chunk: any) => (chunk.name === "embed" ? "embed.js" : "assets/[name]-[hash].js"),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          chunkFileNames: (chunk: any) => {
            const facade: string | null = chunk.facadeModuleId ?? null;
            if (facade?.startsWith(PLATE_MODULE_PREFIX)) return `plates/${facade.slice(PLATE_MODULE_PREFIX.length)}-[hash].js`;
            return "assets/[name]-[hash].js";
          },
        },
      },
    },
  };
};
