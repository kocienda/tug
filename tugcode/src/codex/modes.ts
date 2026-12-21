/**
 * modes — what each of Tug's permission modes asks of Codex.
 *
 * Codex has no permission mode. It has three settings that together decide
 * what a turn may do unasked: when it asks (`approvalPolicy`), what the
 * sandbox lets a command touch, and who answers an ask (`approvalsReviewer`).
 * Each of Tug's modes is one row of the three, and the rows were run against
 * `codex` 0.179.0 before they were written down here.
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
 * Tug's modes on Codex. `default` asks before every command and patch;
 * `acceptEdits` and `auto` ask only to leave the workspace sandbox, and under
 * `auto` Codex's reviewer answers; `plan` may read and nothing else unasked;
 * `bypassPermissions` asks nothing and is not sandboxed.
 */
export const CODEX_MODES: Readonly<Record<string, CodexModeRow>> = {
  default: { approvalPolicy: "untrusted", sandbox: "workspace-write", approvalsReviewer: "user" },
  acceptEdits: { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "user" },
  plan: { approvalPolicy: "on-request", sandbox: "read-only", approvalsReviewer: "user" },
  auto: { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "auto_review" },
  bypassPermissions: { approvalPolicy: "never", sandbox: "danger-full-access", approvalsReviewer: "user" },
};

/**
 * The row for a mode. A mode Codex has no row for (`dontAsk`, `delegate`, a
 * name from a newer deck) runs as `default`, the row that asks the most.
 */
export function codexModeRow(mode: string | undefined): CodexModeRow {
  const row = mode === undefined ? undefined : CODEX_MODES[mode];
  return row ?? CODEX_MODES[DEFAULT_CODEX_MODE]!;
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
