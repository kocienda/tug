/**
 * The slim oracle: each slim primitive's states, drawn by slim and by the
 * deck, diffed pixel for pixel, per backend, per theme and per state.
 *
 *   bun run scripts/slim-oracle.ts [--themes ironclad,sloop] [--pages push-button,chip]
 *                                  [--backends metal,slak] [--out <dir>]
 *                                  [--gallery <tugslim-gallery>]
 *
 * `just slim-oracle` builds both galleries on the host and runs this in a
 * Tart guest on each of macOS 15, 26 and 27 (`scripts/lab/lab-slim-matrix`);
 * it stays out of `just ci` because it needs the lab and a browser.
 *
 * Slim has two backends over one display list: `metal`, the GPU renderer,
 * and `slak`, Core Graphics and Core Text with no GPU. Both are judged, by
 * the same rules against the same web picture, and both must be green.
 *
 * For each theme and page:
 *
 * 1. `tugslim-gallery --page <page> --theme <theme> --backend <backend> --out
 *    slim.png --states states.json` draws the page offscreen through each
 *    backend and writes every state it drew: its name, its box in points,
 *    and the deck component's props. The states are the display list's, so
 *    they are the same whichever backend drew them.
 * 2. WebKit, through Playwright as `gallery-engines.ts` drives it, loads
 *    `slim-oracle.html` from the built standalone gallery with that record,
 *    which renders each state with the deck's own component at the same
 *    top-left, on the same ground, at the same scale.
 * 3. The page is read at rest. Each state whose look is a pointer's (hover,
 *    pressed, a hovered segment) is then read again with the real pointer on
 *    it, held down for a press, and that state's crop is pasted into the web
 *    picture, because the deck draws those looks from `:hover` and `:active`
 *    alone. A focused field is read the same way, with the browser's focus
 *    put on it; it is recorded empty and the screenshot hides the caret, so
 *    what is judged is its box.
 * 4. Each state is compared over the union of slim's box and the web
 *    component's box, padded, by `diffRegion`, and judged by `judge`: its
 *    box exact to half a layout unit, its flat areas within two levels, and
 *    no group of edge pixels or single pixel far off (the thresholds and
 *    their reasons are in `slim-oracle-pixels.ts`). The count of pixels that
 *    differ at all is kept as a reading and decides nothing.
 *
 * The output, under `--out` (`tugslim/build/oracle` by default): per theme
 * and page, `<page>-web.png`, and per backend `<page>-<backend>.png`,
 * `<page>-<backend>-diff.png` (that backend's picture dimmed, what differs
 * in red) and `<page>-<backend>-sbs.png` (web, the backend and the diff side
 * by side); `report.json` with the thresholds and every state's reading and
 * verdict; and `report.md`, the per-primitive summary for each backend,
 * what each backend met that the other did not, and every state's row.
 * stdout is TAP, one unit per backend, theme and state, `not ok` naming
 * each rule the state failed with its figure. A page that could not be read
 * (no record, a mount error, a missing state) fails every state it recorded,
 * or one unit for the page when it recorded none. The exit status is 1 when
 * a unit is red and 2 when the run could not start.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { webkit, type Browser, type Page } from "playwright";

import type { OracleRecord, OracleState } from "../src/slim-oracle";
import {
  EDGE_GROUP_MAX,
  EDGE_OVER,
  FLAT_SPAN,
  FLAT_WITHIN,
  GEOMETRY_WITHIN,
  OUTLIER_OVER,
  blankPicture,
  clampBox,
  diffRegion,
  judge,
  paste,
  readPng,
  sideBySide,
  writePng,
  type Picture,
  type PixelBox,
  type RegionDiff,
  type Verdict,
} from "./slim-oracle-pixels";

const ROOT = path.resolve(import.meta.dir, "../..");
const DIST = path.resolve(import.meta.dir, "../dist-gallery");
const LOAD_TIMEOUT_MS = 15_000;
/** Points of margin around a state's boxes when comparing it: room for a shadow, a ring, a box a few points off. */
const PAD = 6;
/** The same around an open menu or a tooltip, whose shadow reaches 20 points below it. */
const MENU_PAD = 24;
const DEFAULT_THEMES = ["ironclad", "sloop"];
const DEFAULT_PAGES = ["push-button", "popup-button", "switch", "chip", "badge", "list-row", "segmented-control", "text-field", "menu", "tooltip", "icon", "wrapped-text"];
const BACKENDS = ["metal", "slak"] as const;
type Backend = (typeof BACKENDS)[number];

/**
 * The corrections the Metal backend carries to land on WebKit's pixels, each
 * as it stands in the slak backend: met by Core Graphics drawing the CSS
 * directly ("unaided"), or reproduced in slak's own code ("carried"). The
 * oracle cannot see code, so this list is kept beside the two backends
 * (`tugslim/metal/SlimRenderer.m`, `tugslim/slak/SlakBackend.m`) and the
 * report prints it next to the verdicts that test it.
 */
const CORRECTIONS: { rule: string; slak: "unaided" | "carried"; how: string }[] = [
  { rule: "Colours premultiplied and rounded as WebKit hands them to the blend", slak: "unaided", how: "Core Graphics premultiplies and blends in sRGB itself; WebKit is Core Graphics underneath." },
  { rule: "Box edges snapped to the device-pixel grid, each edge on its own", slak: "carried", how: "The box's edges are rounded to device pixels before the path is built, unless the quad is unsnapped." },
  { rule: "Rounded corners and gradients drawn by Core Graphics rather than a distance field", slak: "unaided", how: "Every box is a Core Graphics path; there is no GPU estimate to correct." },
  { rule: "Bleed avoidance under an opaque border two device pixels or wider", slak: "carried", how: "The background is inset one device pixel, as WebKit insets it." },
  { rule: "Gradient dither anchored at the box's own top-left pixel", slak: "unaided", how: "Gradients are drawn in place with no correction, and every gradient state passes the flat-area rule." },
  { rule: "Glyph x truncated to Core Graphics' quarter- or sixth-point quantum", slak: "unaided", how: "Core Graphics places the glyph with its own subpixel quantization on." },
  { rule: "Glyph colour and smoothing recovered from draws over black and white", slak: "unaided", how: "Core Graphics smooths the glyph in its own colour over what is beneath it." },
  { rule: "Baseline on a whole device pixel", slak: "carried", how: "The baseline is rounded to a device pixel before the line is drawn." },
  { rule: "Vectors drawn by Core Graphics, from a whole device pixel and cut to their box", slak: "carried", how: "Both backends share `SlimVectorDraw`; slak plays it in place and Metal into its atlas." },
  { rule: "Opacity group ended in whole 8-bit steps", slak: "unaided", how: "A Core Graphics transparency layer is the arithmetic the Metal shader reproduces." },
  { rule: "Box shadows cast by WebKit's own three box blurs rather than a Gaussian", slak: "carried", how: "Both backends share `slim_shadow.c`'s mask; Core Graphics scales it up in slak and the shader does in Metal." },
];

function isBackend(name: string): name is Backend {
  return (BACKENDS as readonly string[]).includes(name);
}

function arg(name: string): string | null {
  const at = process.argv.indexOf(name);
  return at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1]! : null;
}

/**
 * Serve the built gallery from loopback; a missing file is a 404. Putting a
 * theme on screen also saves it to the host's defaults (`/api/defaults/…`);
 * there is no host here, so that write is taken and dropped.
 */
function serve(): { url: string; stop: () => void } {
  const types: Record<string, string> = {
    ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm",
    ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
    ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf",
  };
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      const pathname = decodeURIComponent(new URL(req.url).pathname);
      if (pathname.startsWith("/api/defaults/")) return new Response(null, { status: 204 });
      const file = path.join(DIST, pathname === "/" ? "slim-oracle.html" : pathname);
      if (!file.startsWith(DIST) || !existsSync(file)) return new Response("not found", { status: 404 });
      return new Response(readFileSync(file), {
        headers: { "content-type": types[path.extname(file)] ?? "application/octet-stream" },
      });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

/** One state's reading. */
interface StateReading {
  name: string;
  /** Slim's box and the web component's, in points. */
  slim: { x: number; y: number; w: number; h: number };
  web: { x: number; y: number; w: number; h: number } | null;
  /** Web minus slim, in points. */
  dx: number | null;
  dy: number | null;
  dw: number | null;
  dh: number | null;
  diff: RegionDiff;
  verdict: Verdict;
}

/** One theme and page's reading. */
interface PageReading {
  backend: Backend;
  theme: string;
  page: string;
  ok: boolean;
  error: string | null;
  /** Every state slim drew, by name, read before the web page: what fails when the page cannot be read. */
  recorded: string[];
  states: StateReading[];
  /** Over every state's region together. */
  share: number;
  /** Over the whole page: pixels that differ at all, and the largest difference. */
  whole: RegionDiff | null;
  ms: number;
}

/** The pointer a state wants, and the element in it that takes it. */
function pointerTarget(state: OracleState): { selector: string; press: boolean } | null {
  const spec = state.spec;
  const at = `[data-oracle-state="${state.name}"]`;
  switch (spec.c) {
    case "push-button":
      return spec.pointer === "rest" ? null : { selector: `${at} button`, press: spec.pointer === "active" };
    case "popup-button":
      // Its pressed look is drawn by its attribute: a real press opens a menu.
      return spec.pointer === "hover" ? { selector: `${at} button`, press: false } : null;
    case "switch":
    case "chip":
      return spec.pointer === "rest" ? null : { selector: `${at} button`, press: spec.pointer === "active" };
    case "list-row":
      return spec.pointer === "rest" ? null : { selector: `${at} .tug-list-row`, press: spec.pointer === "active" };
    case "segmented-control":
      return spec.hovered < 0 ? null : { selector: `${at} .tug-segmented-control-item >> nth=${spec.hovered}`, press: false };
    case "text-field":
      return spec.pointer === "rest" ? null : { selector: `${at} .tug-input`, press: false };
    default:
      return null;
  }
}

/** The element in a focused state that takes the focus. */
function focusTarget(state: OracleState): string | null {
  return state.spec.c === "text-field" && state.spec.focused ? `[data-oracle-state="${state.name}"] .tug-input` : null;
}

async function shoot(page: Page, record: OracleRecord): Promise<Picture> {
  // Every running transition and animation run to its end first, then two
  // frames: the screenshot's own `animations: "disabled"` leaves a registered
  // custom property's transition (the list row's selection fill) part way,
  // and the picture then holds a colour the deck never rests on.
  await page.evaluate(async () => {
    for (const animation of document.getAnimations()) animation.finish();
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  const png = await page.screenshot({
    clip: { x: 0, y: 0, width: record.width, height: record.height },
    animations: "disabled",
    caret: "hide",
  });
  return readPng(new Uint8Array(png));
}

/** The margin a state is compared with. */
const padOf = (state: OracleState): number => (state.spec.c === "menu" || state.spec.c === "tooltip" ? MENU_PAD : PAD);

/** Points to device pixels, padded and cut to the picture. */
function deviceBox(box: { x: number; y: number; w: number; h: number }, scale: number, pic: Picture, pad = PAD): PixelBox {
  return clampBox(
    { x: (box.x - pad) * scale, y: (box.y - pad) * scale, w: (box.w + 2 * pad) * scale, h: (box.h + 2 * pad) * scale },
    pic.width,
    pic.height,
  );
}

/** Points to device pixels, each edge rounded to the nearest pixel, cut to the picture. */
function snappedBox(box: { x: number; y: number; w: number; h: number }, scale: number, pic: Picture): PixelBox {
  const x = Math.round(box.x * scale);
  const y = Math.round(box.y * scale);
  return clampBox({ x, y, w: Math.round((box.x + box.w) * scale) - x, h: Math.round((box.y + box.h) * scale) - y }, pic.width, pic.height);
}

function union(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number } | null) {
  if (b === null) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** A reading that failed before any state was judged: every backend's, with the same error. */
function unread(backends: Backend[], theme: string, page: string, recorded: string[], error: string, ms: number): PageReading[] {
  return backends.map((backend) => ({ backend, theme, page, ok: false, error, recorded, states: [], share: 0, whole: null, ms }));
}

/**
 * One theme and page, judged for every backend: each backend draws the page,
 * WebKit draws it once, and each backend's picture is judged against that
 * one web picture by the same rules.
 */
async function readOne(
  browser: Browser,
  base: string,
  gallery: string,
  theme: string,
  pageName: string,
  outDir: string,
  backends: Backend[],
): Promise<PageReading[]> {
  const started = performance.now();
  const dir = path.join(outDir, theme);
  mkdirSync(dir, { recursive: true });
  const statesJson = path.join(dir, `${pageName}-states.json`);
  const slim = new Map<Backend, Picture>();
  for (const backend of backends) {
    const png = path.join(dir, `${pageName}-${backend}.png`);
    const drawn = Bun.spawnSync(
      [gallery, "--page", pageName, "--theme", theme, "--backend", backend, "--scale", "2", "--out", png, "--states", statesJson],
      { stderr: "pipe", stdout: "pipe" },
    );
    if (drawn.exitCode !== 0) {
      const error = `tugslim-gallery --backend ${backend} exited ${drawn.exitCode}: ${drawn.stderr.toString().trim()}`;
      return unread(backends, theme, pageName, [], error, Math.round(performance.now() - started));
    }
    slim.set(backend, readPng(new Uint8Array(readFileSync(png))));
  }
  const record = JSON.parse(readFileSync(statesJson, "utf8")) as OracleRecord;
  const recorded = record.states.map((s) => s.name);
  const first = slim.get(backends[0]!)!;

  const context = await browser.newContext({
    viewport: { width: Math.ceil(record.width), height: Math.ceil(record.height) },
    deviceScaleFactor: record.scale,
  });
  const page = await context.newPage();
  const logs: string[] = [];
  page.on("pageerror", (err) => logs.push(`${err.name}: ${err.message}`));
  page.on("console", (msg) => {
    // A failed load is named by the response listener, with its path.
    if (msg.type() === "error" && !msg.text().startsWith("Failed to load resource")) logs.push(msg.text().slice(0, 400));
  });
  page.on("response", (res) => {
    if (res.status() >= 400) logs.push(`${res.status()} ${new URL(res.url()).pathname}`);
  });
  let web: Picture;
  let boxes: Record<string, { x: number; y: number; w: number; h: number }>;
  try {
    await page.addInitScript((spec) => {
      (window as unknown as { __slimOracle: unknown }).__slimOracle = { spec, mounted: false, error: null };
    }, record);
    await page.goto(`${base}/slim-oracle.html`, { timeout: LOAD_TIMEOUT_MS });
    await page.waitForFunction(() => window.__slimOracle?.mounted === true || window.__slimOracle?.error != null, null, {
      timeout: LOAD_TIMEOUT_MS,
    });
    const error = await page.evaluate(() => window.__slimOracle!.error);
    if (error !== null) throw new Error(`the oracle page did not mount: ${error}`);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    await page.mouse.move(record.width - 1, record.height - 1);

    web = await shoot(page, record);
    for (const [backend, pic] of slim) {
      if (web.width !== pic.width || web.height !== pic.height) {
        throw new Error(`the pictures differ in size: web ${web.width}×${web.height}, ${backend} ${pic.width}×${pic.height}`);
      }
    }
    boxes = await page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll<HTMLElement>("[data-oracle-state]")].map((el) => {
          const child = el.firstElementChild ?? el;
          const r = child.getBoundingClientRect();
          return [el.dataset.oracleState!, { x: r.x, y: r.y, w: r.width, h: r.height }];
        }),
      ),
    );

    // The pointer states, one at a time, each pasted into the rest picture.
    for (const state of record.states) {
      const target = pointerTarget(state);
      if (target === null) continue;
      // Only the state's own box: rows that touch would otherwise lay a
      // neighbour's un-hovered edge back over the state pasted before it.
      const box = snappedBox(union(state, boxes[state.name] ?? null), record.scale, web);
      await page.locator(target.selector).hover({ timeout: LOAD_TIMEOUT_MS });
      if (target.press) await page.mouse.down();
      const held = await shoot(page, record);
      if (target.press) await page.mouse.up();
      await page.mouse.move(record.width - 1, record.height - 1);
      paste(web, held, box);
    }
    // The focused states, the same way, with the focus put on each in turn.
    for (const state of record.states) {
      const target = focusTarget(state);
      if (target === null) continue;
      const field = page.locator(target);
      await field.focus({ timeout: LOAD_TIMEOUT_MS });
      if (!(await field.evaluate((el) => document.activeElement === el))) throw new Error(`${state.name} did not take the focus`);
      const focused = await shoot(page, record);
      await field.blur();
      // The padded box, not the field's own: a ring is drawn outside it.
      paste(web, focused, deviceBox(union(state, boxes[state.name] ?? null), record.scale, web));
    }
    if (logs.length > 0) throw new Error(`the page logged: ${logs[0]}`);
    const missing = record.states.filter((s) => boxes[s.name] === undefined).map((s) => s.name);
    if (missing.length > 0) throw new Error(`the page drew no ${missing.join(", ")}`);
  } catch (err) {
    const error = err instanceof Error ? err.message.split("\n")[0]! : String(err);
    return unread(backends, theme, pageName, recorded, error, Math.round(performance.now() - started));
  } finally {
    await context.close();
  }
  writeFileSync(path.join(dir, `${pageName}-web.png`), writePng(web));

  const ms = Math.round(performance.now() - started);
  return backends.map((backend) => {
    const pic = slim.get(backend) ?? first;
    const reading: PageReading = { backend, theme, page: pageName, ok: true, error: null, recorded, states: [], share: 0, whole: null, ms };
    const heat = blankPicture(pic.width, pic.height);
    heat.data.set(pic.data);
    let off = 0;
    let area = 0;
    for (const state of record.states) {
      const webBox = boxes[state.name] ?? null;
      const box = deviceBox(union(state, webBox), record.scale, pic, padOf(state));
      const diff = diffRegion(web, pic, box, heat);
      off += diff.off;
      area += diff.area;
      const delta = {
        dx: webBox === null ? null : webBox.x - state.x,
        dy: webBox === null ? null : webBox.y - state.y,
        dw: webBox === null ? null : webBox.w - state.w,
        dh: webBox === null ? null : webBox.h - state.h,
      };
      reading.states.push({
        name: state.name,
        slim: { x: state.x, y: state.y, w: state.w, h: state.h },
        web: webBox,
        ...delta,
        diff,
        verdict: judge(diff, delta),
      });
    }
    reading.share = area === 0 ? 0 : off / area;
    reading.whole = diffRegion(web, pic, { x: 0, y: 0, w: pic.width, h: pic.height });
    writeFileSync(path.join(dir, `${pageName}-${backend}-diff.png`), writePng(heat));
    writeFileSync(path.join(dir, `${pageName}-${backend}-sbs.png`), writePng(sideBySide([web, pic, heat])));
    return reading;
  });
}

/** A box delta in points, to the thousandth: geometry is judged at 1/128 pt, so a tenth would print a red as `-0.0`. */
const pt = (n: number | null): string => (n === null ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(3)}`);

/** The thresholds, as written into `report.json`. */
const RULES = {
  geometryWithin: GEOMETRY_WITHIN,
  flatSpan: FLAT_SPAN,
  flatWithin: FLAT_WITHIN,
  edgeOver: EDGE_OVER,
  edgeGroupMax: EDGE_GROUP_MAX,
  outlierOver: OUTLIER_OVER,
};

/** A state's TAP unit and report row: its own verdict, or the page's error when the page was not read. */
interface Judged {
  backend: Backend;
  theme: string;
  page: string;
  name: string;
  pass: boolean;
  failed: string[];
  state: StateReading | null;
}

/** Every unit a page contributes: one per state read, every recorded state failed when the page was not, one for the page when it recorded none. */
function judged(r: PageReading): Judged[] {
  const at = { backend: r.backend, theme: r.theme, page: r.page };
  if (r.ok) return r.states.map((s) => ({ ...at, name: s.name, pass: s.verdict.pass, failed: s.verdict.failed, state: s }));
  const why = `not read: ${r.error ?? "unknown"}`;
  const names = r.recorded.length > 0 ? r.recorded : [r.page];
  return names.map((name) => ({ ...at, name, pass: false, failed: [why], state: null }));
}

function markdown(readings: PageReading[], themes: string[], pages: string[], backends: Backend[], outDir: string): string {
  const lines: string[] = [];
  const units = readings.flatMap(judged);
  lines.push("# Slim oracle", "");
  lines.push(
    `Each state of each primitive, drawn by slim through each backend and by the deck in WebKit at 2×, and judged over its boxes padded by ${PAD} pt (${MENU_PAD} pt for a menu or a tooltip, to take in its shadow). A state passes when all three rules hold. **Geometry:** the web box and slim's agree in x, y, width and height to within ${GEOMETRY_WITHIN} pt (half a 1/64 layout unit). **Flat areas:** where the web picture's 3×3 neighbourhood spans at most ${FLAT_SPAN} levels in every channel, no pixel differs by more than ${FLAT_WITHIN}. **Edges:** no 8-connected group of pixels differing by more than ${EDGE_OVER} levels is larger than ${EDGE_GROUP_MAX} px, and no pixel differs by more than ${OUTLIER_OVER}. "Off" counts the device pixels that differ in any channel at all, with the largest difference ("Max", 0 to 255): the distance to zero, kept as a reading that decides nothing. "Δx/Δy/Δw/Δh" are the web box minus slim's, in points.`,
    "",
  );
  const summary = backends.map((b) => {
    const us = units.filter((u) => u.backend === b);
    return `${b} ${us.filter((u) => u.pass).length} of ${us.length}`;
  });
  lines.push(`**States passing: ${summary.join("; ")}.**`, "");
  for (const backend of backends) {
    lines.push(`## ${backend}`, "");
    lines.push(
      `| Primitive | ${themes.map((t) => `${t} passed`).join(" | ")} | ${themes.map((t) => `${t} off (max)`).join(" | ")} | Failed states |`,
    );
    lines.push(`|---|${themes.map(() => "---:").join("|")}|${themes.map(() => "---:").join("|")}|---|`);
    for (const page of pages) {
      const row = readings.filter((r) => r.page === page && r.backend === backend);
      const tally = themes.map((t) => {
        const r = row.find((x) => x.theme === t);
        if (r === undefined) return "—";
        const us = judged(r);
        return `${us.filter((u) => u.pass).length} of ${us.length}`;
      });
      const cells = themes.map((t) => {
        const r = row.find((x) => x.theme === t);
        return r === undefined ? "—" : r.whole === null ? "not read" : `${r.whole.off} (${r.whole.max})`;
      });
      const failed = units.filter((u) => u.backend === backend && u.page === page && !u.pass).map((u) => `\`${u.name}\` (${u.theme})`);
      lines.push(`| ${page} | ${tally.join(" | ")} | ${cells.join(" | ")} | ${failed.length === 0 ? "—" : failed.join(", ")} |`);
    }
    lines.push("");
    for (const r of readings.filter((x) => x.backend === backend && !x.ok)) lines.push(`- **${r.page}** in ${r.theme} was not read: ${r.error}`);
  }
  if (backends.includes("metal") && backends.includes("slak")) {
    lines.push("## What slak met unaided", "");
    lines.push(
      "Slak draws the CSS with Core Graphics and Core Text, the libraries WebKit draws it with, so some of the corrections the Metal renderer makes to land on WebKit's pixels slak meets by drawing directly, and the rest it carries in its own code. Each correction, as it stands in slak:",
      "",
      "| Correction the Metal renderer makes | Slak | How |",
      "|---|---|---|",
    );
    for (const c of CORRECTIONS) lines.push(`| ${c.rule} | ${c.slak} | ${c.how} |`);
    lines.push("");
    const key = (u: Judged) => `${u.theme}/${u.page}/${u.name}`;
    const metal = new Map(units.filter((u) => u.backend === "metal").map((u) => [key(u), u]));
    const slakOnly = units.filter((u) => u.backend === "slak" && u.pass && metal.get(key(u))?.pass === false);
    const metalOnly = units.filter((u) => u.backend === "slak" && !u.pass && metal.get(key(u))?.pass === true);
    const closer = units.filter((u) => {
      const m = metal.get(key(u));
      return u.backend === "slak" && u.state !== null && m?.state != null && u.state.diff.off < m.state.diff.off;
    }).length;
    const compared = units.filter((u) => u.backend === "slak" && u.state !== null && metal.get(key(u))?.state != null).length;
    lines.push(
      `Slak's picture is nearer WebKit's than Metal's (fewer pixels off) in ${closer} of ${compared} states.`,
      `States only slak passes: ${slakOnly.length === 0 ? "none" : slakOnly.map((u) => `\`${u.name}\` (${u.theme})`).join(", ")}.`,
      `States only Metal passes: ${metalOnly.length === 0 ? "none" : metalOnly.map((u) => `\`${u.name}\` (${u.theme})`).join(", ")}.`,
      "",
    );
  }
  lines.push("## Every state", "");
  lines.push(
    "| Backend | Theme | State | Verdict | Off | Max | Flat max | Edge group | Δx | Δy | Δw | Δh |",
    "|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
  );
  for (const u of units) {
    const s = u.state;
    const verdict = u.pass ? "pass" : u.failed.join("; ");
    if (s === null) {
      lines.push(`| ${u.backend} | ${u.theme} | \`${u.name}\` | ${verdict} | — | — | — | — | — | — | — | — |`);
    } else {
      lines.push(
        `| ${u.backend} | ${u.theme} | \`${u.name}\` | ${verdict} | ${s.diff.off} | ${s.diff.max} | ${s.diff.flatMax} | ${s.diff.edgeGroup} | ${pt(s.dx)} | ${pt(s.dy)} | ${pt(s.dw)} | ${pt(s.dh)} |`,
      );
    }
  }
  lines.push("", `Pictures: \`${path.relative(ROOT, outDir)}/<theme>/<page>-{web,<backend>,<backend>-diff,<backend>-sbs}.png\`.`, "");
  return lines.join("\n");
}

async function main(): Promise<void> {
  const themes = (arg("--themes") ?? DEFAULT_THEMES.join(",")).split(",").filter((t) => t !== "");
  const pages = (arg("--pages") ?? DEFAULT_PAGES.join(",")).split(",").filter((p) => p !== "");
  const named = (arg("--backends") ?? BACKENDS.join(",")).split(",").filter((b) => b !== "");
  const unknown = named.filter((b) => !isBackend(b));
  if (named.length === 0 || unknown.length > 0) {
    console.error(`slim-oracle: --backends takes ${BACKENDS.join(", ")}; not ${unknown.join(", ") || "nothing"}`);
    process.exit(2);
  }
  const backends = named as Backend[];
  const outDir = path.resolve(arg("--out") ?? path.join(ROOT, "tugslim/build/oracle"));
  const gallery = path.resolve(arg("--gallery") ?? path.join(ROOT, "tugslim/build/tugslim-gallery"));
  if (!existsSync(webkit.executablePath())) {
    console.error("slim-oracle: Playwright's webkit is not installed; `cd tugdeck && bunx playwright install webkit` installs it");
    process.exit(2);
  }
  if (!existsSync(path.join(DIST, "slim-oracle.html"))) {
    console.error(`slim-oracle: no build at ${DIST}: run \`bunx vite build --config vite.gallery.config.ts\` first`);
    process.exit(2);
  }
  if (!existsSync(gallery)) {
    console.error(`slim-oracle: no ${gallery}: run \`just slim-build\` first`);
    process.exit(2);
  }
  mkdirSync(outDir, { recursive: true });
  const server = serve();
  const browser = await webkit.launch();
  const readings: PageReading[] = [];
  let red = 0;
  try {
    console.log("TAP version 13");
    console.log(`# webkit ${browser.version()}; ${pages.length} primitives × ${themes.length} themes × backends ${backends.join(", ")}`);
    let unit = 0;
    for (const theme of themes) {
      for (const page of pages) {
        const rs = await readOne(browser, server.url, gallery, theme, page, outDir, backends);
        readings.push(...rs);
        for (const u of rs.flatMap(judged)) {
          unit += 1;
          if (u.pass) {
            console.log(`ok ${unit} - ${u.backend} ${theme} ${u.name} # ${u.state?.diff.off ?? 0} off, max ${u.state?.diff.max ?? 0}`);
          } else {
            red += 1;
            console.log(`not ok ${unit} - ${u.backend} ${theme} ${u.name}`);
            console.log("  ---");
            console.log(`  message: ${JSON.stringify(u.failed.join("; "))}`);
            console.log("  ...");
          }
        }
      }
    }
    // The plan comes last: how many states a page has is known only once slim has drawn it.
    console.log(`1..${unit}`);
  } finally {
    await browser.close();
    server.stop();
  }
  writeFileSync(path.join(outDir, "report.json"), JSON.stringify({ themes, pages, backends, pad: PAD, menuPad: MENU_PAD, rules: RULES, corrections: CORRECTIONS, readings }, null, 2));
  const md = markdown(readings, themes, pages, backends, outDir);
  writeFileSync(path.join(outDir, "report.md"), md);
  const report = path.join(outDir, "report.md");
  console.log(`# report: ${report.startsWith(ROOT) ? path.relative(ROOT, report) : report}`);
  process.exit(red > 0 ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error("slim-oracle:", err);
  process.exit(2);
});
