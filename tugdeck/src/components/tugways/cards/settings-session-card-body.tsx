/**
 * settings-session-card-body.tsx — the Session Card settings panel.
 *
 * The editor/response preferences that previously lived behind the Dev
 * card's title-bar `…` sheet, now hosted by the Settings card's
 * "Sessions" tab. Three stacked sections:
 *
 *   1. **Transcript** — Magnification (CSS `zoom` on the transcript
 *      root, per card). The macOS app's View › Zoom (a transform on the
 *      deck root) scales the whole window and composes with the per-card
 *      magnification.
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
 *      control on this panel.
 *   4. **Compaction** — the lightest model family `/compact-then` compacts
 *      on when the conversation's cache has gone cold, one choice per family
 *      the live catalog serves, stored as a family name.
 *   5. **Arc Models** — the model families Run in New Session offers a
 *      per-model row for, one toggle per family the live catalog serves,
 *      each named by that family's newest model. Stored as families, so the
 *      menu rolls forward to a family's next version with nothing touched
 *      here (`lib/new-session-models.ts`).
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
 * settings-session-card-body.css [L06].
 *
 * @module components/tugways/cards/settings-session-card-body
 */

import React, { useEffect, useId, useState } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { TugSettingsGroup } from "../tug-settings-group";
import { TugChoiceGroup } from "../tug-choice-group";
import { TugOptionGroup } from "../tug-option-group";
import { TugLabel } from "../tug-label";
import { TugPopupButton } from "../tug-popup-button";
import { TugSlider } from "../tug-slider";
import { TugSwitch } from "../tug-switch";
import { TugValueInput } from "../tug-value-input";
import { useResponderForm } from "../use-responder-form";
import { AiConfigEditor } from "./ai-config-editor";
import { EDITOR_FONT_OPTIONS, FONT_SIZE_OPTIONS } from "./editor-font-options";
import { clampEditorTabSize, EditorSettingsStore } from "@/lib/editor-settings-store";
import { TranscriptSettingsStore } from "@/lib/transcript-settings-store";
import { DefaultsMetadataAdapter } from "@/lib/defaults-metadata-adapter";
import {
  computeAiConfigCommit,
  resolveAiConfigSources,
  type AiConfigBaseline,
} from "@/lib/ai-config";
import { createNumberFormatter } from "@/lib/tug-format";
import { useTugbankValue } from "@/lib/use-tugbank-value";
import {
  ARC_FAMILIES_KEY,
  COMPACT_FLOOR_KEY,
  DEFAULT_ARC_FAMILIES,
  DEFAULT_COMPACT_FLOOR,
  MODEL_DEFAULT_DOMAIN,
} from "@/lib/model";
import { arcFamilyChoices, parseArcFamilies, writeArcFamilies } from "@/lib/new-session-models";
import {
  AUTO_RESUME_BATTERY_FLOOR_KEY,
  AUTO_RESUME_DOMAIN,
  AUTO_RESUME_ENABLED_KEY,
  AUTO_RESUME_HAS_BATTERY_KEY,
  AUTO_RESUME_KEEP_AWAKE_KEY,
  type BatteryFloor,
  DEFAULT_BATTERY_FLOOR,
  parseAutoResumeEnabled,
  parseBatteryFloor,
  parseHasBattery,
  parseCompactFloor,
  parseKeepAwake,
  putAutoResumeEnabled,
  putCompactFloor,
  putBatteryFloor,
  putKeepAwake,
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
  // It owns the three deck-default stores the pickers write to.
  const [defaultsAdapter] = useState(() => new DefaultsMetadataAdapter());
  useEffect(
    () => () => {
      editorStore.dispose();
      transcriptStore.dispose();
      defaultsAdapter.dispose();
    },
    [editorStore, transcriptStore, defaultsAdapter],
  );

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

  // ---- Arc Models: which families Run in New Session offers ----
  //
  // The choices are the families the catalog serves today, each named by its
  // newest model; the stored value is family names. A saved family the
  // catalog does not serve right now has no toggle, and is kept through any
  // change made here, so it returns with its family.
  const arcFamiliesId = useId();
  const arcFamilies =
    useTugbankValue<string[] | null>(
      MODEL_DEFAULT_DOMAIN,
      ARC_FAMILIES_KEY,
      parseArcFamilies,
      null,
    ) ?? DEFAULT_ARC_FAMILIES;
  const arcChoices = arcFamilyChoices(defaults.models);
  const setArcFamilies = (checked: string[]): void => {
    const shown = new Set(arcChoices.map((c) => c.family));
    writeArcFamilies([
      ...arcFamilies.filter((family) => !shown.has(family)),
      ...checked,
    ]);
  };

  // ---- Compaction: the lightest family /compact-then compacts on ----
  //
  // The choices are the catalog's families, never a hardcoded list; the
  // stored value is a family name, so it rolls forward with each release.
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
    },
    setValueStringArray: {
      [arcFamiliesId]: (v: string[]) => setArcFamilies(v),
    },
  });

  return (
    <ResponderScope>
      <div
        className="settings-session-card"
        data-testid="settings-session-card"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <TugSettingsGroup
          label="Transcript"
          className="settings-session-card-group"
        >
          {/* Label + slider on one row, the slider taking the rest of the
              width (see the grid in settings-session-card-body.css).
              Magnification scales the whole transcript subtree (CSS `zoom`
              on `.session-card-transcript`) per card; the macOS app's View
              › Zoom (a transform on the deck root) still scales the entire
              window and composes with this. */}
          <div className="settings-session-card-slider-grid">
            <span className="settings-session-card-slider-label">Magnification</span>
            <TugSlider
              className="settings-session-card-slider"
              value={transcriptSettings.magnification}
              min={0.5}
              max={1.5}
              step={0.05}
              senderId={transcriptMagnificationSliderId}
              size="md"
              valueWidth="3.5rem"
              formatter={MAGNIFICATION_FORMATTER}
            />
          </div>
        </TugSettingsGroup>

        <TugSettingsGroup
          label="Prompt Editor"
          className="settings-session-card-group"
        >
          <div className="settings-session-card-row">
            <TugPopupButton
              className="settings-session-card-popup settings-session-card-popup-font"
              topLabel="Font"
              label={EDITOR_FONT_OPTIONS.find(f => f.value === editorSettings.fontId)?.label ?? "Font"}
              items={EDITOR_FONT_OPTIONS}
              senderId={fontPopupId}
              size="sm"
            />
            <TugPopupButton
              className="settings-session-card-popup settings-session-card-popup-size"
              topLabel="Size"
              label={`${editorSettings.fontSize}px`}
              items={FONT_SIZE_OPTIONS}
              senderId={fontSizePopupId}
              size="sm"
            />
          </div>

          <div className="settings-session-card-switches">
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
          </div>

          {/* Spaces per tab — the indent unit the Tab key inserts when
              auto-expand is on, and the render width of a literal tab
              either way. Its own row: a number field beside four
              switches reads as a fifth switch otherwise. */}
          <div className="settings-session-card-tabsize">
            <TugLabel size="sm">Spaces per tab</TugLabel>
            <TugValueInput
              value={editorSettings.tabSize}
              senderId={tabSizeId}
              min={1}
              max={16}
              step={1}
              size="sm"
            />
          </div>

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
              <TugChoiceGroup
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
              <TugChoiceGroup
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
                <TugLabel key={key} size="sm" emphasis="calm">
                  {`• ${key} ${effect}`}
                </TugLabel>
              ))}
            </div>
          </div>
        </TugSettingsGroup>

        <TugSettingsGroup
          label="Usage Limits"
          className="settings-session-card-group"
          data-testid="settings-auto-resume-group"
        >
          {/* When a usage limit refuses a turn, tugcast arms a resume at the
              reset; these are what it reads ([B03], [B11]). */}
          <div className="settings-session-card-switches">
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
          </div>
          <TugLabel size="sm" emphasis="calm">
            Closing the lid still puts the Mac to sleep. A resume more than ten
            minutes late is not sent; its offer asks instead.
          </TugLabel>
          {hasBattery ? (
            <div className="settings-session-card-floor-row" data-testid="settings-battery-floor">
              <span className="settings-session-card-slider-label">Stop keeping awake below</span>
              <TugChoiceGroup
                size="sm"
                senderId={batteryFloorId}
                value={batteryFloor}
                disabled={!keepAwake}
                aria-label="Stop keeping awake below"
                items={BATTERY_FLOOR_CHOICES}
              />
            </div>
          ) : null}
        </TugSettingsGroup>

        <TugSettingsGroup
          label="AI Model"
          className="settings-session-card-group"
        >
          {/* Defaults new cards adopt on first open — a card already carrying
              its own remembered value keeps it. The mixer's editor itself,
              on the page: a panel whose whole job is showing settings has no
              business hiding three of them behind a button, and the scope
              line is the one thing it says differently from the sheet. */}
          <div className="settings-session-card-ai">
            <AiConfigEditor
              sources={aiSources}
              value={aiSources.value}
              onChange={onAiChange}
              scopeNote="Defaults for new sessions. Existing sessions keep their settings."
              focusGroup={aiFocusGroup}
            />
          </div>
        </TugSettingsGroup>

        <TugSettingsGroup
          label="Compaction"
          className="settings-session-card-group"
          data-testid="settings-compaction-group"
        >
          {/* A family, not a version: the floor rolls forward with each
              release, and tugcast compacts on the current model whenever the
              cache is warm or the current model is already this light. */}
          {arcChoices.length > 0 ? (
            <TugChoiceGroup
              size="sm"
              senderId={compactFloorId}
              value={compactFloor}
              aria-label="Compaction floor"
              items={arcChoices.map((c) => ({ value: c.family, label: c.title }))}
              data-testid="settings-compact-floor"
            />
          ) : null}
          <TugLabel size="sm" emphasis="calm">
            {arcChoices.length > 0
              ? "The lightest model /compact-then compacts on when the conversation's cache has gone cold. Lighter models keep less of the conversation."
              : "The model list becomes available after the first request to Claude."}
          </TugLabel>
        </TugSettingsGroup>

        <TugSettingsGroup
          label="Arc Models"
          className="settings-session-card-group"
          data-testid="settings-arc-models-group"
        >
          {/* Families, not versions: a checked family is offered at its
              newest version, so a release changes the menu and not this. */}
          {arcChoices.length > 0 ? (
            <TugOptionGroup
              size="sm"
              senderId={arcFamiliesId}
              value={arcChoices
                .map((c) => c.family)
                .filter((family) => arcFamilies.includes(family))}
              aria-label="Arc models"
              items={arcChoices.map((c) => ({ value: c.family, label: c.title }))}
              data-testid="settings-arc-models"
            />
          ) : null}
          <TugLabel size="sm" emphasis="calm">
            {arcChoices.length > 0
              ? "Run in New Session offers each checked model, always at its newest version."
              : "The model list becomes available after the first request to Claude."}
          </TugLabel>
        </TugSettingsGroup>
      </div>
    </ResponderScope>
  );
}
