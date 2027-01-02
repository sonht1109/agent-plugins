# Changelog

All notable changes to `@sonht1109/agent-guards` are in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
The versions follow [Semantic Versioning](https://semver.org/).

## [0.6.2] - 2027-01-02

### Changed

- Bare `key` and `token` assignments and dotted paths ending in these names no longer trigger generic masking. Unrecognized credentials in these fields may be visible. Compound names such as `api_key` and `access_token`, known credential formats and custom rules remain covered.

## [0.6.1] - 2027-01-01

### Fixed

- SecretMask keeps lowercase dotted telemetry names readable in the JSON field `"key"`. Credential assignments, known token formats and custom rules still apply.

## [0.6.0] - 2027-01-01

### Changed

- Command hooks encrypt session files, migrate active plaintext sessions and recover automatically if the master key is deleted. Lost mappings require reading the source again. OpenCode and Pi keep using memory.
- `init` creates the master key. `doctor` reports key health and encrypted and legacy session counts.
- SecretMask omits marked keys, encrypted payloads and recognizable legacy mapping rows. Unrelated JSON with similar field names keeps its structure.

## [0.5.1] - 2027-01-01

### Fixed

- SecretMask omits recognizable session and config dumps regardless of JSON property order, including line-numbered reads and JSON inside a quoted string. Surrounding text and sibling fields stay readable.
- Invalid regex warnings report the rule index without printing the pattern.

## [0.5.0] - 2026-12-31

### Removed

- **Breaking change.** AgentIgnore has retired. Built-in and custom file rules, recursive checks, self-protection and the `./agentignore` export are gone. Move file restrictions to native permissions or a sandbox before upgrading. See the [migration guide](README.md#upgrading-from-04-or-earlier).

### Changed

- All adapters now run SecretMask alone. `init` creates only the SecretMask config. `doctor` reports inactive rule files and obsolete hooks. Existing rule files remain untouched.
- SecretMask omits recognizable session dumps from supported output. Expired mappings are cleaned up on restoration. New example configs use a one-hour lifetime.

## [0.4.4] - 2026-12-31

### Fixed

- agentignore recognizes fields such as `.key` in simple quoted `jq` filters and still checks file arguments and redirects.
- Self-protection no longer treats the directory in `cd` as a move target when a command creates a local file with `mktemp` and moves it into place.

## [0.4.3] - 2026-12-29

### Fixed

- agentignore no longer mistakes quoted text such as the SQL column `k.key` for a protected file in simple `printf` and `echo` commands and supported data pipelines.

## [0.4.2] - 2026-12-29

### Fixed

- agentignore no longer mistakes spaced division in quoted inline code for a write to the filesystem root.
- Recursive checks for simple searches and copies skip search patterns, copy destinations and directories mentioned in unrelated commands.

## [0.4.1] - 2026-12-28

### Fixed

- agentignore: a stat error no longer stops the check. Before, macOS gave `EPERM` for protected folders in `/private/var/folders`, the check failed, and the tool call was allowed. Now a path that cannot be stat is matched as a file, so the rules still apply.

## [0.4.0] - 2026-12-18

### Added

- Codex CLI support for protected paths and secret masking through user hooks. Review the hooks in `/hooks` after installation.

## [0.3.1] - 2026-12-13

### Fixed

- OpenCode 2: the plugin loads. Before, OpenCode 2 refused it ("Plugin must export a default definition with an id and an effect or setup function"), so no guard ran in OpenCode 2. The plugin now has the OpenCode 2 form (`id` and `setup`) and keeps the OpenCode 1 form (`server`). In OpenCode 2, the history is also masked in compaction and title requests. A placeholder in a reply is not restored, because OpenCode 2 has no hook for the reply.

## [0.3.0] - 2026-12-13

### Added

- `agent-guards update [tool|all]`: runs `npm i -g @sonht1109/agent-guards@latest`, then updates the copy of each tool. Claude Code: `claude plugin marketplace update` and `claude plugin update`. Copilot and agy: writes the hook files again. OpenCode: `opencode plugin update`, and if that fails, removes only the cache of this package. Pi: `pi update --extension`. A tool that is not installed is skipped. A failed step does not stop the other steps. `--skip-global` does not run npm.
- `doctor` shows the version of each tool's copy. It warns when a copy is older than the CLI.

### Fixed

- OpenCode: a plugin entry in the `{ "package": "..." }` form is found as this package.

## [0.2.0] - 2026-12-13

### Added

- agy (the Antigravity CLI): `agent-guards install agy` adds the guards as the `agent-guards` hook in `~/.gemini/config/hooks.json`. agentignore blocks tool calls, secretmask masks tool results and restores tool arguments, and the masked-secrets rule is added at session start. `uninstall agy` removes only this hook. `doctor` shows the agy state.
- agentignore: reads the agy tool input (`run_command` with `CommandLine` and `Cwd`, and file tools with `Path`). The agy hooks file is write-protected.

## [0.1.3] - 2026-12-13

### Added

- `CHANGELOG.md` is in the npm package. Pi shows it after an update.

## [0.1.2] - 2026-12-13

### Fixed

- secretmask: text after an existing placeholder is no longer masked as a new secret. Before, a `password=` match that ran across a placeholder masked the text after it, for example `;host=db` or an escaped `\n` in a REPL result. Now a match stops at the placeholder. Each copy of a value still gets a different placeholder.

## [0.1.1] - 2026-12-09

### Changed

- The package is published with npm trusted publishing (OIDC). No npm token is used.
- `npm version` also sets the version in `.claude-plugin/plugin.json`.

### Removed

- secretmask: the opt-in email and UUID rules, and the `patterns.builtin` config key. The built-in credential rules stay on.

## [0.1.0] - 2026-12-09

### Added

- First release.
- agentignore: blocks agent tool calls on files and folders in `.agentignore` files (gitignore syntax).
- secretmask: puts placeholders in place of secrets in tool output, and puts the real values back before a tool runs.
- Adapters for Claude Code, GitHub Copilot (CLI and VS Code), OpenCode, and Pi.
- CLI: `init`, `install`, `uninstall`, and `doctor`.

[0.6.2]: https://github.com/sonht1109/agent-plugins/compare/agent-guards@v0.6.1...agent-guards@v0.6.2
[0.6.1]: https://github.com/sonht1109/agent-plugins/compare/agent-guards@v0.6.0...agent-guards@v0.6.1
[0.6.0]: https://github.com/sonht1109/agent-plugins/compare/agent-guards@v0.5.1...agent-guards@v0.6.0
[0.5.1]: https://github.com/sonht1109/agent-plugins/compare/agent-guards@v0.5.0...agent-guards@v0.5.1
[0.5.0]: https://github.com/sonht1109/agent-plugins/compare/agent-guards@v0.4.4...agent-guards@v0.5.0
[0.4.0]: https://github.com/sonht1109/agent-plugins/compare/agent-guards@v0.3.1...agent-guards@v0.4.0
[0.3.1]: https://github.com/sonht1109/agent-plugins/compare/agent-guards@v0.3.0...agent-guards@v0.3.1
[0.3.0]: https://github.com/sonht1109/agent-plugins/compare/agent-guards@v0.2.0...agent-guards@v0.3.0
[0.2.0]: https://github.com/sonht1109/agent-plugins/compare/agent-guards@v0.1.3...agent-guards@v0.2.0
[0.1.3]: https://github.com/sonht1109/agent-plugins/compare/agent-guards@v0.1.2...agent-guards@v0.1.3
[0.1.2]: https://github.com/sonht1109/agent-plugins/compare/agent-guards@v0.1.1...agent-guards@v0.1.2
[0.1.1]: https://github.com/sonht1109/agent-plugins/compare/agent-guards@v0.1.0...agent-guards@v0.1.1
[0.1.0]: https://github.com/sonht1109/agent-plugins/releases/tag/agent-guards@v0.1.0
