# Changelog

All notable changes to `@sonht1109/agent-statusline` are in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
The versions follow [Semantic Versioning](https://semver.org/).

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

[0.1.3]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.1.2...agent-statusline@v0.1.3
[0.1.2]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.1.1...agent-statusline@v0.1.2
[0.1.1]: https://github.com/sonht1109/agent-plugins/compare/agent-statusline@v0.1.0...agent-statusline@v0.1.1
[0.1.0]: https://github.com/sonht1109/agent-plugins/releases/tag/agent-statusline@v0.1.0
