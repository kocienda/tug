/**
 * A prompt offer's text: paragraphs joined, structure kept, and the project
 * its fence names.
 */

import { describe, expect, test } from "bun:test";
import { parsePromptFenceInfo, reflowPrompt } from "../prompt-offer-text";

describe("reflowPrompt", () => {
  test("joins the lines of a hard-wrapped paragraph at one space", () => {
    expect(reflowPrompt("one two\nthree four\nfive")).toBe("one two three four five");
  });

  test("keeps blank lines between paragraphs", () => {
    expect(reflowPrompt("a\nb\n\nc\nd\n\n\ne")).toBe("a b\n\nc d\n\n\ne");
  });

  test("trims the whitespace at a join and normalises CRLF", () => {
    expect(reflowPrompt("one \r\n   two\r\nthree")).toBe("one two three");
  });

  test("starts every list item on its own line and joins its wrapped text", () => {
    const text = ["Do this:", "- first item that", "  wraps here", "- second", "* third", "+ fourth", "1. fifth", "   wrapped", "2) sixth"].join("\n");
    expect(reflowPrompt(text)).toBe(
      ["Do this:", "- first item that wraps here", "- second", "* third", "+ fourth", "1. fifth wrapped", "2) sixth"].join("\n"),
    );
  });

  test("keeps nested list items nested", () => {
    const text = ["- outer", "  - inner that", "    wraps", "- next"].join("\n");
    expect(reflowPrompt(text)).toBe(["- outer", "  - inner that wraps", "- next"].join("\n"));
  });

  test("keeps an indented paragraph under a list item as its own paragraph", () => {
    const text = ["- item", "", "    more about the", "    item", "", "after"].join("\n");
    expect(reflowPrompt(text)).toBe(["- item", "", "    more about the item", "", "after"].join("\n"));
  });

  test("keeps headings, rules, quotes and table rows on their own lines", () => {
    const text = ["# Title", "body", "wrapped", "---", "> quoted", "> lines", "| a | b |", "| - | - |", "## Next", "text"].join("\n");
    expect(reflowPrompt(text)).toBe(
      ["# Title", "body wrapped", "---", "> quoted", "> lines", "| a | b |", "| - | - |", "## Next", "text"].join("\n"),
    );
  });

  test("keeps a setext underline under its heading text", () => {
    expect(reflowPrompt("Heading\n=======\nbody")).toBe("Heading\n=======\nbody");
  });

  test("keeps a hard break the author wrote", () => {
    expect(reflowPrompt("line one  \nline two\nline three")).toBe("line one  \nline two line three");
    expect(reflowPrompt("line one\\\nline two")).toBe("line one\\\nline two");
  });

  test("keeps the inside of a nested code fence exactly as written", () => {
    const text = ["Run this:", "```bash", "cd tugdeck", "bun test src/lib", "```", "then", "report."].join("\n");
    expect(reflowPrompt(text)).toBe(["Run this:", "```bash", "cd tugdeck", "bun test src/lib", "```", "then report."].join("\n"));
  });

  test("closes a fence only on a matching fence at least as long", () => {
    const text = ["````md", "```ts", "a", "b", "```", "````", "c", "d"].join("\n");
    expect(reflowPrompt(text)).toBe(["````md", "```ts", "a", "b", "```", "````", "c d"].join("\n"));
    const tilde = ["~~~", "x", "```", "y", "~~~", "z"].join("\n");
    expect(reflowPrompt(tilde)).toBe(tilde);
  });

  test("keeps the rest of the text as written when a fence never closes", () => {
    const text = ["intro", "```", "a", "b"].join("\n");
    expect(reflowPrompt(text)).toBe(text);
  });

  test("keeps an indented code block after a blank line", () => {
    const text = ["Example:", "", "    let a = 1;", "    let b = 2;", "", "done", "here"].join("\n");
    expect(reflowPrompt(text)).toBe(["Example:", "", "    let a = 1;", "    let b = 2;", "", "done here"].join("\n"));
  });

  test("joins a line that starts with a placeholder in angle brackets", () => {
    expect(reflowPrompt("open the arc called\n<name> and read it")).toBe("open the arc called <name> and read it");
  });

  test("leaves text that is already one line per paragraph unchanged", () => {
    const text = "First paragraph, written whole.\n\n- one\n- two\n\nLast.";
    expect(reflowPrompt(text)).toBe(text);
    expect(reflowPrompt(reflowPrompt(text))).toBe(text);
  });

  test("reflows a prompt shaped like the one in the report", () => {
    const text = [
      "In `/Users/me/src/eucit`, read `notes/fold-rail.txt` and the code it cites. The fold rail",
      "drops its last row when the window is narrower than the rail's minimum width, and the brief",
      "says why.",
      "",
      "Then:",
      "- check whether `src/rail/fold.ts` still measures the row before the window resizes, and if it",
      "  does, move the measurement after the resize;",
      "- run the rail's tests:",
      "",
      "  ```bash",
      "  bun test src/rail",
      "  ```",
      "",
      "Report what you changed and what the tests said, in two or three sentences. Do not commit",
      "anything.",
    ].join("\n");
    expect(reflowPrompt(text)).toBe(
      [
        "In `/Users/me/src/eucit`, read `notes/fold-rail.txt` and the code it cites. The fold rail drops its last row when the window is narrower than the rail's minimum width, and the brief says why.",
        "",
        "Then:",
        "- check whether `src/rail/fold.ts` still measures the row before the window resizes, and if it does, move the measurement after the resize;",
        "- run the rail's tests:",
        "",
        "  ```bash",
        "  bun test src/rail",
        "  ```",
        "",
        "Report what you changed and what the tests said, in two or three sentences. Do not commit anything.",
      ].join("\n"),
    );
  });
});

describe("parsePromptFenceInfo", () => {
  test("names no project when the fence says nothing", () => {
    expect(parsePromptFenceInfo("tugprompt")).toEqual({ project: null });
    expect(parsePromptFenceInfo("")).toEqual({ project: null });
    expect(parsePromptFenceInfo(null)).toEqual({ project: null });
    expect(parsePromptFenceInfo(undefined)).toEqual({ project: null });
  });

  test("reads a bare absolute path", () => {
    expect(parsePromptFenceInfo("tugprompt project=/work/eucit")).toEqual({ project: "/work/eucit" });
    expect(parsePromptFenceInfo("project=/work/eucit")).toEqual({ project: "/work/eucit" });
  });

  test("reads a quoted path with a space in it", () => {
    expect(parsePromptFenceInfo('tugprompt project="/work/my app"')).toEqual({ project: "/work/my app" });
    expect(parsePromptFenceInfo("tugprompt project='/work/my app'")).toEqual({ project: "/work/my app" });
  });

  test("drops a trailing slash, but keeps the root", () => {
    expect(parsePromptFenceInfo("tugprompt project=/work/eucit/")).toEqual({ project: "/work/eucit" });
    expect(parsePromptFenceInfo("tugprompt project=/")).toEqual({ project: "/" });
  });

  test("names nothing for a relative path", () => {
    expect(parsePromptFenceInfo("tugprompt project=eucit")).toEqual({ project: null });
    expect(parsePromptFenceInfo("tugprompt project=~/eucit")).toEqual({ project: null });
  });

  test("ignores other attributes and reads the key without regard to case", () => {
    expect(parsePromptFenceInfo("tugprompt title=x PROJECT=/a other=y")).toEqual({ project: "/a" });
  });
});
