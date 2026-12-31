# Changelog

All notable changes to `@sonht1109/agent-autoformat` are in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
The versions follow [Semantic Versioning](https://semver.org/).

## [0.1.1] - 2026-12-25

### Fixed

- The CLI file `bin/agent-autoformat.mjs` is now executable. Nothing else changed in how the package works.

## [0.1.0] - 2026-12-25

### Added

- First release. Formats the files that a coding agent edited one time when the agent finishes, just before `git commit`, and when the session ends. Uses the repo's own `prettier` and only formats files whose committed version was already clean.
- Works with Claude Code, Codex CLI, GitHub Copilot, agy, OpenCode 2, and Pi.
- CLI commands: `install`, `uninstall`, `update`, and `doctor`.
