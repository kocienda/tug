/**
 * mockup-arc-recap.tsx — when the user opens an arc they have not thought
 * about for a while, what brings the work back to mind fastest?
 *
 * Cycles let the user have more work going at once, and the cost is keeping
 * track of it. An opened arc today says how far along it is. It does not say
 * what was asked for, what came of it, what there is to look at, or what comes
 * next, and the conversation that holds all four is in a session the user has
 * to go and find.
 *
 * Three answers, on one mock of the full-size Cycles & Arcs card:
 *
 * - **A · Recap**: the arc opens in the map, as it does now, to four short
 *   blocks and a way into the session.
 * - **B · Recap and conversation**: the arc opens across the card. Under the
 *   recap is the conversation with its tool calls folded to a count.
 * - **C · Transcript**: the arc opens as it does now, and the session's whole
 *   transcript stands under the map.
 *
 * **The recap is assembled, never written.** Every block is words or pictures
 * that already exist, quoted as they are, and names the turn or the record it
 * came from. No model summarises anything here. So "To check" holds only what
 * can be found without judgement: the images the session showed, and a
 * question it is stopped on.
 *
 * Under the card, two headers are drawn beside today's: the card's own, and
 * the session's once its arc has landed.
 *
 * The cycle, its sketch and its arcs are modelled on a real one. The words of
 * the conversation, the turn numbers and the screenshots are invented. A press
 * that would leave the card says where it would go, at the card's foot.
 *
 * @module mockups/mockup-arc-recap
 */

import "./mockup.css";
import "./mockup-arc-recap.css";
import "@/components/arcs/cycles-card-detail.css";
import "@/components/tugways/cycle-surface/cycle-rail.css";

import React, { useId, useState } from "react";
import { ArrowRight, Check, GitBranch } from "lucide-react";

import { ArcStepItems } from "@/components/arcs/arc-step-list";
import { CycleMap, type CycleMapSketch, type CycleMapTile } from "@/components/tugways/cycle-surface/cycle-map";
import { entryKey } from "@/components/tugways/cycle-surface/cycle-map-layout";
import type { CycleMapOpen } from "@/components/tugways/cycle-surface/cycle-map-opening";
import { CycleRailEmblem } from "@/components/tugways/cycle-surface/cycle-rail";
import { TugArcSigil } from "@/components/tugways/tug-arc-sigil";
import { TugAtomRef } from "@/components/tugways/tug-atom-ref";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugInlineMarkdown } from "@/components/tugways/tug-inline-markdown";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugPopupListFrame, TugPopupListScroller } from "@/components/tugways/tug-popup-list";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { TugSessionRow } from "@/components/tugways/tug-session-row";
import { TugTranscriptEntry } from "@/components/tugways/tug-transcript-entry";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { laneHue } from "@/lib/arc-lane";

import type { MockupDef } from "./mockup-registry";

// ---------------------------------------------------------------------------
// The work
// ---------------------------------------------------------------------------

/** A turn of a session: what a source line names and a press goes to. */
interface Turn {
  session: string;
  at: string;
}

/** A screenshot the session showed. */
interface Shot {
  caption: string;
  look: "light" | "dark" | "empty";
  turn: Turn;
}

/** One line of the conversation. `tools` stands for a run of tool calls. */
type Line =
  | { who: "you" | "model"; at: string; when: string; text: string; shots?: readonly Shot[] }
  | { who: "tools"; calls: readonly string[]; more: number };

interface Arc {
  n: number;
  title: string;
  arc: string;
  session: string;
  state: "joined" | "running";
  standing: string;
  brief: string;
  steps: readonly { title: string; status: string }[];
  wanted: { text: string; turn: Turn };
  purpose: string;
  happened: { text: string; turn: Turn };
  shots: readonly Shot[];
  /** The question the session is stopped on. */
  asks?: { text: string; turn: Turn };
  next: string;
  lines: readonly Line[];
}

const CYCLE = {
  id: "dc0e1107",
  name: "Live connections",
  project: "arthur",
  emblem: "headphones",
  landedText: "3/3 landed",
};

/** The conversation all three arcs were started from. */
const ORIGIN = "kindly-track";

const SKETCH: CycleMapSketch = {
  letter: "A",
  want: "Live connections between Arthur and Arthur Server: every signed-in Arthur holds a WebSocket connection to the service, and Arthur Server shows each connection the moment it opens and drops it the moment it closes.",
  hue: 1,
};

const steps = (done: number, titles: readonly string[]): Arc["steps"] =>
  titles.map((title, i) => ({ title, status: i < done ? "done" : i === done ? "in progress" : "pending" }));

const LIST_STEPS = [
  "The watch_activity connection on the Tauri side",
  "The per-connection answer and the hook reading pushes",
  "Progress, the Reduce Motion wrapper and the motion rule",
  "The rows, in light, dark and the gallery",
  "The end-to-end proof on real apps",
];

const at = (session: string, turn: string): Turn => ({ session, at: turn });

const LIST_SHOTS: readonly Shot[] = [
  { caption: "Two connections, light", look: "light", turn: at("summer-spout", "#a5") },
  { caption: "Two connections, dark", look: "dark", turn: at("summer-spout", "#a5") },
  { caption: "After Arthur quits", look: "empty", turn: at("summer-spout", "#a7") },
];

const LIST_WANTED: Arc["wanted"] = {
  text: "I want to open Arthur Server and see who is connected right now. If someone quits, their row should go away by itself. I shouldn't have to press Refresh.",
  turn: at(ORIGIN, "#u3"),
};

const LIST_PURPOSE = "Arthur Server lists each live connection as its own row. A row appears on sign-in and goes at once on quit.";

const LIST_START: readonly Line[] = [
  { who: "you", at: "#u1", when: "Yesterday, 7:42 PM", text: "/arc live-list @briefs/live-list-brief.md" },
  {
    who: "tools",
    calls: ["Read arc-work-doctrine.md", "Read live-list-brief.md", "Bash tugtool arc documents live-list", "Bash cat connected_users.rs"],
    more: 37,
  },
  {
    who: "model",
    at: "#a1",
    when: "Yesterday, 7:51 PM",
    text: "The watcher holds one connection to the service and hands each push to the window. Step 1 is committed.",
  },
  { who: "tools", calls: ["Write connected_users.rs", "Bash cargo nextest run", "Edit connected-users.ts"], more: 61 },
];

const LIST_LANDED: Arc = {
  n: 3,
  title: "Arthur Server's list",
  arc: "live-list",
  session: "summer-spout",
  state: "joined",
  standing: "Joined yesterday, 9:36 PM",
  brief: "live-list-brief.md",
  steps: steps(5, LIST_STEPS),
  wanted: LIST_WANTED,
  purpose: LIST_PURPOSE,
  happened: {
    text: "Arthur Server now shows one row for each connection. On the real apps a row appeared on sign-in, went at once on quit, and went 9 s after Arthur was killed. The list came back by itself after a service restart. I did not test a server Mac that goes to sleep.",
    turn: at("summer-spout", "#a7"),
  },
  shots: LIST_SHOTS,
  next: "No arc waits on this one. Every arc of Live connections has landed.",
  lines: [
    ...LIST_START,
    {
      who: "model",
      at: "#a5",
      when: "Yesterday, 8:58 PM",
      text: "The rows are in, in both appearances. Each says who is connected, from which Mac, and for how long.",
      shots: LIST_SHOTS.slice(0, 2),
    },
    { who: "you", at: "#u6", when: "Yesterday, 9:04 PM", text: "Good. Drop the seconds from the time, it's distracting." },
    { who: "tools", calls: ["Edit connection-row.tsx", "Bash bun test"], more: 4 },
    {
      who: "model",
      at: "#a7",
      when: "Yesterday, 9:31 PM",
      text: "Arthur Server now shows one row for each connection. On the real apps a row appeared on sign-in, went at once on quit, and went 9 s after Arthur was killed. The list came back by itself after a service restart. I did not test a server Mac that goes to sleep.",
      shots: LIST_SHOTS.slice(2),
    },
  ],
};

const LIST_RUNNING: Arc = {
  ...LIST_LANDED,
  state: "running",
  standing: "Waiting on you, step 4 of 5",
  steps: steps(3, LIST_STEPS),
  happened: {
    text: "The rows are in, in both appearances. Each says who is connected, from which Mac, and for how long.",
    turn: at("summer-spout", "#a5"),
  },
  shots: LIST_SHOTS.slice(0, 2),
  asks: {
    text: "Two Macs signed in as the same person: one row for each Mac, or one row for the person?",
    turn: at("summer-spout", "#a5"),
  },
  next: "Step 5 of 5: The end-to-end proof on real apps.",
  lines: [
    ...LIST_START,
    {
      who: "model",
      at: "#a5",
      when: "Today, 8:58 AM",
      text: "The rows are in, in both appearances. Each says who is connected, from which Mac, and for how long.\n\nTwo Macs signed in as the same person: one row for each Mac, or one row for the person?",
      shots: LIST_SHOTS.slice(0, 2),
    },
  ],
};

/** The two arcs beside it, each with no picture to show. */
const CHANNEL: Arc = {
  n: 1,
  title: "The service's channel",
  arc: "live-channel",
  session: "amber-quay",
  state: "joined",
  standing: "Joined yesterday, 6:50 PM",
  brief: "live-channel-brief.md",
  steps: steps(3, ["The listener takes upgrades", "The route and its messages", "Shutdown closes open sockets"]),
  wanted: { text: "The service should know the moment somebody connects or goes away. No polling.", turn: at(ORIGIN, "#u1") },
  purpose: "The service accepts a WebSocket from each signed-in Arthur and tells Arthur Server when one opens or closes.",
  happened: {
    text: "The service now holds one socket for each signed-in Arthur, and shutdown closes them all. The listener had to be rebuilt to allow upgrades, so plain HTTPS requests go through new code too.",
    turn: at("amber-quay", "#a4"),
  },
  shots: [],
  next: "No arc waits on this one.",
  lines: [
    { who: "you", at: "#u1", when: "Yesterday, 5:40 PM", text: "/arc live-channel @briefs/live-channel-brief.md" },
    { who: "tools", calls: ["Read live-channel-brief.md", "Bash cargo nextest run"], more: 88 },
    {
      who: "model",
      at: "#a4",
      when: "Yesterday, 6:46 PM",
      text: "The service now holds one socket for each signed-in Arthur, and shutdown closes them all. The listener had to be rebuilt to allow upgrades, so plain HTTPS requests go through new code too.",
    },
  ],
};

const CLIENT: Arc = {
  ...CHANNEL,
  n: 2,
  title: "Arthur connects",
  arc: "live-client",
  session: "plain-fennel",
  standing: "Joined yesterday, 7:38 PM",
  brief: "live-client-brief.md",
  steps: steps(3, ["Connect on sign-in", "Refresh before the token expires", "Reconnect after a restart"]),
  wanted: { text: "Arthur should just stay connected. Nobody should have to think about it.", turn: at(ORIGIN, "#u2") },
  purpose: "Each signed-in Arthur opens one connection to the service and keeps it open.",
  happened: {
    text: "Arthur connects on sign-in and refreshes its token before it expires, so a window nobody touches stays connected past 15 minutes.",
    turn: at("plain-fennel", "#a3"),
  },
  lines: [
    { who: "you", at: "#u1", when: "Yesterday, 6:02 PM", text: "/arc live-client @briefs/live-client-brief.md" },
    { who: "tools", calls: ["Read live-client-brief.md", "Bash cargo nextest run"], more: 70 },
    {
      who: "model",
      at: "#a3",
      when: "Yesterday, 7:35 PM",
      text: "Arthur connects on sign-in and refreshes its token before it expires, so a window nobody touches stays connected past 15 minutes.",
    },
  ],
};

// ---------------------------------------------------------------------------
// The parts
// ---------------------------------------------------------------------------

/** Say where a press would go. */
type Go = (where: string) => void;

/** A session's turn, as a link to it. */
function TurnLink({ turn, go }: { turn: Turn; go: Go }): React.ReactElement {
  const words = `${CYCLE.project}:${turn.session} ${turn.at}`;
  return (
    <TugPressable variant="link" className="cycles-card-mark-link" onClick={() => go(`${words} in its session`)}>
      {words}
    </TugPressable>
  );
}

/** One block of the recap: its question, what answers it, and where that came from. */
function Block({ title, from, children }: { title: string; from: React.ReactNode; children: React.ReactNode }): React.ReactElement {
  return (
    <section className="mk-ar-block">
      <TugLabel size="2xs" volume="eyebrow">
        {title}
      </TugLabel>
      {children}
      <div className="mk-ar-from">From {from}</div>
    </section>
  );
}

/** A stand-in for a screenshot: Arthur Server's window, with its rows. */
function ShotPicture({ look }: { look: Shot["look"] }): React.ReactElement {
  return (
    <span className="mk-ar-shot-window" data-look={look} aria-hidden="true">
      <span className="mk-ar-shot-bar" />
      {look === "empty" ? (
        <span className="mk-ar-shot-none">No one is connected</span>
      ) : (
        ["Mara · Studio Mac", "Jo · MacBook Air"].map((row) => (
          <span key={row} className="mk-ar-shot-row">
            <span className="mk-ar-shot-dot" />
            {row}
          </span>
        ))
      )}
    </span>
  );
}

/** Screenshots side by side. A press shows one at the full width, and a second puts it back. */
function Shots({ shots }: { shots: readonly Shot[] }): React.ReactElement {
  const [large, setLarge] = useState<string | null>(null);
  return (
    <div className="mk-ar-shots">
      {shots.map(({ caption, look }) => (
        <TugPressable
          key={caption}
          className="mk-ar-shot"
          data-large={large === caption || undefined}
          aria-pressed={large === caption}
          onClick={() => setLarge((was) => (was === caption ? null : caption))}
        >
          <ShotPicture look={look} />
          <span className="mk-ar-shot-caption">{caption}</span>
        </TugPressable>
      ))}
    </div>
  );
}

/** The four blocks. A question the session is stopped on goes first: it is what the user can act on. */
function Recap({ arc, go }: { arc: Arc; go: Go }): React.ReactElement {
  return (
    <div className="mk-ar-recap">
      {arc.asks !== undefined ? (
        <Block title="Waiting on you" from={<TurnLink turn={arc.asks.turn} go={go} />}>
          <p className="mk-ar-words" data-strong="">
            {arc.asks.text}
          </p>
          <TugPushButton size="xs" emphasis="outlined" onClick={() => go("the question in its session")}>
            Answer in Session
          </TugPushButton>
        </Block>
      ) : null}
      <Block
        title="You wanted"
        from={
          <>
            <TurnLink turn={arc.wanted.turn} go={go} /> and the brief&rsquo;s Purpose
          </>
        }
      >
        <blockquote className="mk-ar-quote">{arc.wanted.text}</blockquote>
        <p className="mk-ar-words">{arc.purpose}</p>
      </Block>
      <Block title={arc.state === "running" ? "Last said" : "How it ended"} from={<TurnLink turn={arc.happened.turn} go={go} />}>
        <p className="mk-ar-words">{arc.happened.text}</p>
      </Block>
      {arc.shots.length > 0 ? (
        <Block title={`To look at · ${arc.shots.length}`} from="the images in its session">
          <Shots shots={arc.shots} />
        </Block>
      ) : null}
      <Block title="Next" from="the cycle's record">
        <p className="mk-ar-words">{arc.next}</p>
      </Block>
    </div>
  );
}

/** What an opened arc says of itself today, with the two rows it lacks: its session, and where it was started. */
function Facts({ arc, go }: { arc: Arc; go: Go }): React.ReactElement {
  return (
    <>
      <div className="cycles-card-mark-standing">{arc.standing}</div>
      <dl className="cycles-card-mark-rows">
        <dt>Arc</dt>
        <dd>
          <TugAtomRef entity={{ kind: "arc", name: arc.arc }} />
        </dd>
        <dt>Session</dt>
        <dd>
          <TurnLink turn={at(arc.session, "#u1")} go={go} />
        </dd>
        <dt>Started from</dt>
        <dd>
          <TurnLink turn={at(ORIGIN, "#a8")} go={go} />
        </dd>
        <dt>Brief</dt>
        <dd>
          <TugAtomRef entity={{ kind: "file", path: `briefs/${arc.brief}`, annotate: false }} ellipsis="label" />
        </dd>
      </dl>
    </>
  );
}

/** The arc's steps, folded to their count when something else is the point. */
function Steps({ arc, folded }: { arc: Arc; folded: boolean }): React.ReactElement {
  const [open, setOpen] = useState(!folded);
  const done = arc.steps.filter((step) => step.status === "done").length;
  return (
    <div className="cycles-card-mark-part">
      <TugFoldHeader className="mk-ar-fold" open={open} chevron="leading" chevronSize="xs" onOpenChange={setOpen}>
        <span className="cycles-card-mark-section">{`Steps · ${done} of ${arc.steps.length} done`}</span>
      </TugFoldHeader>
      {open ? (
        <TugPopupListFrame variant="item" layout="flush">
          <TugPopupListScroller>
            <ArcStepItems steps={arc.steps} live={arc.state === "running"} />
          </TugPopupListScroller>
        </TugPopupListFrame>
      ) : null}
    </div>
  );
}

/** A run of tool calls: a count that opens to the calls, or every call as the transcript draws them. */
function ToolRun({ line, whole }: { line: Extract<Line, { who: "tools" }>; whole: boolean }): React.ReactElement {
  const [open, setOpen] = useState(whole);
  const calls = (
    <div className="mk-ar-calls">
      {line.calls.map((call) => (
        <span key={call} className="mk-ar-call">
          {call}
        </span>
      ))}
      <span className="mk-ar-from">{`and ${line.more} more`}</span>
    </div>
  );
  if (whole) return calls;
  return (
    <div className="mk-ar-toolrun">
      <TugFoldHeader className="mk-ar-fold" open={open} chevron="leading" chevronSize="xs" onOpenChange={setOpen}>
        <span className="mk-ar-from">{`${line.calls.length + line.more} tool calls`}</span>
      </TugFoldHeader>
      {open ? calls : null}
    </div>
  );
}

/** The conversation, with its tool calls folded or whole. */
function Conversation({ arc, whole, go }: { arc: Arc; whole: boolean; go: Go }): React.ReactElement {
  return (
    <div className="mk-ar-conversation">
      {arc.lines.map((line, i) =>
        line.who === "tools" ? (
          <ToolRun key={i} line={line} whole={whole} />
        ) : (
          <TugTranscriptEntry
            key={i}
            participant={line.who === "you" ? "user" : "assistant"}
            identifier={line.who === "you" ? "You" : "Opus"}
            timestamp={line.when}
            headerTrailing={
              <TugPressable variant="link" className="cycles-card-mark-link" onClick={() => go(`${CYCLE.project}:${arc.session} ${line.at} in its session`)}>
                {line.at}
              </TugPressable>
            }
            body={
              <div className="mk-ar-said">
                {line.text.split("\n\n").map((para) => (
                  <p key={para} className="mk-ar-words">
                    <TugInlineMarkdown text={para} />
                  </p>
                ))}
                {line.shots !== undefined ? <Shots shots={line.shots} /> : null}
              </div>
            }
          />
        ),
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

type Version = "recap" | "both" | "transcript";
type Tile = "titled" | "full";
type Moment = "joined" | "running";

const VERSIONS: readonly { value: Version; label: string; note: string }[] = [
  { value: "recap", label: "A · Recap", note: "The arc opens in the map, where it does now, to the recap. The conversation is one press away, in its session." },
  { value: "both", label: "B · Recap + Conversation", note: "The arc opens across the card. The conversation stands under the recap, with each run of tool calls folded to a count." },
  { value: "transcript", label: "C · Transcript", note: "The arc opens as it does now, and its session's whole transcript stands under the map." },
];

const TILES = [
  { value: "titled", label: "Titled" },
  { value: "full", label: "Discs" },
];

const MOMENTS = [
  { value: "joined", label: "Landed" },
  { value: "running", label: "Waiting on You" },
];

const isVersion = (value: string): value is Version => VERSIONS.some((one) => one.value === value);

const THIRD = entryKey(3);

interface OpenMark {
  key: string;
  closing: boolean;
}

/** The card's own header: which cycle, what it is for, and how it stands, whichever tile the map draws. */
function CycleMasthead({ running }: { running: boolean }): React.ReactElement {
  return (
    <TugSessionRow
      presentation="masthead"
      indicator={<CycleRailEmblem read={running ? { ...CYCLE, landedText: "2/3 landed" } : CYCLE} />}
      indicatorFit="content"
      name={`${CYCLE.project}: ${CYCLE.name}`}
      description={SKETCH.want}
      activity={running ? "2 of 3 landed. Arc 3 is waiting on you." : "3 of 3 landed. Last landed yesterday, 9:36 PM."}
    />
  );
}

/** What an opened sketch holds: its text in full, and the turn it was written at. */
function SketchBody({ go }: { go: Go }): React.ReactElement {
  return (
    <div className="cycles-card-mark">
      <Block title="What it wants" from={<>the sketch written at <TurnLink turn={at(ORIGIN, "#u3")} go={go} /></>}>
        <p className="mk-ar-words">{SKETCH.want}</p>
      </Block>
    </div>
  );
}

function ArcBody({ arc, version, go }: { arc: Arc; version: Version; go: Go }): React.ReactElement {
  return (
    <div className="cycles-card-mark">
      <Facts arc={arc} go={go} />
      {version !== "transcript" ? <Recap arc={arc} go={go} /> : null}
      <Steps arc={arc} folded={version !== "transcript"} />
      {version === "both" ? (
        <div className="mk-ar-under">
          <div className="cycles-card-mark-section">Conversation</div>
          <Conversation arc={arc} whole={false} go={go} />
        </div>
      ) : null}
    </div>
  );
}

function RecapCard(): React.ReactElement {
  const [version, setVersion] = useState<Version>("both");
  const [tile, setTile] = useState<Tile>("titled");
  const [moment, setMoment] = useState<Moment>("joined");
  const [marks, setMarks] = useState<readonly OpenMark[]>([{ key: THIRD, closing: false }]);
  const [said, setSaid] = useState<string | null>(null);
  const versionId = useId();
  const tileId = useId();
  const momentId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [versionId]: (value) => {
        if (isVersion(value)) setVersion(value);
      },
      [tileId]: (value) => setTile(value === "full" ? "full" : "titled"),
      [momentId]: (value) => setMoment(value === "running" ? "running" : "joined"),
    },
  });

  const go: Go = (where) => setSaid(`This would go to ${where}.`);
  const arcs: readonly Arc[] = [CHANNEL, CLIENT, moment === "running" ? LIST_RUNNING : LIST_LANDED];
  const tiles = arcs.map(
    (arc): CycleMapTile => ({ n: arc.n, state: arc.state, waits: [], from: ["A"], label: `${arc.title} · ${arc.standing}`, title: arc.title, arc: arc.arc }),
  );
  const arcOf = (key: string): Arc | undefined => arcs.find((arc) => entryKey(arc.n) === key);
  // One mark is open at a time: a press shuts the one that is, and a press on that one only shuts it.
  const press = (key: string): void =>
    setMarks((was) => {
      const shut = was.map((mark) => ({ ...mark, closing: true }));
      return was.some((mark) => mark.key === key && !mark.closing) ? shut : [...shut.filter((mark) => mark.key !== key), { key, closing: false }];
    });
  const open = marks.map(({ key, closing }): CycleMapOpen => {
    const arc = arcOf(key);
    return {
      key,
      closing,
      ...(arc !== undefined ? { lane: laneHue(arc.n) } : {}),
      head: <span className="cycles-card-mark-title">{arc?.title ?? "Sketch A"}</span>,
      body: arc !== undefined ? <ArcBody key={`${version} ${moment}`} arc={arc} version={version} go={go} /> : <SketchBody go={go} />,
      onClosed: () => setMarks((was) => was.filter((mark) => mark.key !== key)),
    };
  });
  const wanted = marks.filter((mark) => !mark.closing).map((mark) => mark.key);
  const shown = wanted.map(arcOf).find((arc) => arc !== undefined);
  const note = VERSIONS.find((one) => one.value === version)?.note;

  return (
    <ResponderScope>
      <div className="mk-ar-stage" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <div className="mk-ar-controls">
          <TugSegmentedControl
            size="sm"
            items={VERSIONS.map(({ value, label }) => ({ value, label }))}
            value={version}
            senderId={versionId}
            aria-label="Version"
          />
          <TugSegmentedControl size="sm" items={TILES} value={tile} senderId={tileId} aria-label="Tile" />
          <TugSegmentedControl size="sm" items={MOMENTS} value={moment} senderId={momentId} aria-label="Arc 3 is" />
        </div>
        <p className="mk-ar-note">{note}</p>
        <div className="mk-ar-card" data-version={version}>
          <div className="mk-ar-card-head">
            <CycleMasthead running={moment === "running"} />
          </div>
          <div className="mk-ar-card-body">
            <CycleMap
              // The two ways of opening are two maps, so neither inherits the other's motion.
              key={version === "both" ? "under" : "beside"}
              tiles={tiles}
              sketches={[SKETCH]}
              emblem={CYCLE.emblem}
              size={tile}
              wrap
              chosen={new Set(wanted)}
              onPress={press}
              onClear={() => {}}
              open={open}
              opening={version === "both" ? "under" : "beside"}
            />
            {version === "transcript" && shown !== undefined ? (
              <div className="mk-ar-under">
                <div className="cycles-card-mark-section">{`${CYCLE.project}:${shown.session} ^${shown.arc}`}</div>
                <Conversation key={`${shown.arc} ${moment}`} arc={shown} whole go={go} />
              </div>
            ) : null}
          </div>
        </div>
        <p className="mk-ar-note" role="status">
          {said ?? "Press a number or the letter to open it. Links say here where they would go."}
        </p>
      </div>
    </ResponderScope>
  );
}

// ---------------------------------------------------------------------------
// The headers
// ---------------------------------------------------------------------------

function Header({ label, children }: { label: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="mk-ar-header">
      <span className="mk-ar-note">{label}</span>
      <div className="mk-ar-header-frame">{children}</div>
    </div>
  );
}

const SessionWords = (): React.ReactElement => (
  <span>
    {CYCLE.project}:<b>summer-spout</b>
  </span>
);

/** A landed arc's name: its sigil, and a check that says it is done. */
const LandedArc = (): React.ReactElement => (
  <span className="mk-ar-landed">
    <TugArcSigil name="live-list" />
    <Check size={13} aria-label="landed" />
  </span>
);

function SessionHeader({ name, activity = "7 turns, 7.0 MB. Last updated: Dec 27, 9:36 PM. Ready." }: { name: React.ReactNode; activity?: string }): React.ReactElement {
  return (
    <TugSessionRow presentation="masthead" subAlign="edge" name={name} description="Build live per-connection list for Arthur Server’s user status" activity={activity} />
  );
}

function HeaderSection(): React.ReactElement {
  return (
    <section className="mk-section">
      <h2 className="mk-section-title">The cycle card&rsquo;s header</h2>
      <Header label="Today: the cycle's name, and nothing of what it is for">
        <span className="mk-ar-plain-title">
          <GitBranch size={14} aria-hidden="true" />
          {CYCLE.name}
        </span>
      </Header>
      <Header label="Proposed: the three lines a session wears, so Discs say what they are about">
        <CycleMasthead running={false} />
      </Header>
      <h2 className="mk-section-title">The session&rsquo;s title once its arc has landed</h2>
      <Header label="Today: the arc's name leaves with the binding">
        <SessionHeader name={<SessionWords />} />
      </Header>
      <Header label="1: the arc's name stays, with a check">
        <SessionHeader
          name={
            <span className="mk-ar-landed">
              <SessionWords />
              <LandedArc />
            </span>
          }
        />
      </Header>
      <Header label="2: the arc's name leads, and the callsign follows">
        <SessionHeader
          name={
            <span className="mk-ar-landed">
              <LandedArc />
              <span className="mk-ar-from">
                <SessionWords />
              </span>
            </span>
          }
        />
      </Header>
      <Header label="3: the session it was started from leads, as in the feedback">
        <SessionHeader
          name={
            <span className="mk-ar-landed">
              <span className="mk-ar-from">{ORIGIN}</span>
              <ArrowRight size={13} aria-label="started" className="mk-ar-arrow" />
              <LandedArc />
            </span>
          }
        />
      </Header>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The mockup
// ---------------------------------------------------------------------------

function MockupArcRecap(): React.ReactElement {
  return (
    <div className="mk-content">
      <section className="mk-section">
        <h2 className="mk-section-title">Opening an arc brings the work back to mind</h2>
        <p className="mk-ar-note">
          Nothing in the recap is written for it. Each block quotes words or pictures that already exist, and says where they
          came from.
        </p>
        <RecapCard />
      </section>
      <HeaderSection />
    </div>
  );
}

export const mockup: MockupDef = {
  name: "arc-recap",
  title: "Arc Recap",
  blurb: "What should an opened arc show to bring its work back to mind?",
  icon: "History",
  size: {
    min: { width: 560, height: 420 },
    preferred: { width: 760, height: 900 },
  },
  component: () => <MockupArcRecap />,
};

