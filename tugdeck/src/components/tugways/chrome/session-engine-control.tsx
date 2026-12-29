/**
 * `SessionEngineControl` — the Session card's AI Engine control in the Z4B
 * strip: a choice between Claude Code and OpenAI Codex, the selected segment
 * being the engine the session runs on. Each segment is the engine's name
 * over what is known of it: the running version, with the drift count and a
 * warning mark when the transcript drifted from the validated stream, or the
 * version the other engine would run.
 *
 * OpenAI Codex is offered only when `codex` is installed at or above its
 * floor, there is an OpenAI account in use, and the user has not said they do
 * without it; otherwise its segment is
 * disabled, its second line says what is missing in a word or two, and its
 * tooltip says it in full. The same holds while an arc runs on the card, since
 * an arc finishes on the engine it opened on. Choosing the other engine
 * asks for confirmation in a popover anchored to the control, and a yes hands
 * the choice to `onSwitch`. The whole control is disabled while a turn is in
 * flight, read from the turn lifecycle's published `canSubmit` — the same
 * projection the Mode, Model and Effort chips decline against — never from a
 * flag of its own. A right click opens the engine's version report.
 *
 * Session ▸ AI Engine is a second door to the same question: the card hands
 * a menu row's engine to {@link SessionEngineControlHandle.requestSwitch},
 * which runs the path a press on a segment runs.
 *
 * Laws:
 *  - [L02] the engine, `canSubmit`, the Codex facts and the card's arc enter
 *    through `useSyncExternalStore`.
 *  - [L06] the report's disclosure is `TugPopover`'s, opened imperatively.
 *  - [L11] the segmented badge emits `selectValue`; this control's
 *    responder handles it by sender and holds no value of its own.
 *  - [L19] file pair (`.tsx` + `.css`); the root carries
 *    `data-slot="session-engine-control"`.
 *  - [L20] owns no tokens; composes `TugSegmentedBadge`, `TugPopover` and
 *    the confirm popover, each keeping its own.
 *  - [L22] the confirm question is asked through `useTugConfirm`'s promise,
 *    not round-tripped through React state.
 *  - [L28] the in-flight gate is the published `canSubmit`.
 *  - [L43] feature code: it composes library components and adds none.
 *
 * @module components/tugways/chrome/session-engine-control
 */

import "./session-engine-control.css";

import React, { useCallback, useId, useImperativeHandle, useRef } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import {
  TugSegmentedBadge,
  type TugSegmentedBadgeItem,
} from "@/components/tugways/tug-segmented-badge";
import {
  TugPopover,
  TugPopoverAnchor,
  TugPopoverContent,
  type TugPopoverHandle,
} from "@/components/tugways/tug-popover";
import { useResponder } from "@/components/tugways/use-responder";
import { useTugConfirm } from "@/components/tugways/use-tug-confirm";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import type { ActionEvent } from "@/components/tugways/responder-chain";
import type { CodeSessionStore } from "@/lib/code-session-store";
import {
  ENGINES,
  engineDisplayName,

  type SessionMetadataStore,
} from "@/lib/session-metadata-store";
import {
  engineReadiness,
  heldByArc,
  unavailableEngines,
  type EngineReadiness,
  type EngineReadinessTable,
} from "@/lib/engine-readiness";
import { runningArcName, useArcForSession } from "@/lib/arc-session-index";
import { useOpenaiAuth } from "@/lib/openai-auth-store";
import { useToolOffered } from "@/lib/tool-use";

import {
  eventCountLabel,
  SessionEngineReport,
  useEngineVersionFacts,
  type EngineVersionFacts,
} from "./session-route-indicator-badge";

export interface SessionEngineControlProps {
  codeSessionStore: CodeSessionStore;
  sessionMetadataStore: SessionMetadataStore;
  /** Called with the chosen engine once the user confirms the switch. */
  onSwitch: (engine: string) => void;
  /** Author the control into a focus group, as one stop. */
  focusGroup?: string;
  /** Order within {@link focusGroup}. */
  focusOrder?: number;
}

/** What the card reaches the control by, for the menu's door. */
export interface SessionEngineControlHandle {
  /**
   * Ask to move the session to `engine`, as a press on its segment does:
   * nothing for the running engine, an engine that cannot be chosen or a
   * turn in flight, otherwise the confirmation and then the switch.
   */
  requestSwitch: (engine: string) => void;
}

/**
 * Whether a switch to `engine` may be asked: it is another engine than the
 * running one, the session is idle, and its segment is not disabled.
 */
export function canRequestSwitch(
  engine: string,
  current: string,
  canSubmit: boolean,
  items: readonly TugSegmentedBadgeItem[],
): boolean {
  if (engine === current || !canSubmit) return false;
  const item = items.find((candidate) => candidate.value === engine);
  return item !== undefined && item.disabled !== true;
}

/** The question a switch asks, naming the engine it moves to. */
export function switchQuestion(engine: string): string {
  return `Switch session to ${engineDisplayName(engine)}?`;
}

/**
 * The card's segments: each engine's name over what is known of it. The
 * running engine shows its version, with the drift count and a caution when
 * there is drift; the other shows the version it would run, or, when it
 * cannot be chosen, why.
 */
export function engineBadgeItems(
  facts: Pick<EngineVersionFacts, "engine" | "displayVersion"> & {
    summary: { count: number };
  },
  readiness: EngineReadinessTable,
): TugSegmentedBadgeItem[] {
  return ENGINES.map(({ name, displayName }) => {
    if (name === facts.engine) {
      const drift = facts.summary.count;
      const version = facts.displayVersion ?? undefined;
      return {
        value: name,
        label: displayName,
        detail:
          drift > 0 ? `${version ?? "?"} · ${eventCountLabel(drift)}` : version,
        caution: drift > 0,
      };
    }
    // The engine the session already runs on stays choosable whatever its
    // readiness; another is offered once it is ready.
    const { installed, unavailable } = readiness[name];
    if (unavailable !== null) {
      return {
        value: name,
        label: displayName,
        detail: unavailable.short,
        disabled: true,
        tooltip: unavailable.reason,
      };
    }
    return { value: name, label: displayName, detail: installed ?? undefined };
  });
}

/**
 * Settings' Default Engine segments: each engine's name over its installed
 * version. An engine in use can be chosen whatever it is missing: the default
 * is a preference, and a session that cannot start on it says so when it
 * opens. One not in use is never what a new session runs on, so it cannot be
 * chosen and says why.
 */
export function defaultEngineBadgeItems(readiness: EngineReadinessTable): TugSegmentedBadgeItem[] {
  return ENGINES.map(({ name, displayName }) => {
    const { installed, missing, inUse, unavailable } = readiness[name];
    if (!inUse && unavailable !== null) {
      return {
        value: name,
        label: displayName,
        detail: unavailable.short,
        disabled: true,
        tooltip: unavailable.reason,
      };
    }
    return {
      value: name,
      label: displayName,
      detail: installed ?? (missing ? "Not installed" : undefined),
    };
  });
}

export const SessionEngineControl = React.forwardRef<
  SessionEngineControlHandle,
  SessionEngineControlProps
>(function SessionEngineControl(
  { codeSessionStore, sessionMetadataStore, onSwitch, focusGroup, focusOrder },
  ref,
): React.ReactElement {
  const facts = useEngineVersionFacts(codeSessionStore, sessionMetadataStore);
  const canSubmit = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback(() => codeSessionStore.getSnapshot().canSubmit, [codeSessionStore]),
  );
  const readiness = engineReadiness({
    claudeInstalled: facts.lastKnownClaudeVersion,
    openai: useOpenaiAuth(),
    codexInUse: useToolOffered("codex"),
  });
  const tugSessionId = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback(() => codeSessionStore.getSnapshot().tugSessionId, [codeSessionStore]),
  );
  const arc = runningArcName(useArcForSession(tugSessionId));
  const choosable = heldByArc(readiness, facts.engine, arc);
  const unavailable = unavailableEngines(choosable, "reason");
  const items = engineBadgeItems(facts, choosable);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<TugPopoverHandle>(null);
  const { ask, confirmPopover } = useTugConfirm({ side: "top", align: "end", showArrow: true });
  const senderId = useId();

  // Read live at the moment of asking ([L07]): the menu's door arrives
  // between renders.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const requestSwitch = useCallback(
    (next: string): void => {
      const allowed = canRequestSwitch(
        next,
        sessionMetadataStore.getSnapshot().engine,
        codeSessionStore.getSnapshot().canSubmit,
        itemsRef.current,
      );
      const anchor = rootRef.current;
      if (!allowed || anchor === null) return;
      void ask(
        { message: switchQuestion(next), confirmLabel: "Switch" },
        { anchor },
      ).then((confirmed) => {
        if (confirmed) onSwitch(next);
      });
    },
    [ask, codeSessionStore, sessionMetadataStore, onSwitch],
  );
  useImperativeHandle(ref, () => ({ requestSwitch }), [requestSwitch]);

  const { ResponderScope, responderRef } = useResponder({
    id: `session-engine-control-${senderId}`,
    actions: {
      [TUG_ACTIONS.SELECT_VALUE]: (event: ActionEvent) => {
        if (event.sender !== senderId) return;
        if (typeof event.value === "string") requestSwitch(event.value);
      },
    },
  });

  const composedRef = useCallback(
    (el: HTMLDivElement | null) => {
      rootRef.current = el;
      (responderRef as (el: HTMLDivElement | null) => void)(el);
    },
    [responderRef],
  );

  const handleContextMenu = (e: React.MouseEvent): void => {
    e.preventDefault();
    popoverRef.current?.open();
  };

  return (
    <ResponderScope>
      <TugPopover ref={popoverRef}>
        <TugPopoverAnchor asChild>
          <div
            ref={composedRef}
            className="session-engine-control"
            data-slot="session-engine-control"
            data-engine={facts.engine}
            data-unavailable={
              Object.keys(unavailable).length > 0 ? JSON.stringify(unavailable) : undefined
            }
            title={`${engineDisplayName(facts.engine)} ${facts.displayVersion ?? "?"} — right-click for its version report`}
            onContextMenu={handleContextMenu}
          >
            <TugSegmentedBadge
              items={items}
              value={facts.engine}
              senderId={senderId}
              size="sm"
              disabled={!canSubmit}
              focusGroup={focusGroup}
              focusOrder={focusOrder}
              aria-label="AI Engine"
            />
          </div>
        </TugPopoverAnchor>
        <TugPopoverContent side="top" align="end" sideOffset={8} showArrow spaceDismisses>
          <SessionEngineReport
            facts={facts}
            readiness={(readiness as Partial<Record<string, EngineReadiness>>)[facts.engine]}
          />
        </TugPopoverContent>
      </TugPopover>
      {confirmPopover}
    </ResponderScope>
  );
});
