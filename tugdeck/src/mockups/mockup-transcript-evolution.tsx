/**
 * mockup-transcript-evolution.tsx — how do the Transcript Proposals' rows come
 * to be while a turn runs, so that nothing a reader is watching moves, shrinks
 * or is taken away?
 *
 * Two real turns are played event by event. Each event goes through
 * `rowsAt`, the rules as one pure function, and the rows it returns are drawn
 * with the Session card's own components. A row is keyed by the event that
 * began it, so React keeps it mounted from its first call to the turn's end,
 * as the card would.
 *
 * The one change a finished turn takes is folding under a single row, and it
 * takes it only when the next prompt is sent: the reader's act, never the
 * turn's own.
 */

import "./mockup.css";
import "./mockup-transcript-evolution.css";

import React, { useEffect, useId, useState } from "react";
import { BookCheck } from "lucide-react";

import { BlockChrome } from "@/components/tugways/blocks/block-chrome";
import { ToolHeaderDetail } from "@/components/tugways/blocks/tool-header-detail";
import type { ToolResultSummary } from "@/components/tugways/blocks/tool-result-summary";
import { ChartBlock } from "@/components/tugways/body-kinds/chart-block";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugBlockFoldCue } from "@/components/tugways/tug-block-fold-cue";
import { TugMarkdownBlock } from "@/components/tugways/tug-markdown-block";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugQuietLine } from "@/components/tugways/tug-quiet-line";
import { TugSwitch } from "@/components/tugways/tug-switch";
import { TugTranscriptEntry } from "@/components/tugways/tug-transcript-entry";
import { useResponderForm } from "@/components/tugways/use-responder-form";

import type { MockupDef } from "./mockup-registry";
import {
  AUDIT,
  lastOf,
  rowsAt,
  STEP_ONE,
  type CallState,
  type Row,
  type TurnEvent,
  type TurnState,
} from "./mockup-transcript-evolution-model";
import { ANSWER_OPENING_DRAWN, ANSWER_REST } from "./mockup-transcript-proposals";
import { PLANES, TURN_TIME } from "./mockup-transcript-proposals-figures";

/** Milliseconds between one event and the next while playing. */
const BEAT_MS = 800;

type Group = Extract<Row, { type: "group" }>;

// ---- Pieces ----

function Line({ children }: { children: string }): React.ReactElement {
  return <ToolHeaderDetail data-slot="mk-te-line">{children}</ToolHeaderDetail>;
}

function Fold({ open, onOpenChange, what }: { open: boolean; onOpenChange: (open: boolean) => void; what: string }): React.ReactElement {
  return (
    <TugBlockFoldCue
      open={open}
      onOpenChange={onOpenChange}
      subtype="icon"
      size="xs"
      collapsedLabel={what}
      collapsedAriaLabel={`Show ${what}`}
      expandedAriaLabel={`Hide ${what}`}
      stabilizeScroll={false}
    />
  );
}

const troubled = (call: CallState): boolean => call.outcome !== undefined && call.outcome !== "good";

/** One call as the card draws it today. */
function CallBlock({ call }: { call: CallState }): React.ReactElement {
  return (
    <BlockChrome
      toolName={call.path !== undefined ? "Read" : undefined}
      ariaName="Bash"
      identity={call.path !== undefined ? <TugAtomRef entity={{ kind: "file", path: call.path }} /> : undefined}
      command={call.path === undefined ? <Line>{call.line}</Line> : undefined}
      status={call.running ? "streaming" : troubled(call) ? "error" : "ready"}
      phase={call.running ? "in_flight" : troubled(call) ? "error" : "success"}
    >
      {null}
    </BlockChrome>
  );
}

/**
 * A check row's runs, each check with every run of it so far. A first run has
 * no history to draw, and its row's line and mark already say how it went.
 */
function checksFigure(row: Group): string | null {
  const worth = row.history.some((one) => one.items.length > 1);
  if (!worth) return null;
  const red = row.history.filter((one) => lastOf(one.items) !== "good").map((one) => one.name);
  const earlier = row.history.some((one) => one.items.slice(0, -1).some((item) => item !== "good"));
  const title =
    red.length > 0
      ? `${red.join(" and ")}: not green`
      : earlier
        ? "Green now, after trouble earlier in the turn"
        : "Green on every run so far";
  return JSON.stringify({
    tugchart: 1,
    form: "dots",
    motion: "none",
    title,
    rows: row.history.map((one) => ({
      label: one.name,
      items: one.items.map((item) => (item === "refused" ? "neutral" : item)),
    })),
  });
}

/** A run of calls of one kind, as the one row they share. */
function GroupRow({ row }: { row: Group }): React.ReactElement {
  const [open, setOpen] = useState(false);
  const last = row.calls[row.calls.length - 1];
  const running = row.calls.some((call) => call.running);
  const several = row.calls.length > 1;
  const inner = open ? (
    <div className="mk-te-inner">
      {row.calls.map((call) => (
        <CallBlock key={call.id} call={call} />
      ))}
    </div>
  ) : null;
  const fold = several ? <Fold open={open} onOpenChange={setOpen} what="its calls" /> : undefined;

  if (row.kind === "read") {
    return (
      <BlockChrome
        toolName="Read"
        command={<Line>{last.line}</Line>}
        resultSummary={several ? { kind: "count", count: row.calls.length, noun: "call" } : undefined}
        status="ready"
        phase="success"
        headerActionsTrailing={fold}
      >
        {inner}
      </BlockChrome>
    );
  }

  if (row.kind === "edit") {
    const files = new Set(row.calls.map((call) => call.diff?.file));
    const added = row.calls.reduce((sum, call) => sum + (call.diff?.added ?? 0), 0);
    const removed = row.calls.reduce((sum, call) => sum + (call.diff?.removed ?? 0), 0);
    return (
      <BlockChrome
        toolName="Changed"
        command={<Line>{last.line}</Line>}
        resultSummary={[
          { kind: "count", count: files.size, noun: "file" },
          { kind: "diff", added, removed },
        ]}
        status="ready"
        phase="success"
        headerActionsTrailing={fold}
      >
        {inner}
      </BlockChrome>
    );
  }

  const trouble = row.calls.some(troubled);
  const figure = checksFigure(row);
  const summary: ToolResultSummary[] = [
    ...(row.madeGood ? [{ kind: "text", text: "made good later" } as const] : []),
    ...(several ? [{ kind: "count", count: row.calls.length, noun: "run" } as const] : []),
  ];
  const line = running
    ? (lastOf(row.calls.filter((call) => call.running)) ?? last).line
    : row.calls.map((call) => call.verdict ?? call.line).join(" · ");
  return (
    <BlockChrome
      toolName="Checks"
      command={<Line>{line}</Line>}
      resultSummary={summary}
      status={running ? "streaming" : trouble && !row.madeGood ? "error" : "ready"}
      phase={running ? "in_flight" : trouble ? (row.madeGood ? "idle" : "error") : "success"}
      headerActionsTrailing={fold}
      figures={figure !== null ? <ChartBlock source={figure} /> : undefined}
    >
      {inner}
    </BlockChrome>
  );
}

function RowView({ row }: { row: Row }): React.ReactElement {
  switch (row.type) {
    case "group":
      return <GroupRow row={row} />;
    case "other":
      return <CallBlock call={row.call} />;
    case "records": {
      const last = row.calls[row.calls.length - 1];
      return (
        <TugQuietLine
          icon={<BookCheck size={16} />}
          label={row.calls.map((call) => (call.running ? call.line : (call.label ?? call.line))).join(" · ")}
          detail={last.running ? undefined : last.detail}
        />
      );
    }
    case "say":
      return <TugMarkdownBlock initialText={row.text} />;
    case "answer":
      return (
        <>
          <TugMarkdownBlock initialText={ANSWER_OPENING_DRAWN} />
          <ChartBlock source={PLANES} layers="diagram" />
          <TugMarkdownBlock initialText={ANSWER_REST} />
          <ChartBlock source={TURN_TIME} />
        </>
      );
  }
}

const clock = (secs: number): string => `${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, "0")}s`;

/** What a finished turn's work came to, from its rows. */
function workLine(rows: readonly Row[]): string {
  const groups = rows.filter((row): row is Group => row.type === "group");
  const reads = groups.filter((row) => row.kind === "read").reduce((sum, row) => sum + row.calls.length, 0);
  const files = new Set(groups.filter((row) => row.kind === "edit").flatMap((row) => row.calls.map((call) => call.diff?.file)));
  const lastChecks = lastOf(groups.filter((row) => row.kind === "check"));
  const green = lastChecks === undefined || lastChecks.history.every((one) => lastOf(one.items) === "good");
  return `Read ${reads} times, changed ${files.size} files, and left the checks ${green ? "green" : "red"}`;
}

/** The turn at one beat: its rows in order, and the fold the next prompt brings. */
function Turn({ state, foldOnNext }: { state: TurnState; foldOnNext: boolean }): React.ReactElement {
  const [open, setOpen] = useState(false);
  const work = state.rows.filter((row) => row.type !== "answer");
  const answer = state.rows.filter((row) => row.type === "answer");
  const folded = state.next && foldOnNext;
  const workRows = work.map((row) => <RowView key={row.key} row={row} />);
  return (
    <div className="mk-te-turn">
      {folded ? (
        <BlockChrome
          toolName="Worked"
          command={<Line>{workLine(work)}</Line>}
          resultSummary={[
            { kind: "count", count: state.calls, noun: "call" },
            ...(state.at !== undefined ? [{ kind: "text", text: clock(state.at) } as const] : []),
          ]}
          status="ready"
          phase="success"
          headerActionsTrailing={<Fold open={open} onOpenChange={setOpen} what="the turn's work" />}
        >
          {open ? <div className="mk-te-inner">{workRows}</div> : null}
        </BlockChrome>
      ) : (
        workRows
      )}
      {answer.map((row) => (
        <RowView key={row.key} row={row} />
      ))}
    </div>
  );
}

// ---- The player ----

function Playback({
  script,
  prompt,
  foldOnNext,
}: {
  script: readonly TurnEvent[];
  prompt: string;
  foldOnNext: boolean;
}): React.ReactElement {
  // The next prompt is the reader's own act, so playing stops short of it.
  const hasNext = script[script.length - 1]?.type === "next";
  const end = hasNext ? script.length - 1 : script.length;
  const [beat, setBeat] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    if (beat >= end) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setBeat((was) => Math.min(end, was + 1)), BEAT_MS);
    return () => clearTimeout(timer);
  }, [playing, beat, end]);

  const state = rowsAt(script, beat);
  const rows = state.rows.filter((row) => row.type === "group" || row.type === "other").length;
  const lines = state.rows.filter((row) => row.type === "records").length;
  return (
    <>
      <div className="mk-te-bar">
        <TugPushButton size="sm" emphasis="outlined" disabled={beat >= end} onClick={() => setPlaying(!playing)}>
          {playing ? "Pause" : "Play"}
        </TugPushButton>
        <TugPushButton size="sm" emphasis="outlined" disabled={playing || beat >= end} onClick={() => setBeat(beat + 1)}>
          Step
        </TugPushButton>
        <TugPushButton size="sm" emphasis="outlined" disabled={playing || beat === 0} onClick={() => setBeat(beat - 1)}>
          Back
        </TugPushButton>
        <TugPushButton
          size="sm"
          emphasis="outlined"
          disabled={beat === 0}
          onClick={() => {
            setPlaying(false);
            setBeat(0);
          }}
        >
          Restart
        </TugPushButton>
        {hasNext ? (
          <TugPushButton size="sm" emphasis="outlined" disabled={beat !== end} onClick={() => setBeat(script.length)}>
            Send the Next Prompt
          </TugPushButton>
        ) : null}
      </div>
      <p className="mk-te-note">
        Event {Math.min(beat, end)} of {end}
        {state.at !== undefined ? `, ${clock(state.at)} into the turn` : ""}. {state.calls} tool{" "}
        {state.calls === 1 ? "call" : "calls"} so far: today that is {state.calls}{" "}
        {state.calls === 1 ? "block" : "blocks"}, and here it is {rows} {rows === 1 ? "row" : "rows"}
        {lines > 0 ? ` and ${lines} quiet ${lines === 1 ? "line" : "lines"}` : ""}.
      </p>
      <TugTranscriptEntry participant="user" identifier="You" body={prompt} />
      <TugTranscriptEntry participant="assistant" identifier="Code" body={<Turn state={state} foldOnNext={foldOnNext} />} />
      {state.next ? <TugTranscriptEntry participant="user" identifier="You" body="/arc-implement stub-order-map" /> : null}
    </>
  );
}

// ---- The mockup ----

function MockupTranscriptEvolution(): React.ReactElement {
  const [foldOnNext, setFoldOnNext] = useState(true);
  const foldId = useId();
  const { ResponderScope, responderRef } = useResponderForm({ toggle: { [foldId]: setFoldOnNext } });
  return (
    <ResponderScope>
      <div className="mk-content" ref={responderRef}>
        <section className="mk-section">
          <h2 className="mk-section-title">The rules a running turn keeps</h2>
          <p className="mk-te-note">
            The Transcript Proposals card drew finished turns. These are the rules that get a turn there while it is
            watched, and both playbacks below are drawn by them, from the real events of two turns.
          </p>
          <ol className="mk-te-rules">
            <li className="mk-te-note">
              A row is born where its first call starts, and it never moves. One call is already a row.
            </li>
            <li className="mk-te-note">
              The next call of the same kind joins that row while nothing else has come between. A sentence, or a call
              of another kind, closes the row for good, and the next call of its kind starts a new one.
            </li>
            <li className="mk-te-note">
              A row only gains: a call, a count, a dot, a figure. Its line is its latest call's, so what stands when it
              closes is what stood the moment before.
            </li>
            <li className="mk-te-note">
              A checks row says how its runs went on its own line. Once a check has run before in the turn, the row
              also draws every run of it so far, so the latest checks row always holds the whole story and no earlier
              row is reached back into.
            </li>
            <li className="mk-te-note">
              A red stays where it happened. When a later run makes it good, the red row changes its mark and says so,
              and keeps its place and its size.
            </li>
            <li className="mk-te-note">
              Nothing folds by itself. A finished turn's work folds under one row when the next prompt is sent, which
              is the reader's own act, and when a session is opened again.
            </li>
          </ol>
        </section>

        <section className="mk-section">
          <h2 className="mk-section-title">A green turn, as it ran</h2>
          <p className="mk-te-note">
            Step 1 of the stub-order-map arc: 21 calls over four minutes. By these rules it ends as 6 rows and 3 quiet
            lines. The finished drawing on the Transcript Proposals card showed 4 rows, because it merged rows across
            the turn, which a running turn cannot do without moving what is already on screen.
          </p>
          <TugSwitch
            size="sm"
            checked={foldOnNext}
            senderId={foldId}
            label="Fold the finished turn's work when the next prompt is sent"
          />
          <Playback script={STEP_ONE} prompt="/arc-implement stub-order-map" foldOnNext={foldOnNext} />
        </section>

        <section className="mk-section">
          <h2 className="mk-section-title">A turn that met trouble, as it ran</h2>
          <p className="mk-te-note">
            A stretch of an audit turn: a verify goes red, the red test fails again alone, the test app turns out to be
            stale, a call is refused and run again, and everything ends green. Watch the first two checks rows when
            the green runs land.
          </p>
          <Playback script={AUDIT} prompt="/arc-audit one-conversation-per-arc" foldOnNext={false} />
        </section>
      </div>
    </ResponderScope>
  );
}

export const mockup: MockupDef = {
  name: "transcript-evolution",
  title: "Transcript Evolution",
  blurb: "How do a turn's rows come to be while it runs, with nothing moving or shrinking?",
  icon: "ListVideo",
  component: () => <MockupTranscriptEvolution />,
};
