/**
 * gallery-tug-section-group.tsx — `TugSectionGroup` demo tab for the Component
 * Gallery.
 *
 * Three groups in one accordion whose open groups its host holds [L11]: one
 * open and settled, one with something left to do, and one whose badges take
 * more room than its header has. A second accordion shows a group with no
 * badges.
 *
 * @shows tug-section-group
 *
 * @module components/tugways/cards/gallery-tug-section-group
 */

import React from "react";
import { Bot, FolderOpen, GitBranch, GitMerge, GitPullRequest, Sparkles } from "lucide-react";

import { TugAccordion } from "@/components/tugways/tug-accordion";
import { TugBadge } from "@/components/tugways/tug-badge";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSectionFrame } from "@/components/tugways/tug-section-frame";
import { TugSectionGroup } from "@/components/tugways/tug-section-group";
import { TugSeparator } from "@/components/tugways/tug-separator";
import { useResponderForm } from "@/components/tugways/use-responder-form";

const columnStyle: React.CSSProperties = { maxWidth: "552px" };

function Settled({ children }: { children: string }): React.ReactElement {
  return (
    <TugBadge size="md" emphasis="tinted" role="success">
      {children}
    </TugBadge>
  );
}

function ToDo({ children }: { children: string }): React.ReactElement {
  return (
    <TugBadge size="md" emphasis="filled" role="action">
      {children}
    </TugBadge>
  );
}

function Offered({ children }: { children: string }): React.ReactElement {
  return (
    <TugBadge size="md" emphasis="outlined" role="inherit">
      {children}
    </TugBadge>
  );
}

export function GalleryTugSectionGroup(): React.ReactElement {
  const groups = React.useId();
  const focusGroup = React.useId();
  const [open, setOpen] = React.useState<string[]>(["ai"]);
  const { ResponderScope, responderRef } = useResponderForm({
    toggleSectionMulti: { [groups]: setOpen },
  });
  return (
    <ResponderScope>
      <div
        className="cg-content"
        data-testid="gallery-tug-section-group"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Groups</TugLabel>
          <div style={columnStyle} data-testid="gallery-section-groups">
            <TugAccordion
              type="multiple"
              variant="plain"
              chevron="end"
              contentInset="none"
              senderId={groups}
              value={open}
              focusGroup={focusGroup}
            >
              <TugSectionGroup
                value="ai"
                label="AI"
                trailing={
                  <>
                    <Settled>Claude Code ready</Settled>
                    <Offered>OpenAI Codex optional</Offered>
                  </>
                }
              >
                <TugSectionFrame
                  icon={<Sparkles />}
                  iconTone="success"
                  title="Claude Code"
                  description="Runs your sessions."
                />
                <TugSectionFrame
                  icon={<Bot />}
                  title="Use OpenAI Codex too?"
                  description="Tug has not found Codex."
                  dimmed
                />
              </TugSectionGroup>
              <TugSectionGroup value="projects" label="Projects" trailing={<ToDo>Set up projects folder</ToDo>}>
                <TugSectionFrame
                  icon={<FolderOpen />}
                  iconTone="active"
                  title="Where do your projects live?"
                  description="Tug opens sessions in this folder."
                />
              </TugSectionGroup>
              <TugSectionGroup
                value="git"
                label="git and code hosts"
                trailing={
                  <>
                    <ToDo>Set up git</ToDo>
                    <ToDo>Set up GitHub Enterprise</ToDo>
                    <Offered>GitLab optional</Offered>
                    <Offered>Another code host optional</Offered>
                  </>
                }
              >
                <TugSectionFrame
                  icon={<GitBranch />}
                  iconTone="active"
                  title="git"
                  description="How Tug shows, saves and undoes changes."
                />
                <TugSectionFrame icon={<GitPullRequest />} title="Use GitHub?" dimmed />
                <TugSectionFrame icon={<GitMerge />} title="Use GitLab?" dimmed />
              </TugSectionGroup>
            </TugAccordion>
          </div>
        </div>

        <TugSeparator />

        <div className="cg-section">
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">No badges</TugLabel>
          <div style={columnStyle}>
            <TugAccordion type="multiple" variant="plain" chevron="end" contentInset="none">
              <TugSectionGroup value="projects" label="Projects">
                <TugSectionFrame icon={<FolderOpen />} title="Where do your projects live?" />
              </TugSectionGroup>
            </TugAccordion>
          </div>
        </div>
      </div>
    </ResponderScope>
  );
}
