/**
 * `SessionReauditBlock` — the engine's re-audit, as one live block in the
 * transcript of the card that holds the arc.
 *
 * When a landing on the base makes a finished arc's audit stale, tugcast
 * re-audits the arc without spending a turn and tells this card through one
 * `/arc-reaudit <arc>` shell-ledger row it rewrites at every transition. The
 * card upserts the row's turn by its receipt id, so the story is one block
 * from the base move to the verdict.
 *
 * **Two sources, one model.** The row is the durable record; the arc's
 * `restamp` fact on the changeset aggregate is the live one. While the wire
 * still knows the row's run the block draws from it — the phase, a row per
 * surface, the clock, the wait and its reason — and once it does not, from
 * the row's own record. `reauditView` makes that decision and composes every
 * sentence, so this file only lays the model out.
 *
 * **A verified run folds to its header**, which then says everything a reader
 * needs of it: the base it was verified on, what passed, how long it took.
 * Every other ending stays open, since each of those is worth reading.
 *
 * The session is resolved the way the arc receipt resolves it: the card's id
 * from `CardIdContext`, its binding from `cardSessionBindingStore`, then the
 * arc through `useArcForSession` — each an external store read through
 * `useSyncExternalStore` ([L02]). Status colour and the running pulse are
 * attributes and CSS ([L06]). The clock is a leaf that subscribes to the
 * shared tick only while the block is live, so a settled row holds no
 * interval open.
 *
 * Attributed to the **wheel**, as the arc receipt is: the re-audit shelled
 * nothing on the card's behalf, so it wears no `Shell` identifier and no
 * exit end-state. A parse miss falls back to the generic block.
 *
 * @module components/tugways/cards/session-reaudit-block
 */

import type React from "react";
import { useContext } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import { BlockChrome } from "@/components/tugways/blocks/block-chrome";
import { ToolBlockHistoryCollapse } from "@/components/tugways/blocks/collapse-context";
import {
  ReauditCommit,
  ReauditHeadline,
  ReauditProgress,
  ReauditRows,
  uncheckedLine,
} from "@/components/arcs/reaudit-rows";
import { useArcForSession } from "@/lib/arc-session-index";
import { CardIdContext } from "@/lib/card-id-context";
import { cardSessionBindingStore } from "@/lib/card-session-binding-store";
import type { ShellExchangeMessage } from "@/lib/code-session-store/types";
import type { ToolCallPhase } from "@/lib/code-session-store/tool-call-phase-visual";
import { useLiveTick } from "@/lib/live-tick";
import {
  isUnchecked,
  matchesReauditRow,
  parseReauditRow,
  reauditLimit,
  reauditSummary,
  reauditView,
  type ReauditModel,
  type ReauditRow,
  type ReauditViewState,
} from "@/lib/reaudit-row";
import { registerCommandBlock, type CommandBlockProps } from "./session-command-block-registry";
import { ShellExchangeBlock } from "./shell-exchange-block";
import "./session-reaudit-block.css";

/** The header dot's phase, by the model's state. */
export function reauditPhase(state: ReauditViewState): ToolCallPhase {
  switch (state) {
    case "running":
    case "finishing":
      return "in_flight";
    case "waiting":
      return "awaiting";
    case "verified":
      return "success";
    case "seated":
    case "released":
      return "error";
    case "interrupted":
      return "interrupted";
    case "answered":
      return "idle";
  }
}

/** The tone the status word and the verdict wear; most states have none. */
function reauditTone(state: ReauditViewState): "good" | "caution" | undefined {
  if (state === "verified") return "good";
  return state === "seated" || state === "released" ? "caution" : undefined;
}

/** When the run will be stopped, once that is near. Mounted only while live. */
function ReauditLimit({ model }: { model: ReauditModel }): React.ReactElement | null {
  const now = useLiveTick();
  const limit = reauditLimit(model, now);
  return limit === null ? null : (
    <p className="reaudit-block-limit" data-type-role="aside">
      {limit}
    </p>
  );
}

/** The card's bound session, read from the binding store. */
function useCardSession(): string | null {
  const cardId = useContext(CardIdContext);
  return useSyncExternalStore(
    cardSessionBindingStore.subscribe,
    () => (cardId === null ? null : (cardSessionBindingStore.getBinding(cardId)?.tugSessionId ?? null)),
    () => null,
  );
}

function ReauditBlockView({
  row,
  message,
}: {
  row: ReauditRow;
  message: ShellExchangeMessage;
}): React.ReactElement {
  const session = useCardSession();
  const fact = useArcForSession(session);
  const model = reauditView(row, fact?.restamp ?? null, fact?.name ?? null);
  const verified = model.state === "verified";
  const summary = reauditSummary(model);
  const identity = (
    <span className="reaudit-block-identity">
      <span className="reaudit-block-title" data-type-role="name">
        Re-audit · <span data-tugx-findable="">{model.arc}</span>
      </span>
      <span
        className="reaudit-block-status"
        data-type-role="aside"
        data-type-tone={reauditTone(model.state)}
        data-state={model.state}
      >
        {verified ? `${model.statusWord} on ${model.headline.base}` : model.statusWord}
      </span>
      {verified && model.headline.sha.length > 0 ? (
        <ReauditCommit sha={model.headline.sha} root={message.cwd} />
      ) : null}
    </span>
  );
  return (
    // Keyed on the verdict so a run that verifies on screen folds then: the
    // collapse reads its default once, at mount. A fold the user set
    // themselves is held by exchange id and survives the key.
    <ToolBlockHistoryCollapse
      key={verified ? "verified" : "standing"}
      toolUseId={message.exchangeId}
      defaultCollapsed={verified}
    >
      <BlockChrome
        rootSlot="reaudit-block"
        variant="receipt"
        identity={identity}
        headerAccessory={model.live ? <ReauditProgress model={model} /> : undefined}
        resultSummary={summary === null ? undefined : { kind: "text", text: summary }}
        phase={reauditPhase(model.state)}
        status="ready"
        copyText={message.output}
      >
        <div className="reaudit-block-body" data-type-depth="inner" data-state={model.state}>
          <ReauditHeadline facts={model.headline} root={message.cwd} />
          {model.phaseLine !== null ? (
            <p className="reaudit-block-phase" data-type-role="aside">
              {model.phaseLine}
            </p>
          ) : null}
          <ReauditRows surfaces={model.surfaces} />
          {model.live ? <ReauditLimit model={model} /> : null}
          {model.verdict !== null ? (
            <p
              className="reaudit-block-verdict"
              data-type-role="aside"
              data-type-tone={model.state === "verified" ? undefined : reauditTone(model.state)}
              data-tugx-findable=""
            >
              {model.verdict}
            </p>
          ) : null}
        </div>
      </BlockChrome>
    </ToolBlockHistoryCollapse>
  );
}

export function SessionReauditBlock(props: CommandBlockProps): React.ReactElement {
  const row = parseReauditRow(props.message.output);
  if (row === null) return <ShellExchangeBlock {...props} />;
  return <ReauditBlockView row={row} message={props.message} />;
}

/**
 * The block's searchable text, in render order: the arc, what moved the base,
 * the surface names and failures, the unchecked line, and the verdict — read
 * from the row, which is what a restored transcript holds. A folded verified
 * run projects its header alone. `collapsed` is read for a verified run only:
 * it arrives resolved against a folded default, which no other ending has.
 * `null` on a parse miss, which renders and projects as a plain exchange.
 */
export function reauditFindParts(
  message: ShellExchangeMessage,
  collapsed: boolean,
): string[] | null {
  const row = parseReauditRow(message.output);
  if (row === null) return null;
  const model = reauditView(row, null, null);
  if (model.state === "verified" && collapsed) return [row.arc];
  const parts = [row.arc, model.headline.cause ?? ""];
  for (const surface of model.surfaces) {
    if (isUnchecked(surface)) continue;
    parts.push(surface.name);
    if (surface.status === "fail" && (surface.title !== null || surface.message !== null)) {
      parts.push([surface.title, surface.message].filter((part) => part !== null).join(" — "));
    }
  }
  parts.push(uncheckedLine(model.surfaces) ?? "");
  if (model.verdict !== null) parts.push(model.verdict);
  return parts.filter((part) => part !== "");
}

// Registration is a side effect of importing this module; the import sits
// beside the other receipt blocks' in `session-card-transcript.tsx`.
registerCommandBlock("arc-reaudit", matchesReauditRow, SessionReauditBlock, {
  attribution: "wheel",
  presentation: "entry",
  findParts: reauditFindParts,
});
