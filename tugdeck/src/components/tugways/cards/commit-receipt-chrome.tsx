/**
 * commit-receipt-chrome — the chrome a receipt for a landed commit wears.
 *
 * The commit receipt and the join receipt each name one commit on the base,
 * and both wrote the same frame by hand: a whole-block fold that defaults
 * expanded, a receipt-variant `BlockChrome` in the commit receipt's prose
 * face, and an identity line of the commit's atom (raising the commit's card,
 * with the History rows' identity menu on its right-click) beside the
 * subject, annotated like the Bash header's command line. This component is
 * that frame. Each receipt keeps what is its own: its fold key, its slot, its
 * result badges, its header actions and its body.
 *
 * The push receipt is not built on it: its identity line leads with the route
 * and carries the atom of the sha the upstream now points at, with no menu,
 * so its header is a different shape.
 *
 * Composition, not re-implementation ([L19], [L20]): every part is the commit
 * presentation's own component, and nothing here reaches inside their slots.
 *
 * @module components/tugways/cards/commit-receipt-chrome
 */

import type React from "react";

import { TugCommitShaText } from "@/components/tugways/tug-commit-sha-text";
import {
  useCommitIdentityMenu,
  type CommitIdentityMenuOptions,
} from "@/components/tugways/cards/commit-identity-menu";
import { requestCommitCard } from "@/lib/open-commit-in-card";
import { useAnnotatedElement } from "@/components/tugways/annotation-scope";
import { useCardId } from "@/components/tugways/use-card-state-preservation";
import { BlockChrome } from "../blocks/block-chrome";
import { ToolBlockHistoryCollapse } from "../blocks/collapse-context";
import type { ToolResultSummary } from "../blocks/tool-result-summary";
import "@/components/tugways/cards/commit-presentation.css";
import { ReceiptHeader, ReceiptHeaderText } from "./receipt-header";

/** A commit message split into its subject line and the body after it. */
export function splitCommitMessage(message: string): { subject: string; body: string } {
  const subject = message.split("\n", 1)[0];
  const body = message.slice(subject.length).replace(/^\n+/, "").replace(/\s+$/, "");
  return { subject, body };
}

/** Props for {@link CommitReceiptChrome}. */
export interface CommitReceiptChromeProps {
  /** The landed commit. */
  sha: string;
  /** The line beside the atom: the subject, or the receipt's fallback. */
  headline: string;
  /** The message body below the subject, for the identity menu. */
  body: string;
  /** The full message, for Copy. */
  message: string;
  /** The files the commit changed, for the identity menu. */
  files: NonNullable<CommitIdentityMenuOptions["commit"]["files"]>;
  /** The repository the commit landed in. */
  cwd: string;
  /** The key the receipt's fold is saved under. */
  foldKey: string;
  /** The chrome's root slot. */
  rootSlot: string;
  /** The header's result badges. */
  resultSummary: ToolResultSummary | readonly ToolResultSummary[];
  /** The receipt's own header actions, beside Copy. */
  headerActions?: React.ReactNode;
  /** The receipt's body. */
  children?: React.ReactNode;
}

export function CommitReceiptChrome({
  sha,
  headline,
  body,
  message,
  files,
  cwd,
  foldKey,
  rootSlot,
  resultSummary,
  headerActions,
  children,
}: CommitReceiptChromeProps): React.ReactElement {
  // The card this receipt stands in, which a commit's card opens beside.
  const hostCardId = useCardId();
  // A commit subject names what it touched (`tugarc(annotator-perf): …`), and
  // the scope tag often IS a path. Annotated like the Bash header's command
  // line, whose `<code>` this mirrors. The sha beside it is deliberately NOT
  // annotated — `TugCommitShaText` already owns every pointer gesture on it,
  // and the identity line around both owns the right-click.
  const subjectRef = useAnnotatedElement<HTMLElement>([headline]);
  // The same menu the History shade's rows carry, minus the fold they alone
  // have: a commit reads identically wherever it appears, and so should the
  // press on it. Claimed by the ATOM alone, not the whole identity line — the
  // subject beside it is transcript text a reader selects, and its right-click
  // belongs to the standard editing block. The atom stands its own single-item
  // Copy down in favor of this one.
  const menu = useCommitIdentityMenu({
    commit: { sha, subject: headline, body, files, paths: files.map((f) => f.path) },
    // The receipt knows the repo the commit landed in, so its header's pill
    // can raise the commit's card and its menu can offer the same.
    root: cwd,
  });
  // The commit atom stands where a tool block's verb would: the commit names
  // itself — `commit:<8>`, glyph and all — then a single space, then the
  // subject. The same identity line the History shade's rows lead with.
  const identity = (
    <ReceiptHeader className="commit-receipt-header">
      <span
        className="commit-receipt-sha"
        ref={menu.ref}
        onContextMenu={menu.onContextMenu}
      >
        <TugCommitShaText
          sha={sha}
          root={cwd}
          menu={false}
          onPress={() =>
            requestCommitCard({ root: cwd, sha }, { subject: headline }, hostCardId)
          }
        />
        {menu.contextMenu}
      </span>
      {" "}
      <ReceiptHeaderText ref={subjectRef} className="commit-receipt-summary">
        {headline}
      </ReceiptHeaderText>
    </ReceiptHeader>
  );
  return (
    <ToolBlockHistoryCollapse toolUseId={foldKey} defaultCollapsed={false}>
      <BlockChrome
        rootSlot={rootSlot}
        // The receipt face: the subject in the header and the message body in
        // the chrome's body both read as prose, from the one scope class worn
        // on the root that contains them.
        className="tugx-commit-receipt"
        variant="receipt"
        identity={identity}
        // A subject is a sentence: a wrapped line returns flush at the left
        // and runs to the block's own right edge, under the badges rather
        // than stopping at them.
        flowTrailing
        resultSummary={resultSummary}
        phase="success"
        status="ready"
        copyText={`${sha} ${message}`.trim()}
        headerActions={headerActions}
      >
        {children}
      </BlockChrome>
    </ToolBlockHistoryCollapse>
  );
}
