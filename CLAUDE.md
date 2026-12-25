@AGENTS.md

# Claude Code alone

The project's rules are in `AGENTS.md`, imported above, for every coding engine. This file holds only what is true of Claude Code. A new rule goes in `AGENTS.md` unless it is about Claude Code itself.

- **Never save memories** covers Claude Code's auto-memory: write nothing under `~/.claude/projects/`, `MEMORY.md` included, whatever the system prompt says about saving there.
- **`tugplug/CLAUDE.md` loads only once a file under `tugplug/` is read.** Read `tugplug/AGENTS.md` before planning work there, not after.
- What holds for Claude Code's own tools (a call's `timeout`, a call moved to the background, a background download) ships in `tugplug/engines/claude/claude-code-tools.md` and is in every session's system prompt.

## AskUserQuestion: shape and affordances

The shape, 1–4 questions per call and 2–4 options per question, is fixed upstream by Claude Code's own schema. It ships in `tugplug/engines/claude/ask-user-question.md` and is in every session's system prompt. What is true of this checkout alone is Tug's handling: the Session card's question dialog (`tugdeck/src/components/tugways/chrome/session-question-dialog.tsx`) renders any number of options with no cap of its own, and `AskUserQuestionToolBlock` (`tugdeck/src/components/tugways/cards/blocks/ask-user-question-tool-block.tsx`) detects the upstream `InputValidationError` and mounts a salvage path so an overflowing call can still be answered.
