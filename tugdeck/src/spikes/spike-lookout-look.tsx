/**
 * spike-lookout-look.tsx — what should the Lookout card look like, in the
 * cases where it works and the cases where it cannot?
 *
 * The first round compared today's card with two or three treatments of each
 * part. The user chose, and this round draws only the choices, at a sidebar
 * card's real width (320 px):
 *
 * - **The header** is a status dot and a word or two, "Updated" and the read
 *   time small at the right, and Refresh as an icon. The sentence that used to
 *   be the mode line is the status's tooltip.
 * - **A PR is a tile.** A segmented bar across its top shows every check at
 *   once, the repo and number ride the tile as an eyebrow, the title is the
 *   line the eye lands on, and the flags that ask something of the user are
 *   badges under it. Only a failed check gets a row of its own, carrying Hand
 *   to Session; the rest are one line of counts beside GitHub.
 * - **When GitHub cannot be read at all, the stop is the card**: the glyph and
 *   the title centred, what to do left-aligned under them, the command in a
 *   copyable well, and the button that checks again at the bottom right.
 * - **Trouble with PRs on hand is a strip** under the header, toned by how bad
 *   it is, over the last good read, dimmed when that read is stale.
 *
 * One rule runs across all of it: nothing on the card is smaller than 12 px,
 * text, badges and buttons alike.
 *
 * Everything is composed from the library (`TugBadge`, `TugPushButton`); the
 * spike's own stylesheet only lays them out. Nothing here talks to tugcast.
 *
 * @module spikes/spike-lookout-look
 */

import "./spike.css";
import "./spike-lookout-look.css";

import React, { useState } from "react";
import {
  CircleCheck,
  CircleX,
  ClockAlert,
  Copy,
  ExternalLink,
  Info,
  KeyRound,
  RefreshCw,
  Terminal,
  TriangleAlert,
} from "lucide-react";

import { TugBadge } from "@/components/tugways/tug-badge";
import { TugPushButton } from "@/components/tugways/tug-push-button";

import type { SpikeDef } from "./spike-registry";

// ── Fixtures ───────────────────────────────────────────────────────────────

type Outcome = "failed" | "running" | "queued" | "passed";

interface Check {
  name: string;
  outcome: Outcome;
}

interface Pr {
  repo: string;
  number: number;
  title: string;
  head: string;
  draft?: boolean;
  review?: "approved" | "changes";
  conflicts?: boolean;
  session?: string;
  checks: Check[];
}

const PRS: Pr[] = [
  {
    repo: "acme/rocket",
    number: 12,
    title: "Throttle the second stage before max-Q",
    head: "throttle",
    review: "changes",
    session: "mighty-cabin",
    checks: [
      { name: "build", outcome: "failed" },
      { name: "e2e", outcome: "running" },
      { name: "lint", outcome: "passed" },
      { name: "tests", outcome: "passed" },
    ],
  },
  {
    repo: "acme/rocket",
    number: 14,
    title: "Retry the telemetry upload when the link drops",
    head: "telemetry-retry",
    draft: true,
    checks: [
      { name: "lint", outcome: "running" },
      { name: "tests", outcome: "queued" },
    ],
  },
  {
    repo: "acme/site",
    number: 3,
    title: "Move the docs under /guide",
    head: "docs",
    review: "approved",
    conflicts: true,
    checks: [
      { name: "build", outcome: "passed" },
      { name: "deploy-preview", outcome: "passed" },
      { name: "links", outcome: "passed" },
    ],
  },
];

/** A PR's checks as one outcome: the worst of them. */
function overall(pr: Pr): Outcome | "none" {
  if (pr.checks.length === 0) return "none";
  for (const o of ["failed", "running", "queued"] as const) {
    if (pr.checks.some((c) => c.outcome === o)) return o;
  }
  return "passed";
}

/** "1 running · 2 passed", the failures left to their own rows. */
function tally(pr: Pr): string {
  const running = pr.checks.filter((c) => c.outcome === "running" || c.outcome === "queued").length;
  const passed = pr.checks.filter((c) => c.outcome === "passed").length;
  const parts: string[] = [];
  if (running > 0) parts.push(`${running} running`);
  if (passed > 0) parts.push(passed === pr.checks.length ? `All ${passed} passed` : `${passed} passed`);
  return parts.join(" · ");
}

// ── Frame ──────────────────────────────────────────────────────────────────

/** A caption over a mock sidebar card at the rail's width. */
function Frame({
  label,
  note,
  children,
}: {
  label: string;
  note?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <figure className="sp-lk-figure">
      <figcaption className="sp-lk-caption">
        <span className="sp-lk-caption-label">{label}</span>
        {note !== undefined ? <span className="sp-lk-caption-note">{note}</span> : null}
      </figcaption>
      <div className="sp-lk-card">
        <div className="sp-lk-titlebar">Lookout</div>
        {children}
      </div>
    </figure>
  );
}

// ── Header ─────────────────────────────────────────────────────────────────

type HeaderState = "live" | "polling" | "manual" | "reading" | "paused" | "offline";

const HEADER_WORDS: Record<HeaderState, { status: string; read: string; title: string }> = {
  live: { status: "Live", read: "7:40 PM", title: "Live: GitHub's events arrive as they happen." },
  polling: { status: "Every 30 s", read: "7:40 PM", title: "Live events are off for this account; checking every 30 s." },
  manual: { status: "Manual", read: "7:40 PM", title: "Manual: Lookout reads only when you press Refresh." },
  reading: { status: "Reading…", read: "7:40 PM", title: "Reading GitHub now." },
  paused: { status: "Paused after 6 h", read: "1:40 PM", title: "The checks timer stopped after 6 h; Refresh resumes it." },
  offline: { status: "Not connected", read: "", title: "Lookout cannot read GitHub." },
};

/** A status dot and a word or two, the read time right, Refresh an icon. */
function Header({ state }: { state: HeaderState }): React.ReactElement {
  const words = HEADER_WORDS[state];
  return (
    <div className="sp-lk-head" data-state={state}>
      <span className="sp-lk-status" title={words.title}>
        <span className="sp-lk-dot" aria-hidden="true" />
        <span className="sp-lk-status-word">{words.status}</span>
      </span>
      <span className="sp-lk-read">{words.read === "" ? "" : `Updated ${words.read}`}</span>
      <TugPushButton size="sm" subtype="icon" emphasis="ghost" icon={<RefreshCw size={14} />} aria-label="Refresh" />
    </div>
  );
}

// ── Tiles ──────────────────────────────────────────────────────────────────

/** The flags that ask something of the user, and Draft. */
function PrFlags({ pr }: { pr: Pr }): React.ReactElement | null {
  const flags: React.ReactNode[] = [];
  if (pr.draft) {
    flags.push(
      <TugBadge key="draft" size="md" emphasis="outlined" role="inherit">
        Draft
      </TugBadge>,
    );
  }
  if (pr.review === "changes") {
    flags.push(
      <TugBadge key="changes" size="md" emphasis="tinted" role="caution">
        Changes requested
      </TugBadge>,
    );
  }
  if (pr.review === "approved") {
    flags.push(
      <TugBadge key="approved" size="md" emphasis="tinted" role="success">
        Approved
      </TugBadge>,
    );
  }
  if (pr.conflicts) {
    flags.push(
      <TugBadge key="conflicts" size="md" emphasis="tinted" role="danger">
        Conflicts
      </TugBadge>,
    );
  }
  return flags.length > 0 ? <span className="sp-lk-flags">{flags}</span> : null;
}

/**
 * A tile per PR: the checks bar, the eyebrow, the title, the branch and its
 * session, the flags, a row per failed check, and the counts beside GitHub.
 */
function PrTile({ pr }: { pr: Pr }): React.ReactElement {
  const failed = pr.checks.filter((c) => c.outcome === "failed");
  const order: Outcome[] = ["failed", "running", "queued", "passed"];
  const segments = order.flatMap((o) => pr.checks.filter((c) => c.outcome === o));
  return (
    <div className="sp-lk-tile" data-outcome={overall(pr)}>
      <div className="sp-lk-bar" aria-hidden="true">
        {segments.map((c) => (
          <span key={c.name} className="sp-lk-seg" data-outcome={c.outcome} />
        ))}
      </div>
      <div className="sp-lk-eyebrow">
        {pr.repo} <span className="sp-lk-number">#{pr.number}</span>
      </div>
      <div className="sp-lk-title">{pr.title}</div>
      <div className="sp-lk-meta">
        <span className="sp-lk-branch">{pr.head}</span>
        {pr.session !== undefined ? <span className="sp-lk-session">{pr.session}</span> : null}
      </div>
      <PrFlags pr={pr} />
      {failed.map((c) => (
        <div key={c.name} className="sp-lk-check" data-outcome="failed">
          <CircleX size={14} className="sp-lk-check-glyph" aria-hidden="true" />
          <span className="sp-lk-check-name">{c.name}</span>
          <TugPushButton size="xs" emphasis="tinted" role="danger">
            Hand to Session
          </TugPushButton>
        </div>
      ))}
      <div className="sp-lk-foot">
        <span className="sp-lk-tally">{tally(pr) || " "}</span>
        <TugPushButton size="xs" emphasis="ghost" icon={<ExternalLink size={12} />}>
          GitHub
        </TugPushButton>
      </div>
    </div>
  );
}

function Tiles({ prs, stale = false }: { prs: Pr[]; stale?: boolean }): React.ReactElement {
  return (
    <div className="sp-lk-tiles" data-stale={stale ? "true" : undefined}>
      {prs.map((pr) => (
        <PrTile key={`${pr.repo}#${pr.number}`} pr={pr} />
      ))}
    </div>
  );
}

// ── Stops: GitHub can't be read at all ─────────────────────────────────────

interface Stop {
  key: string;
  label: string;
  icon: React.ReactNode;
  tone: "danger" | "caution";
  title: string;
  message: string;
  command?: string;
  detail?: string;
  action: string;
}

const STOPS: Stop[] = [
  {
    key: "missing",
    label: "gh is not installed",
    icon: <Terminal size={22} />,
    tone: "caution",
    title: "Install the GitHub CLI",
    message: "Lookout reads your pull requests through gh, GitHub's command-line tool. Run this in a terminal, then check again.",
    command: "brew install gh",
    action: "Check Again",
  },
  {
    key: "signed-out",
    label: "gh is signed out",
    icon: <KeyRound size={22} />,
    tone: "caution",
    title: "Sign in to GitHub",
    message: "gh is installed but not signed in to any account. Run this in a terminal, then check again.",
    command: "gh auth login",
    action: "Check Again",
  },
  {
    key: "unknown",
    label: "gh did not answer",
    icon: <ClockAlert size={22} />,
    tone: "danger",
    title: "The GitHub CLI isn't answering",
    message: "Lookout asked gh whether it is signed in and got no answer. gh said:",
    detail: "gh auth status timed out after 10 s",
    action: "Try Again",
  },
];

/** The command in a well, with its copy button. */
function CommandWell({ command }: { command: string }): React.ReactElement {
  return (
    <div className="sp-lk-command">
      <Terminal size={14} className="sp-lk-command-prompt" aria-hidden="true" />
      <code className="sp-lk-command-text">{command}</code>
      <TugPushButton
        size="sm"
        subtype="icon"
        emphasis="ghost"
        icon={<Copy size={14} />}
        aria-label={`Copy ${command}`}
        onClick={() => void navigator.clipboard?.writeText(command)}
      />
    </div>
  );
}

/**
 * The stop is the card: the glyph and the title centred as the statement,
 * what to do left-aligned under it, and the button at the bottom right.
 */
function StopCard({ stop }: { stop: Stop }): React.ReactElement {
  return (
    <>
      <Header state="offline" />
      <div className="sp-lk-stop" data-tone={stop.tone} role="alert">
        <div className="sp-lk-stop-head">
          <span className="sp-lk-stop-disc" aria-hidden="true">
            {stop.icon}
          </span>
          <div className="sp-lk-stop-title">{stop.title}</div>
        </div>
        <p className="sp-lk-stop-message">{stop.message}</p>
        {stop.command !== undefined ? <CommandWell command={stop.command} /> : null}
        {stop.detail !== undefined ? <code className="sp-lk-stop-detail">{stop.detail}</code> : null}
        <div className="sp-lk-stop-actions">
          <TugPushButton size="sm" emphasis="filled" role="action" icon={<RefreshCw size={14} />}>
            {stop.action}
          </TugPushButton>
        </div>
      </div>
    </>
  );
}

// ── Strips: trouble with PRs on hand ───────────────────────────────────────

function Strip({
  tone,
  icon,
  children,
  action,
}: {
  tone: "danger" | "caution" | "info";
  icon: React.ReactNode;
  children: React.ReactNode;
  action?: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="sp-lk-strip" data-tone={tone} role={tone === "info" ? "status" : "alert"}>
      <span className="sp-lk-strip-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="sp-lk-strip-words">{children}</span>
      {action}
    </div>
  );
}

/** The events-off line, with GitHub's reason behind "Why?". */
function EventsOffStrip(): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <Strip
      tone="info"
      icon={<Info size={15} />}
      action={
        <TugPushButton size="xs" emphasis="ghost" onClick={() => setOpen((v) => !v)}>
          {open ? "Hide" : "Why?"}
        </TugPushButton>
      }
    >
      Live updates are off; checking every 30 s.
      {open ? (
        <span className="sp-lk-strip-detail">
          GitHub said: HTTP 403: Event subscriptions are not enabled for this account
        </span>
      ) : null}
    </Strip>
  );
}

// ── The spike ──────────────────────────────────────────────────────────────

function SpikeLookoutLook(): React.ReactElement {
  return (
    <div className="sp-content sp-lk">
      <section className="sp-section">
        <h2 className="sp-section-title">1 · The card</h2>
        <p className="sp-lk-lead">A tile per PR under the status header, in the three states a working card is in.</p>
        <div className="sp-lk-row">
          <Frame label="PRs" note="a failed check is a row of its own; the rest are counts">
            <Header state="live" />
            <Tiles prs={PRS} />
          </Frame>
          <Frame label="Nothing open" note="says where it looked">
            <Header state="live" />
            <div className="sp-lk-empty">
              <CircleCheck size={26} className="sp-lk-empty-icon" />
              <div className="sp-lk-empty-title">No open pull requests</div>
              <div className="sp-lk-empty-where">in acme/rocket and acme/site</div>
            </div>
          </Frame>
          <Frame label="First read" note="placeholder tiles, not a spinner">
            <Header state="reading" />
            <div className="sp-lk-tiles" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <div key={i} className="sp-lk-tile sp-lk-skel">
                  <span className="sp-lk-skel-line" data-w="short" />
                  <span className="sp-lk-skel-line" data-w="long" />
                  <span className="sp-lk-skel-line" data-w="mid" />
                </div>
              ))}
            </div>
          </Frame>
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">2 · The header, in every mode</h2>
        <p className="sp-lk-lead">Hover a status to read the sentence behind it.</p>
        <div className="sp-lk-headers">
          {(Object.keys(HEADER_WORDS) as HeaderState[]).map((s) => (
            <div key={s} className="sp-lk-header-sample">
              <span className="sp-lk-caption-note">{s}</span>
              <div className="sp-lk-card sp-lk-card-strip">
                <Header state={s} />
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">3 · When GitHub can't be read at all</h2>
        <p className="sp-lk-lead">Nothing else can be shown, so the stop is the card.</p>
        <div className="sp-lk-row">
          {STOPS.map((stop) => (
            <Frame key={stop.key} label={stop.label}>
              <StopCard stop={stop} />
            </Frame>
          ))}
        </div>
      </section>

      <section className="sp-section">
        <h2 className="sp-section-title">4 · Trouble with PRs already on the card</h2>
        <p className="sp-lk-lead">
          A strip under the header, toned by how bad it is. When the read failed the last good tiles stay, dimmed.
        </p>
        <div className="sp-lk-row">
          <Frame label="Read failed" note="the last good read, dimmed">
            <Header state="live" />
            <Strip
              tone="danger"
              icon={<TriangleAlert size={15} />}
              action={
                <TugPushButton size="xs" emphasis="ghost">
                  Retry
                </TugPushButton>
              }
            >
              Couldn't reach GitHub. Showing 7:32 PM.
              <span className="sp-lk-strip-detail">HTTP 502: Bad Gateway</span>
            </Strip>
            <Tiles prs={PRS.slice(0, 2)} stale />
          </Frame>
          <Frame label="Rate limited" note="says when it will read again">
            <Header state="paused" />
            <Strip tone="caution" icon={<ClockAlert size={15} />}>
              GitHub's rate limit is spent. Reading again at 8:02 PM.
            </Strip>
            <Tiles prs={PRS.slice(0, 2)} stale />
          </Frame>
          <Frame label="Live events off" note="information, not an alert: the card still works">
            <Header state="polling" />
            <EventsOffStrip />
            <Tiles prs={PRS.slice(0, 1)} />
          </Frame>
        </div>
      </section>
    </div>
  );
}

export const spike: SpikeDef = {
  name: "lookout-look",
  title: "Lookout Look",
  blurb: "How should the Lookout card look — its header, its PR tiles, and every way it can fail?",
  icon: "GitPullRequest",
  size: {
    min: { width: 720, height: 480 },
    preferred: { width: 1080, height: 820 },
  },
  component: () => <SpikeLookoutLook />,
};
