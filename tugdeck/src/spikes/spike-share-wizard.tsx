/**
 * spike-share-wizard.tsx — can sharing turns be two short steps, with a SHARE
 * button on each turn that starts at the second, while the shade keeps the
 * controls it already has?
 *
 * The Share Turns shade today is one panel: an instruction, the count,
 * Select All, Clear All, Tools, Format, an Action menu, the button that wears
 * the menu's choice, and Done. `briefs/share-turns-rework-brief.md` splits it
 * in two and adds a SHARE button beside COPY in each entry's footer.
 *
 * **The shipping layout is kept.** Nothing here invents a row. The two steps
 * are the shipping shade's own rows, dealt out between them:
 *
 *  - **Step 1, pick turns** — the header with the count, Select All and Clear
 *    All at the right of its title row, exactly as shipped; then the bottom
 *    row with Done at its left and Next where the action button sits.
 *  - **Step 2, format and send** — the header naming what is selected; the
 *    form line as shipped, its first choice now Response only, Summaries,
 *    Full; and the bottom row as shipped: Done at the left, Action and the
 *    button that wears its choice at the right. Change Turns sits at the
 *    right of the title row, where step 1 has Select All and Clear All,
 *    and goes back to step 1.
 *
 * Live, on a stand-in Session card:
 *
 *  - **Share Turns…** opens step 1; **SHARE** in a turn's footer opens step 2
 *    with that turn alone selected.
 *  - The shade pushes: the transcript above gives up the shade's height.
 *  - Both steps are laid in one cell and the shade is as tall as the taller,
 *    so stepping never moves the transcript's bottom edge.
 *  - In step 2 the transcript previews the share: a turn left out dims, and
 *    under Response only a selected answer's work is struck through.
 *  - Copy, Save… and Share… lower the shade; Preview… leaves it standing.
 *
 * Two questions are open, each with a control above the stage: whether the
 * checks stay visible in step 2, and what the first choice is labelled now
 * that its first value is Response only.
 *
 * The choices are local data of the spike ([L24]); the controls report
 * through the chain to its one responder, as the shipping shade's do ([L11]).
 */

import "./spike.css";
import "./spike-share-wizard.css";

import React, { useId, useRef, useState } from "react";
import { Check, Share } from "lucide-react";

import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { useShareFormFit } from "@/components/tugways/cards/session-share-view";
import { SHARE_ACTION_LABELS, StableLabel } from "@/components/tugways/cards/share-parts";
import type { ActionEvent } from "@/components/tugways/responder-chain";
import { TugChoiceGroup, type TugChoiceItem } from "@/components/tugways/tug-choice-group";
import { TugPopupButton, type TugPopupButtonItem } from "@/components/tugways/tug-popup-button";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useResponder } from "@/components/tugways/use-responder";
import type { ShareAction } from "@/lib/share-turns-store";

import type { SpikeDef } from "./spike-registry";

// ---------------------------------------------------------------------------
// The stand-in transcript
// ---------------------------------------------------------------------------

interface WorkLine {
  kind: "tool" | "prose";
  text: string;
}

interface Entry {
  id: string;
  who: string;
  address: string;
  /** What came before the response: tool calls and interim narration. */
  work: ReadonlyArray<WorkLine>;
  text: string;
  footer: string;
}

const ENTRIES: ReadonlyArray<Entry> = [
  {
    id: "u17",
    who: "You",
    address: "#u17",
    work: [],
    text: "How much more memory does an idle iOS 27 simulator take than an iOS 26 one?",
    footer: "OK",
  },
  {
    id: "a17",
    who: "Opus 5.5",
    address: "#a17",
    work: [
      { kind: "tool", text: "Write  measure.sh" },
      { kind: "tool", text: "Bash  bash /tmp/simmem2/measure.sh ios26" },
      { kind: "prose", text: "iOS 26.3 peaked at about 5.1 GB. Before I run 27.0, I’ll check the samples’ shape." },
      { kind: "tool", text: "Bash  bash /tmp/simmem2/measure.sh ios27" },
    ],
    text: "An idle iOS 27.0 simulator takes about 2.4 times the memory of iOS 26.3: about 12.5 GB against 5.1 GB.",
    footer: "OK • 11m 25s • 8.6K tokens",
  },
  {
    id: "u18",
    who: "You",
    address: "#u18",
    work: [],
    text: "Does that hold with two simulators booted at once?",
    footer: "OK",
  },
  {
    id: "a18",
    who: "Opus 5.5",
    address: "#a18",
    work: [
      { kind: "tool", text: "Bash  bash /tmp/simmem2/measure.sh ios27 --devices 2" },
      { kind: "prose", text: "Two devices settle more slowly, so I’ll sample for six minutes instead of four." },
      { kind: "tool", text: "Bash  awk 'NR==1 || NR%6==2' /tmp/simmem2/ios27x2.tsv" },
    ],
    text: "Yes. Two idle iOS 27.0 simulators settle at about 24.6 GB together, so the cost is per device and nothing is shared.",
    footer: "OK • 7m 02s • 5.1K tokens",
  },
];

// ---------------------------------------------------------------------------
// The choices
// ---------------------------------------------------------------------------

type Mode = "closed" | "pick" | "send";

const ACTIONS: ReadonlyArray<ShareAction> = ["preview", "copy", "save", "share"];
const ACTION_LABELS = ACTIONS.map((action) => SHARE_ACTION_LABELS[action]);
const ACTION_ITEMS: TugPopupButtonItem<string>[] = ACTIONS.map((action) => ({
  action: TUG_ACTIONS.SELECT_VALUE,
  value: action,
  label: SHARE_ACTION_LABELS[action],
}));

const WORK_ITEMS: TugChoiceItem[] = [
  { value: "response", label: "Response only" },
  { value: "summaries", label: "Summaries" },
  { value: "full", label: "Full" },
];

const FORMAT_ITEMS: TugChoiceItem[] = [
  { value: "pdf", label: "PDF" },
  { value: "png", label: "Image" },
  { value: "markdown", label: "Markdown" },
];

// The spike's own knobs, one per open question.
const WIDTH_ITEMS: TugChoiceItem[] = [
  { value: "wide", label: "Wide card" },
  { value: "narrow", label: "Narrow card" },
];

const CHECKS_ITEMS: TugChoiceItem[] = [
  { value: "shown", label: "Shown" },
  { value: "hidden", label: "Hidden" },
];

const WORK_LABEL_ITEMS: TugChoiceItem[] = [
  { value: "Tools", label: "Tools" },
  { value: "Include", label: "Include" },
  { value: "Detail", label: "Detail" },
  { value: "Show", label: "Show" },
];

/** "No turns selected", "1 turn selected", "3 turns selected": the shipping count. */
function countLabel(count: number): string {
  if (count === 0) return "No turns selected";
  return count === 1 ? "1 turn selected" : `${count} turns selected`;
}

/** Step 2's description: "1 turn · #a17", "3 turns · #u17, #a17, #a18". */
function selectionLine(selected: ReadonlySet<string>): string {
  const picked = ENTRIES.filter((entry) => selected.has(entry.id));
  if (picked.length === 0) return "No turns selected";
  const noun = picked.length === 1 ? "1 turn" : `${picked.length} turns`;
  return `${noun} · ${picked.map((entry) => entry.address).join(", ")}`;
}

// ---------------------------------------------------------------------------
// The spike
// ---------------------------------------------------------------------------

/**
 * The shipping form line, with the shipping fit: one line when it fits,
 * stacked when not. A component of its own so the fit mounts with the shade.
 */
function SendForm({ children }: { children: React.ReactNode }): React.ReactElement {
  const formRef = useRef<HTMLDivElement | null>(null);
  useShareFormFit(formRef);
  return (
    <div className="session-share-view__form" ref={formRef}>
      {children}
    </div>
  );
}

function SpikeShareWizard(): React.ReactElement {
  // The mode, and what a share remembers.
  const [mode, setMode] = useState<Mode>("closed");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [format, setFormat] = useState("pdf");
  const [work, setWork] = useState("response");
  const [action, setAction] = useState<ShareAction>("copy");
  const [said, setSaid] = useState("Nothing sent yet.");

  // The open questions' knobs.
  const [width, setWidth] = useState("wide");
  const [checks, setChecks] = useState("shown");
  const [workLabel, setWorkLabel] = useState("Tools");

  const formatId = useId();
  const workId = useId();
  const actionId = useId();
  const widthId = useId();
  const checksId = useId();
  const workLabelId = useId();
  const responderId = useId();
  const { ResponderScope, responderRef } = useResponder({
    id: responderId,
    actions: {
      [TUG_ACTIONS.SELECT_VALUE]: (event: ActionEvent) => {
        const value = event.value;
        if (typeof value !== "string") return;
        if (event.sender === formatId) setFormat(value);
        else if (event.sender === workId) setWork(value);
        else if (event.sender === actionId) setAction(value as ShareAction);
        else if (event.sender === widthId) setWidth(value);
        else if (event.sender === checksId) setChecks(value);
        else if (event.sender === workLabelId) setWorkLabel(value);
      },
    },
  });

  const leave = (): void => {
    setMode("closed");
    setSelected(new Set());
  };
  const openPick = (): void => {
    setSelected(new Set());
    setMode("pick");
  };
  const openSendFor = (id: string): void => {
    setSelected(new Set([id]));
    setMode("send");
  };
  const toggle = (id: string): void => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };
  const go = (): void => {
    const what = `${selectionLine(selected)} as ${FORMAT_ITEMS.find((f) => f.value === format)?.label}, ${WORK_ITEMS.find((w) => w.value === work)?.label}`;
    if (action === "preview") {
      setSaid(`Previewed ${what}. The shade stays up.`);
      return;
    }
    setSaid(`${SHARE_ACTION_LABELS[action].replace("…", "")}: ${what}. The shade lowers.`);
    leave();
  };

  const count = selected.size;
  const checksVisible = mode === "pick" || (mode === "send" && checks === "shown");
  const actionLabel = <StableLabel label={SHARE_ACTION_LABELS[action]} labels={ACTION_LABELS} />;

  return (
    <ResponderScope>
      <div className="sp-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="sp-section">
          <h2 className="sp-section-title">The open questions</h2>
          <div className="sp-sw-knobs">
            <span className="sp-sw-knob-label">Card</span>
            <TugChoiceGroup items={WIDTH_ITEMS} value={width} senderId={widthId} size="sm" commit="live" aria-label="Card width" />
            <span className="sp-sw-knob-label">1 · Checks in step 2</span>
            <TugChoiceGroup items={CHECKS_ITEMS} value={checks} senderId={checksId} size="sm" commit="live" aria-label="Checks in step 2" />
            <span className="sp-sw-knob-label">2 · First choice’s label</span>
            <TugChoiceGroup items={WORK_LABEL_ITEMS} value={workLabel} senderId={workLabelId} size="sm" commit="live" aria-label="First choice's label" />
          </div>
        </section>

        <section className="sp-section">
          <h2 className="sp-section-title">The card</h2>
          <p className="sp-sw-note">
            Press <strong>Share Turns…</strong> for step 1, or <strong>SHARE</strong> under a turn for step 2. {said}
          </p>
          <div className="sp-sw-card" data-width={width} data-mode={mode} data-work={work}>
            <div className="sp-sw-masthead">
              <span className="sp-sw-masthead-title">webbo-ci/loving-chute</span>
              <TugPushButton size="xs" emphasis="outlined" role="action" onClick={openPick}>
                Share Turns…
              </TugPushButton>
            </div>

            {/* The transcript: a flex item above the shade, so the shade's
                height is room it gives up, never rows it hides. */}
            <div className="sp-sw-transcript">
              {ENTRIES.map((entry) => {
                const isSelected = selected.has(entry.id);
                return (
                  <div key={entry.id} className="sp-sw-entry" data-selected={isSelected ? "true" : "false"}>
                    <div className="sp-sw-entry-header">
                      <span className="sp-sw-who">{entry.who}</span>
                      <span className="sp-sw-address">{entry.address}</span>
                      {checksVisible ? (
                        <button
                          type="button"
                          role="checkbox"
                          className="sp-sw-mark"
                          aria-checked={isSelected}
                          aria-label="Share this entry"
                          data-checked={isSelected ? "true" : "false"}
                          onClick={() => toggle(entry.id)}
                        >
                          <Check className="sp-sw-mark-check" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                    {entry.work.map((line, index) => (
                      <div key={index} className="sp-sw-work" data-kind={line.kind}>
                        {line.text}
                      </div>
                    ))}
                    <div className="sp-sw-text">{entry.text}</div>
                    <div className="sp-sw-footer">
                      <span className="sp-sw-footer-facts">✓ {entry.footer}</span>
                      <span className="sp-sw-footer-dot">•</span>
                      <TugPushButton size="2xs" emphasis="ghost" role="action">
                        COPY
                      </TugPushButton>
                      <span className="sp-sw-footer-dot">•</span>
                      <TugPushButton size="2xs" emphasis="ghost" role="action" onClick={() => openSendFor(entry.id)}>
                        SHARE
                      </TugPushButton>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* The shade. Both steps share one grid cell, the one not showing
                hidden and inert, so the shade is as tall as the taller step
                at any width. Each step is the shipping shade's own column. */}
            {mode !== "closed" ? (
              <div className="sp-sw-shade">
                {/* Step 1: the shipping header, then Done and Next. */}
                <div className="sp-sw-step" data-showing={mode === "pick" ? "true" : "false"} inert={mode !== "pick"}>
                  <div className="sp-sw-header tug-sheet-header" data-has-description="true" data-icon-tone="active">
                    <div className="tug-sheet-icon" aria-hidden="true">
                      <Share />
                    </div>
                    <div className="tug-sheet-heading">
                      <div className="session-share-view__title-row">
                        <div className="tug-sheet-title">Share Turns</div>
                        <div className="session-share-view__marks">
                          <span className="session-share-view__count">{countLabel(count)}</span>
                          <TugPushButton
                            size="sm"
                            emphasis="outlined"
                            role="action"
                            onClick={() => setSelected(new Set(ENTRIES.map((entry) => entry.id)))}
                          >
                            Select All
                          </TugPushButton>
                          <TugPushButton
                            size="sm"
                            emphasis="outlined"
                            role="action"
                            disabled={count === 0}
                            onClick={() => setSelected(new Set())}
                          >
                            Clear All
                          </TugPushButton>
                        </div>
                      </div>
                      <p className="tug-sheet-description">
                        Check the box at the right of each turn you want to share. Shift-click a box to select every
                        turn between it and the last one you clicked.
                      </p>
                    </div>
                  </div>
                  <div className="share-parts__actions tug-sheet-actions">
                    <TugPushButton size="sm" emphasis="outlined" role="action" onClick={leave}>
                      Done
                    </TugPushButton>
                    <span className="share-parts__spacer" />
                    {/* Only the showing step holds the default: both stay
                        mounted, and a hidden default button would take the
                        look from the one in view. */}
                    <TugPushButton
                      size="sm"
                      emphasis="primary"
                      role="action"
                      disabled={count === 0}
                      persistentDefaultRing={mode === "pick"}
                      onClick={() => setMode("send")}
                    >
                      <StableLabel label="Next" labels={ACTION_LABELS} />
                    </TugPushButton>
                  </div>
                </div>

                {/* Step 2: the shipping header, form line and bottom row. */}
                <div className="sp-sw-step" data-showing={mode === "send" ? "true" : "false"} inert={mode !== "send"}>
                  <div className="sp-sw-header tug-sheet-header" data-has-description="true" data-icon-tone="active">
                    <div className="tug-sheet-icon" aria-hidden="true">
                      <Share />
                    </div>
                    <div className="tug-sheet-heading">
                      <div className="session-share-view__title-row">
                        <div className="tug-sheet-title">Share Turns</div>
                        <div className="session-share-view__marks">
                          <TugPushButton size="sm" emphasis="outlined" role="action" onClick={() => setMode("pick")}>
                            Change Turns
                          </TugPushButton>
                        </div>
                      </div>
                      <p className="tug-sheet-description">{selectionLine(selected)}</p>
                    </div>
                  </div>
                  <SendForm>
                    <span className="share-parts__label session-share-view__label--lead">{workLabel}</span>
                    <span className="share-parts__control sp-sw-control">
                      <TugChoiceGroup items={WORK_ITEMS} value={work} senderId={workId} size="sm" commit="live" aria-label={workLabel} />
                    </span>
                    <span className="share-parts__label session-share-view__label--format">Format</span>
                    <span className="share-parts__control sp-sw-control">
                      <TugChoiceGroup items={FORMAT_ITEMS} value={format} senderId={formatId} size="sm" commit="live" aria-label="Format" />
                    </span>
                  </SendForm>
                  <div className="share-parts__actions tug-sheet-actions sp-sw-actions">
                    <TugPushButton size="sm" emphasis="outlined" role="action" onClick={leave}>
                      Done
                    </TugPushButton>
                    {/* Action, its menu and its button travel together: on
                        a card too narrow for one row they wrap as a group
                        under Done, never into one another. */}
                    <span className="sp-sw-go">
                      <span className="share-parts__label">Action</span>
                      <span className="share-parts__control sp-sw-control">
                        <TugPopupButton label={actionLabel} items={ACTION_ITEMS} senderId={actionId} size="sm" aria-label="Action" />
                      </span>
                    <TugPushButton
                      size="sm"
                      emphasis="primary"
                      role="action"
                      disabled={count === 0}
                      persistentDefaultRing={mode === "send"}
                      onClick={go}
                    >
                      {actionLabel}
                    </TugPushButton>
                    </span>
                  </div>
                </div>
              </div>
            ) : null}

            <div className="sp-sw-z2">Z2 status bar</div>
          </div>
        </section>
      </div>
    </ResponderScope>
  );
}

export const spike: SpikeDef = {
  name: "share-wizard",
  title: "Share Wizard",
  blurb:
    "Sharing turns as two steps — pick the turns, then format and send — in the shipping shade's own rows, with a SHARE button on each turn that starts at the second.",
  icon: "Share",
  component: () => <SpikeShareWizard />,
};
