/**
 * Check the built showcase as a site embeds it, in real WebKit.
 *
 *   bun run scripts/showcase-embed-check.ts <dir> [--page <id>]
 *
 * `<dir>` is a showcase build (`dist-showcase/`, or the copy the export left
 * in a site's `public/tug/showcase/`). It is served on loopback at
 * `/tug/showcase/`, beside a generated host page that stands in for a site:
 * a Tailwind-preflight-like reset, a system-ui body, a `<code>` sample, one
 * `[data-tug-plate]` and `embed.js`'s `mountAll()`. The pages are the ids of
 * this checkout's `library-docs/generated/*.json`, which is what the export
 * carries.
 *
 * For each page, at 1280 and 390 px wide, a page passes when its plate
 * mounted with no error; exactly one file under `plates/` was requested and
 * it is the page's own (`plates/<id>-<8-char hash>.js`), so no other page's
 * code loaded; no request failed or answered 400 or above (a missing font,
 * theme sheet or chunk fails, by URL); the frame's height matches the plate's
 * within 1 px and is over 200; and the host's own styles were untouched by the
 * plate's (its body's overflow is still `visible` and its `code` face is not
 * IBM Plex Mono). Prints `ok <id> <width>` or `FAIL <id> <width>: <why>`, and
 * exits 1 on any failure.
 *
 * A request a component makes to the app's own server (the file chooser's
 * completions ask `/api/fs/complete`) is not a file the bundle carries, and a
 * static site has no server to answer it; the component falls back as it does
 * with no connection. Such a request is printed as `note <id> <width>: …` and
 * does not fail the page.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "fs";
import path from "path";
import { webkit, type Browser } from "playwright";

const BASE = "/tug/showcase/";
const GENERATED = path.resolve(import.meta.dir, "../library-docs/generated");
const WIDTHS = [1280, 390];
const MOUNT_TIMEOUT_MS = 10_000;
const HEIGHT_TIMEOUT_MS = 3_000;
const SETTLE_MS = 300;

const TYPES: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf",
};

function arg(name: string): string | null {
  const at = process.argv.indexOf(name);
  return at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1]! : null;
}

/** The host page a site would be: its own reset and faces, one plate slot, and the loader. */
function hostPage(page: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>showcase embed check: ${page}</title>
<style>
*,::before,::after{box-sizing:border-box;margin:0;padding:0;border:0 solid}
button{font:inherit;background:transparent}
body{font-family:system-ui,sans-serif;padding:16px}
</style>
</head>
<body>
<p>Host text with <code>sample</code> code.</p>
<div data-tug-plate="${page}"></div>
<script type="module">import { mountAll } from "${BASE}embed.js"; mountAll();</script>
</body>
</html>
`;
}

function serve(dir: string): { url: string; stop: () => void } {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      const url = new URL(req.url);
      const pathname = decodeURIComponent(url.pathname);
      if (pathname === "/host.html") {
        return new Response(hostPage(url.searchParams.get("page") ?? ""), { headers: { "content-type": "text/html" } });
      }
      if (!pathname.startsWith(BASE)) return new Response("not found", { status: 404 });
      const file = path.join(dir, pathname.slice(BASE.length));
      if (!file.startsWith(dir) || !existsSync(file) || !statSync(file).isFile()) return new Response("not found", { status: 404 });
      return new Response(readFileSync(file), { headers: { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" } });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

declare global {
  interface Window {
    __showcasePlate?: { mounted: boolean; error: { message: string } | null };
  }
}

/** Load page `id`'s plate in the host at `width`: why it fails (null when it passes), and what it asked for outside the bundle. */
async function check(browser: Browser, origin: string, id: string, width: number): Promise<{ why: string | null; outside: string[] }> {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  const plates: string[] = [];
  const bad: string[] = [];
  const outside = new Set<string>();
  // The bundle's own files are under the base; anything else but the host page is a request out of it.
  const ours = (url: string) => {
    const p = new URL(url).pathname;
    if (p.startsWith(BASE)) return true;
    if (p !== "/host.html") outside.add(p);
    return false;
  };
  page.on("request", (req) => {
    ours(req.url());
    const p = new URL(req.url()).pathname;
    if (p.startsWith(`${BASE}plates/`)) plates.push(p);
  });
  page.on("requestfailed", (req) => {
    if (ours(req.url())) bad.push(`${new URL(req.url()).pathname} failed (${req.failure()?.errorText ?? "?"})`);
  });
  page.on("response", (res) => {
    if (res.status() >= 400 && ours(res.url())) bad.push(`${new URL(res.url()).pathname} answered ${res.status()}`);
  });
  const verdict = (why: string | null) => ({ why, outside: [...outside].sort() });
  try {
    await page.goto(`${origin}/host.html?page=${encodeURIComponent(id)}`, { timeout: MOUNT_TIMEOUT_MS });
    const handle = await page.waitForSelector("iframe", { timeout: MOUNT_TIMEOUT_MS });
    const frame = await handle.contentFrame();
    if (frame === null) return verdict("the host made no frame");
    await frame.waitForFunction(() => window.__showcasePlate !== undefined && (window.__showcasePlate.mounted || window.__showcasePlate.error !== null), null, {
      timeout: MOUNT_TIMEOUT_MS,
    });
    const reading = await frame.evaluate(() => window.__showcasePlate!);
    if (!reading.mounted) return verdict(`did not mount: ${reading.error?.message.split("\n")[0] ?? "no error recorded"}`);
    await frame.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.waitForTimeout(SETTLE_MS);

    // The frame follows the plate through a posted message, so give it a moment to agree.
    let heights = { frame: 0, plate: 0 };
    const until = Date.now() + HEIGHT_TIMEOUT_MS;
    for (;;) {
      const frameHeight = await handle.evaluate((el) => (el as HTMLIFrameElement).clientHeight);
      const plateHeight = await frame.evaluate(() => document.querySelector(".folio-plate")?.getBoundingClientRect().height ?? 0);
      heights = { frame: frameHeight, plate: plateHeight };
      if (Math.abs(frameHeight - plateHeight) <= 1 || Date.now() > until) break;
      await page.waitForTimeout(100);
    }
    const host = await page.evaluate(() => ({
      overflow: getComputedStyle(document.body).overflow,
      code: getComputedStyle(document.querySelector("code")!).fontFamily,
    }));

    const own = new RegExp(`^${BASE}plates/${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-[A-Za-z0-9_-]{8}\\.js$`);
    if (plates.length !== 1) return verdict(`requested ${plates.length} plate chunks: ${plates.join(", ") || "none"}`);
    if (!own.test(plates[0]!)) return verdict(`requested ${plates[0]}, not its own chunk`);
    if (bad.length > 0) return verdict(bad.join("; "));
    if (Math.abs(heights.frame - heights.plate) > 1) return verdict(`frame is ${heights.frame}px, plate is ${heights.plate.toFixed(1)}px`);
    if (heights.plate <= 200) return verdict(`plate is only ${heights.plate.toFixed(1)}px tall`);
    if (host.overflow !== "visible") return verdict(`the host's body overflow became ${host.overflow}`);
    if (/plex mono/i.test(host.code)) return verdict(`the host's code face became ${host.code}`);
    return verdict(null);
  } catch (err) {
    return verdict(err instanceof Error ? err.message.split("\n")[0]! : String(err));
  } finally {
    await context.close();
  }
}

async function main(): Promise<void> {
  const dirArg = process.argv[2];
  if (dirArg === undefined || dirArg.startsWith("--")) {
    console.error("usage: showcase-embed-check.ts <dir> [--page <id>]");
    process.exit(2);
  }
  const dir = path.resolve(dirArg);
  if (!existsSync(path.join(dir, "embed.js"))) {
    console.error(`no showcase build at ${dir}: run \`bunx vite build --config vite.showcase.config.ts\` first`);
    process.exit(2);
  }
  const only = arg("--page");
  let ids = readdirSync(GENERATED)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.slice(0, -".json".length))
    .sort();
  if (only !== null) ids = ids.filter((id) => id === only);
  if (ids.length === 0) {
    console.error(only === null ? `no page documents under ${GENERATED}` : `no page document is called ${only}`);
    process.exit(2);
  }

  const server = serve(dir);
  const browser = await webkit.launch();
  const version = browser.version();
  let failed = 0;
  try {
    for (const id of ids) {
      for (const width of WIDTHS) {
        const { why, outside } = await check(browser, server.url, id, width);
        if (outside.length > 0) console.log(`note ${id} ${width}: asks the host for ${outside.join(", ")}, outside the bundle`);
        if (why === null) console.log(`ok ${id} ${width}`);
        else {
          failed++;
          console.log(`FAIL ${id} ${width}: ${why}`);
        }
      }
    }
  } finally {
    await browser.close();
    server.stop();
  }
  console.log(`webkit ${version}: ${ids.length * WIDTHS.length - failed}/${ids.length * WIDTHS.length} embeds passed`);
  process.exit(failed === 0 ? 0 : 1);
}

await main();
