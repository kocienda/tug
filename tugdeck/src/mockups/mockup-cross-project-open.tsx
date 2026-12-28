/**
 * mockup-cross-project-open.tsx — when a command in one project's transcript
 * opens a new Session card, how does the user know which project it opened
 * on, and what happens when that was a guess?
 *
 * The motivating report: a Meerkat session briefs work that belongs in
 * Arthur, prints `/arc fix-sync @~/src/arthur/briefs/fix-sync-brief.md`, and
 * Open in New Session spawns the card on Meerkat, because today the new card
 * always takes the project of the card the right-click landed in. The arc then
 * fails, and nothing on the new card said it was on the wrong project.
 *
 * The mockup draws the two behaviours side by side, switched by one control:
 *
 * - **Today**: the menu says Open in New Session, the card opens on the
 *   origin card's project with no word about it, and `/arc` refuses.
 * - **Proposed**: the command's own evidence (an `@` path into another
 *   checkout, a brief whose record lives there) decides the project; the menu
 *   names it when it differs from this card's; the unsent composer wears a
 *   project chip saying where the card is and why, in the caution tone when
 *   that was a guess, and pressing it moves the card before anything runs;
 *   and a refused `/arc` offers to reopen where the brief lives.
 *
 * Four scenarios cover the cases: a brief in another project, a brief in this
 * one, a command with no evidence at all, and a brief in no project Tug knows.
 * Everything is mock state: nothing spawns, nothing runs.
 */

import "./mockup.css";
import "./mockup-cross-project-open.css";

import React, { useId, useState } from "react";
import { Folder } from "lucide-react";

import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { TugBadge } from "@/components/tugways/tug-badge";
import { TugContextMenu, type TugContextMenuEntry } from "@/components/tugways/tug-context-menu";
import { TugInlineAlert } from "@/components/tugways/tug-inline-alert";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugPopupButton, type TugPopupButtonItem } from "@/components/tugways/tug-popup-button";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { useResponderForm } from "@/components/tugways/use-responder-form";

import type { MockupDef } from "./mockup-registry";

// ---- The world ----

type ProjectId = "meerkat" | "arthur" | "wombat";

const PROJECTS: Record<ProjectId, { name: string; dir: string }> = {
  meerkat: { name: "Meerkat", dir: "~/src/meerkat" },
  arthur: { name: "Arthur", dir: "~/src/arthur" },
  wombat: { name: "Wombat", dir: "~/src/wombat" },
};

/** The project of the card the transcript is in: where the right-click lands. */
const ORIGIN: ProjectId = "meerkat";

type ScenarioId = "cross" | "same" | "none" | "unknown";
type Mode = "today" | "proposed";

interface Scenario {
  label: string;
  user: string;
  reply: string;
  name: string;
  args: string;
  /** The project the command has to run in: one, any, or none Tug knows. */
  needs: ProjectId | "any" | null;
  /** The project the command's own evidence names, when it names one. */
  fact: ProjectId | null;
  /** Why the evidence names it, in the chip's words. */
  factReason: string;
  /** Why a guess fell where it did, in the chip's words. */
  guessReason: string;
}

const SCENARIOS: Record<ScenarioId, Scenario> = {
  cross: {
    label: "Brief in Arthur",
    user: "The sync drift is Arthur's bug, not ours. Brief the fix there.",
    reply: "Wrote ~/src/arthur/briefs/fix-sync-brief.md. Open an arc on it:",
    name: "arc",
    args: "fix-sync @~/src/arthur/briefs/fix-sync-brief.md",
    needs: "arthur",
    fact: "arthur",
    factReason: "the brief lives here",
    guessReason: "",
  },
  same: {
    label: "Brief here",
    user: "Brief the log cleanup.",
    reply: "Wrote briefs/tidy-logs-brief.md. Open an arc on it:",
    name: "arc",
    args: "tidy-logs @briefs/tidy-logs-brief.md",
    needs: "meerkat",
    fact: "meerkat",
    factReason: "the brief lives here",
    guessReason: "",
  },
  none: {
    label: "No evidence",
    user: "Can someone else look over the last three commits?",
    reply: "A fresh session can review them:",
    name: "review",
    args: "the last three commits",
    needs: "any",
    fact: null,
    factReason: "",
    guessReason: "opened from a Meerkat card",
  },
  unknown: {
    label: "Brief nowhere known",
    user: "Brief the scratch experiment somewhere out of the way.",
    reply: "Wrote /tmp/scratch/scratch-brief.md. Open an arc on it:",
    name: "arc",
    args: "scratch @/tmp/scratch/scratch-brief.md",
    needs: null,
    fact: null,
    factReason: "",
    guessReason: "the brief is in no project Tug knows",
  },
};

const SCENARIO_ITEMS = (Object.keys(SCENARIOS) as ScenarioId[]).map((value) => ({
  value,
  label: SCENARIOS[value].label,
}));

const MODE_ITEMS = [
  { value: "today", label: "Today" },
  { value: "proposed", label: "Proposed" },
];

// ---- The rules ----

type How = "fact" | "guess" | "chosen";

/** Where a new card is, and the words the chip says about why. */
interface Placement {
  project: ProjectId;
  how: How;
}

/** Where Open in New Session puts the card, before anyone has chosen. */
function placeFresh(mode: Mode, s: Scenario): Placement {
  if (mode === "today" || s.fact === null) return { project: ORIGIN, how: "guess" };
  return { project: s.fact, how: "fact" };
}

/** The chip's reason, and whether it is said in the caution tone. */
function chipWords(s: Scenario, p: Placement): { reason: string; caution: boolean } {
  if (p.how === "fact") return { reason: s.factReason, caution: false };
  if (p.how === "guess") return { reason: `guessed · ${s.guessReason}`, caution: true };
  if (s.fact !== null && s.fact !== p.project) {
    return { reason: `you chose it · the brief lives in ${PROJECTS[s.fact].name}`, caution: true };
  }
  if (s.needs === null) return { reason: `you chose it · ${s.guessReason}`, caution: true };
  return { reason: "you chose it", caution: false };
}

type Outcome =
  | { kind: "ok"; words: string }
  | { kind: "refused"; title: string; words: string }
  | { kind: "redirect"; to: ProjectId; words: string }
  | { kind: "lost"; words: string };

/** What sending the command on `project` does. */
function send(mode: Mode, s: Scenario, project: ProjectId): Outcome {
  const where = PROJECTS[project].name;
  if (s.needs === "any") return { kind: "ok", words: `/${s.name} runs in ${where}.` };
  if (s.needs === project) {
    const arc = s.args.split(" ")[0];
    return { kind: "ok", words: `Arc ${arc} opened in ${where}, on its own worktree.` };
  }
  const path = s.args.split("@")[1] ?? "";
  if (mode === "today") {
    return {
      kind: "refused",
      title: "arc: the brief is not in this checkout",
      words: `${path} is outside ${PROJECTS[project].dir}.`,
    };
  }
  if (s.needs === null) {
    return {
      kind: "lost",
      words: `${path} is in no project Tug knows. Move the brief into a project, or choose one from the chip.`,
    };
  }
  return { kind: "redirect", to: s.needs, words: `${path} belongs to ${PROJECTS[s.needs].name}, not ${where}.` };
}

// ---- The mockup ----

interface NewCard extends Placement {
  /** Bumped on every spawn, so the card flashes where it lands. */
  generation: number;
  outcome: Outcome | null;
}

function MockupCrossProjectOpen(): React.ReactElement {
  const [scenarioId, setScenarioId] = useState<ScenarioId>("cross");
  const [mode, setMode] = useState<Mode>("today");
  const [card, setCard] = useState<NewCard | null>(null);
  const [here, setHere] = useState<Outcome | null>(null);

  const s = SCENARIOS[scenarioId];

  const reset = (): void => {
    setCard(null);
    setHere(null);
  };

  const spawn = (p: Placement): void => {
    setCard((c) => ({ ...p, generation: (c?.generation ?? 0) + 1, outcome: null }));
  };

  const onMenu = (value: string): void => {
    if (value === "here") {
      setHere(send(mode, s, ORIGIN));
      return;
    }
    if (value === "new") {
      spawn(placeFresh(mode, s));
      return;
    }
    const project = value.slice("new:".length) as ProjectId;
    spawn({ project, how: project === s.fact ? "fact" : "chosen" });
  };

  const onChip = (value: string): void => {
    const project = value as ProjectId;
    spawn({ project, how: project === s.fact ? "fact" : "chosen" });
  };

  const scenarioSender = useId();
  const modeSender = useId();
  const menuSender = useId();
  const chipSender = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [scenarioSender]: (v) => {
        setScenarioId(v as ScenarioId);
        reset();
      },
      [modeSender]: (v) => {
        setMode(v as Mode);
        reset();
      },
    },
    setValueString: {
      [menuSender]: onMenu,
      [chipSender]: onChip,
    },
  });

  return (
    <ResponderScope>
      <div className="mk-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="mk-section">
          <h2 className="mk-section-title">Try it</h2>
          <div className="mk-xp-controls">
            <TugSegmentedControl
              size="sm"
              items={SCENARIO_ITEMS}
              value={scenarioId}
              senderId={scenarioSender}
            />
            <TugSegmentedControl size="sm" items={MODE_ITEMS} value={mode} senderId={modeSender} />
            <TugPushButton size="sm" emphasis="ghost" onClick={reset}>
              Reset
            </TugPushButton>
          </div>
          <TugLabel size="2xs" volume="calm">
            Right-click the command in the Meerkat session, then send it from the card it opens.
          </TugLabel>
        </section>

        <section className="mk-section">
          <h2 className="mk-section-title">A session in Meerkat</h2>
          <div className="mk-xp-card" data-slot="cross-project-open-origin">
            <CardHead project={ORIGIN} showProject />
            <div className="mk-xp-transcript">
              <div className="mk-xp-turn" data-role="user">{s.user}</div>
              <div className="mk-xp-turn" data-role="assistant">
                <div>{s.reply}</div>
                <TugContextMenu items={menuItems(mode, s)} senderId={menuSender}>
                  <div className="mk-xp-command-row">
                    <code className="mk-xp-command">
                      /{s.name} {s.args}
                    </code>
                  </div>
                </TugContextMenu>
              </div>
              {here !== null && (
                <OutcomeAlert outcome={here} onRedirect={(to) => spawn({ project: to, how: "fact" })} />
              )}
            </div>
          </div>
        </section>

        <section className="mk-section">
          <h2 className="mk-section-title">The card it opens</h2>
          {card === null ? (
            <TugLabel size="2xs" volume="calm">
              Nothing opened yet.
            </TugLabel>
          ) : (
            <div className="mk-xp-card" data-slot="cross-project-open-new" key={card.generation}>
              <CardHead project={card.project} showProject={mode === "proposed"} />
              <div className="mk-xp-transcript" data-empty="true">
                {card.outcome === null ? "A fresh session, waiting for its first prompt." : null}
                {card.outcome !== null && (
                  <OutcomeAlert outcome={card.outcome} onRedirect={(to) => spawn({ project: to, how: "fact" })} />
                )}
              </div>
              {card.outcome === null && (
                <div className="mk-xp-composer">
                  {mode === "proposed" ? (
                    <ProjectChip scenario={s} placement={card} senderId={chipSender} />
                  ) : (
                    <TugLabel size="2xs" volume="whisper">
                      The project is named only in the masthead&apos;s telemetry popover.
                    </TugLabel>
                  )}
                  <div className="mk-xp-composer-row">
                    <code className="mk-xp-command">
                      /{s.name} {s.args}
                    </code>
                    <TugPushButton
                      size="sm"
                      emphasis="filled"
                      role="action"
                      onClick={() => setCard({ ...card, outcome: send(mode, s, card.project) })}
                    >
                      Send
                    </TugPushButton>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </ResponderScope>
  );
}

/** The right-click menu on the command, as each behaviour would write it. */
function menuItems(mode: Mode, s: Scenario): TugContextMenuEntry<string>[] {
  const head: TugContextMenuEntry<string>[] = [
    { action: TUG_ACTIONS.SET_VALUE, value: "here", label: "Run in This Session" },
  ];
  if (mode === "proposed" && s.fact !== null && s.fact !== ORIGIN) {
    return [
      ...head,
      { action: TUG_ACTIONS.SET_VALUE, value: `new:${s.fact}`, label: `Open in New Session in ${PROJECTS[s.fact].name}` },
      { action: TUG_ACTIONS.SET_VALUE, value: `new:${ORIGIN}`, label: `Open in New Session in ${PROJECTS[ORIGIN].name}` },
    ];
  }
  return [...head, { action: TUG_ACTIONS.SET_VALUE, value: "new", label: "Open in New Session" }];
}

/** A mock card's title bar. */
function CardHead({ project, showProject }: { project: ProjectId; showProject: boolean }): React.ReactElement {
  return (
    <div className="mk-xp-head">
      <span className="mk-xp-head-title">Session</span>
      {showProject && <span className="mk-xp-head-project">{PROJECTS[project].name}</span>}
    </div>
  );
}

/** The chip over an unsent opening command: where the card is, and why. */
function ProjectChip({
  scenario,
  placement,
  senderId,
}: {
  scenario: Scenario;
  placement: Placement;
  senderId: string;
}): React.ReactElement {
  const { reason, caution } = chipWords(scenario, placement);
  const items: TugPopupButtonItem<string>[] = (Object.keys(PROJECTS) as ProjectId[]).map((id) => ({
    action: TUG_ACTIONS.SET_VALUE,
    value: id,
    label: `${PROJECTS[id].name} — ${PROJECTS[id].dir}`,
  }));
  return (
    <div className="mk-xp-chip" data-caution={caution || undefined}>
      <TugPopupButton
        size="xs"
        label={
          <span className="mk-xp-chip-label">
            <Folder size={12} aria-hidden="true" />
            {PROJECTS[placement.project].name}
          </span>
        }
        items={items}
        senderId={senderId}
      />
      {placement.how === "guess" && (
        <TugBadge size="2xs" role="caution" emphasis="tinted">
          Guess
        </TugBadge>
      )}
      <span className="mk-xp-chip-reason">{reason}</span>
    </div>
  );
}

/** What a sent command answered, in the transcript it was sent from. */
function OutcomeAlert({
  outcome,
  onRedirect,
}: {
  outcome: Outcome;
  onRedirect: (to: ProjectId) => void;
}): React.ReactElement {
  switch (outcome.kind) {
    case "ok":
      return <TugInlineAlert tone="accent" title="Started" message={outcome.words} />;
    case "refused":
      return <TugInlineAlert tone="danger" title={outcome.title} message={outcome.words} />;
    case "lost":
      return <TugInlineAlert tone="caution" title="No project holds this brief" message={outcome.words} />;
    case "redirect":
      return (
        <TugInlineAlert
          tone="caution"
          title={`This brief lives in ${PROJECTS[outcome.to].name}`}
          message={outcome.words}
          trailing={
            <TugPushButton size="sm" emphasis="outlined" onClick={() => onRedirect(outcome.to)}>
              {`Reopen in ${PROJECTS[outcome.to].name}`}
            </TugPushButton>
          }
        />
      );
  }
}

export const mockup: MockupDef = {
  name: "cross-project-open",
  title: "Cross-Project Open",
  blurb: "When a command opens a new session, how does the user see which project it landed on, and fix a wrong guess?",
  icon: "FolderTree",
  size: { min: { width: 560, height: 480 }, preferred: { width: 760, height: 820 } },
  component: () => <MockupCrossProjectOpen />,
};
