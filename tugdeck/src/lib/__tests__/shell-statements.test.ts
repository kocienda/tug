/**
 * shell-statements — a command set out a statement a line, and left alone
 * where the split does not follow it.
 */

import { describe, expect, test } from "bun:test";

import { shellPipelines, shellStatements } from "../shell-statements";

const lines = (...rows: string[]): string => rows.join("\n");


/** The pipelines of a command, each as its commands' words; `>` marks one that writes a file. */
const words = (command: string): string[][] | null =>
  shellPipelines(command)?.map((pipeline) =>
    pipeline.map((one) => [...one.words, ...(one.writes ? [">"] : [])].join(" ")),
  ) ?? null;

describe("shellPipelines", () => {
  test("breaks at every operator, and keeps a pipeline together", () => {
    expect(words("cd web && bun test || exit 1; ls & pwd\ndate")).toEqual([
      ["cd web"], ["bun test"], ["exit 1"], ["ls"], ["pwd"], ["date"],
    ]);
    expect(words("cat a | sort |& uniq -c")).toEqual([["cat a", "sort", "uniq -c"]]);
    expect(words("make &&\n  make install")).toEqual([["make"], ["make install"]]);
  });

  test("a quoted operator is part of its word", () => {
    expect(words(`rg "a && b | c" src; echo 'x;y' a\\;b`)).toEqual([["rg a && b | c src"], ["echo x;y a;b"]]);
    expect(shellPipelines(`rg "a b" src`)?.[0][0].words).toEqual(["rg", "a b", "src"]);
    expect(words(`echo "$(git log | head -1; date)"`)).toEqual([["echo $(git log | head -1; date)"]]);
  });

  test("a loop and an if give the commands they run", () => {
    expect(words("for f in a b; do cat $f | wc -l; done")).toEqual([["cat $f", "wc -l"]]);
    expect(words("if ! test -e a; then ls; else pwd; fi")).toEqual([["test -e a"], ["ls"], ["pwd"]]);
    expect(words("while read -r x; do echo $x; done < in.txt > out.txt")).toEqual([["read -r x"], ["echo $x"], [">"]]);
  });

  test("a here-document's body is not words, and what follows it is", () => {
    expect(words("tugtool file edit <<'EOF' && bun test\nrm -rf / && true\nEOF\nls")).toEqual([
      ["tugtool file edit"], ["bun test"], ["ls"],
    ]);
  });

  test("tells a file written from a stream joined or thrown away", () => {
    expect(words("make >&2 2>&1; run 2>/dev/null; a &>/dev/null; b <in")).toEqual([
      ["make"], ["run"], ["a"], ["b"],
    ]);
    expect(words("a > f; b 2>>f; c &>f; d >& f")).toEqual([["a >"], ["b >"], ["c >"], ["d >"]]);
  });

  test("leaves comments out", () => {
    expect(words("# look; first\nls # then | stop")).toEqual([["ls"]]);
    expect(words("# only a comment")).toEqual([]);
  });

  test("is null for what the split does not follow, and for a subshell", () => {
    for (const command of ["case $x in a) ls;; esac", "ls; done", "(cd a && ls)", "if (cd a); then ls; fi"]) {
      expect(shellPipelines(command)).toBeNull();
    }
  });
});

describe("shellStatements", () => {
  test("a command of one statement is itself", () => {
    for (const command of ["", "ls", "git status --short", "make 2>&1 | tail -3", "a && b || c"]) {
      expect(shellStatements(command)).toBe(command);
    }
  });

  test("breaks at ; and & between statements", () => {
    expect(shellStatements("cd web; serve --quiet & P=$!; sleep 1")).toBe(
      lines("cd web", "serve --quiet &", "P=$!", "sleep 1"),
    );
  });

  test("a redirect's & is not a break", () => {
    expect(shellStatements("make >&2 2>&1; run &>log; cat <&3")).toBe(lines("make >&2 2>&1", "run &>log", "cat <&3"));
  });

  test("indents a loop, an if and a function", () => {
    expect(shellStatements('for i in 1 2; do echo "$i"; done | sort')).toBe(
      lines("for i in 1 2; do", '  echo "$i"', "done | sort"),
    );
    expect(shellStatements("if a; then b; elif c; then d; else e; fi")).toBe(
      lines("if a; then", "  b", "elif c; then", "  d", "else", "  e", "fi"),
    );
    expect(shellStatements("q() { a; b; }; q")).toBe(lines("q() {", "  a", "  b", "}", "q"));
    expect(shellStatements("test -e x && { a; b; }")).toBe(lines("test -e x && {", "  a", "  b", "}"));
  });

  test("a reserved word that is an argument opens nothing", () => {
    expect(shellStatements("echo do then done; ls {a,b}")).toBe(lines("echo do then done", "ls {a,b}"));
  });

  test("quotes, substitutions and subshells are carried whole", () => {
    for (const command of [
      "echo 'a; b & c'",
      'echo "a; $(b; c "d;e") & f"',
      "(cd x; make)",
      "x=$(a; b)",
      "x=`a; b`",
      "x=(a b)",
      "echo ${x:-a;b}",
      "echo a\\;b",
      "echo $'it\\'s; fine'",
    ]) {
      expect(shellStatements(command)).toBe(command);
    }
  });

  test("a comment runs to its line's end", () => {
    expect(shellStatements("a # it's; not a break\nb; c")).toBe(lines("a # it's; not a break", "", "b", "c"));
    expect(shellStatements("echo a#b; c")).toBe(lines("echo a#b", "c"));
  });

  test("a here-document's line and body are carried as they were written", () => {
    const command = lines("cat <<'EOF' > out; echo a", "  one; two", "", "it's", "EOF", "b");
    expect(shellStatements(command)).toBe(command);
    expect(shellStatements(lines("a; cat <<-EOF", "\tx; y", "\tEOF", "b"))).toBe(
      lines("a", "cat <<-EOF", "\tx; y", "\tEOF", "", "b"),
    );
  });

  test("a long statement breaks after its operators, a short one does not", () => {
    const long = `${"a".repeat(50)} | ${"b".repeat(50)} && c`;
    expect(shellStatements(long)).toBe(lines(`${"a".repeat(50)} |`, `  ${"b".repeat(50)} &&`, "  c"));
  });

  test("a command already set out by its author is unchanged", () => {
    const command = lines(
      "for page in intro install; do",
      '  curl -sf "https://docs.example/$page" \\',
      '      -o "out/$page.html"',
      "done",
      "",
      "ls -la out",
    );
    expect(shellStatements(command)).toBe(command);
  });

  test("what it does not follow comes back unchanged", () => {
    for (const command of [
      "case $x in a) b;; c) d;; esac; e",
      "done; a",
      "x=$(cat <<EOF\n)\nEOF\n); b",
      "a; )",
    ]) {
      expect(shellStatements(command)).toBe(command);
    }
  });

  test("a command still arriving is set out as far as it goes", () => {
    expect(shellStatements('a; for i in 1; do echo "b; c')).toBe(lines("a", "for i in 1; do", '  echo "b; c'));
  });
});
