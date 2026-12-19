/**
 * The slim oracle: each slim primitive's states, drawn by slim and by the
 * deck, diffed pixel for pixel, per theme and per state.
 *
 *   bun run scripts/slim-oracle.ts [--themes ironclad,sloop] [--pages push-button,chip]
 *                                  [--out <dir>] [--gallery <tugslim-gallery>]
 *
 * `just slim-oracle` builds both galleries and runs this; it stays out of
 * `just ci` because it needs a browser.
 *
 * For each theme and page:
 *
 * 1. `tugslim-gallery --page <page> --theme <theme> --out slim.png --states
 *    states.json` draws the page offscreen and writes every state it drew:
 *    its name, its box in points, and the deck component's props.
 * 2. WebKit, through Playwright as `gallery-engines.ts` drives it, loads
 *    `slim-oracle.html` from the built standalone gallery with that record,
 *    which renders each state with the deck's own component at the same
 *    top-left, on the same ground, at the same scale.
 * 3. The page is read at rest. Each state whose look is a pointer's (hover,
 *    pressed, a hovered segment) is then read again with the real pointer on
 *    it, held down for a press, and that state's crop is pasted into the web
 *    picture, because the deck draws those looks from `:hover` and `:active`
 *    alone.
 * 4. Each state is compared over the union of slim's box and the web
 *    component's box, padded, with {@link SAME_WITHIN} as the per-channel
 *    tolerance; the boxes' sizes are compared too.
 *
 * The output, under `--out` (`tugslim/build/oracle` by default): per theme
 * and page, `<page>-web.png`, `<page>-slim.png`, `<page>-diff.png` (slim's
 * picture dimmed, what differs in red) and `<page>-sbs.png` (web, slim and
 * diff side by side); `report.json` with every state; and `report.md`, the
 * per-primitive table with each primitive's worst states. stdout is TAP, one
 * unit per theme and page, which passes only when no pixel of the page
 * differs, and fails when any does or when the page could not be read (no
 * record, a mount error, a missing state). The exit status is 1 when a unit
 * is red and 2 when the run could not start.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { webkit, type Browser, type Page } from "playwright";

import type { OracleRecord, OracleState } from "../src/slim-oracle";
import {
  SAME_WITHIN,
  blankPicture,
  clampBox,
  diffRegion,
  paste,
  readPng,
  sideBySide,
  writePng,
  type Picture,
  type PixelBox,
  type RegionDiff,
} from "./slim-oracle-pixels";

const ROOT = path.resolve(import.meta.dir, "../..");
const DIST = path.resolve(import.meta.dir, "../dist-gallery");
const LOAD_TIMEOUT_MS = 15_000;
/** Points of margin around a state's boxes when comparing it: room for a shadow, a ring, a box a few points off. */
const PAD = 6;
const DEFAULT_THEMES = ["ironclad", "sloop"];
const DEFAULT_PAGES = ["push-button", "switch", "chip", "badge", "list-row", "segmented-control"];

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
}

/** One theme and page's reading. */
interface PageReading {
  theme: string;
  page: string;
  ok: boolean;
  error: string | null;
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
    case "switch":
      return spec.pointer === "rest" ? null : { selector: `${at} button`, press: spec.pointer === "active" };
    case "list-row":
      return spec.pointer === "rest" ? null : { selector: `${at} .tug-list-row`, press: spec.pointer === "active" };
    case "segmented-control":
      return spec.hovered < 0 ? null : { selector: `${at} .tug-segmented-control-item >> nth=${spec.hovered}`, press: false };
    default:
      return null;
  }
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

async function readOne(browser: Browser, base: string, gallery: string, theme: string, pageName: string, outDir: string): Promise<PageReading> {
  const started = performance.now();
  const reading: PageReading = { theme, page: pageName, ok: false, error: null, states: [], share: 0, whole: null, ms: 0 };
  const dir = path.join(outDir, theme);
  mkdirSync(dir, { recursive: true });
  const slimPng = path.join(dir, `${pageName}-slim.png`);
  const statesJson = path.join(dir, `${pageName}-states.json`);
  const drawn = Bun.spawnSync([gallery, "--page", pageName, "--theme", theme, "--scale", "2", "--out", slimPng, "--states", statesJson], {
    stderr: "pipe",
    stdout: "pipe",
  });
  if (drawn.exitCode !== 0) {
    reading.error = `tugslim-gallery exited ${drawn.exitCode}: ${drawn.stderr.toString().trim()}`;
    return reading;
  }
  const record = JSON.parse(readFileSync(statesJson, "utf8")) as OracleRecord;
  const slim = readPng(new Uint8Array(readFileSync(slimPng)));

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

    const web = await shoot(page, record);
    if (web.width !== slim.width || web.height !== slim.height) {
      throw new Error(`the pictures differ in size: web ${web.width}×${web.height}, slim ${slim.width}×${slim.height}`);
    }
    const boxes = await page.evaluate(() =>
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
    if (logs.length > 0) throw new Error(`the page logged: ${logs[0]}`);

    const heat = blankPicture(slim.width, slim.height);
    heat.data.set(slim.data);
    let differing = 0;
    let area = 0;
    for (const state of record.states) {
      const webBox = boxes[state.name] ?? null;
      const box = deviceBox(union(state, webBox), record.scale, slim);
      const diff = diffRegion(web, slim, box, heat);
      differing += diff.differing;
      area += diff.area;
      reading.states.push({
        name: state.name,
        slim: { x: state.x, y: state.y, w: state.w, h: state.h },
        web: webBox,
        dx: webBox === null ? null : webBox.x - state.x,
        dy: webBox === null ? null : webBox.y - state.y,
        dw: webBox === null ? null : webBox.w - state.w,
        dh: webBox === null ? null : webBox.h - state.h,
        diff,
      });
    }
    const missing = record.states.filter((s) => boxes[s.name] === undefined).map((s) => s.name);
    if (missing.length > 0) throw new Error(`the page drew no ${missing.join(", ")}`);
    reading.share = area === 0 ? 0 : differing / area;
    reading.whole = diffRegion(web, slim, { x: 0, y: 0, w: slim.width, h: slim.height });
    writeFileSync(path.join(dir, `${pageName}-web.png`), writePng(web));
    writeFileSync(path.join(dir, `${pageName}-diff.png`), writePng(heat));
    writeFileSync(path.join(dir, `${pageName}-sbs.png`), writePng(sideBySide([web, slim, heat])));
    reading.ok = true;
  } catch (err) {
    reading.error = err instanceof Error ? err.message.split("\n")[0]! : String(err);
  } finally {
    await context.close();
  }
  reading.ms = Math.round(performance.now() - started);
  return reading;
}

const pt = (n: number | null): string => (n === null ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(1)}`);

function markdown(readings: PageReading[], themes: string[], pages: string[], outDir: string): string {
  const lines: string[] = [];
  lines.push("# Slim oracle", "");
  lines.push(
    `Each state of each primitive, drawn by slim and by the deck in WebKit at 2×. The bar is no pixel different. "Off" counts the device pixels of the whole page that differ in any channel at all, with the largest difference beside it (0 to 255); "Visible" counts those more than ${SAME_WITHIN} apart. Per state, the same is read over its boxes padded by ${PAD} pt; "Δw/Δh" are the web box minus slim's, in points, at the state where they are largest, and every state's row adds where the web box sits against slim's (Δx/Δy).`,
    "",
  );
  lines.push(`| Primitive | ${themes.map((t) => `${t} off (max)`).join(" | ")} | ${themes.map((t) => `${t} visible`).join(" | ")} | Worst state | Δw / Δh |`);
  lines.push(`|---|${themes.map(() => "---:").join("|")}|${themes.map(() => "---:").join("|")}|---|---|`);
  for (const page of pages) {
    const row = readings.filter((r) => r.page === page);
    const states = row.flatMap((r) => r.states.map((s) => ({ ...s, theme: r.theme })));
    const worst = states.reduce<(typeof states)[number] | null>((w, s) => (w === null || s.diff.off > w.diff.off ? s : w), null);
    const widest = states.reduce<(typeof states)[number] | null>(
      (w, s) => (w === null || Math.abs(s.dw ?? 0) + Math.abs(s.dh ?? 0) > Math.abs(w.dw ?? 0) + Math.abs(w.dh ?? 0) ? s : w),
      null,
    );
    const cells = themes.map((t) => {
      const r = row.find((x) => x.theme === t);
      return r === undefined ? "—" : r.whole === null ? "not read" : `${r.whole.off} (${r.whole.max})`;
    });
    const visible = themes.map((t) => {
      const r = row.find((x) => x.theme === t);
      return r === undefined || r.whole === null ? "—" : String(r.whole.differing);
    });
    lines.push(
      `| ${page} | ${cells.join(" | ")} | ${visible.join(" | ")} | ${worst === null ? "—" : `\`${worst.name}\` (${worst.theme}) ${worst.diff.off} off, max ${worst.diff.max}`} | ${widest === null ? "—" : `${pt(widest.dw)} / ${pt(widest.dh)}`} |`,
    );
  }
  lines.push("");
  for (const r of readings.filter((x) => !x.ok)) lines.push(`- **${r.page}** in ${r.theme} was not read: ${r.error}`);
  lines.push("", "## Every state", "");
  lines.push("| Theme | State | Off | Visible | Max | Δx | Δy | Δw | Δh |", "|---|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const r of readings) {
    for (const s of r.states) {
      lines.push(`| ${r.theme} | \`${s.name}\` | ${s.diff.off} | ${s.diff.differing} | ${s.diff.max} | ${pt(s.dx)} | ${pt(s.dy)} | ${pt(s.dw)} | ${pt(s.dh)} |`);
    }
  }
  lines.push("", `Pictures: \`${path.relative(ROOT, outDir)}/<theme>/<page>-{web,slim,diff,sbs}.png\`.`, "");
  return lines.join("\n");
}

async function main(): Promise<void> {
  const themes = (arg("--themes") ?? DEFAULT_THEMES.join(",")).split(",").filter((t) => t !== "");
  const pages = (arg("--pages") ?? DEFAULT_PAGES.join(",")).split(",").filter((p) => p !== "");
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
    console.log(`1..${themes.length * pages.length}`);
    console.log(`# webkit ${browser.version()}; ${pages.length} primitives × ${themes.length} themes`);
    let unit = 0;
    for (const theme of themes) {
      for (const page of pages) {
        const r = await readOne(browser, server.url, gallery, theme, page, outDir);
        readings.push(r);
        unit += 1;
        if (r.ok && r.whole !== null && r.whole.off === 0) {
          console.log(`ok ${unit} - ${theme} ${page} # no pixel differs over ${r.states.length} states`);
        } else if (r.ok && r.whole !== null) {
          red += 1;
          console.log(`not ok ${unit} - ${theme} ${page}`);
          console.log("  ---");
          console.log(`  message: ${JSON.stringify(`${r.whole.off} pixels differ, largest by ${r.whole.max}; ${r.whole.differing} by more than ${SAME_WITHIN}`)}`);
          console.log("  ...");
        } else {
          red += 1;
          console.log(`not ok ${unit} - ${theme} ${page}`);
          console.log("  ---");
          console.log(`  message: ${JSON.stringify(r.error ?? "not read")}`);
          console.log("  ...");
        }
      }
    }
  } finally {
    await browser.close();
    server.stop();
  }
  writeFileSync(path.join(outDir, "report.json"), JSON.stringify({ themes, pages, sameWithin: SAME_WITHIN, pad: PAD, readings }, null, 2));
  const md = markdown(readings, themes, pages, outDir);
  writeFileSync(path.join(outDir, "report.md"), md);
  const report = path.join(outDir, "report.md");
  console.log(`# report: ${report.startsWith(ROOT) ? path.relative(ROOT, report) : report}`);
  process.exit(red > 0 ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error("slim-oracle:", err);
  process.exit(2);
});
