/**
 * at0823-share-turns-copy.test.ts — what Copy and Share… send for a rendered
 * share: the PDF as the PDF itself beside its Markdown, the image as a PNG
 * beside its Markdown, and the system share picker over the file.
 *
 * ## What this gates
 *
 *   A. A previewed PDF's Copy puts the PDF itself on the system pasteboard —
 *      the rendering as it was drawn, which is what pastes into a mail
 *      message — with no HTML flavour, and plain text that is the Markdown.
 *      (An earlier build copied the page as inline-styled HTML; Mail laid
 *      that out as wreckage, and the decision was reversed.)
 *   B. An Image's Copy — on a format nobody has previewed, so the press
 *      renders it and copies with no preview between — puts a PNG there, and
 *      the Markdown as plain text. The bridge's read carries no image flavour, so the type list is
 *      read from this process with `osascript -e 'clipboard info'`, a read of
 *      the pasteboard and never an event into the app.
 *   C. Share… over the image answers `shown`. The picker's own UI is
 *      AppKit's; the Escape that closes it is cleanup, not an assertion.
 *   D. Rich Text's Copy puts RTF on the pasteboard — the styled text Mail
 *      and TextEdit paste — with the Markdown as plain text. The file it
 *      copied is made from the Markdown, so it carries the prompt's words.
 *      The answer holds a chart, which goes as a picture: RTFD, and a web
 *      archive whose picture says its size, for Mail.
 *
 * A Copy that completes lowers the shade, so each section enters share mode
 * again and selects the two entries.
 *
 * Each Copy is pressed with a native click on the shade's button; the share
 * picker is asked for through `__tug.sharePick`, which posts exactly what the
 * button posts and hands back the host's reply.
 *
 * @covers tugapp/Sources/ShareRenderer.swift
 * @covers tugapp/Sources/MainWindow.swift
 * @covers tugdeck/src/share/share-html.ts
 * @covers tugdeck/src/lib/share-actions.ts
 * @covers tugdeck/src/lib/share-rich-text.ts
 * @covers tugapp/Sources/ShareRenderOutput.swift
 */

import { describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";

import { launchTugApp, note } from "./_harness";
import {
  SHADE,
  chooseFormat,
  openSeededCard,
  pressAction,
  previewAndDismiss,
  readPasteboard,
  setPasteboard,
  awaitShade,
  type SeedTurn,
} from "./share-probes";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 120_000;

const SID = "at0823-session";
const PROMPT = "what is here?";

const TURNS: SeedTurn[] = [
  {
    prompt: PROMPT,
    reply: [
      "A small project with a README.",
      '```tugchart\n{"tugchart": 1, "form": "bar", "title": "Files", "categories": ["a", "b"], "series": [{"name": "n", "values": [1, 2]}]}\n```',
    ].join("\n\n"),
  },
  { prompt: "and the tests?", reply: "They live under `tests/`." },
];

interface ClipboardFacts {
  textLength: number;
  htmlLength: number;
  htmlStyled: boolean;
  textHas: boolean[];
  htmlHas: boolean[];
}

const SENTINEL = "at0823-sentinel";

/** The pasteboard's type list, read from this process. */
function clipboardInfo(): string {
  return Bun.spawnSync(["osascript", "-e", "clipboard info"]).stdout.toString();
}

/** The pasteboard's RTF flavour as text, read from this process; `""` when it has none. */
function clipboardRtf(): string {
  const out = Bun.spawnSync(["osascript", "-e", "get the clipboard as «class RTF »"]).stdout.toString();
  const hex = /«data RTF ([0-9A-Fa-f]+)»/.exec(out)?.[1] ?? "";
  return Buffer.from(hex, "hex").toString("utf8");
}

/** The pasteboard's web archive as text, read from this process; `""` when it has none. */
function clipboardWebArchive(): string {
  const script =
    "ObjC.import('AppKit'); const d = $.NSPasteboard.generalPasteboard.dataForType('com.apple.webarchive');" +
    " d.isNil() ? '' : ObjC.unwrap($.NSString.alloc.initWithDataEncoding(d, $.NSISOLatin1StringEncoding))";
  return Bun.spawnSync(["osascript", "-l", "JavaScript", "-e", script]).stdout.toString();
}

describe.skipIf(!SHOULD_RUN)("AT0823: Copy and Share… for rendered shares", () => {
  test(
    "a PDF copies as the PDF, an image as a PNG, Rich Text as RTF, each with its Markdown, and Share… shows the picker",
    async () => {
      const app = await launchTugApp({ testName: "at0823-share-turns-copy" });
      let projectDir = "";
      const paths: string[] = [];
      try {
        projectDir = await openSeededCard(app, SID, TURNS);
        const card = app.body("A");
        const artifactPath = () =>
          card.evalJS<string>(`window.__tug.shareState("A")?.lastArtifact?.path ?? ""`);

        // The shell's surface reads the app's pasteboard; the read is async
        // and `evalJS` cannot await, so it is parked and polled.
        // card-dom: shell — the app's pasteboard, read through the shell.
        const readFacts = async (): Promise<ClipboardFacts> => {
          await app.evalJS<null>(
            `(window.__at0823facts = undefined,
              window.__tug.readClipboardFacts(${JSON.stringify([PROMPT])}).then(function (f) {
                window.__at0823facts = JSON.stringify(f);
              }),
              null)`,
          );
          await app.waitForCondition<boolean>(`window.__at0823facts !== undefined`, { timeoutMs: 4_000 });
          return JSON.parse(await app.evalJS<string>(`window.__at0823facts`)) as ClipboardFacts;
        };

        // Share mode, the two entries selected, the shade risen.
        const enterAtSend = async (): Promise<void> => {
          await app.performMenuItem("file.shareTurns");
          await card.waitForCondition<boolean>(`!!document.querySelector(${JSON.stringify(SHADE)})`, {
            timeoutMs: 6_000,
          });
          expect(await card.evalJS<number>(`window.__tug.shareMark("A", [0, 1])`)).toBe(2);
          await awaitShade(app);
        };
        // A completed Copy lowers the shade.
        const shadeLowered = (): Promise<boolean> =>
          card.waitForCondition<boolean>(`!document.querySelector(${JSON.stringify(SHADE)})`, { timeoutMs: 4_000 });
        await enterAtSend();

        // ── A. A PDF copies as the PDF beside its Markdown ─────────────────
        await previewAndDismiss(app, 15_000);
        await card.waitForCondition<boolean>(
          `window.__tug.shareState("A").lastArtifact?.format === "pdf"`,
          { timeoutMs: 4_000 },
        );
        paths.push(await artifactPath());
        setPasteboard(SENTINEL);
        await pressAction(app, "copy");
        const pdfDeadline = Date.now() + 4_000;
        while (readPasteboard() === SENTINEL && Date.now() < pdfDeadline) await Bun.sleep(100);
        const pdf = await readFacts();
        const pdfInfo = clipboardInfo();
        note(`at0823 pdf copy: ${JSON.stringify(pdf)} — ${pdfInfo.trim()}`);
        expect(pdfInfo, "the pasteboard holds a PDF").toContain("PDF");
        expect(pdf.htmlLength, "a PDF carries no HTML").toBe(0);
        expect(pdf.textHas[0], "the plain text is the Markdown").toBe(true);
        expect(readPasteboard()).toContain(PROMPT);
        await shadeLowered();

        // ── B. An image copies as a PNG beside its Markdown ────────────────
        await enterAtSend();
        await chooseFormat(app, "png");
        setPasteboard(SENTINEL);
        await pressAction(app, "copy");
        const pngDeadline = Date.now() + 15_000;
        while (!clipboardInfo().includes("PNGf") && Date.now() < pngDeadline) await Bun.sleep(100);
        const info = clipboardInfo();
        note(`at0823 image clipboard info: ${info.trim()}`);
        expect(info, "the pasteboard holds a PNG").toContain("«class PNGf»");
        expect((await app.windowState()).isKeyWindow, "no preview sheet stood before the copy").toBe(true);
        const png = await readFacts();
        expect(png.textHas[0], "the plain text is the Markdown").toBe(true);
        expect(png.htmlLength, "an image carries no HTML").toBe(0);
        await shadeLowered();

        // ── C. Share… shows the picker ──────────────────────────────────────
        // Over an image held for the selection: Image is the format Share
        // Turns used last, so the shade opens on it.
        await enterAtSend();
        await previewAndDismiss(app, 15_000);
        await card.waitForCondition<boolean>(
          `window.__tug.shareState("A").lastArtifact?.format === "png"`,
          { timeoutMs: 4_000 },
        );
        paths.push(await artifactPath());
        // Posted without awaiting: if the picker tracks a menu, the reply
        // arrives only after it closes, so the Escape goes once the reply
        // or a 2 s deadline arrives, and then the reply is awaited.
        await card.evalJS<null>(
          `(window.__at0823pick = undefined,
            window.__tug.sharePick("A").then(function (r) { window.__at0823pick = r; }),
            null)`,
        );
        const posted = Date.now();
        const early = Date.now() + 2_000;
        while (Date.now() < early && (await card.evalJS<string | null>(`window.__at0823pick ?? null`)) === null) {
          await Bun.sleep(100);
        }
        const answeredMs = Date.now() - posted;
        await app.nativeKey("Escape");
        await card.waitForCondition<boolean>(`window.__at0823pick !== undefined`, { timeoutMs: 4_000 });
        const pick = await card.evalJS<string | null>(`window.__at0823pick`);
        note(`at0823 share picker: ${pick} after ${answeredMs} ms`);
        expect(pick, "the host showed the picker").toBe("shown");

        // ── D. Rich Text copies as RTF beside its Markdown ─────────────────
        // The Escape that closed the picker lowered the shade too.
        await shadeLowered();
        await enterAtSend();
        await chooseFormat(app, "rtf");
        setPasteboard(SENTINEL);
        await pressAction(app, "copy");
        const rtfDeadline = Date.now() + 15_000;
        while (!clipboardInfo().includes("RTF") && Date.now() < rtfDeadline) await Bun.sleep(100);
        const rtfInfo = clipboardInfo();
        note(`at0823 rich text clipboard info: ${rtfInfo.trim()}`);
        expect(rtfInfo, "the pasteboard holds RTF").toContain("RTF");
        const rtf = await readFacts();
        expect(rtf.textHas[0], "the plain text is the Markdown").toBe(true);
        const rtfBytes = clipboardRtf();
        expect(rtfBytes.startsWith("{\\rtf"), "the flavour is RTF").toBe(true);
        expect(rtfBytes, "the RTF carries the prompt").toContain(PROMPT);
        expect(rtfBytes, "the chart's source is not in the text").not.toContain("tugchart");
        const archive = clipboardWebArchive();
        expect(archive, "the chart is a picture with its size").toMatch(
          /<img src="file:\/\/\/figure-1\.png" width="\d+" height="\d+"/,
        );
        await shadeLowered();
      } finally {
        await app.close();
        for (const path of paths) if (path !== "") rmSync(path, { force: true });
        if (projectDir !== "") rmSync(projectDir, { recursive: true, force: true });
      }
    },
    TEST_TIMEOUT_MS,
  );
});
