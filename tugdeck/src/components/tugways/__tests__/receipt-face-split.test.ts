/**
 * The receipt face split — the shade stays mono, a receipt reads as prose.
 *
 * The History shade's compact rows are mono. A message about to land and the
 * transcript's `/commit`, `/push` and `/arc-join` receipts read in the
 * proportional face, or a receipt's English stands in a terminal face and the
 * commit atom's `font-family: inherit` is defeated
 * (`tuglaws/entity-presentation.md`: the pill reads as the ink around it does).
 *
 * The shades take their face from a scope class and the receipts from type
 * roles (`tuglaws/transcript-type.md`), so an edit to the shade cannot
 * silently re-break the receipt beside it. This test holds the split's halves:
 *
 *   - `.tugx-commit` publishes the MONO face for the subject and the message.
 *   - `.tugx-commit-receipt` publishes the PROPORTIONAL face for both.
 *   - The stamp stays mono with tabular figures, and an author's `code` run
 *     inside a message body stays mono.
 *   - Every receipt's sentence is a `line` and every receipt's message is typed
 *     by role, and no receipt sheet sets a family of its own.
 *
 * It is a pure read of the CSS and TSX text: no DOM, no cascade. What it can
 * prove is that the declarations say what the split needs them to say.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "bun:test";

const TUGDECK = join(dirname(fileURLToPath(import.meta.url)), "../../../..");

function read(rel: string): string {
  return readFileSync(join(TUGDECK, rel), "utf8");
}

const PRESENTATION_CSS = read("src/components/tugways/cards/commit-presentation.css");
const COMMIT_RECEIPT_CSS = read(
  "src/components/tugways/cards/session-commit-receipt-block.css",
);
const RECEIPT_HEADER_CSS = read("src/components/tugways/cards/receipt-header.css");
const RECEIPT_HEADER_TSX = read("src/components/tugways/cards/receipt-header.tsx");
const PUSH_RECEIPT_TSX = read("src/components/tugways/cards/session-push-receipt-block.tsx");
const JOIN_RECEIPT_CSS = read(
  "src/components/tugways/cards/session-join-receipt-block.css",
);
const COMMIT_RECEIPT_TSX = read(
  "src/components/tugways/cards/session-commit-receipt-block.tsx",
);
const JOIN_RECEIPT_TSX = read(
  "src/components/tugways/cards/session-join-receipt-block.tsx",
);
// The commit and join receipts share their chrome through this one component.
const COMMIT_RECEIPT_CHROME_TSX = read(
  "src/components/tugways/cards/commit-receipt-chrome.tsx",
);

/** The body of the first rule whose selector list is exactly `selector`. */
function ruleBody(css: string, selector: string): string {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const re = new RegExp(
    `(^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`,
    "m",
  );
  const m = re.exec(stripped);
  if (m === null) throw new Error(`no rule for \`${selector}\``);
  return m[2];
}

/** The declared value of `prop` inside a rule body, or `null`. */
function decl(body: string, prop: string): string | null {
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:([^;]*)`, "m");
  const m = re.exec(body);
  return m === null ? null : m[1].trim();
}

describe("the scale publishes the shade's mono face", () => {
  const scope = ruleBody(PRESENTATION_CSS, ".tugx-commit");

  test("the subject and the message body are mono", () => {
    expect(decl(scope, "--tugx-commit-subject-font")).toBe(
      "var(--tug-font-family-mono)",
    );
    expect(decl(scope, "--tugx-commit-message-font")).toBe(
      "var(--tug-font-family-mono)",
    );
  });

  test("the stamp is mono, and the stamp cell stacks its figures", () => {
    expect(decl(scope, "--tugx-commit-stamp-font")).toBe(
      "var(--tug-font-family-mono)",
    );
    const stamp = ruleBody(PRESENTATION_CSS, ".tugx-commit-stamp");
    expect(decl(stamp, "font-family")).toBe("var(--tugx-commit-stamp-font)");
    expect(decl(stamp, "font-variant-numeric")).toBe("tabular-nums");
  });
});

describe("the receipt scope publishes the proportional face", () => {
  const receipt = ruleBody(PRESENTATION_CSS, ".tugx-commit-receipt");

  test("the subject and the message body are sans", () => {
    expect(decl(receipt, "--tugx-commit-subject-font")).toBe(
      "var(--tug-font-family-sans)",
    );
    expect(decl(receipt, "--tugx-commit-message-font")).toBe(
      "var(--tug-font-family-sans)",
    );
  });

  test("the receipt scope restates no stamp face — the stamp is mono everywhere", () => {
    expect(decl(receipt, "--tugx-commit-stamp-font")).toBeNull();
  });
});

describe("a message about to land reads at the reading size", () => {
  const landing = ruleBody(PRESENTATION_CSS, ".tugx-commit-landing .tugx-commit-message");

  test("the landing scope raises the subject and the well to md and touches nothing else", () => {
    // What the user is about to sign reads at the size they would write it,
    // the composer's — subject and message alike.
    const scope = ruleBody(PRESENTATION_CSS, ".tugx-commit-landing");
    expect(decl(scope, "--tugx-commit-subject-size")).toBe("var(--tug-font-size-md)");
    expect(decl(scope, "--tugx-commit-subject-font")).toBeNull();
    expect(decl(landing, "--tugx-commit-message-size")).toBe("var(--tug-font-size-md)");
    expect(decl(landing, "--tugx-commit-message-font")).toBeNull();
  });

  test("the arc's brief wears it on both of its message wells", () => {
    const brief = read("src/components/tugways/cards/session-changes/session-changes-arc-brief.tsx");
    expect(brief.match(/tugx-commit-receipt tugx-commit-landing/g)?.length).toBe(2);
  });
});

describe("a body with no role reads its face from whichever scope is above it", () => {
  const message = ruleBody(PRESENTATION_CSS, ".tugx-commit-message:where(:not([data-type-role]))");

  test("the family is the token, with mono for a well under no scope", () => {
    expect(decl(message, "font-family")).toBe(
      "var(--tugx-commit-message-font, var(--tug-font-family-mono))",
    );
  });

  test("the well restates the size and the leading but never the face", () => {
    // Restating the face inside the well would cut the receipt scope off from
    // the one value it exists to set.
    expect(decl(message, "--tugx-commit-message-size")).not.toBeNull();
    expect(decl(message, "--tugx-commit-message-font")).toBeNull();
  });

  test("an author's backticked run keeps the code face", () => {
    const code = ruleBody(PRESENTATION_CSS, ".tugx-commit-message code");
    expect(decl(code, "font-family")).toBe("var(--tug-font-family-mono)");
  });
});

describe("the receipt surfaces take the face from their roles", () => {
  test("each receipt subject is a line in words, never a literal", () => {
    // The identity line is one shared component that every landing receipt's
    // header mounts; the join's `arc → base` line is its own.
    expect(RECEIPT_HEADER_TSX).toContain('data-type-role="line"');
    expect(JOIN_RECEIPT_TSX).toMatch(/<span data-type-role="aside"[^>]*>\s*\{arc\} → \{base\}/);
    expect(COMMIT_RECEIPT_CHROME_TSX).toContain('<ReceiptHeader className="commit-receipt-header">');
    expect(COMMIT_RECEIPT_TSX).toContain("<CommitReceiptChrome");
    expect(JOIN_RECEIPT_TSX).toContain("<CommitReceiptChrome");
    expect(JOIN_RECEIPT_TSX).toContain('<ReceiptHeader className="join-receipt-header">');
  });

  test("no receipt sheet sets a family", () => {
    for (const css of [COMMIT_RECEIPT_CSS, JOIN_RECEIPT_CSS, RECEIPT_HEADER_CSS]) {
      expect(css.replace(/\/\*[\s\S]*?\*\//g, "")).not.toContain("font-family");
    }
  });

  test("every receipt's message is typed by role", () => {
    // The commit's, the push's, and the join file's two: the landing commit
    // and the discard.
    for (const [tsx, messages] of [
      [COMMIT_RECEIPT_TSX, 1],
      [PUSH_RECEIPT_TSX, 1],
      [JOIN_RECEIPT_TSX, 2],
    ] as const) {
      const mounts = tsx.match(/<CommitMessage\b[^>]*\/>/g) ?? [];
      expect(mounts).toHaveLength(messages);
      for (const mount of mounts) expect(mount).toMatch(/\btyped\b/);
    }
  });
});
