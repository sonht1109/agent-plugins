# Changelog

All notable changes to `@sonht1109/agent-notify` are in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
The versions follow [Semantic Versioning](https://semver.org/).

## [0.3.0] - 2026-12-26

### Added

- Include the local hostname in Telegram alert and test message headings when available.
- Customize message layout and styling with `format` and override individual event icons with `icons`.

## [0.2.0] - 2026-12-21

### Added

- `agent-notify update [tool|all] [--skip-global]` updates the global npm package and refreshes existing hooks and extensions across all six agents.

## [0.1.1] - 2026-12-19

### Fixed

- Read Copilot autopilot `session.task_complete` summaries alongside `assistant.message` content on `agentStop`, and ignore subagent `agentStop` and `errorOccurred` events.
- Parse Copilot interactive `ask_user` forms (`message` and `requestedSchema.properties` with `enum`, `oneOf`, `anyOf`, multi-select `items`, and `boolean` fields) in addition to legacy `{ question, choices }`.
- Match Copilot `permission_prompt` notifications sent with camelCase `notificationType` as well as `notification_type`.
- Read Antigravity CLI `transcript_full.jsonl` as well as `transcript.jsonl`, and skip empty tool-call `PLANNER_RESPONSE` entries.
- Retry transcript reads in the detached delivery worker when Copilot or Antigravity flushes the final reply just after the stop hook starts, and read up to the last 1 MiB cleanly without failing on partial leading lines.

## [0.1.0] - 2026-12-19

### Added

- Telegram notifications for completed replies, permission prompts, questions and failures across Claude Code, Codex CLI, GitHub Copilot CLI, Antigravity CLI, Pi and OpenCode. Event coverage depends on the host. Session closures are silent.
- Chat and channel delivery with literal credentials or environment references in JSON.
- Formatted replies with code blocks, numbered continuations and the working directory in a final blockquote.
- CLI commands for installation, configuration checks, short and long test messages, and removal.
