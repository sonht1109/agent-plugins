# Changelog

All notable changes to `@sonht1109/agent-statusline` are in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
The versions follow [Semantic Versioning](https://semver.org/).

## [0.8.0] - 2026-12-18

### Added

- Codex CLI support through a local MCP status line provider. Select **Agent Statusline** in `/statusline` after installation.

## [0.7.2] - 2026-12-15

### Fixed

- `cost` now hides cleanly when a tool omits cost (such as agy when no cost is reported on subscription plans, or OpenCode's home screen) instead of showing `$0.0000`. Tools that explicitly report `0` still show `$0.0000`, and agy also accepts a numeric `cost.estimated` fallback.
- `total-time`, `elapsed`, and `session-start` now work in agy by reading the first entry's `created_at` timestamp from the conversation's `transcript.jsonl` when `cost.total_duration_ms` is absent (resolving both `.gemini/antigravity/brain` and `.gemini/antigravity-cli/brain`).

## [0.7.1] - 2026-12-14

### Fixed

- `cache-hit-rate`: honor `cacheHitSource` (`session` vs `turn`) across all tools — reads Claude Code `prompt_cache.hit_ratio` (session) vs `current_usage` (turn), Copilot session totals vs `current_usage`, pi branch totals vs last assistant turn, OpenCode session totals (with message-sum fallback) vs last assistant turn, and agy `current_usage`.
- `cache-read` and `cache-write` in Copilot CLI now read session totals (`total_cache_read_tokens`, `total_cache_write_tokens`), matching `input-tokens` and `output-tokens`.
- `total-tokens` in pi and OpenCode now includes cached tokens, matching Claude Code, agy, and Copilot.
- `cost` in agy now reads `cost.total_usd` and sets `usingSubscription` from `plan_tier` or `quota`; Copilot falls back to `0.00 AIC` instead of `$0.0000` when `ai_used` is absent and also accepts `model.effort` / `effort.level` for `thinking-level`.
- `total-time` and `elapsed` now hide when session duration is unavailable (such as in agy and on OpenCode's home screen) instead of showing `0m`.
- `last-activity` now uses the last message timestamp in pi and OpenCode instead of ticking with the current clock time.
- Claude Code: `worktree` now also reads `workspace.git_worktree`, and an all-zero `current_usage` object after `/compact` shows `?` instead of `0%`.
- `input-speed`, `output-speed`, and `total-speed` now honor `hideWhenZero: true` when the rate is `0/min`.

## [0.7.0] - 2026-12-14

### Added

- Unified `rate-limit` widget across tools: adapts automatically to Claude Code (`five_hour` / `seven_day`), agy (`quota` buckets for the active model group, including Gemini and Claude/GPT models), and GitHub Copilot CLI (monthly AI credit quota via cached background fetch), with `style` (`default`, `compact`, `remaining`), `showReset`, and warning/danger conditional colors. Future tool adapters only need to populate normalized `data.rateLimits`.
- OpenCode: live status row above the statusline when the plugin replaces `prompt.footer`, showing running spinner + `esc interrupt`, shell mode, and active subagents/scripts/shells (disable with `showStatus: false`).

### Changed

- `rate-limit-5h`, `rate-limit-7d`, and `copilot-quota` stay supported for existing configs (and `rate-limit-5h`/`rate-limit-7d` now also work in agy), while hidden from the config UI add list in favor of `rate-limit`.

## [0.6.0] - 2026-12-14

### Added

- `copilot-quota` widget (GitHub Copilot CLI only): shows monthly Copilot AI credit quota and reset time (`style`: `default`, `compact`, or `remaining`; `showReset`; warning and danger colors). Fetches from GitHub's `/copilot_internal/user` endpoint via `gh` (or `GH_TOKEN`/`GITHUB_TOKEN` when `gh` is not installed), cached in `~/.cache/agent-statusline/` and refreshed in the background every 2 minutes so renders never wait on the network.

## [0.5.0] - 2026-12-13

### Added

- Support for GitHub Copilot CLI: `install copilot` sets `statusLine` in `~/.copilot/settings.json` (or `$COPILOT_HOME/settings.json`), `uninstall copilot` removes it and restores any previous value, and `update` and `doctor` include `copilot`. The render script reads the Copilot CLI input when its first argument is `copilot`, showing effort from `model.display_name` and AI credits (`AIC`) in the `cost` widget.

## [0.4.0] - 2026-12-13

### Added

- pi: the statuses that other extensions set with `ctx.ui.setStatus` (for example pi-usage) show in one dim row after the last line, as in the pi footer. `extensionStatusRow.hiddenKeys` hides some of them, and `extensionStatusRow.enabled: false` removes the row. Before, `extensionStatusRow` was ignored and a status showed only with an `external-status` widget.

## [0.3.0] - 2026-12-13

### Added

- `agent-statusline update [tool|all]`: runs `npm i -g @sonht1109/agent-statusline@latest`, then updates the copy of each tool. Claude Code and agy: sets the `statusLine` command again. pi: `pi update --extension` for an npm source. A tool that is not installed is skipped. A failed step does not stop the other steps. `--skip-global` does not run npm.
- `doctor` shows the version of each tool's copy. It warns when a copy is older than the CLI.

## [0.2.0] - 2026-12-13

### Added

- Support for agy (the Antigravity CLI): `install agy` sets the agy `statusLine`. The render script reads the agy input when its first argument is `agy`.
- Support for pi: a pi extension that replaces the pi footer. `install pi` runs `pi install` with the package folder. `pi:<color>` colors use the pi theme.
- Support for OpenCode 2: a TUI plugin that replaces the prompt footer. `install opencode` adds it to `~/.config/opencode/cli.json`. The `placement` and `target` plugin options can put it in another slot.
- `install all` and `uninstall all` include agy, pi, and OpenCode. A tool that is not on `PATH` is skipped.
- `doctor` shows the setup of agy, pi, and OpenCode, and warns when pi-footer and agent-statusline are both installed in pi.
- The pi-footer widgets that had no data now show data in pi and OpenCode: `messages`, `user-messages`, `assistant-messages`, `total-messages`, `tool-results`, `compactions`, `input-speed`, `output-speed`, `total-speed`, and `runtime`. In pi also: `active-tools`, `text-verbosity`, `event`, and `external-status`. The config UI can add them.
- A `labelStyle` option for `messages`: `long` shows `1 user · 2 asst · 1 tool` in place of `1u/2a/1t`.
- A `cost-by-provider` widget: the session cost of each provider or model, in pi and OpenCode.

### Changed

- `doctor` shows the Claude Code settings on a `claude` line, not a `settings` line.
- `doctor` lists the enabled widgets that have data only in pi and OpenCode. It does not show them as warnings.
- In pi, the `cost` widget and the token widgets also count usage entries (for example cache warming), as pi does.
- The backup of an old `statusLine` is `<tool>-statusline.backup.json`. The Claude Code file name does not change.

## [0.1.3] - 2026-12-13

### Added

- `CHANGELOG.md` is in the npm package. Pi shows it after an update.

### Changed

- The `default` preset shows a context bar (`context-bar` in `short` mode) in place of the context length.
- The `default` preset has no icons, so it works without a Nerd Font.
- The `compact` preset shows a context bar (`context-bar` in `short-only` mode) before the context percent.

## [0.1.2] - 2026-12-10

### Added

- `doctor` shows sample Nerd Font glyphs, so you can see if your terminal font has them.

### Changed

- The README tells how to use the `config` terminal UI.

## [0.1.1] - 2026-12-10

### Added

- `agent-statusline config`: a full-screen terminal UI to edit lines, widgets, options, colors, presets, and global and terminal settings, with a live preview.
- The config UI keeps data that it cannot edit: unknown widget types, `iconMode`, and unknown top-level keys.
- The config UI asks before it writes over a file that changed on disk. On a crash or a signal, it writes unsaved edits to a recovery file.

### Changed

- The `powerline-mono` preset uses Nerd Font icons, not emoji.
- The README shows each preset as a PNG image.

### Removed

- `init --from-pi`. `init` writes only a preset.

## [0.1.0] - 2026-12-10

### Added

- First release: a statusline for Claude Code, with the widgets, presets, and config format of pi-footer.
- CLI: `init`, `install`, `uninstall`, `preview`, and `doctor`.
- Git data is cached for 2 seconds and refreshed in the background when git is slow.

[0.8.0]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.7.2...agent-statusline@v0.8.0
[0.7.2]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.7.1...agent-statusline@v0.7.2
[0.7.1]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.7.0...agent-statusline@v0.7.1
[0.7.0]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.6.0...agent-statusline@v0.7.0
[0.6.0]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.5.0...agent-statusline@v0.6.0
[0.5.0]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.4.0...agent-statusline@v0.5.0
[0.4.0]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.3.0...agent-statusline@v0.4.0
[0.3.0]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.2.0...agent-statusline@v0.3.0
[0.2.0]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.1.3...agent-statusline@v0.2.0
[0.1.3]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.1.2...agent-statusline@v0.1.3
[0.1.2]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.1.1...agent-statusline@v0.1.2
[0.1.1]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.1.0...agent-statusline@v0.1.1
[0.1.0]: https://github.com/sonht1109/agent-plugins/releases/tag/agent-statusline@v0.1.0
