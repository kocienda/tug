/**
 * Load every page of the standalone gallery in one browser engine and record
 * what each does.
 *
 *   bun run scripts/gallery-engines.ts <webkit|chromium|firefox> --out <file.json> [--page <componentId>]
 *
 * Serves `dist-gallery/` (built by `vite.gallery.config.ts`) on a loopback
 * port, drives the engine through Playwright, and loads each page alone
 * (`gallery.html?page=<componentId>`), so a page that throws takes no other
 * page with it. For each page it records:
 *
 * - **mount** — what the page reported on `window.__galleryStandalone`:
 *   whether it mounted, the error that stopped it if one did, and which deck
 *   members it asked the stand-in deck for; or that the readings never
 *   appeared (the page did not boot);
 * - **logs** — every console error and warning, every uncaught page error,
 *   and every response with an error status, from load until the scripted
 *   gestures have settled;
 * - **press** — the first enabled button in the card: whether the click
 *   landed, and whether the card's markup changed after it;
 * - **keys** — the first text field in the card (an input, a textarea or an
 *   editable region): whether typing into it changed what it holds.
 *
 * A page with no button or no text field records `null` for that reading.
 * One line per page goes to stdout as it finishes — `ok <id>` for a page that
 * mounted, `FAIL <id>: <why>` for one that did not — and the readings are
 * written whole to `--out`. The exit status is 0 when every page was loaded
 * and read, whatever the pages did; a page that fails to mount is a reading,
 * not a failure of the run.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { chromium, firefox, webkit, type Browser, type BrowserType, type Page } from "playwright";

interface PageMount {
  booted: boolean;
  mounted: boolean;
  error: { message: string; stack: string; componentStack: string } | null;
  deckAsked: string[];
}

interface PressReading {
  label: string;
  clicked: boolean;
  changed: boolean;
  error: string | null;
}

interface KeysReading {
  kind: string;
  typed: boolean;
  changed: boolean;
  error: string | null;
}

interface PageReading {
  componentId: string;
  title: string;
  category: string;
  mount: PageMount;
  logs: { kind: string; text: string }[];
  press: PressReading | null;
  keys: KeysReading | null;
  ms: number;
}

interface EngineReadings {
  engine: string;
  browserVersion: string;
  takenAt: string;
  pages: PageReading[];
}

const ENGINES: Record<string, BrowserType> = { webkit, chromium, firefox };
const DIST = path.resolve(import.meta.dir, "../dist-gallery");
const LOAD_TIMEOUT_MS = 15_000;
const SETTLE_MS = 300;

function arg(name: string): string | null {
  const at = process.argv.indexOf(name);
  return at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1]! : null;
}

/** Serve the built gallery from loopback; a missing file is a 404. */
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
      const file = path.join(DIST, pathname === "/" ? "gallery.html" : pathname);
      if (!file.startsWith(DIST) || !existsSync(file)) return new Response("not found", { status: 404 });
      return new Response(readFileSync(file), {
        headers: { "content-type": types[path.extname(file)] ?? "application/octet-stream" },
      });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

/** The card's markup, for telling whether a gesture changed anything. */
function cardMarkup(page: Page): Promise<string> {
  return page.evaluate(() => document.querySelector("[data-slot=gallery-standalone-card]")?.innerHTML ?? "");
}

async function press(page: Page): Promise<PressReading | null> {
  const button = page.locator("[data-slot=gallery-standalone-card] button:not([disabled])").first();
  if ((await button.count()) === 0) return null;
  const label = ((await button.getAttribute("aria-label")) ?? (await button.textContent()) ?? "").trim().slice(0, 60);
  const before = await cardMarkup(page);
  try {
    await button.click({ timeout: 3_000 });
    await page.waitForTimeout(SETTLE_MS);
    return { label, clicked: true, changed: (await cardMarkup(page)) !== before, error: null };
  } catch (err) {
    return { label, clicked: false, changed: false, error: err instanceof Error ? err.message.split("\n")[0]! : String(err) };
  }
}

async function keys(page: Page): Promise<KeysReading | null> {
  const field = page
    .locator(
      "[data-slot=gallery-standalone-card] :is(input:not([type=checkbox]):not([type=radio]):not([type=range]):not([disabled]), textarea:not([disabled]), [contenteditable=true])",
    )
    .first();
  if ((await field.count()) === 0) return null;
  const kind = await field.evaluate((el) =>
    el instanceof HTMLInputElement ? `input[${el.type}]` : el instanceof HTMLTextAreaElement ? "textarea" : "contenteditable",
  );
  const read = (): Promise<string> =>
    field.evaluate((el) => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : el.textContent ?? ""));
  try {
    const before = await read();
    await field.click({ timeout: 3_000 });
    await page.keyboard.type("tug", { delay: 10 });
    await page.waitForTimeout(SETTLE_MS);
    return { kind, typed: true, changed: (await read()) !== before, error: null };
  } catch (err) {
    return { kind, typed: false, changed: false, error: err instanceof Error ? err.message.split("\n")[0]! : String(err) };
  }
}

async function readPage(browser: Browser, base: string, entry: { componentId: string; title: string; category: string }): Promise<PageReading> {
  const started = performance.now();
  const context = await browser.newContext({ viewport: { width: 1200, height: 1100 } });
  const page = await context.newPage();
  const logs: { kind: string; text: string }[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") logs.push({ kind: msg.type(), text: msg.text().slice(0, 2000) });
  });
  page.on("pageerror", (err) => logs.push({ kind: "pageerror", text: `${err.name}: ${err.message}`.slice(0, 2000) }));
  page.on("response", (res) => {
    if (res.status() >= 400) logs.push({ kind: "http", text: `${res.status()} ${new URL(res.url()).pathname}` });
  });

  const reading: PageReading = {
    ...entry,
    mount: { booted: false, mounted: false, error: null, deckAsked: [] },
    logs,
    press: null,
    keys: null,
    ms: 0,
  };
  try {
    await page.goto(`${base}/gallery.html?page=${encodeURIComponent(entry.componentId)}`, { timeout: LOAD_TIMEOUT_MS });
    await page.waitForFunction(() => window.__galleryStandalone?.page != null, null, { timeout: LOAD_TIMEOUT_MS });
    await page.waitForTimeout(SETTLE_MS);
    const mount = await page.evaluate(() => {
      const r = window.__galleryStandalone!;
      return { mounted: r.mounted, error: r.error, deckAsked: [...r.deckAsked] };
    });
    reading.mount = { booted: true, ...mount };
    if (mount.mounted && mount.error === null) {
      reading.press = await press(page);
      reading.keys = await keys(page);
      const after = await page.evaluate(() => window.__galleryStandalone!);
      reading.mount.error = after.error;
      reading.mount.mounted = after.error === null;
      reading.mount.deckAsked = [...after.deckAsked];
    }
  } catch (err) {
    logs.push({ kind: "driver", text: err instanceof Error ? err.message.split("\n")[0]! : String(err) });
  } finally {
    await context.close();
  }
  reading.ms = Math.round(performance.now() - started);
  return reading;
}

declare global {
  interface Window {
    __galleryStandalone?: {
      pages: { componentId: string; title: string; category: string }[];
      page: string | null;
      mounted: boolean;
      error: { message: string; stack: string; componentStack: string } | null;
      deckAsked: string[];
    };
  }
}

async function main(): Promise<void> {
  const engineName = process.argv[2] ?? "";
  const engine = ENGINES[engineName];
  const out = arg("--out");
  const only = arg("--page");
  if (engine === undefined || out === null) {
    console.error("usage: gallery-engines.ts <webkit|chromium|firefox> --out <file.json> [--page <componentId>]");
    process.exit(2);
  }
  if (!existsSync(path.join(DIST, "gallery.html"))) {
    console.error(`no build at ${DIST}: run \`bunx vite build --config vite.gallery.config.ts\` first`);
    process.exit(2);
  }

  const server = serve();
  const browser = await engine.launch();
  try {
    const listPage = await browser.newPage();
    await listPage.goto(`${server.url}/gallery.html`, { timeout: LOAD_TIMEOUT_MS });
    await listPage.waitForFunction(() => window.__galleryStandalone !== undefined, null, { timeout: LOAD_TIMEOUT_MS });
    let entries = await listPage.evaluate(() => window.__galleryStandalone!.pages);
    await listPage.close();
    if (only !== null) entries = entries.filter((e) => e.componentId === only);
    console.log(`${engineName}: ${entries.length} pages`);

    const readings: EngineReadings = { engine: engineName, browserVersion: browser.version(), takenAt: new Date().toISOString(), pages: [] };
    for (const entry of entries) {
      const r = await readPage(browser, server.url, entry);
      readings.pages.push(r);
      const why = r.mount.error?.message ?? (r.mount.booted ? "did not mount" : (r.logs.at(-1)?.text ?? "did not boot"));
      console.log(r.mount.mounted ? `ok ${entry.componentId}` : `FAIL ${entry.componentId}: ${why.split("\n")[0]}`);
    }
    mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    writeFileSync(out, `${JSON.stringify(readings, null, 2)}\n`);
    const mounted = readings.pages.filter((p) => p.mount.mounted).length;
    console.log(`${engineName} ${readings.browserVersion}: ${mounted}/${readings.pages.length} mounted; readings in ${out}`);
  } finally {
    await browser.close();
    server.stop();
  }
}

await main();
