/**
 * The engine version report the Session card's AI Engine control opens on
 * right click, and the version facts it is drawn from.
 *
 * {@link useEngineVersionFacts} reads the session's running version (falling
 * back to the tugbank-persisted last-known Claude Code version before the
 * live `system_metadata.version` lands), walks the transcript for drift
 * ([D04] / [Q03]), logs each drift event once, and persists each live Claude
 * Code version. {@link SessionEngineReport} draws the report: on Claude Code
 * the running and validated stream-json versions and any drift events; on
 * OpenAI Codex the installed `codex` and the oldest version Tug runs against.
 *
 * Laws:
 *  - [L02] external state enters through `useSyncExternalStore` — the
 *    `CodeSessionStore` transcript and `SessionMetadataStore` version are
 *    subscribed, never mirrored into React state.
 *  - [L19] file pair (`.tsx` + `.css`); the report node carries
 *    `data-slot="session-route-indicator-badge-report"`.
 *  - [L20] owns only the `--tugx-route-indicator-*` report-geometry
 *    slots; composes `SessionCautionBadge` (the report rows), which keeps
 *    its own tokens.
 *
 * @module components/tugways/chrome/session-route-indicator-badge
 */

import "./session-route-indicator-badge.css";

import React, { useCallback, useEffect, useMemo } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import {
  VALIDATED_CC_VERSION,
  logDriftEvent,
  summarizeDrift,
  type DriftEvent,
  type DriftSummary,
} from "@/components/tugways/cards/session-assistant-renderer-dispatch";
import type { CodeSessionStore, ToolUseMessage } from "@/lib/code-session-store";
import type { EngineReadiness } from "@/lib/engine-readiness";
import { CLAUDE_ENGINE, engineDisplayName, type SessionMetadataStore } from "@/lib/session-metadata-store";
import { useTugbankValue } from "@/lib/use-tugbank-value";
import type { TaggedValue } from "@/lib/tugbank-client";

import { SessionCautionBadge } from "./session-caution-badge";
import { TugKeyValueRow } from "@/components/tugways/tug-key-value-row";

// ── External links ─────────────────────────────────────────────────────────

/**
 * Anthropic's Claude Code changelog. The AI configuration mixer sheet's
 * footer link opens it.
 */
export const CLAUDE_CODE_CHANGELOG_URL =
  "https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md";

// ── Last-known version persistence ─────────────────────────────────────────

/**
 * tugbank slot for the most recent Claude Code version seen in any
 * session. The engine control falls back to it before the live session's
 * `system_metadata` lands; the mixer sheet's footer version line reads the
 * same slot.
 */
export const CC_VERSION_DOMAIN = "dev.tugapp.dev";
export const CC_VERSION_KEY = "ccVersion";

/** Read the persisted last-known version from its tugbank tagged value. */
export function parseLastKnownVersion(
  entry: TaggedValue | undefined,
): string | null {
  return entry?.kind === "string" && typeof entry.value === "string"
    ? entry.value
    : null;
}

/** Persist `version` as the last-known Claude Code version (fire-and-forget). */
function persistLastKnownVersion(version: string): void {
  fetch(`/api/defaults/${CC_VERSION_DOMAIN}/${CC_VERSION_KEY}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "string", value: version }),
  }).catch((err) => {
    console.warn("[engine report] persist version failed:", err);
  });
}

/** Stable list key for a drift event row. */
function driftEventKey(event: DriftEvent): string {
  return `${event.caution.reason}:${event.toolUseId ?? "version"}`;
}

/** `1 event` / `N events`. */
export function eventCountLabel(count: number): string {
  return `${count} ${count === 1 ? "event" : "events"}`;
}

/** What the engine control and its report know of the running version. */
export interface EngineVersionFacts {
  /** The session's engine. */
  engine: string;
  /** The live version, or `null` before the session reports one. */
  version: string | null;
  /** The live version, else the last-known Claude Code version. */
  displayVersion: string | null;
  /** The last Claude Code version any session ran, whatever this one runs on. */
  lastKnownClaudeVersion: string | null;
  /** The drift found in the transcript. */
  summary: DriftSummary;
}

/**
 * The session's version facts, with the two effects they carry: each drift
 * event logged once, and each live Claude Code version persisted as the
 * last-known one.
 */
export function useEngineVersionFacts(
  codeSessionStore: CodeSessionStore,
  sessionMetadataStore: SessionMetadataStore,
): EngineVersionFacts {
  // Narrowed to `transcript`: its reference changes once per turn commit, so
  // the control does not re-render on every streaming delta.
  const transcript = useSyncExternalStore(
    codeSessionStore.subscribe,
    useCallback(() => codeSessionStore.getSnapshot().transcript, [codeSessionStore]),
  );
  const version = useSyncExternalStore(
    sessionMetadataStore.subscribe,
    useCallback(() => sessionMetadataStore.getSnapshot().version, [sessionMetadataStore]),
  );
  const engine = useSyncExternalStore(
    sessionMetadataStore.subscribe,
    useCallback(() => sessionMetadataStore.getSnapshot().engine, [sessionMetadataStore]),
  );
  const lastKnownVersion = useTugbankValue<string | null>(
    CC_VERSION_DOMAIN,
    CC_VERSION_KEY,
    parseLastKnownVersion,
    null,
  );
  const isClaude = engine === CLAUDE_ENGINE;

  const summary = useMemo(() => {
    const toolCalls = transcript.flatMap((turn) =>
      turn.messages.filter((m): m is ToolUseMessage => m.kind === "tool_use"),
    );
    // The validated stream-json version is Claude Code's; another engine's
    // version is never compared against it.
    return summarizeDrift({ toolCalls, version: isClaude ? version : null });
  }, [transcript, version, isClaude]);

  // `logDriftEvent` dedupes by occurrence, so re-running never spams.
  useEffect(() => {
    for (const event of summary.events) logDriftEvent(event);
  }, [summary]);

  // The last-known slot is Claude Code's version, so only a Claude session
  // writes it.
  useEffect(() => {
    if (isClaude && version !== null && version !== lastKnownVersion) {
      persistLastKnownVersion(version);
    }
  }, [isClaude, version, lastKnownVersion]);

  return {
    engine,
    version,
    displayVersion: version ?? (isClaude ? lastKnownVersion : null),
    lastKnownClaudeVersion: lastKnownVersion,
    summary,
  };
}

/** Props for {@link SessionEngineReport}. */
export interface SessionEngineReportProps {
  facts: EngineVersionFacts;
  /** What is installed here of the session's engine; absent for an engine the deck does not know. */
  readiness: EngineReadiness | undefined;
}

/** The version report: Claude Code's stream-json versions and drift, or another engine's version and floor. */
export function SessionEngineReport({ facts, readiness }: SessionEngineReportProps): React.ReactElement {
  const isClaude = facts.engine === CLAUDE_ENGINE;
  const row = (label: string, value: string): React.ReactElement => (
    <TugKeyValueRow
      layout="grid"
      className="session-route-indicator-badge-version-row"
      labelClassName="session-route-indicator-badge-version-label"
      valueClassName="session-route-indicator-badge-version-value"
      label={label}
    >
      {value}
    </TugKeyValueRow>
  );
  return (
    <div
      className="session-route-indicator-badge-report"
      data-slot="session-route-indicator-badge-report"
      data-engine={facts.engine}
    >
      <div className="session-route-indicator-badge-report-title">
        {isClaude ? "Claude Code stream-json" : engineDisplayName(facts.engine)}
      </div>
      <div className="session-route-indicator-badge-versions">
        {isClaude ? (
          <>
            {row("running", facts.version ?? "—")}
            {row("validated", VALIDATED_CC_VERSION)}
          </>
        ) : (
          <>
            {row("running", facts.version ?? readiness?.installed ?? "—")}
            {row("oldest supported", readiness?.floor ?? "—")}
          </>
        )}
      </div>
      {facts.summary.count > 0 && (
        <ul className="session-route-indicator-badge-report-list">
          {facts.summary.events.map((event) => (
            <li key={driftEventKey(event)} className="session-route-indicator-badge-report-row">
              <SessionCautionBadge caution={event.caution} />
              <span className="session-route-indicator-badge-report-detail">
                {event.caution.detail ?? "—"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
