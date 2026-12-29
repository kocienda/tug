/**
 * gallery-tug-section-frame.tsx — `TugSectionFrame` demo tab for the Component
 * Gallery.
 *
 * Shows a section in each condition a host gives it: needing something, at
 * work, settled, not in use, asking a question in its own button row, and
 * with a title and description long enough to wrap.
 *
 * @shows tug-section-frame
 *
 * @module components/tugways/cards/gallery-tug-section-frame
 */

import React from "react";
import { Bot, FolderOpen, GitBranch, GitPullRequest, Sparkles } from "lucide-react";

import { TugBadge } from "@/components/tugways/tug-badge";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSectionFrame } from "@/components/tugways/tug-section-frame";
import { TugSeparator } from "@/components/tugways/tug-separator";

const columnStyle: React.CSSProperties = { maxWidth: "552px" };

const REQUIRED = (
  <TugBadge size="md" emphasis="tinted" role="action">
    Required
  </TugBadge>
);

const OPTIONAL = (
  <TugBadge size="md" emphasis="outlined" role="inherit">
    Optional
  </TugBadge>
);

function Case({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="cg-section">
      <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">{title}</TugLabel>
      <div style={columnStyle}>{children}</div>
    </div>
  );
}

export function GalleryTugSectionFrame(): React.ReactElement {
  const [asking, setAsking] = React.useState(false);
  return (
    <div className="cg-content" data-testid="gallery-tug-section-frame">
      <Case title="Needs something">
        <TugSectionFrame
          data-testid="gallery-section-frame-needs"
          icon={<FolderOpen />}
          iconTone="active"
          title="Where do your projects live?"
          description="Tug opens sessions in this folder."
          trailing={REQUIRED}
          footer={
            <TugPushButton size="sm" emphasis="filled" role="action">
              Use This Folder
            </TugPushButton>
          }
        >
          <TugLabel size="lg">~/Code</TugLabel>
          <TugLabel size="lg" volume="calm">14 projects.</TugLabel>
        </TugSectionFrame>
      </Case>

      <TugSeparator />

      <Case title="At work">
        <TugSectionFrame
          icon={<GitBranch />}
          iconTone="active"
          title="git"
          description="How Tug shows, saves and undoes changes."
          trailing={REQUIRED}
        >
          <TugProgressIndicator variant="bar" label="Installing…" />
        </TugSectionFrame>
      </Case>

      <TugSeparator />

      <Case title="Settled, with a question in its own button row">
        <TugSectionFrame
          data-testid="gallery-section-frame-asks"
          icon={<Sparkles />}
          iconTone="success"
          title="Claude Code"
          description="Runs your sessions."
          trailing={REQUIRED}
          question={
            asking ? (
              <TugLabel size="lg">Log out sam@example.com? Your sessions stay where they are.</TugLabel>
            ) : undefined
          }
          footer={
            asking ? (
              <>
                <TugPushButton
                  size="sm"
                  emphasis="outlined"
                  onClick={() => setAsking(false)}
                  data-testid="gallery-section-frame-cancel"
                >
                  Cancel
                </TugPushButton>
                <TugPushButton size="sm" emphasis="filled" role="danger" onClick={() => setAsking(false)}>
                  Log Out
                </TugPushButton>
              </>
            ) : (
              <TugPushButton
                size="sm"
                emphasis="outlined"
                onClick={() => setAsking(true)}
                data-testid="gallery-section-frame-ask"
              >
                Log Out…
              </TugPushButton>
            )
          }
        >
          <TugLabel size="lg">sam@example.com</TugLabel>
        </TugSectionFrame>
      </Case>

      <TugSeparator />

      <Case title="Not in use">
        <TugSectionFrame
          data-testid="gallery-section-frame-dimmed"
          icon={<Bot />}
          title="Use OpenAI Codex too?"
          description="Tug found Codex, logged in as sam@example.com."
          trailing={OPTIONAL}
          dimmed
          footer={
            <TugPushButton size="sm" emphasis="outlined">
              Use Codex
            </TugPushButton>
          }
        />
      </Case>

      <TugSeparator />

      <Case title="Long title and description">
        <TugSectionFrame
          data-testid="gallery-section-frame-long"
          icon={<GitPullRequest />}
          iconTone="active"
          title="Use GitHub for the pull requests, checks and reviews of every project you open here?"
          description="Lookout shows your pull requests with their checks and reviews, and Tug reads them through the gh command, which you install and log in to once."
          trailing={OPTIONAL}
        >
          <TugLabel size="lg">The body keeps to the title&rsquo;s column.</TugLabel>
        </TugSectionFrame>
      </Case>

      <TugSeparator />

      <Case title="Title alone">
        <TugSectionFrame title="No icon and no description">
          <TugLabel size="lg">The body stands on the frame&rsquo;s own edge.</TugLabel>
        </TugSectionFrame>
      </Case>
    </div>
  );
}
