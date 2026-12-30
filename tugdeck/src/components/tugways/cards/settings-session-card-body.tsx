/**
 * settings-session-card-body.tsx — the Session Card settings panel.
 *
 * The editor/response preferences that previously lived behind the Dev
 * card's title-bar `…` sheet, now hosted by the Settings card's
 * "Sessions" tab. Four stacked sections:
 *
 *   1. **Transcript** — Magnification (CSS `zoom` on the transcript
 *      root, per card). The macOS app's View › Zoom (a transform on the
 *      deck root) scales the whole window and composes with the per-card
 *      magnification. Under it, the app-wide switches: the one that heads a
 *      shell command with what it is for, the one that has finished work
 *      summarized, then the ones that say how a turn's work is drawn.
 *   2. **Prompt Editor** — typography, view toggles, tab policy, and
 *      submit-key policy for the prompt editor.
 *   3. **AI Model** — the deck-wide default model / reasoning effort /
 *      permission mode new cards adopt on first open. The control is
 *      {@link AiConfigEditor} — the very component the Session card's mixer
 *      sheet shows, not a copy of it — bound to the deck defaults via
 *      `DefaultsMetadataAdapter` and rendered on the page rather than behind a
 *      button, because a settings panel shows its settings. Only the scope
 *      line differs. There is no OK because there is nothing to batch: a deck
 *      default respawns nothing, so each move writes at once, like every other
 *      control on this panel. Above it stands the Default Engine, with a
 *      button that opens Configure Tug, where an engine is set up.
 *   4. **Compaction** — the lightest model family `/compact-then` compacts
 *      on when the conversation's cache has gone cold, one choice per family
 *      the live catalog serves (`lib/model-families.ts`), stored as a family
 *      name.
 *
 * Self-contained: the panel constructs its own `EditorSettingsStore` /
 * `TranscriptSettingsStore` instances at mount and disposes them on
 * unmount. Both stores read/write **global** tugbank domains and
 * observe `onDomainChanged`, so edits made here propagate live to
 * every open Session card (whose own instances watch the same domains) —
 * no shared store instance is required. Neither instance is ever
 * `bind()`-ed to a DOM element, so this panel never writes editor CSS
 * variables itself; it only persists.
 *
 * Laws: store snapshots enter via `useSyncExternalStore` [L02]; the
 * controls dispatch through the chain to this panel's
 * `useResponderForm` responder ([L11]); layout lives in
 * the settings rows, and the panel's own rules in settings-session-card-body.css [L06].
 *
 * @module components/tugways/cards/settings-session-card-body
 */

import React, { useEffect, useId, useState } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import {
  TugSettingsGrid,
  TugSettingsGroup,
  TugSettingsRow,
  TugSettingsStack,
  TugSettingsSwitches,
} from "../tug-settings-group";
import { TugSegmentedControl } from "../tug-segmented-control";
import { TugSegmentedBadge } from "../tug-segmented-badge";
import { TugLabel } from "../tug-label";
import { TugSlider } from "../tug-slider";
import { TugPushButton } from "../tug-push-button";
import { TugSwitch } from "../tug-switch";
import { useResponderForm } from "../use-responder-form";
import { AiConfigEditor } from "./ai-config-editor";
import { EditorFontRow, EditorTabSizeRow } from "./editor-type-controls";
import { clampEditorTabSize, EditorSettingsStore } from "@/lib/editor-settings-store";
import { TranscriptSettingsStore } from "@/lib/transcript-settings-store";
import { DefaultsMetadataAdapter } from "@/lib/defaults-metadata-adapter";
import {
  DEFAULT_ENGINE_DOMAIN,
  DEFAULT_ENGINE_KEY,
  effectiveDefaultEngine,
  parsePersistedEngine,
  writeDefaultEngine,
} from "@/lib/engine-settings";
import { engineReadiness } from "@/lib/engine-readiness";
import { useToolOffered } from "@/lib/tool-use";
import { CLAUDE_ENGINE, ENGINES } from "@/lib/session-metadata-store";
import { useOpenaiAuth } from "@/lib/openai-auth-store";
import { useClaudeVersion } from "@/lib/claude-version-store";
import { getConnection } from "@/lib/connection-singleton";
import { defaultEngineBadgeItems } from "../chrome/session-engine-control";
import {
  computeAiConfigCommit,
  resolveAiConfigSources,
  type AiConfigBaseline,
} from "@/lib/ai-config";
import { createNumberFormatter } from "@/lib/tug-format";
import { useTugbankValue } from "@/lib/use-tugbank-value";
import { summarizeWorkStore } from "@/lib/summarize-work-store";
import { transcriptViewStore } from "@/lib/transcript-view-store";
import {
  COMPACT_FLOOR_KEY,
  DEFAULT_COMPACT_FLOOR,
  MODEL_DEFAULT_DOMAIN,
} from "@/lib/model";
import { modelFamilyChoices } from "@/lib/model-families";
import { dispatchCommand } from "@/command-dispatch";
import {
  AUTO_RESUME_BATTERY_FLOOR_KEY,
  AUTO_RESUME_DOMAIN,
  AUTO_RESUME_ENABLED_KEY,
  AUTO_RESUME_HAS_BATTERY_KEY,
  AUTO_RESUME_KEEP_AWAKE_KEY,
  type BatteryFloor,
  DEFAULT_BATTERY_FLOOR,
  DESCRIBE_COMMANDS_DOMAIN,
  DESCRIBE_COMMANDS_KEY,
  parseAutoResumeEnabled,
  parseBatteryFloor,
  parseHasBattery,
  parseCompactFloor,
  parseDescribeCommands,
  parseKeepAwake,
  putAutoResumeEnabled,
  putCompactFloor,
  putBatteryFloor,
  putDescribeCommands,
  putSummarizeWork,
  putTranscriptSwitch,
  putKeepAwake,
  TRANSCRIPT_VIEW_SWITCHES,
} from "@/settings-api";

import "./settings-session-card-body.css";

/** The keep-awake battery floor's choices, highest first. */
const BATTERY_FLOOR_CHOICES: { value: BatteryFloor; label: string }[] = [
  { value: "20", label: "20%" },
  { value: "10", label: "10%" },
  { value: "5", label: "5%" },
  { value: "never", label: "Never" },
];

/**
 * Two-decimal formatter for the magnification slider's value input.
 * `0.5` → `"0.50"`, `1` → `"1.00"`, `1.5` → `"1.50"`. Module-scope so
 * the formatter identity stays stable across renders.
 */
const MAGNIFICATION_FORMATTER = createNumberFormatter({ decimals: 2 });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Plain-language legend for the submit-key option groups — one line per
 * combination (Return, Shift+Return, Enter, Shift+Enter) describing
 * exactly what it does under the current `returnKeyAction` /
 * `numpadEnterAction`. Shift always inverts the unshifted action, so a
 * single boolean per key drives both of its lines. Recomputed on every
 * render so the legend tracks the choice groups live.
 */
function submitKeyLegend(
  returnKeyAction: "submit" | "newline",
  numpadEnterAction: "submit" | "newline",
): { key: string; effect: string }[] {
  const SUBMIT = "submits";
  const NEWLINE = "inserts a newline";
  const returnSubmits = returnKeyAction === "submit";
  const enterSubmits = numpadEnterAction === "submit";
  return [
    { key: "Return", effect: returnSubmits ? SUBMIT : NEWLINE },
    { key: "Shift+Return", effect: returnSubmits ? NEWLINE : SUBMIT },
    { key: "Enter", effect: enterSubmits ? SUBMIT : NEWLINE },
    { key: "Shift+Enter", effect: enterSubmits ? NEWLINE : SUBMIT },
  ];
}

// ---------------------------------------------------------------------------
// SettingsSessionCardBody
// ---------------------------------------------------------------------------

export function SettingsSessionCardBody() {
  const [editorStore] = useState(() => new EditorSettingsStore());
  const [transcriptStore] = useState(() => new TranscriptSettingsStore());
  // Defaults-shaped metadata store: lets the Z4B chips + picker sheets render
  // the deck defaults unmodified, with rich labels from the persisted catalog.
  // It owns the three deck-default stores the pickers write to. Each engine
  // keeps its own defaults, so there is one adapter per engine, and the
  // editor edits the one the Default Engine row names.
  const [engineDefaults] = useState(
    () => new Map(ENGINES.map(({ name }) => [name as string, new DefaultsMetadataAdapter(name)])),
  );
  useEffect(
    () => () => {
      editorStore.dispose();
      transcriptStore.dispose();
      for (const adapter of engineDefaults.values()) adapter.dispose();
    },
    [editorStore, transcriptStore, engineDefaults],
  );
  // The engine a new session would run on, which is Claude Code while a
  // stored default of Codex is not in use.
  const codexInUse = useToolOffered("codex");
  const storedEngine = useTugbankValue<string | null>(
    DEFAULT_ENGINE_DOMAIN,
    DEFAULT_ENGINE_KEY,
    parsePersistedEngine,
    null,
  );
  const defaultEngine = effectiveDefaultEngine(storedEngine, codexInUse);
  const defaultsAdapter = engineDefaults.get(defaultEngine) ?? engineDefaults.get(CLAUDE_ENGINE)!;
  const defaultEngineId = useId();
  // The Default Engine badge shows each engine's installed version. Codex's
  // is asked for on every connect; Claude Code's is asked for here, by the
  // one surface on this page that shows it.
  const claudeInstalled = useClaudeVersion().installed;
  const openai = useOpenaiAuth();
  useEffect(() => {
    getConnection()?.sendControlFrame("check_claude_version");
  }, []);

  const editorSettings = useSyncExternalStore(
    editorStore.subscribe,
    editorStore.getSnapshot,
  );
  const transcriptSettings = useSyncExternalStore(
    transcriptStore.subscribe,
    transcriptStore.getSnapshot,
  );

  // ---- The AI Model channels, bound live to the deck defaults ----
  //
  // The adapter's snapshot is the persisted catalog plus the three default
  // selections, read into channel sources by the same `resolveAiConfigSources`
  // the mixer sheet reads a live session with — one resolution, so "which row
  // is active, which effort is in effect, which mode applies" cannot come to
  // mean two things. The live list and the catalog are the same array here:
  // there is no session behind the defaults to report a narrower one, and no
  // per-card mode to fall back to — this IS the deck-wide value.
  const defaults = useSyncExternalStore(
    defaultsAdapter.subscribe,
    defaultsAdapter.getSnapshot,
  );
  const aiSources = resolveAiConfigSources(defaults, defaults.models, null);

  // No transaction: a deck default costs nothing to change — nothing respawns,
  // no session moves — so each move writes at once, like every other control
  // on this panel. The mixer sheet's OK exists because a *session's*
  // model+effort change costs a respawn; there is none to batch here. It still
  // goes through `computeAiConfigCommit`, so a move carrying two changes (a
  // model that clamps the effort under it) applies exactly the actions, in
  // exactly the order, that OK would.
  const onAiChange = (next: AiConfigBaseline): void => {
    for (const action of computeAiConfigCommit(aiSources.value, next)) {
      switch (action.kind) {
        case "mode":
          defaultsAdapter.permissionModeStore.set(action.value);
          break;
        case "model":
          defaultsAdapter.modelStore.set(action.value);
          break;
        case "effort":
          defaultsAdapter.effortStore.set(action.value);
          break;
      }
    }
  };

  const aiFocusGroup = useId();

  // ---- Compaction: the lightest family /compact-then compacts on ----
  //
  // The choices are the catalog's families, never a hardcoded list; the
  // stored value is a family name, so it rolls forward with each release.
  const familyChoices = modelFamilyChoices(defaults.models);
  const compactFloorId = useId();
  const compactFloor = useTugbankValue(
    MODEL_DEFAULT_DOMAIN,
    COMPACT_FLOOR_KEY,
    parseCompactFloor,
    DEFAULT_COMPACT_FLOOR,
  );

  // Stable senders for the controls; the chain dispatches land on the
  // responder scope registered below.
  const fontPopupId = useId();
  const fontSizePopupId = useId();
  const lineWrapId = useId();
  const lineNumbersId = useId();
  const activeLineGutterId = useId();
  const softTabsId = useId();
  const tabSizeId = useId();
  const returnKeyId = useId();
  const enterKeyId = useId();
  const transcriptMagnificationSliderId = useId();
  const describeCommandsId = useId();
  const describeCommands = useTugbankValue(
    DESCRIBE_COMMANDS_DOMAIN,
    DESCRIBE_COMMANDS_KEY,
    parseDescribeCommands,
    false,
  );
  const summarizeWorkId = useId();
  const summarizeWork = useSyncExternalStore(summarizeWorkStore.subscribe, summarizeWorkStore.getSnapshot);
  const transcriptSwitchId = useId();
  const transcriptView = useSyncExternalStore(
    transcriptViewStore.subscribe,
    transcriptViewStore.getSnapshot,
  );
  const autoResumeId = useId();
  const keepAwakeId = useId();
  const batteryFloorId = useId();
  const autoResume = useTugbankValue(
    AUTO_RESUME_DOMAIN,
    AUTO_RESUME_ENABLED_KEY,
    parseAutoResumeEnabled,
    true,
  );
  const keepAwake = useTugbankValue(
    AUTO_RESUME_DOMAIN,
    AUTO_RESUME_KEEP_AWAKE_KEY,
    parseKeepAwake,
    false,
  );
  const batteryFloor = useTugbankValue(
    AUTO_RESUME_DOMAIN,
    AUTO_RESUME_BATTERY_FLOOR_KEY,
    parseBatteryFloor,
    DEFAULT_BATTERY_FLOOR,
  );
  // The floor means nothing on a Mac with no battery, so the row goes.
  const hasBattery = useTugbankValue(
    AUTO_RESUME_DOMAIN,
    AUTO_RESUME_HAS_BATTERY_KEY,
    parseHasBattery,
    true,
  );

  const { ResponderScope, responderRef } = useResponderForm({
    setValueString: {
      [fontPopupId]: (v: string) => editorStore.set({ fontId: v }),
    },
    setValueNumber: {
      [fontSizePopupId]: (v: number) => editorStore.set({ fontSize: v }),
      [tabSizeId]: (v: number) => editorStore.set({ tabSize: clampEditorTabSize(v) }),
      [transcriptMagnificationSliderId]: (v: number) =>
        transcriptStore.set({ magnification: v }),
    },
    toggle: {
      [lineWrapId]: (v: boolean) => editorStore.set({ lineWrap: v }),
      [lineNumbersId]: (v: boolean) => editorStore.set({ lineNumbers: v }),
      [activeLineGutterId]: (v: boolean) =>
        editorStore.set({ highlightActiveLineGutter: v }),
      [softTabsId]: (v: boolean) => editorStore.set({ softTabs: v }),
      [describeCommandsId]: (v: boolean) => putDescribeCommands(v),
      [summarizeWorkId]: (v: boolean) => putSummarizeWork(v),
      ...Object.fromEntries(
        TRANSCRIPT_VIEW_SWITCHES.map(({ key }) => [
          `${transcriptSwitchId}-${key}`,
          (v: boolean) => putTranscriptSwitch(key, v),
        ]),
      ),
      [autoResumeId]: (v: boolean) => putAutoResumeEnabled(v),
      [keepAwakeId]: (v: boolean) => putKeepAwake(v),
    },
    selectValue: {
      [returnKeyId]: (v: string) =>
        editorStore.set({ returnKeyAction: v as "submit" | "newline" }),
      [enterKeyId]: (v: string) =>
        editorStore.set({ numpadEnterAction: v as "submit" | "newline" }),
      [batteryFloorId]: (v: string) =>
        putBatteryFloor(parseBatteryFloor({ kind: "string", value: v })),
      [compactFloorId]: (v: string) => putCompactFloor(v),
      [defaultEngineId]: (v: string) => writeDefaultEngine(v),
    },
  });

  return (
    <ResponderScope>
      <TugSettingsStack
        legendRoom
        className="settings-session-card"
        data-testid="settings-session-card"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <TugSettingsGroup
          label="Transcript"
        >
          {/* Label + slider on one row, the slider taking the rest of the
              width.
              Magnification scales the whole transcript subtree (CSS `zoom`
              on `.session-card-transcript`) per card; the macOS app's View
              › Zoom (a transform on the deck root) still scales the entire
              window and composes with this. */}
          <TugSettingsGrid fill>
            <TugSettingsRow label="Magnification">
            <TugSlider
              value={transcriptSettings.magnification}
              min={0.5}
              max={1.5}
              step={0.05}
              senderId={transcriptMagnificationSliderId}
              size="md"
              valueWidth="3.5rem"
              formatter={MAGNIFICATION_FORMATTER}
            />
            </TugSettingsRow>
          </TugSettingsGrid>
          <TugSettingsSwitches layout="stacked">
            <TugSwitch
              label="Describe shell commands in plain words"
              checked={describeCommands}
              senderId={describeCommandsId}
              size="md"
              data-testid="settings-describe-commands"
            />
            <TugSwitch
              label="Summarize finished work in plain words"
              checked={summarizeWork}
              senderId={summarizeWorkId}
              size="md"
              data-testid="settings-summarize-work"
            />
            {TRANSCRIPT_VIEW_SWITCHES.map(({ key, label }) => (
              <TugSwitch
                key={key}
                label={label}
                checked={transcriptView[key]}
                senderId={`${transcriptSwitchId}-${key}`}
                size="md"
                data-testid={`settings-transcript-${key.replace(/_/g, "-")}`}
              />
            ))}
          </TugSettingsSwitches>
        </TugSettingsGroup>

        <TugSettingsGroup
          label="Prompt Editor"
        >
          <EditorFontRow
            fontId={editorSettings.fontId}
            fontSize={editorSettings.fontSize}
            fontSenderId={fontPopupId}
            sizeSenderId={fontSizePopupId}
          />

          <TugSettingsSwitches>
            <TugSwitch
              label="Soft wrap text"
              checked={editorSettings.lineWrap}
              senderId={lineWrapId}
              size="md"
            />
            <TugSwitch
              label="Line numbers"
              checked={editorSettings.lineNumbers}
              senderId={lineNumbersId}
              size="md"
            />
            <TugSwitch
              label="Active line"
              checked={editorSettings.highlightActiveLineGutter}
              senderId={activeLineGutterId}
              size="md"
            />
            <TugSwitch
              label="Auto-expand tabs"
              checked={editorSettings.softTabs}
              senderId={softTabsId}
              size="md"
              data-testid="prompt-editor-option-soft-tabs"
            />
          </TugSettingsSwitches>

          {/* Its own row: a number field beside four switches reads as a
              fifth switch otherwise. */}
          <EditorTabSizeRow value={editorSettings.tabSize} senderId={tabSizeId} />

          {/* Submit-key policy. One option group per physical key; the
              default (today's behavior) is the first option in each.
              `returnKeyAction` / `numpadEnterAction` are the editor's
              `InputAction`s straight through — shift inverts each. */}
          <div className="settings-session-card-keys">
            {/* Label + choice-group pairs in a 2-column grid. The control
                column is `max-content` (sized to the widest group), and each
                group fills it (`width:auto` + grid stretch) — so both groups
                are equal width and every segment is just as wide as the
                longest of the four choices, never the whole row. */}
            <div className="settings-session-card-key-grid">
              <span className="settings-session-card-key-label">Return key</span>
              <TugSegmentedControl
                className="settings-session-card-key-choice"
                size="sm"
                senderId={returnKeyId}
                value={editorSettings.returnKeyAction}
                aria-label="Return key submit behavior"
                items={[
                  { value: "newline", label: "Shift+Return submits" },
                  { value: "submit", label: "Return submits" },
                ]}
              />
              <span className="settings-session-card-key-label">Enter key</span>
              <TugSegmentedControl
                className="settings-session-card-key-choice"
                size="sm"
                senderId={enterKeyId}
                value={editorSettings.numpadEnterAction}
                aria-label="Enter key submit behavior"
                items={[
                  { value: "submit", label: "Enter submits" },
                  { value: "newline", label: "Shift+Enter submits" },
                ]}
              />
            </div>

            {/* Live legend: exactly what each key combination does under the
                current choices. Updates as the groups change (driven off the
                same `editorSettings` snapshot). */}
            <div className="settings-session-card-key-legend">
              {submitKeyLegend(
                editorSettings.returnKeyAction,
                editorSettings.numpadEnterAction,
              ).map(({ key, effect }) => (
                <TugLabel key={key} size="sm" volume="calm">
                  {`• ${key} ${effect}`}
                </TugLabel>
              ))}
            </div>
          </div>
        </TugSettingsGroup>

        <TugSettingsGroup
          label="Usage Limits"
          data-testid="settings-auto-resume-group"
        >
          {/* When a usage limit refuses a turn, tugcast arms a resume at the
              reset; these are what it reads ([B03], [B11]). */}
          <TugSettingsSwitches>
            <TugSwitch
              label="Auto-resume after a usage limit"
              checked={autoResume}
              senderId={autoResumeId}
              size="md"
              data-testid="settings-auto-resume"
            />
            <TugSwitch
              label="Keep the Mac awake while auto-resume is waiting"
              checked={keepAwake}
              senderId={keepAwakeId}
              size="md"
              data-testid="settings-keep-awake"
            />
          </TugSettingsSwitches>
          <TugLabel size="sm" volume="calm">
            Closing the lid still puts the Mac to sleep. A resume more than ten
            minutes late is not sent; its offer asks instead.
          </TugLabel>
          {hasBattery ? (
            <TugSettingsRow label="Stop keeping awake below" data-testid="settings-battery-floor">
              <TugSegmentedControl
                size="sm"
                senderId={batteryFloorId}
                value={batteryFloor}
                disabled={!keepAwake}
                aria-label="Stop keeping awake below"
                items={BATTERY_FLOOR_CHOICES}
              />
            </TugSettingsRow>
          ) : null}
        </TugSettingsGroup>

        <TugSettingsGroup
          label="AI Model"
        >
          {/* Defaults new cards adopt on first open — a card already carrying
              its own remembered value keeps it. The mixer's editor itself,
              on the page: a panel whose whole job is showing settings has no
              business hiding three of them behind a button, and the scope
              line is the one thing it says differently from the sheet. */}
          <div className="settings-session-card-ai">
            <TugSettingsRow label="Default Engine" data-testid="settings-default-engine">
              <TugSegmentedBadge
                senderId={defaultEngineId}
                value={defaultEngine}
                aria-label="Default Engine"
                items={defaultEngineBadgeItems(engineReadiness({ claudeInstalled, openai, codexInUse }))}
              />
              {/* An engine is chosen here and set up in Configure Tug, so one
                  that is not ready has a way forward from where it is seen. */}
              <TugPushButton
                size="sm"
                emphasis="outlined"
                role="action"
                data-testid="settings-configure-engine"
                onClick={() => dispatchCommand("configure-tug", { group: "ai" })}
              >
                Configure
              </TugPushButton>
            </TugSettingsRow>
            <AiConfigEditor
              sources={aiSources}
              value={aiSources.value}
              onChange={onAiChange}
              scopeNote="Defaults for new sessions on the engine above. Existing sessions keep their settings."
              focusGroup={aiFocusGroup}
            />
          </div>
        </TugSettingsGroup>

        <TugSettingsGroup
          label="Compaction"
          data-testid="settings-compaction-group"
        >
          {/* A family, not a version: the floor rolls forward with each
              release, and tugcast compacts on the current model whenever the
              cache is warm or the current model is already this light. */}
          {familyChoices.length > 0 ? (
            <TugSegmentedControl
              size="sm"
              senderId={compactFloorId}
              value={compactFloor}
              aria-label="Compaction floor"
              items={familyChoices.map((c) => ({ value: c.family, label: c.title }))}
              data-testid="settings-compact-floor"
            />
          ) : null}
          <TugLabel size="sm" volume="calm">
            {familyChoices.length > 0
              ? "The lightest model /compact-then compacts on when the conversation's cache has gone cold. Lighter models keep less of the conversation."
              : "The model list becomes available after the first request to Claude."}
          </TugLabel>
        </TugSettingsGroup>
      </TugSettingsStack>
    </ResponderScope>
  );
}
