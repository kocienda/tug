/**
 * What a call did, by its tool and its command.
 */

import { describe, expect, test } from "bun:test";

import { callKind, commandKind } from "../call-kind";

type Call = Parameters<typeof callKind>[0];

const call = (toolName: string, input: unknown, status: Call["status"] = "done"): Call => ({
  toolName,
  toolUseId: "toolu_1",
  input,
  status,
});

/** Every command of a list, with the kind it came out as, so a miss names itself. */
const kinds = (commands: readonly string[]): string[] => commands.map((one) => `${commandKind(one)}: ${one}`);
const all = (kind: string, commands: readonly string[]): string[] => commands.map((one) => `${kind}: ${one}`);

describe("commandKind", () => {
  test("checks", () => {
    const commands = [
      "bun test", "bun test src/lib 2>&1 | tail -3", "bun --cwd tugdeck test", "bun run test:unit", "bun run --cwd web lint",
      "bunx tsc --noEmit", "npx --yes tsc", "npx eslint@9 src", "bunx vite build", "bunx eslint src", "npx oxlint",
      "bunx vitest run", "tsc -p .", "web/node_modules/.bin/oxlint src",
      "cargo test", "cargo nextest run -p tugcast", "cargo +nightly clippy", "cargo check", "cargo build", "cargo fmt --check",
      "cargo --manifest-path a/Cargo.toml test",
      "npm test", "npm run build", "pnpm lint", "yarn typecheck", "pnpm exec tsc",
      "just test-rust", "just lint-audit", "just ci", "just app-test at1.test.ts", "just app-test-build", "make -C web check",
      "pytest -q", "python3 -m pytest", "ruff check .", "mypy src", "go test ./...", "go build", "go vet", "swift test",
      "swift build", "xcodebuild -scheme Tug",
      "tugtool test run --suite a --kind tap -- ./x", "tugtool arc verify a", "tugtool plan lint a",
      "tugtool file probe --patch p.diff -- just app-test a", "timeout 60 bun test", "CI=1 bun test > out.txt 2>&1",
      "cd web && FOO=1 bun test", "for f in a b; do bun test $f; done", "prettier --check .",
    ];
    expect(kinds(commands)).toEqual(all("check", commands));
  });

  test("edits", () => {
    const commands = [
      "tugtool file edit <<'EOF'\nfile a.ts\n  replace \"a > b\" with \"bun test\"\nEOF",
      "tugtool file rm a.md", "tugtool file run -- just fmt", "tugedit < p", "sed -i '' 's/a/b/' f", "sed -Ei.bak s/a/b/ f",
      "perl -pi -e 's/a/b/' f", "bunx prettier --write .", "rustfmt src/a.rs", "cargo fmt", "bunx eslint --fix src",
      "ruff format", "biome check --write", "cat a; tugtool file mv a b", "tugtool file probe --patch p -- sed -i s/a/b/ f",
    ];
    expect(kinds(commands)).toEqual(all("edit", commands));
  });

  test("looks", () => {
    const commands = [
      "cat a", "head -5 a", "tail a", "less a", "ls -la", "find . -name '*.ts'", "grep -rn x .", "rg x 2>/dev/null",
      "sed -n 1,20p a", "awk '{print $1}' a", "wc -l a", "file a", "stat a", "tree", "diff a b", "jq . a", "which bun", "pwd",
      "git status", "git -C ../x log --oneline", "git diff", "git show HEAD", "git blame a", "git ls-files", "git rev-parse HEAD",
      "git grep x", "git branch", "git branch -a", "git branch --contains abc", "git stash list", "git --no-pager log",
      "tugtool arc show a", "tugtool cycle list", "tugtool sketch find a", "tugtool plan status a --json", "tugtool arc config",
      "tugtool arc documents a", "tugtool work open", "tugtool test last --failures", "tugtool arc commit --help",
      "cd a && cat b | sort | uniq -c", "echo '=='; cat a", "for f in a b; do sed -n 1p $f; done", "find . | xargs grep x",
      "ls a 2>/dev/null || true", "/usr/bin/git status",
      "sort -k 2 a", "uniq -f 1 a", "xxd -l 64 a", "tree -L 2 src",
    ];
    expect(kinds(commands)).toEqual(all("read", commands));
  });

  test("records", () => {
    const commands = [
      "tugtool arc commit a --message 'x' --json <<'EOF'\n{\"summary\":\"bun test\"}\nEOF",
      "tugtool arc step a done 1 --commit abc", "tugtool arc mark a audited", "tugtool arc record a", "tugtool arc bind a",
      "tugtool plan stamp a", "tugtool commit --paths a", "tugtool draft set --message x",
      "tugtool sketch record a", "tugtool brief record a.md", "tugtool cycle queue a", "tugtool spike tried a", "tugtool checklist check a 1",
      "cd a && tugtool arc step a start 1 --through 3; git status --short", "tugtool arc commit a --message m | tail -3",
    ];
    expect(kinds(commands)).toEqual(all("record", commands));
  });

  test("everything else stands apart", () => {
    const commands = [
      "tugtool chart commits", "tugtool chart commits && bun test", "git push", "git commit -m x && bun test", "git branch new",
      "git tag v1", "cat a > b", "echo x > f", "git log >> log.txt", "tugtool arc step a done 1 > log",
      "node script.js", "python3 - <<'EOF'\nprint(1)\nEOF", "find . -delete", "find . -exec rm {} +", "ls | xargs rm",
      "cat a | sh", "cat a; ./run", "npm install", "npm ci", "bun run dev", "cargo run", "just dev", "tugtool arc replay a",
      "sort -o a a", "cat a | sort -uo b", "sort --output=b a", "uniq a b", "xxd -r a b", "tree -o a", "git diff --output=a",
      "cd a", "sleep 5", "echo done", "", "case $x in a) ls;; esac", "(cd a && ls)",
    ];
    expect(kinds(commands)).toEqual(all("other", commands));
  });

  test("the strongest part of a compound command names it", () => {
    expect(commandKind("cat a; tugtool file edit < p; bun test")).toBe("check");
    expect(commandKind("cat a; tugtool arc commit a; tugtool file rm b")).toBe("edit");
    expect(commandKind("cat a; tugtool arc commit a; ./other")).toBe("other");
  });
});

describe("callKind", () => {
  test("most tools say it by name", () => {
    for (const tool of ["Read", "Grep", "Glob", "LS", "WebFetch", "WebSearch"]) expect(callKind(call(tool, {}, "pending"))).toBe("read");
    for (const tool of ["Agent", "AskUserQuestion", "TaskCreate", "mcp__x__y"]) expect(callKind(call(tool, {}, "pending"))).toBe("other");
  });

  test("an edit is one unless it writes an arc's documents", () => {
    for (const tool of ["Edit", "MultiEdit", "Write"]) {
      expect(callKind(call(tool, { file_path: "/p/src/a.ts" }))).toBe("edit");
      expect(callKind(call(tool, { file_path: "/p/.tug/arcs/a/baseline.md" }))).toBe("record");
    }
    expect(callKind(call("NotebookEdit", { notebook_path: "a.ipynb" }))).toBe("edit");
    expect(callKind(call("Edit", { file_path: "/p/.tug/worktrees/a/src/b.ts" }))).toBe("edit");
    expect(callKind(call("Write", { file_path: ".tug/arcs/a/tasks.md" }))).toBe("record");
    expect(callKind(call("Write", { file_path: "/p/.tug/worktrees/a/.tug/arcs/b/plan.md" }))).toBe("record");
  });

  test("waits for its input, and settles as other when none came", () => {
    for (const tool of ["Bash", "Edit", "Write"]) {
      expect(callKind(call(tool, {}, "pending"))).toBeNull();
      expect(callKind(call(tool, {}, "pending"), true)).toBe("other");
      expect(callKind(call(tool, {}, "error"))).toBe("other");
    }
    expect(callKind(call("Bash", { command: "ls" }, "pending"))).toBe("read");
  });

  test("reads past the mark an older hook wrote", () => {
    expect(callKind(call("Bash", { command: "# tug-call: toolu_1\nbun test" }))).toBe("check");
  });
});
