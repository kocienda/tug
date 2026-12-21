/**
 * The cross-engine check: load every page of the standalone gallery in
 * WebKit, Chromium and Firefox, drive it, and hold each to the same bar.
 *
 *   bun run scripts/gallery-engines.ts [--engines webkit,chromium,firefox] [--page <componentId>] [--out <file.json>]
 *   bun run scripts/gallery-engines.ts --check-browsers
 *
 * `just test-gallery-engines` builds the gallery and runs this under
 * `tugtool test run --kind tap`, which records it to the test ledger; it is
 * a lane of `just ci-full`.
 *
 * Serves `dist-gallery/` (built by `vite.gallery.config.ts`) on a loopback
 * port, launches every engine through Playwright, and loads each page alone
 * (`gallery.html?page=<componentId>`) in all of them at once, so a page that
 * throws takes no other page with it. For each page and engine it reads:
 *
 * - **mount** — what the page reported on `window.__galleryStandalone`:
 *   whether it mounted, the error that stopped it if one did, and which deck
 *   members it asked the stand-in deck for; or that the readings never
 *   appeared (the page did not boot);
 * - **logs** — every console error and warning, every uncaught page error,
 *   and every response with an error status, from load until the scripted
 *   gestures have settled, and every request that got no response at all;
 * - **keys** — the first field in the card that takes text (a text-like
 *   input, a textarea, or an editable region that is not read-only):
 *   whether the letters typed into it arrived;
 * - **press** — the first button a person could press: shown, enabled, and
 *   not covered or inert, as Playwright's trial click finds it: whether the
 *   press reached the button, and whether the card's markup changed after it.
 *
 * Typing comes first, because a press can take the field away (a find bar's
 * Close) and typing is what arms some buttons (a filter's Clear, a prompt's
 * Send). Typing can also open a popup over the card (a completion menu); a
 * person closes it with Escape before reaching for a button, and so does the
 * driver, so the press is read on the page and not on a menu over it. Each
 * gesture waits for the change it expects, up to
 * `CHANGE_TIMEOUT_MS`, rather than reading the page after a fixed pause, so a
 * slow engine is not read as one that did nothing.
 *
 * A page with no button or no text field records `null` for that reading.
 *
 * **The verdict** is `gallery-engines-verdict.ts`'s: a page passes in an
 * engine when it mounts, throws nothing, logs no console error, has no
 * request fail and every gesture lands, and only when every engine did the
 * same thing. The output is TAP, one unit per engine and page
 * (`ok 7 - firefox gallery-text-editor`), written as each page finishes, with
 * a red unit's reasons in its YAML block. The exit status is 1 when any unit
 * is red, 2 when the run could not start. `--out` writes the raw readings,
 * for looking into a red; nothing keeps them otherwise.
 *
 * **The browsers** are Playwright's own downloads. `--check-browsers` exits
 * 0 when every engine's binary is present and 1, naming the command that
 * installs them, when one is not; the recipe installs them on that answer,
 * so the check never fails quietly for want of a browser.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { chromium, firefox, webkit, type Browser, type BrowserType, type Page } from "playwright";
import { verdicts, type KeysReading, type PageReading, type PressReading } from "./gallery-engines-verdict";

const ENGINES: Record<string, BrowserType> = { webkit, chromium, firefox };
const ALL_ENGINES = ["webkit", "chromium", "firefox"];
const DIST = path.resolve(import.meta.dir, "../dist-gallery");
const LOAD_TIMEOUT_MS = 15_000;
/** How long a gesture's expected change may take before it is read as no change. */
const CHANGE_TIMEOUT_MS = 2_000;
/** How long a trial click may take to find a button actionable. */
const TRIAL_TIMEOUT_MS = 500;
/** What the driver types: a gesture lands when the field holds it. */
const TYPED = "tug";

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

/**
 * Install the page's reader of the card's markup, for telling whether a
 * gesture changed anything. It reads the markup with every tooltip shut: a
 * press hovers its button first, and once the tooltip delay (200 ms by
 * default) passes, Radix marks the trigger `data-state="delayed-open"` (or
 * `instant-open`) and points `aria-describedby` at the bubble. The press then
 * shuts it again. On a loaded runner the harness's own round trips between
 * the trial click and the snapshot outlast the delay, so the snapshot catches
 * the tooltip open and the press reads as a change to a button that does
 * nothing: CI's Chromium read `Expand all` on an already-expanded tree that
 * way while WebKit and Firefox did not. A tooltip is the pointer's, not the
 * card's, so its state is read as shut. The bubble itself is portalled to the
 * overlay root, outside the card.
 *
 * It also reads the markup with no `data-tug-offscreen` mark. That mark is
 * written on an animated element when it leaves the viewport, and the press
 * scrolls its button into view first, so on a page taller than the viewport
 * (the callsign page, whose first button is far below its pulsing dots) the
 * scroll alone marks them. Whether the observer has reported by the first
 * snapshot differs by engine, so the press read as a change in one engine
 * and not in the others. Where the page is scrolled is the viewport's fact,
 * not the card's.
 */
function installCardMarkup(page: Page): Promise<void> {
  return page.addInitScript(() => {
    (window as unknown as { __cardMarkup: () => string }).__cardMarkup = () => {
      const card = document.querySelector("[data-slot=gallery-standalone-card]");
      if (card === null) return "";
      const copy = card.cloneNode(true) as Element;
      for (const el of copy.querySelectorAll('[data-state="delayed-open"], [data-state="instant-open"]')) {
        el.setAttribute("data-state", "closed");
        el.removeAttribute("aria-describedby");
      }
      for (const el of copy.querySelectorAll("[data-tug-offscreen]")) {
        el.removeAttribute("data-tug-offscreen");
      }
      return copy.innerHTML;
    };
  });
}

/** The card's markup with every tooltip read as shut; see {@link installCardMarkup}. */
function cardMarkup(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __cardMarkup: () => string }).__cardMarkup());
}

/** Wait until `test` holds in the page, or until the timeout; resolves whether it held. */
// The test runs in the page, so its argument is whatever the caller sends;
// Playwright's generic signature cannot follow a generic one through.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function waitFor(page: Page, test: (arg: any) => boolean, arg: unknown): Promise<boolean> {
  try {
    await page.waitForFunction(test, arg, { timeout: CHANGE_TIMEOUT_MS });
    return true;
  } catch {
    return false;
  }
}

/** Let the page's commit settle: two animation frames, so effects and the first paint have run. */
function settle(page: Page): Promise<void> {
  return page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

async function press(page: Page): Promise<PressReading | null> {
  const buttons = page.locator(
    "[data-slot=gallery-standalone-card] button:not([disabled]):not([aria-disabled=true])",
  );
  const count = await buttons.count();
  for (let i = 0; i < count; i++) {
    const button = buttons.nth(i);
    if (!(await button.isVisible())) continue;
    try {
      // A trial click runs every actionability check — attached, visible,
      // stable, enabled, and receiving the pointer — and clicks nothing.
      await button.click({ trial: true, timeout: TRIAL_TIMEOUT_MS });
    } catch {
      continue;
    }
    const label = ((await button.getAttribute("aria-label")) ?? (await button.textContent()) ?? "").trim().slice(0, 60);
    const before = await cardMarkup(page);
    // Landing is the press reaching the button: a listener ahead of every
    // other (the window, capturing) records whether the pointer-down's
    // target is inside it. Pointer-down, not click, because a popup trigger
    // opens its menu on pointer-down, as a Mac menu does, and the click then
    // lands on the menu. Whether the card then changed is a reading the
    // engines are compared on, not a requirement: a selected option or a
    // demo button with no action rightly changes nothing.
    await button.evaluate((el) => {
      const w = window as unknown as { __pressLanded: boolean };
      w.__pressLanded = false;
      window.addEventListener(
        "pointerdown",
        (e) => {
          if (e.target instanceof Node && el.contains(e.target)) w.__pressLanded = true;
        },
        { capture: true, once: true },
      );
    });
    try {
      await button.click({ timeout: CHANGE_TIMEOUT_MS });
    } catch (err) {
      return { label, clicked: false, landed: false, changed: false, error: err instanceof Error ? err.message.split("\n")[0]! : String(err) };
    }
    const landed = await page.evaluate(() => (window as unknown as { __pressLanded: boolean }).__pressLanded);
    const changed = await waitFor(
      page,
      (was: string) => (window as unknown as { __cardMarkup: () => string }).__cardMarkup() !== was,
      before,
    );
    return { label, clicked: true, landed, changed, error: null };
  }
  return null;
}

/** A popup typing opened — a list or a menu on screen. */
const POPUP_SELECTOR = "[role=listbox], [role=menu]";

/** Close a popup typing left open, as a person would, and wait for it to go. */
async function dismissPopup(page: Page): Promise<void> {
  const popups = page.locator(POPUP_SELECTOR);
  const open = async (): Promise<boolean> => {
    const n = await popups.count();
    for (let i = 0; i < n; i++) if (await popups.nth(i).isVisible()) return true;
    return false;
  };
  if (!(await open())) return;
  await page.keyboard.press("Escape");
  await waitFor(
    page,
    (selector: string) =>
      [...document.querySelectorAll(selector)].every((el) => (el as HTMLElement).getClientRects().length === 0),
    POPUP_SELECTOR,
  );
}

async function keys(page: Page): Promise<KeysReading | null> {
  const field = page
    .locator(
      "[data-slot=gallery-standalone-card] :is(" +
        "input:is(:not([type]), [type=text], [type=search], [type=email], [type=url], [type=tel], [type=password]):not([disabled]):not([readonly]), " +
        "textarea:not([disabled]):not([readonly]), " +
        "[contenteditable=true]:not([aria-readonly=true]))",
    )
    .first();
  if ((await field.count()) === 0) return null;
  const kind = await field.evaluate((el) =>
    el instanceof HTMLInputElement ? `input[${el.type}]` : el instanceof HTMLTextAreaElement ? "textarea" : "contenteditable",
  );
  try {
    await field.click({ timeout: CHANGE_TIMEOUT_MS });
    await page.keyboard.type(TYPED, { delay: 10 });
    const handle = await field.elementHandle();
    const changed = await waitFor(
      page,
      ({ el, typed }: { el: Element | null; typed: string }) =>
        el !== null &&
        (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : el.textContent ?? "").includes(typed),
      { el: handle as unknown as Element | null, typed: TYPED },
    );
    return { kind, typed: true, changed, error: null };
  } catch (err) {
    return { kind, typed: false, changed: false, error: err instanceof Error ? err.message.split("\n")[0]! : String(err) };
  }
}

async function readPage(browser: Browser, engineName: string, base: string, entry: { componentId: string; title: string; category: string }): Promise<PageReading> {
  const started = performance.now();
  // A person's Chrome lets a click write the clipboard; headless Chromium
  // under Playwright refuses unless the context is granted it, which would
  // read every Copy button as one that does nothing. WebKit and Firefox
  // allow the write on a click and name no such permission.
  const permissions = engineName === "chromium" ? ["clipboard-read", "clipboard-write"] : [];
  const context = await browser.newContext({ viewport: { width: 1200, height: 1100 }, permissions });
  const page = await context.newPage();
  await installCardMarkup(page);
  const logs: { kind: string; text: string }[] = [];
  let live = true;
  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.type() === "warning") logs.push({ kind: msg.type(), text: msg.text().slice(0, 2000) });
  });
  page.on("pageerror", (err) => logs.push({ kind: "pageerror", text: `${err.name}: ${err.message}`.slice(0, 2000) }));
  page.on("response", (res) => {
    if (live && res.status() >= 400) logs.push({ kind: "http", text: `${res.status()} ${new URL(res.url()).pathname}` });
  });
  // A request that never got a response (refused, blocked, reset) failed as
  // surely as one answered 404. Closing the context aborts whatever is still
  // in flight, so only what fails while the page is being read counts.
  page.on("requestfailed", (req) => {
    if (live) logs.push({ kind: "http", text: `${req.failure()?.errorText ?? "failed"} ${new URL(req.url()).pathname}` });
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
    await settle(page);
    const mount = await page.evaluate(() => {
      const r = window.__galleryStandalone!;
      return { mounted: r.mounted, error: r.error, deckAsked: [...r.deckAsked] };
    });
    reading.mount = { booted: true, ...mount };
    if (mount.mounted && mount.error === null) {
      reading.keys = await keys(page);
      await dismissPopup(page);
      reading.press = await press(page);
      const after = await page.evaluate(() => window.__galleryStandalone!);
      reading.mount.error = after.error;
      reading.mount.mounted = after.error === null;
      reading.mount.deckAsked = [...after.deckAsked];
    }
  } catch (err) {
    logs.push({ kind: "driver", text: err instanceof Error ? err.message.split("\n")[0]! : String(err) });
  } finally {
    live = false;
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

/** The engines whose browser binary Playwright has not downloaded. */
function missingBrowsers(names: string[]): string[] {
  return names.filter((name) => !existsSync(ENGINES[name]!.executablePath()));
}

/** A TAP diagnostic string: one line, quoted for YAML. */
function yamlString(text: string): string {
  return JSON.stringify(text.replace(/\s+/g, " "));
}

async function main(): Promise<void> {
  const engineNames = (arg("--engines") ?? ALL_ENGINES.join(",")).split(",").filter((n) => n !== "");
  const unknown = engineNames.filter((n) => ENGINES[n] === undefined);
  if (engineNames.length === 0 || unknown.length > 0) {
    console.error(`gallery-engines: unknown engine ${unknown.join(", ") || "(none given)"}; the engines are ${ALL_ENGINES.join(", ")}`);
    process.exit(2);
  }
  const missing = missingBrowsers(engineNames);
  if (process.argv.includes("--check-browsers")) {
    if (missing.length === 0) process.exit(0);
    console.error(`gallery-engines: Playwright's ${missing.join(", ")} not installed; \`cd tugdeck && bunx playwright install ${missing.join(" ")}\` installs them`);
    process.exit(1);
  }
  if (missing.length > 0) {
    console.error(`gallery-engines: Playwright's ${missing.join(", ")} not installed; \`cd tugdeck && bunx playwright install ${missing.join(" ")}\` installs them (\`just test-gallery-engines\` does it for you)`);
    process.exit(2);
  }
  if (!existsSync(path.join(DIST, "gallery.html"))) {
    console.error(`gallery-engines: no build at ${DIST}: run \`bunx vite build --config vite.gallery.config.ts\` first`);
    process.exit(2);
  }
  const out = arg("--out");
  const only = arg("--page");

  const server = serve();
  const browsers = new Map<string, Browser>();
  let red = 0;
  try {
    for (const name of engineNames) browsers.set(name, await ENGINES[name]!.launch());
    const first = browsers.get(engineNames[0]!)!;
    const listPage = await first.newPage();
    await listPage.goto(`${server.url}/gallery.html`, { timeout: LOAD_TIMEOUT_MS });
    await listPage.waitForFunction(() => window.__galleryStandalone !== undefined, null, { timeout: LOAD_TIMEOUT_MS });
    let entries = await listPage.evaluate(() => window.__galleryStandalone!.pages);
    await listPage.close();
    if (only !== null) entries = entries.filter((e) => e.componentId === only);
    if (entries.length === 0) {
      console.error(`gallery-engines: no page ${only === null ? "in the gallery" : `named ${only}`}`);
      process.exit(2);
    }

    console.log("TAP version 13");
    console.log(`1..${entries.length * engineNames.length}`);
    console.log(`# ${engineNames.map((n) => `${n} ${browsers.get(n)!.version()}`).join(", ")}; ${entries.length} pages`);
    const kept: Record<string, PageReading[]> = Object.fromEntries(engineNames.map((n) => [n, []]));
    let unit = 0;
    for (const entry of entries) {
      const read = await Promise.all(
        engineNames.map(async (name) => [name, await readPage(browsers.get(name)!, name, server.url, entry)] as const),
      );
      for (const [name, r] of read) kept[name]!.push(r);
      for (const v of verdicts(new Map(read))) {
        unit += 1;
        if (v.ok) {
          console.log(`ok ${unit} - ${v.engine} ${entry.componentId}`);
          continue;
        }
        red += 1;
        console.log(`not ok ${unit} - ${v.engine} ${entry.componentId}`);
        console.log("  ---");
        console.log(`  message: ${yamlString(v.reasons[0]!)}`);
        console.log("  reasons:");
        for (const reason of v.reasons) console.log(`    - ${yamlString(reason)}`);
        console.log("  ...");
      }
    }
    if (out !== null) {
      mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
      const doc = engineNames.map((n) => ({ engine: n, browserVersion: browsers.get(n)!.version(), pages: kept[n] }));
      writeFileSync(out, `${JSON.stringify({ takenAt: new Date().toISOString(), engines: doc }, null, 2)}\n`);
    }
    console.log(`# ${unit - red}/${unit} green${red > 0 ? `; ${red} red` : ""}${out !== null ? `; readings in ${out}` : ""}`);
  } finally {
    for (const b of browsers.values()) await b.close();
    server.stop();
  }
  process.exit(red > 0 ? 1 : 0);
}

await main();
