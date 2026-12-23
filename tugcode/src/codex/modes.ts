/**
 * modes — what each of Tug's permission modes asks of Codex.
 *
 * Codex has no permission mode. It has three settings that together decide
 * what a turn may do unasked: when it asks (`approvalPolicy`), what the
 * sandbox lets a command touch, and who answers an ask (`approvalsReviewer`).
 * Each of Tug's modes is one row of the three.
 *
 * No mode that writes has a sandbox, as Claude Code has none: Codex's own
 * blocks a commit, a worktree and `localhost`. Asking is what holds a turn
 * instead. `default`, `acceptEdits` and `auto` ask before everything, and the
 * engine answers what Claude Code would not have asked (`access.ts`).
 *
 * @module codex/modes
 */

/** When Codex asks before it acts. */
export type CodexApprovalPolicy = "untrusted" | "on-request" | "never";

/** What a command Codex runs may touch, as `thread/start` names it. */
export type CodexSandbox = "read-only" | "workspace-write" | "danger-full-access";

/** Who answers an ask: the person at the card, or Codex's own reviewer. */
export type CodexApprovalsReviewer = "user" | "auto_review";

export interface CodexModeRow {
  approvalPolicy: CodexApprovalPolicy;
  sandbox: CodexSandbox;
  approvalsReviewer: CodexApprovalsReviewer;
}

/** The mode a session runs in when none was named, the deck's own baseline. */
export const DEFAULT_CODEX_MODE = "default";

/**
 * Tug's modes on Codex. `default` and `acceptEdits` ask Tug before every
 * command and patch, and differ in what Tug answers; `plan` may read and
 * nothing else unasked; `bypassPermissions` asks nothing.
 *
 * `auto` asks before everything too, and a model judges what is not plainly
 * safe (`judge.ts`). It is asked in the hook, and Tug accepts the question
 * that follows a call it allowed. So a hook that fails leaves the user a
 * question, where under `never` it would let the call run. Codex's own
 * reviewer is not used: it is given only what Codex finds risky, and nothing
 * at all under `untrusted` (the capture's `review-*` probes).
 */
export const CODEX_MODES: Readonly<Record<string, CodexModeRow>> = {
  default: { approvalPolicy: "untrusted", sandbox: "danger-full-access", approvalsReviewer: "user" },
  acceptEdits: { approvalPolicy: "untrusted", sandbox: "danger-full-access", approvalsReviewer: "user" },
  plan: { approvalPolicy: "on-request", sandbox: "read-only", approvalsReviewer: "user" },
  auto: { approvalPolicy: "untrusted", sandbox: "danger-full-access", approvalsReviewer: "user" },
  bypassPermissions: { approvalPolicy: "never", sandbox: "danger-full-access", approvalsReviewer: "user" },
};

/** The modes in which Tug accepts a patch to the project's files unasked. */
export const EDIT_ACCEPTING_MODES: ReadonlySet<string> = new Set(["acceptEdits", "auto"]);

/**
 * The modes in which Tug accepts a plain read unasked. In `plan` a read runs
 * in the sandbox and is asked about only to leave it.
 */
export const READ_ACCEPTING_MODES: ReadonlySet<string> = new Set(["default", "acceptEdits", "auto"]);

/** The mode a session runs in: the one named, or `default` for one with no row. */
export function codexModeName(mode: string | undefined): string {
  return mode !== undefined && Object.hasOwn(CODEX_MODES, mode) ? mode : DEFAULT_CODEX_MODE;
}

/**
 * The row for a mode. A mode Codex has no row for (`dontAsk`, `delegate`, a
 * name from a newer deck) runs as `default`, the row that asks the most.
 */
export function codexModeRow(mode: string | undefined): CodexModeRow {
  return CODEX_MODES[codexModeName(mode)]!;
}

/** A sandbox as `turn/start` names it: an object keyed by `type`. */
export function sandboxPolicy(sandbox: CodexSandbox): { type: string } {
  switch (sandbox) {
    case "read-only":
      return { type: "readOnly" };
    case "workspace-write":
      return { type: "workspaceWrite" };
    case "danger-full-access":
      return { type: "dangerFullAccess" };
  }
}

/** The three settings a `turn/start` carries for a mode. */
export function turnModeParams(mode: string | undefined): {
  approvalPolicy: CodexApprovalPolicy;
  sandboxPolicy: { type: string };
  approvalsReviewer: CodexApprovalsReviewer;
} {
  const row = codexModeRow(mode);
  return {
    approvalPolicy: row.approvalPolicy,
    sandboxPolicy: sandboxPolicy(row.sandbox),
    approvalsReviewer: row.approvalsReviewer,
  };
}
