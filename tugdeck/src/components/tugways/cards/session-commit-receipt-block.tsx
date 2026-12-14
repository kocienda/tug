/**
 * `SessionCommitReceiptBlock` — the bespoke `/commit` command-block renderer
 * ([P08]). A committed `/commit` row lands in the transcript as a shell
 * exchange whose `output` is the server-formatted standard summary (S02); this
 * renderer parses that string and presents it as a commit receipt (up to three
 * message lines, sha badge, file + one combined ± count badge) instead of the
 * generic fenced `ShellExchangeBlock`.
 *
 * Registration is a side effect of importing this module — the matcher claims
 * trimmed commands that are `/commit` or start with `"/commit "`, so the same
 * row renders identically live and after a restore ([D111] shell-ledger
 * replay). Every display fact is parsed from the exchange row itself — the
 * `output` string plus the ledger-persisted `cwd` (the repo dir the commit
 * diff fetch resolves against) — so the live and restored rows are
 * pixel-identical; a parse miss falls back to the generic block so raw output
 * always renders.
 *
 * The receipt carries one fold: the chrome's header chevron, which folds the
 * message body and the file list away behind the identity line. It defaults
 * expanded.
 *
 * @module components/tugways/cards/session-commit-receipt-block
 */

import type React from "react";

import { CommitMessage } from "@/components/tugways/cards/commit-presentation";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useResponderChain } from "@/components/tugways/responder-chain-provider";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { useChangesetAll } from "@/lib/changeset-all-store";
import { markdownTextParts } from "@/components/tugways/tug-markdown-text";
import { CommitChangesList } from "@/components/tugways/cards/session-changes/changes-list";
import "@/components/tugways/cards/commit-presentation.css";
import {
  registerCommandBlock,
  type CommandBlockProps,
} from "./session-command-block-registry";
import type { ShellExchangeMessage } from "@/lib/code-session-store/types";
import { ShellExchangeBlock } from "./shell-exchange-block";
import { CommitReceiptChrome, splitCommitMessage } from "./commit-receipt-chrome";
import "./session-commit-receipt-block.css";

import {
  FILES_PREFIX,
  parseCommitReceipt,
  parseFilesLine,
  type CommitReceiptFile,
  type ParsedCommitReceipt,
} from "@/lib/commit-receipt";

// The parser lives in `lib/commit-receipt.ts`; re-exported as part of this
// block's vocabulary.
export { FILES_PREFIX, parseCommitReceipt, parseFilesLine };
export type { CommitReceiptFile, ParsedCommitReceipt };

export function SessionCommitReceiptBlock(props: CommandBlockProps): React.ReactElement {
  const parsed = parseCommitReceipt(props.message.output);
  if (parsed === null) {
    // Not an S02 summary — let the generic exchange block render raw output.
    return <ShellExchangeBlock {...props} />;
  }
  return (
    <CommitReceipt
      parsed={parsed}
      cwd={props.message.cwd}
      exchangeId={props.message.exchangeId}
    />
  );
}

/**
 * The parsed receipt: the commit's summary line over its file list. The block
 * owns its own whole-block fold — it wraps itself in
 * {@link ToolBlockHistoryCollapse}, which is what makes `BlockChrome` render
 * the header chevron on the far right — so the message body and the file list
 * can be folded away behind the identity line. It defaults EXPANDED: a landed
 * commit reads in full without a gesture, and collapsing is the reader's
 * choice. Keyed on the exchange id, so that choice survives a windowed remount
 * and a restore.
 */
function CommitReceipt({
  parsed,
  cwd,
  exchangeId,
}: {
  parsed: ParsedCommitReceipt;
  cwd: string;
  exchangeId: string;
}): React.ReactElement {
  // The push a landed commit now invites. The offer stands only while there is
  // something to push — `ahead > 0` on this receipt's own project — so a commit
  // already sent carries no button, and neither does one on a branch with no
  // upstream, where `ahead` is 0 and `/push` stays reachable by typing.
  //
  // The press takes the same path the shade's button does: the card's `/push`
  // surface, through the key card, so all three doors share one set of guards.
  const aggregate = useChangesetAll();
  const responderChain = useResponderChain();
  const ahead =
    aggregate.projects.find((p) => p.workspace_key === cwd)?.ahead ?? 0;
  const { sha, message, fileCount, added, removed, files } = parsed;
  // The header carries the subject — the message's first line — so it reads
  // like the Bash header's command line; the body (when there is one) follows
  // below it, above the file list.
  const { subject, body } = splitCommitMessage(message);
  // The push this landing invites, in the header's actions slot beside Copy —
  // where a block's own gesture belongs — rather than loose in the message
  // body. Expanded-state only, like every wrapper action there: a folded
  // receipt is the reader saying they are done with it, and the shade's button
  // and the typed `/push` both remain.
  const pushButton =
    ahead > 0 ? (
      <TugPushButton
        className="commit-receipt-push"
        size="xs"
        emphasis="outlined"
        role="action"
        data-testid="commit-receipt-push"
        onClick={(event) => {
          event?.stopPropagation();
          responderChain?.sendToKeyCard({
            action: TUG_ACTIONS.RUN_SLASH_COMMAND,
            value: { name: "push", args: "" },
            phase: "discrete",
          });
        }}
      >
        Push
      </TugPushButton>
    ) : null;
  return (
    <CommitReceiptChrome
      sha={sha}
      headline={subject}
      body={body}
      message={message}
      files={files}
      cwd={cwd}
      foldKey={exchangeId}
      rootSlot="commit-receipt-block"
      // The file count and diff stat as standard header result summaries —
      // the same pipe-sectioned ghost badges every tool block reports with.
      resultSummary={[
        { kind: "count", count: fileCount, noun: "file" },
        { kind: "diff", added, removed },
      ]}
      headerActions={pushButton}
    >
      {/* The message body reads exactly as it does in an expanded History
          row — same `.tugx-commit-message` scale — and sits ABOVE the file
          list, which can run arbitrarily long. Both fold together under the
          header chevron; expanded is the default. */}
      {body.length > 0 ? (
        <CommitMessage body={body} dataSlot="commit-receipt-detail" findable />
      ) : null}
      {/* The committed files as sha-backed changes rows ([P08]) — the same
          compact rows as the live list, each expanding into the committed
          hunks (lazy per-row `commit`-flavor fetch). `cwd` is the repo dir
          the `/commit` ran in — persisted in the ledger, so live and
          restored rows resolve the same workspace. */}
      {files.length > 0 ? (
        <CommitChangesList root={cwd} sha={sha} files={files} />
      ) : null}
    </CommitReceiptChrome>
  );
}

/**
 * The command-block matcher: claims a trimmed command that is exactly
 * `/commit` or carries an argument (`/commit <message>`). The ledger always
 * writes `/commit`; the argument form is defensive.
 */
export function matchesCommitReceipt(command: string): boolean {
  return command === "/commit" || command.startsWith("/commit ");
}

/**
 * The receipt's searchable text, in render order: the subject on the
 * identity line, then the message body as the markdown styler lays it out —
 * the two containers the block marks `data-tugx-findable`. An output this
 * block cannot parse falls through to `ShellExchangeBlock` — `null` says so,
 * and the index projects that row as the plain exchange it renders as.
 *
 * The file list is deliberately absent, on the refs block's terms: which
 * rows it shows is a fold state the index cannot observe, so counting them
 * would desync the badge from the paint the first time a reader folds one.
 */
export function commitReceiptFindParts(
  message: ShellExchangeMessage,
): string[] | null {
  const parsed = parseCommitReceipt(message.output);
  if (parsed === null) return null;
  const subject = parsed.message.split("\n", 1)[0] ?? "";
  const body = parsed.message
    .slice(subject.length)
    .replace(/^\n+/, "")
    .replace(/\s+$/, "");
  return [subject, ...markdownTextParts(body)];
}

// Registration happens at import time (the side-effect import in
// session-card-transcript.tsx loads it before the first resolve, [P08]).
registerCommandBlock("commit-receipt", matchesCommitReceipt, SessionCommitReceiptBlock, {
  // A commit rides the shell ledger, but the user typed no shell command: the
  // row is a git operation and its header says so.
  attribution: "git",
  findParts: commitReceiptFindParts,
});
