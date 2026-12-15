/**
 * embed.js — the loader a site imports to show a showcase plate.
 *
 * Each plate stands in a frame of its own (`showcase-plate.html?page=<id>`,
 * beside this file), because the deck's styles are document-wide: in the
 * site's page they would restyle the site, and the site's would restyle the
 * component. The frame's height follows the plate, which posts it to its
 * parent whenever it changes; the frame starts at no height and grows to fit.
 *
 * It imports nothing, so a site can load it alone.
 *
 * ```html
 * <div data-tug-plate="tug-badge"></div>
 * <script type="module">
 *   import { mountAll } from "/tug/showcase/embed.js";
 *   mountAll();
 * </script>
 * ```
 */

/** What a plate page posts to its parent. */
interface PlateMessage {
  tugShowcase: 1;
  page: string;
  height: number;
  title: string;
}

function isPlateMessage(data: unknown): data is PlateMessage {
  if (typeof data !== "object" || data === null) return false;
  const m = data as Record<string, unknown>;
  return m.tugShowcase === 1 && typeof m.page === "string" && typeof m.height === "number" && typeof m.title === "string";
}

/**
 * Put page `page`'s plate in a frame inside `host`, starting in `theme` when
 * given. Returns the function that removes the frame and its listener.
 */
export function mountPlate(host: HTMLElement, options: { page: string; theme?: string }): () => void {
  // Beside this file at run time; not an asset for the build to resolve.
  const src = new URL(/* @vite-ignore */ "showcase-plate.html", import.meta.url);
  src.searchParams.set("page", options.page);
  if (options.theme !== undefined && options.theme !== "") src.searchParams.set("theme", options.theme);

  const frame = document.createElement("iframe");
  frame.src = src.href;
  frame.title = `${options.page} live plate`;
  frame.loading = "lazy";
  frame.allow = "clipboard-write";
  frame.style.cssText = "display:block; width:100%; border:0; height:0";

  const onMessage = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow || !isPlateMessage(event.data)) return;
    frame.style.height = `${Math.ceil(event.data.height)}px`;
    if (event.data.title !== "") frame.title = event.data.title;
  };
  window.addEventListener("message", onMessage);
  host.appendChild(frame);

  return () => {
    window.removeEventListener("message", onMessage);
    frame.remove();
  };
}

/** Mount a plate in every `[data-tug-plate="<id>"]` under `root`, the document by default. */
export function mountAll(root: ParentNode = document): void {
  for (const host of root.querySelectorAll<HTMLElement>("[data-tug-plate]")) {
    const page = host.dataset.tugPlate ?? "";
    if (page === "") continue;
    mountPlate(host, { page, theme: host.dataset.tugTheme });
  }
}
