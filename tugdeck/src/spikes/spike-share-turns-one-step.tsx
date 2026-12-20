/**
 * spike-share-turns-one-step.tsx — can Share Turns be one step that a first-time
 * user understands without being told how it works?
 *
 * The shipping shade has two steps in one grid cell. Step 1 holds only a
 * header and Done/Next, so it stands as tall as step 2 with an empty band in
 * the middle, which is where a user looks for the turns to pick. The turns are
 * actually checked in the transcript margin, out of view. This spike folds the
 * two steps into one shade: the header names what is selected (or says where
 * to select when nothing is), the Include and Format form sits under it, and
 * the action row closes it. The checks stay in the transcript the whole time.
 *
 * The switches above the card pose the questions still open:
 *
 *  - **Opened from**: what each door preselects today, beside a proposed
 *    default (the last turn), so the opening state can be judged on sight.
 *  - **Selected look**: the check alone (today), an accent rail and wash on a
 *    selected entry, or the rail plus dimming the bodies of unselected entries.
 *  - **Check**: today's bare square, or a square labelled "Share".
 *
 * Selected entries scrolled out of view are counted in cues at the
 * transcript's top and bottom edges. A cue's count and visibility are DOM
 * writes made on scroll, never React state ([L06]); a click on a cue scrolls
 * to the nearest selected entry on that side.
 */

import "./spike.css";
import "./spike-share-turns-one-step.css";
import "@/components/tugways/cards/share-turn-mark.css";

import React, { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, Share } from "lucide-react";

import { ShareActionRow, SHARE_ACTION_LABELS } from "@/components/tugways/cards/share-parts";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugLink } from "@/components/tugways/tug-link";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSegmentedControl, type TugSegmentedControlItem } from "@/components/tugways/tug-segmented-control";
import { TugSheetHeader } from "@/components/tugways/tug-sheet-header";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import type { ShareAction } from "@/lib/share-turns-store";

import type { SpikeDef } from "./spike-registry";

// ---------------------------------------------------------------------------
// The transcript
// ---------------------------------------------------------------------------

interface MockTurn {
  n: number;
  you: string;
  claude: string;
}

const TURNS: readonly MockTurn[] = [
  { n: 1, you: "What does the share shade do with a private session?", claude: "It asks once per visit before rendering anything, and remembers the answer until the mode is left." },
  { n: 2, you: "Where are the checks drawn?", claude: "At the right of each entry's header, after its address. The prompt and the answer are checked apart." },
  { n: 3, you: "Why two steps?", claude: "Picking and sending were kept apart so the form would not crowd the instruction. Both steps share one grid cell, so the shade is as tall as the second." },
  { n: 4, you: "Try the one-step shade.", claude: "The form moves up under the header and the action row closes it. Nothing is left empty." },
  { n: 5, you: "What happens to Next?", claude: "It goes. The action button is the default from the start, and it is disabled only while nothing is checked." },
  { n: 6, you: "And Change Turns?", claude: "It goes too. The checks never hide, so the selection can be changed at any moment." },
  { n: 7, you: "Can a user see what is selected if it scrolled away?", claude: "The transcript's edges count the selected entries above and below the view. A click on a count scrolls to the nearest one." },
  { n: 8, you: "What should Share Turns… preselect?", claude: "Today, nothing. The spike offers the last turn as the default, so the first check a user sees is one already ticked." },
];

/** Every entry key, in transcript order: the prompt, then the answer, per turn. */
const ORDER: readonly string[] = TURNS.flatMap((t) => [`u${t.n}`, `a${t.n}`]);

function turnOf(key: string): number {
  return Number(key.slice(1));
}

// ---------------------------------------------------------------------------
// The switches
// ---------------------------------------------------------------------------

type Opened = "command" | "from-here" | "turn-share" | "proposed";
type Look = "check" | "rail" | "dim";
type MarkStyle = "square" | "labeled";

const OPENED_ITEMS: TugSegmentedControlItem[] = [
  { value: "command", label: "Share Turns…" },
  { value: "from-here", label: "Share from Here… on #u3" },
  { value: "turn-share", label: "SHARE on #a6" },
  { value: "proposed", label: "Proposed: last turn" },
];

const LOOK_ITEMS: TugSegmentedControlItem[] = [
  { value: "check", label: "Check only" },
  { value: "rail", label: "Rail" },
  { value: "dim", label: "Rail + dim" },
];

const MARK_ITEMS: TugSegmentedControlItem[] = [
  { value: "square", label: "Square" },
  { value: "labeled", label: "Labelled" },
];

const TOOL_MODE_ITEMS: TugSegmentedControlItem[] = [
  { value: "response", label: "Response only" },
  { value: "summaries", label: "Summaries" },
  { value: "full", label: "Full" },
];

const FORMAT_ITEMS: TugSegmentedControlItem[] = [
  { value: "pdf", label: "PDF" },
  { value: "png", label: "Image" },
  { value: "markdown", label: "Markdown" },
  { value: "rtf", label: "Rich Text" },
];

const FORMAT_NAMES: Record<string, string> = { pdf: "PDF", png: "an image", markdown: "Markdown", rtf: "Rich Text" };
const ACTIONS: ReadonlyArray<ShareAction> = ["preview", "copy", "save", "share"];

/** What each door selects on opening, and the entry it scrolls to. */
function opening(opened: Opened): { selected: Set<string>; anchor: string | null } {
  switch (opened) {
    case "command":
      return { selected: new Set(), anchor: null };
    case "from-here": {
      const at = ORDER.indexOf("u3");
      return { selected: new Set(ORDER.slice(at)), anchor: "u3" };
    }
    case "turn-share":
      return { selected: new Set(["a6"]), anchor: "a6" };
    case "proposed": {
      const last = TURNS[TURNS.length - 1].n;
      return { selected: new Set([`u${last}`, `a${last}`]), anchor: `u${last}` };
    }
  }
}

/** "turns 3–8", "turn 6", "turns 2, 5–6". */
function turnRanges(turns: number[]): string {
  const runs: string[] = [];
  let i = 0;
  while (i < turns.length) {
    let j = i;
    while (j + 1 < turns.length && turns[j + 1] === turns[j] + 1) j += 1;
    runs.push(i === j ? `${turns[i]}` : `${turns[i]}–${turns[j]}`);
    i = j + 1;
  }
  return `${turns.length === 1 ? "turn" : "turns"} ${runs.join(", ")}`;
}

/** What the shade's description says about the selection. */
function selectionLine(selected: ReadonlySet<string>): string {
  const keys = ORDER.filter((k) => selected.has(k));
  const turns = [...new Set(keys.map(turnOf))];
  const prompts = keys.filter((k) => k.startsWith("u")).length;
  const answers = keys.length - prompts;
  const parts: string[] = [];
  if (prompts > 0) parts.push(prompts === 1 ? "1 prompt" : `${prompts} prompts`);
  if (answers > 0) parts.push(answers === 1 ? "1 answer" : `${answers} answers`);
  return `${parts.join(" and ")} from ${turnRanges(turns)}`;
}

// ---------------------------------------------------------------------------
// The spike
// ---------------------------------------------------------------------------

function SpikeShareTurnsOneStep(): React.ReactElement {
  const [opened, setOpened] = useState<Opened>("command");
  const [look, setLook] = useState<Look>("rail");
  const [markStyle, setMarkStyle] = useState<MarkStyle>("labeled");
  const [selection, setSelection] = useState(() => opening("command"));
  const [toolMode, setToolMode] = useState("response");
  const [format, setFormat] = useState("pdf");
  const [action, setAction] = useState<ShareAction>("copy");
  const [sent, setSent] = useState<string | null>(null);

  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const cueAboveRef = useRef<HTMLButtonElement | null>(null);
  const cueBelowRef = useRef<HTMLButtonElement | null>(null);

  const open = useCallback((next: Opened) => {
    setOpened(next);
    setSelection(opening(next));
    setSent(null);
  }, []);

  // Scroll the door's anchor into view on opening, as the card would.
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller === null) return;
    const anchor = opening(opened).anchor;
    const target = anchor === null ? null : scroller.querySelector<HTMLElement>(`[data-entry="${anchor}"]`);
    if (target === null) scroller.scrollTop = scroller.scrollHeight;
    else scroller.scrollTop = target.offsetTop - 8;
  }, [opened]);

  // The edge cues: how many selected entries lie wholly above and below the
  // view. DOM writes on scroll and on a selection change ([L06]).
  const updateCues = useCallback(() => {
    const scroller = scrollerRef.current;
    if (scroller === null) return;
    const view = scroller.getBoundingClientRect();
    let above = 0;
    let below = 0;
    for (const el of scroller.querySelectorAll<HTMLElement>('[data-entry][data-selected="true"]')) {
      const r = el.getBoundingClientRect();
      if (r.bottom <= view.top + 1) above += 1;
      else if (r.top >= view.bottom - 1) below += 1;
    }
    const write = (cue: HTMLButtonElement | null, n: number, side: string): void => {
      if (cue === null) return;
      cue.dataset.count = String(n);
      const words = cue.querySelector<HTMLElement>(".sp-st-cue-words");
      if (words !== null) words.textContent = `${n} selected ${side}`;
    };
    write(cueAboveRef.current, above, "above");
    write(cueBelowRef.current, below, "below");
  }, []);

  useLayoutEffect(() => {
    updateCues();
  }, [selection, updateCues]);

  const scrollToNearest = useCallback((side: "above" | "below") => {
    const scroller = scrollerRef.current;
    if (scroller === null) return;
    const view = scroller.getBoundingClientRect();
    const entries = [...scroller.querySelectorAll<HTMLElement>('[data-entry][data-selected="true"]')];
    const target =
      side === "above"
        ? entries.filter((el) => el.getBoundingClientRect().bottom <= view.top + 1).pop()
        : entries.find((el) => el.getBoundingClientRect().top >= view.bottom - 1);
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, []);

  const toggle = useCallback((key: string, extend: boolean) => {
    setSent(null);
    setSelection((s) => {
      const selected = new Set(s.selected);
      if (extend && s.anchor !== null) {
        const a = ORDER.indexOf(s.anchor);
        const b = ORDER.indexOf(key);
        const [lo, hi] = a < b ? [a, b] : [b, a];
        for (const k of ORDER.slice(lo, hi + 1)) selected.add(k);
      } else if (selected.has(key)) {
        selected.delete(key);
      } else {
        selected.add(key);
      }
      return { selected, anchor: key };
    });
  }, []);

  const count = selection.selected.size;
  const selectAll = useCallback(() => {
    setSent(null);
    setSelection({ selected: new Set(ORDER), anchor: null });
  }, []);
  const clearAll = useCallback(() => {
    setSent(null);
    setSelection({ selected: new Set(), anchor: null });
  }, []);

  const openedSender = useId();
  const lookSender = useId();
  const markSender = useId();
  const toolSender = useId();
  const formatSender = useId();
  const actionSender = useId();
  const focusGroup = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [openedSender]: (v) => open(v as Opened),
      [lookSender]: (v) => setLook(v as Look),
      [markSender]: (v) => setMarkStyle(v as MarkStyle),
      [toolSender]: (v) => setToolMode(v),
      [formatSender]: (v) => setFormat(v),
      [actionSender]: (v) => setAction(v as ShareAction),
    },
  });

  const go = useCallback(() => {
    const what = selectionLine(selection.selected);
    const verb = SHARE_ACTION_LABELS[action].replace("…", "");
    setSent(`${verb}: ${what}, as ${FORMAT_NAMES[format]}.`);
  }, [selection, action, format]);

  return (
    <ResponderScope>
      <div className="sp-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="sp-section">
          <h2 className="sp-section-title">Switches</h2>
          <div className="sp-st-switches">
            <span className="sp-st-switch-label">Opened from</span>
            <TugSegmentedControl size="sm" items={OPENED_ITEMS} value={opened} senderId={openedSender} />
            <span className="sp-st-switch-label">Selected look</span>
            <TugSegmentedControl size="sm" items={LOOK_ITEMS} value={look} senderId={lookSender} />
            <span className="sp-st-switch-label">Check</span>
            <div className="sp-st-switch-row">
              <TugSegmentedControl size="sm" items={MARK_ITEMS} value={markStyle} senderId={markSender} />
              <TugPushButton size="sm" emphasis="ghost" onClick={() => open(opened)}>
                Reopen
              </TugPushButton>
            </div>
          </div>
          <TugLabel size="2xs" volume="calm">
            Check turns in the transcript, shift-click to check a run, scroll a selection out of view to see the
            edge counts. Everything below the transcript is the one shade.
          </TugLabel>
        </section>

        <section className="sp-section">
          <h2 className="sp-section-title">A Session card in share mode</h2>
          <div className="sp-st-card" data-look={look} data-mark={markStyle} data-empty={count === 0 ? "true" : "false"}>
            <div className="sp-st-pane">
              <button
                ref={cueAboveRef}
                type="button"
                className="sp-st-cue sp-st-cue--above"
                data-count="0"
                onClick={() => scrollToNearest("above")}
              >
                <ArrowUp aria-hidden="true" />
                <span className="sp-st-cue-words" />
              </button>
              <div className="sp-st-scroller" ref={scrollerRef} onScroll={updateCues}>
                {TURNS.map((t) => (
                  <React.Fragment key={t.n}>
                    <MockEntry
                      entryKey={`u${t.n}`}
                      who="You"
                      text={t.you}
                      selected={selection.selected.has(`u${t.n}`)}
                      onToggle={toggle}
                    />
                    <MockEntry
                      entryKey={`a${t.n}`}
                      who="Claude"
                      text={t.claude}
                      selected={selection.selected.has(`a${t.n}`)}
                      onToggle={toggle}
                    />
                  </React.Fragment>
                ))}
              </div>
              <button
                ref={cueBelowRef}
                type="button"
                className="sp-st-cue sp-st-cue--below"
                data-count="0"
                onClick={() => scrollToNearest("below")}
              >
                <ArrowDown aria-hidden="true" />
                <span className="sp-st-cue-words" />
              </button>
            </div>

            {/* The one-step shade. */}
            <div className="sp-st-shade" role="group" aria-label="Share turns">
              <TugSheetHeader
                className="sp-st-header"
                icon={<Share />}
                iconTone="active"
                title="Share Turns"
              />
              {/* The call to action, on the title's left edge: what to do, with
                  select all and clear all as links in the sentence. */}
              <div className="sp-st-cta">
                <div className="sp-st-cta-body">
                  {count === 0 ? (
                    <p className="sp-st-cta-line">
                      Check the turns you want to share in the transcript above, or{" "}
                      <ActionLink onPress={selectAll}>select all turns</ActionLink>.
                    </p>
                  ) : (
                    <p className="sp-st-cta-line">
                      Sharing <strong>{selectionLine(selection.selected)}</strong>. Check more above,{" "}
                      <ActionLink onPress={selectAll}>select all turns</ActionLink>, or{" "}
                      <ActionLink onPress={clearAll}>clear all turns</ActionLink>.
                    </p>
                  )}
                  <p className="sp-st-cta-hint">Shift-click a check to take every turn between it and the last one.</p>
                </div>
              </div>
              <div className="sp-st-form">
                <span className="sp-st-form-label">Include</span>
                <TugSegmentedControl
                  size="sm"
                  items={TOOL_MODE_ITEMS}
                  value={toolMode}
                  senderId={toolSender}
                  aria-label="Include"
                />
                <span className="sp-st-form-label">Format</span>
                <TugSegmentedControl
                  size="sm"
                  items={FORMAT_ITEMS}
                  value={format}
                  senderId={formatSender}
                  aria-label="Format"
                />
              </div>
              <ShareActionRow
                actions={ACTIONS}
                action={action}
                actionSenderId={actionSender}
                canAct={count > 0}
                rendering={false}
                onDone={() => open(opened)}
                onGo={go}
                focusGroup={focusGroup}
                focusOrder={{ done: 0, action: 1, go: 2 }}
                testId="sp-share-turns"
                isDefault
              />
            </div>
            <div className="sp-st-composer">Composer</div>
          </div>
          <TugLabel size="2xs" volume="calm">
            {sent ?? "Done reopens the spike from the same door, as a fresh visit would."}
          </TugLabel>
        </section>
      </div>
    </ResponderScope>
  );
}

/**
 * A word in the call to action's sentence that acts: the themed link look,
 * announced as a button. `TugLink` is an anchor and takes an `href`, so the
 * spike hands it `#` and stops the navigation; a graduated version wants an
 * action form of the link primitive rather than this.
 */
function ActionLink({ onPress, children }: { onPress: () => void; children: React.ReactNode }): React.ReactElement {
  return (
    <TugLink
      href="#"
      role="button"
      className="sp-st-cta-link"
      onClick={(event: React.MouseEvent) => {
        event.preventDefault();
        onPress();
      }}
    >
      {children}
    </TugLink>
  );
}

interface MockEntryProps {
  entryKey: string;
  who: string;
  text: string;
  selected: boolean;
  onToggle: (key: string, extend: boolean) => void;
}

/** One entry: its header (who, address, the check) and its body. */
function MockEntry({ entryKey, who, text, selected, onToggle }: MockEntryProps): React.ReactElement {
  return (
    <div className="sp-st-entry" data-entry={entryKey} data-selected={selected ? "true" : "false"}>
      <div className="sp-st-entry-head">
        <span className="sp-st-who">{who}</span>
        <span className="sp-st-address">#{entryKey}</span>
        <TugPressable
          role="checkbox"
          className="sp-st-mark"
          aria-checked={selected}
          aria-label={`Share ${who === "You" ? "prompt" : "answer"} #${entryKey}`}
          onClick={(event: React.MouseEvent) => onToggle(entryKey, event.shiftKey)}
        >
          <span className="share-turn-mark" data-checked={selected ? "true" : "false"}>
            <Check className="share-turn-mark__check" aria-hidden="true" />
          </span>
          <span className="sp-st-mark-label">Share</span>
        </TugPressable>
      </div>
      <div className="sp-st-entry-body">{text}</div>
    </div>
  );
}

export const spike: SpikeDef = {
  name: "share-turns-one-step",
  title: "Share Turns in One Step",
  blurb: "Can Share Turns be one shade a first-time user understands: checks in the transcript, form and send below?",
  icon: "Share",
  component: () => <SpikeShareTurnsOneStep />,
};
