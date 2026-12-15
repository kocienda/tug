/**
 * The standalone gallery's build: the deck's own Vite config with the
 * gallery's pages in place of `index.html`, written to `dist-gallery/`:
 * `gallery.html`, and `plate.html`, the live plate's sample page
 * (`library-docs/live-plate/`), which mounts gallery pieces the same way.
 *
 * Everything else is the deck's — the PostCSS colour pass, the theme entries
 * (so `?theme=<name>` can put any shipped theme on screen), the aliases and
 * the CodeMirror dedupe — so a page here is styled and bundled exactly as it
 * is in the app. `bunx vite build --config vite.gallery.config.ts` builds it.
 */

import path from "path";
import deckConfig from "./vite.config";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default (env: any = {}) => {
  const base = deckConfig(env);
  const { index: _deckPage, ...themeInputs } = base.build.rollupOptions.input;
  return {
    ...base,
    build: {
      ...base.build,
      outDir: "dist-gallery",
      rollupOptions: {
        ...base.build.rollupOptions,
        input: {
          gallery: path.resolve(__dirname, "gallery.html"),
          plate: path.resolve(__dirname, "plate.html"),
          ...themeInputs,
        },
      },
    },
  };
};
