# agent-statusline

A multi-line statusline for [Claude Code](https://code.claude.com/docs/en/statusline), Codex CLI, agy (the Antigravity CLI), [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/use-copilot-agents/use-copilot-cli), [pi](https://github.com/earendil-works/pi), and [OpenCode](https://opencode.ai) 2. The config format, widgets, and presets are based on [pi-footer](https://github.com/wobondar/pi-footer), a footer extension for pi.

One config file is used by all tools.

- About 50 widgets: model, effort, context, tokens, cost, time, git, rate limits, PR, worktree, and more.
- 8 presets. See [Presets](#presets).
- No dependencies. Plain Node.js. A run takes about as long as a small hand-written statusline script.
- A terminal UI to edit the config, with a live preview. See [Edit the config in a terminal UI](#edit-the-config-in-a-terminal-ui).
- Nerd Font icons. The `default` preset has no icons, so it works with any font. For the other presets, your terminal font must be a [Nerd Font](https://www.nerdfonts.com/) (v3 or later). Run `agent-statusline doctor` to check it.

> **pi-footer or agent-statusline in pi?** Both replace the pi footer, so install only one. pi-footer has more pi widgets (message counts, token speeds, extension statuses). agent-statusline gives you the same statusline in all your tools.

## Default preview

With no config file, the `default` preset shows one line (sample data):

![default preset](https://raw.githubusercontent.com/sonht1109/agent-plugins/main/packages/agent-statusline/docs/presets/default.png)

| Part                          | Widget                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------- |
| `anthropic/Opus 5.5`          | `model-provider`                                                                                        |
| `high`                        | `thinking-level`                                                                                        |
| `▓▓░░░░░░░░ 45.2k/200k (23%)` | `context-bar` in `short` mode (tokens in the current context, the context window, and the percent used) |
| `main`                        | `git-branch`                                                                                            |
| `(+9,-3)`                     | `git-diff` (lines added and removed since HEAD)                                                         |
| `$0.4321`                     | `cost`                                                                                                  |
| `1h 5m`                       | `total-time`                                                                                            |

Run `agent-statusline preview` to see it with colors in your terminal.

## Presets

Create the config from a preset with `agent-statusline init --preset <name>`, or select a preset in `agent-statusline config`. Each image shows sample data in a terminal with a Nerd Font.

**`default`**: One line with no icons: model, effort, context bar, git, cost, time.

![default preset](https://raw.githubusercontent.com/sonht1109/agent-plugins/main/packages/agent-statusline/docs/presets/default.png)

**`compact`**: One short line with no separators, and a context bar with the percent used.

![compact preset](https://raw.githubusercontent.com/sonht1109/agent-plugins/main/packages/agent-statusline/docs/presets/compact.png)

**`powerline`**: One powerline line with colored blocks and a context bar.

![powerline preset](https://raw.githubusercontent.com/sonht1109/agent-plugins/main/packages/agent-statusline/docs/presets/powerline.png)

**`powerline-bright`**: Two powerline lines with text labels and bright colors.

![powerline-bright preset](https://raw.githubusercontent.com/sonht1109/agent-plugins/main/packages/agent-statusline/docs/presets/powerline-bright.png)

**`powerline-blocks`**: Three powerline lines: model and git, token counts, context bar.

![powerline-blocks preset](https://raw.githubusercontent.com/sonht1109/agent-plugins/main/packages/agent-statusline/docs/presets/powerline-blocks.png)

**`powerline-mono`**: Two powerline lines in gray tones.

![powerline-mono preset](https://raw.githubusercontent.com/sonht1109/agent-plugins/main/packages/agent-statusline/docs/presets/powerline-mono.png)

**`git-heavy`**: One line with more git data: commit, file counts, ahead and behind.

![git-heavy preset](https://raw.githubusercontent.com/sonht1109/agent-plugins/main/packages/agent-statusline/docs/presets/git-heavy.png)

**`pi-footer`**: Two lines, the same layout as the pi footer. Dim colors.

![pi-footer preset](https://raw.githubusercontent.com/sonht1109/agent-plugins/main/packages/agent-statusline/docs/presets/pi-footer.png)

## Install

```sh
npm i -g @sonht1109/agent-statusline
agent-statusline init                 # default preset
agent-statusline install claude       # or codex, agy, copilot, pi, opencode, or all
agent-statusline config               # optional: change the config in a terminal UI
```

Do not run it with `npx`. Each tool points to the installed files, and the npx cache can be removed at any time.

| Tool       | What `install` does                                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `claude`   | Sets `statusLine` in `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`).                                        |
| `codex`    | Registers a local MCP provider with `codex mcp add`. [Select it in Codex](#codex-cli). |
| `agy`      | Sets `statusLine` in `~/.gemini/antigravity-cli/settings.json`. The command has the `agy` argument.                            |
| `copilot`  | Sets `statusLine` in `~/.copilot/settings.json` (or `$COPILOT_HOME/settings.json`). The command has the `copilot` argument.    |
| `pi`       | Runs `pi install <package folder>`. The pi extension replaces the pi footer.                                                   |
| `opencode` | Adds the package folder to `plugins` in `~/.config/opencode/cli.json` (OpenCode 2). The TUI plugin replaces the prompt footer. |

`install all` skips a tool that is not on `PATH`. Restart pi and OpenCode after the install.

To start from another preset:

```sh
agent-statusline init --preset powerline
```

`init` does not replace an existing config. Add `--force` to replace it.

If `statusLine` is already set in your Claude Code, agy, or Copilot settings, `install <tool>` stops and shows the current value. With `--force`, it saves the old value to `~/.config/agent-statusline/<tool>-statusline.backup.json` and replaces it. `uninstall <tool>` puts the old value back.

### Codex CLI

Use a Codex CLI with custom MCP status line providers (tested with 0.179.0). Run `agent-statusline install codex` on the host running Codex. Start a new conversation, open `/statusline`, choose **Choose a status line provider**, and select **Agent Statusline**. If the picker is missing, check that your Codex version supports custom providers and that `tui_extensions_statusline` is enabled.

The installer uses the [Codex MCP CLI](https://developers.openai.com/codex/mcp/) and respects `CODEX_HOME`. It keeps the built-in footer settings and refuses to replace another server named `agent-statusline`. `doctor` checks the registration. Codex filters the environment of MCP servers, so the installer saves the resolved config path. Run `agent-statusline install codex` again if you move the config. Use `/statusline` to verify the selection or switch back to **Default status line** before uninstalling.

The provider reads the displayed thread's snapshot on each refresh. It uses the shared config, including colors and multiple lines. Codex positions flexible gaps with native spacers, so `terminal.widthMode` has no effect. Test the config with `agent-statusline preview codex` or supply a snapshot with `--input <file.json>`.

Use full-screen mode for multi-line presets. Codex CLI 0.179.0 showed up to three rows in our full-screen tests. With this version, `--no-alt-screen` shows only the first row and an ellipsis. Choose a single-line preset such as `compact` if you use that flag.

## Update

```sh
agent-statusline update               # or: agent-statusline update <tool>
```

`update` first runs `npm i -g @sonht1109/agent-statusline@latest`. Then it checks the copy of each tool:

| Tool       | What `update` does                                                                                                                                                                        |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `claude`   | The `statusLine` command runs the script in the global package, so `npm i -g` updates it. `update` sets the command again. If it runs another package folder, `update` does not change it |
| `codex`    | Checks the registered MCP provider. Restart Codex to load new code |
| `agy`      | The same as `claude`                                                                                                                                                                      |
| `copilot`  | The same as `claude`                                                                                                                                                                      |
| `pi`       | The package folder (from `install pi`) is the global package. For an `npm:@sonht1109/agent-statusline` source, `update` runs `pi update --extension`. Restart pi                          |
| `opencode` | The plugin is the global package folder. Restart OpenCode                                                                                                                                 |

A tool that is not installed is skipped. If one step fails (for example, npm has no network), the other steps still run, and the exit code is 1. `update` refuses to run from an npx cache. When npm installs a new version of the CLI that runs, the new CLI updates the tools. `--skip-global` does not run npm.

`doctor` shows the version of each copy, and warns when a copy is older than the CLI.

## Commands

| Command                              | What it does                                                                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `init [--preset <name>] [--force]`   | Create the config file from a preset                                                                                |
| `install <tool\|all> [--force]`      | Add the statusline to a tool: `claude`, `codex`, `agy`, `copilot`, `pi`, or `opencode`. See [Install](#install)              |
| `uninstall <tool\|all>`              | Remove it. For Claude Code, agy, and Copilot, put the old `statusLine` back                                         |
| `update [tool\|all] [--skip-global]` | Update the global package, then the copy of each tool. See [Update](#update)                                        |
| `preview [codex] [--input <file.json>]`      | Show the statusline for sample data (or your own input) in the current folder                                       |
| `config`                             | Edit the config in a terminal UI, with a live preview                                                               |
| `doctor`                             | Check the config, the setup and version of each tool, and the render time. Show Nerd Font glyphs to check your font |

## Edit the config in a terminal UI

```sh
agent-statusline config
```

The UI edits the config file with keys and shows a live preview with sample data and the git data of the current folder. You can:

- Add, remove, and move lines and widgets. Turn widgets on and off.
- Change all widget options, colors included. Type digits on a color for an ANSI 256 color.
- Start again from a preset. The preview shows each preset before you apply it.
- Change the global separator, minimalist mode, width mode, and color level.

Each screen shows its keys at the bottom. The main keys:

| Key       | What it does                                      |
| --------- | ------------------------------------------------- |
| ↑/↓       | Select                                            |
| ←/→       | Change the selected option                        |
| enter     | Open, edit, or apply                              |
| esc       | Go back. On the main screen, exit                 |
| ctrl+s    | Save (main screen)                                |
| space     | Turn the widget on or off (widgets screen)        |
| a / c / d | Add, clone, or delete (lines and widgets screens) |
| w / s     | Move up or down (lines and widgets screens)       |

Notes:

- It needs an interactive terminal, at least 60x15. It does not work with `!` in Claude Code.
- Values that the UI cannot edit stay in the file: unknown widget types, `iconMode`, and other keys such as `extensionStatusRow`.
- When the file is not valid JSON, the command stops and changes nothing. Fix the file, or use `init --force`.
- When the file changes on disk while the UI is open, a save asks before it overwrites the file.
- When the UI stops on an error or a signal with unsaved changes, it writes them to `config.json.unsaved.json`.

## Config

The config file is the first one of:

1. `$AGENT_STATUSLINE_CONFIG`
2. `$XDG_CONFIG_HOME/agent-statusline/config.json`
3. `~/.config/agent-statusline/config.json`

Edit the file in a text editor, or with `agent-statusline config`. When there is no config file, the `default` preset is used. When the file is not valid JSON, the `default` preset is also used, and `doctor` shows the error.

See [`examples/config.json.example`](examples/config.json.example). The format is based on the pi-footer format (version 1), so the [pi-footer README](https://github.com/wobondar/pi-footer#readme) is a good reference for the widget options. Differences:

- `iconMode` is read but ignored. Icons are always Nerd Font icons. Set `raw: true` or an `icon` text on a widget to change its icon, or set `minimalist: true` to hide all icons.
- `pi:<color>` colors (for example `pi:dim`) use the pi theme in pi. In the other tools, they show as fixed ANSI colors. `doctor` shows the map.
- `extensionStatusRow` works in pi. See [Extension statuses in pi](#extension-statuses-in-pi). Its `knownKeys` value is ignored.
- `NO_COLOR` turns off all colors.

## Widgets

All pi-footer widget options work, for example `raw`, `icon`, `text`, `hideWhenEmpty`, `hideWhenZero`, `fg`, `bg`, `bold`, and the options of each widget.

| Group            | Types                                                                                                                                                                                          |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model            | `model`, `provider`, `model-provider`, `thinking-level` (the effort level), `context-window`                                                                                                   |
| Session          | `cwd`, `cwd-basename`, `session-name`, `session-id`, `total-time`, `elapsed`, `session-start`, `last-activity`                                                                                 |
| Tokens           | `context`, `context-bar`, `context-length`, `context-remaining`, `input-tokens`, `output-tokens`, `total-tokens`, `tokens`, `cache-read`, `cache-write`, `cache-hit-rate`, `cost`, `rate-limit` |
| Git              | `git-branch`, `git-sha`, `git-status`, `git-clean`, `git-staged`, `git-unstaged`, `git-untracked`, `git-ahead-behind`, `git-insertions`, `git-deletions`, `git-diff`, `git-root`, `git-remote`  |
| Layout           | `custom-text`, `separator`, `spacer`, `flex-separator`                                                                                                                                          |
| Tool-specific    | `pr`, `worktree`, `vim-mode`, `output-style`, `agent-name`, `claude-version`, `lines-changed`                                                                                                   |
| pi and OpenCode  | `messages`, `user-messages`, `assistant-messages`, `total-messages`, `tool-results`, `compactions`, `input-speed`, `output-speed`, `total-speed`, `cost-by-provider`                 |
| pi, OpenCode, Codex CLI | `runtime` |
| pi only          | `active-tools`, `text-verbosity`, `event`, `external-status`                                                                                                                                    |

A widget is hidden when the tool gives no data for it. `rate-limit` adapts to each tool: Codex CLI account windows, Claude Code 5h/7d rate limits (Pro, Max, and Ultra subscribers), agy `quota` buckets for the active model group, and monthly GitHub Copilot AI credit quota (via `gh` or `GH_TOKEN`/`GITHUB_TOKEN` on `/copilot_internal/user`, cached in `~/.cache/agent-statusline/` and refreshed in the background every 2 minutes so renders never wait on the network). It supports `style` (`default`, `compact`, or `remaining`), `showReset`, and the same warning and danger color options as `context`. The older `rate-limit-5h`, `rate-limit-7d`, and `copilot-quota` widget types still work for existing configs. In agy, `claude-version`, `vim-mode`, and `agent-name` also work, and `worktree` in Claude Code reads both `--worktree` sessions and linked git worktrees. In Copilot, `claude-version` and `lines-changed` also work and `cost` shows session AI credits (`AIC`).

The pi and OpenCode widgets are hidden in Claude Code, agy, and Copilot. `doctor` lists the ones that are enabled in your config.

- `messages` shows the user, assistant, and tool result counts, for example `1u/2a/1t`. Set `labelStyle` to `long` for `1 user · 2 asst · 1 tool`.
- `cost-by-provider` shows the session cost of each provider, for example `anthropic $1.4200 · deepseek $0.0300`. The most expensive is first. Options: `groupBy` (`provider`, `model`, or `provider-model`), `maxItems` (default 3; the rest show as `other`), and `costFormatStyle`. Use it when you change models in a session. In OpenCode, the total can be a little less than `cost`, because `cost` also counts calls that are not in the messages (for example the title).
- `runtime` shows the project runtime from the files in the current folder, for example `node v24` or `python v3.12`. It runs the version command in the background, at most one time in 10 seconds.
- `event` and `external-status` show values from other pi extensions. They work as in pi-footer: `event` reads `pi.events.emit("pi-footer:update-widget", { widgetId, value })` with the `widgetId` option, and `external-status` reads the `ctx.ui.setStatus(key, text)` value with the `externalStatusKey` option.
- `text-verbosity` shows a value only for OpenAI Codex models.

### Extension statuses in pi

Other pi extensions set statuses with `ctx.ui.setStatus(key, text)`. For example, pi-usage sets the `usage` status. As in the pi footer and pi-footer, agent-statusline shows all of them in one dim row after the last line, sorted by key. To change the row, set `extensionStatusRow` in the config:

```json
{ "extensionStatusRow": { "enabled": true, "hiddenKeys": ["usage"] } }
```

- `hiddenKeys`: the status keys that the row does not show.
- `enabled`: `false` removes the row. The default is `true`.
- To show a status in a line, with your own colors, add an `external-status` widget with its key. Then add the key to `hiddenKeys`, so that the status does not show two times.

## Data in each tool

**Codex CLI** supplies the model, provider, reasoning level, working directory, thread ID and name, and CLI version (`claude-version`). Git and runtime widgets refresh in the background.

- Token widgets show session totals. Input includes cache reads and writes. `cache-hit-rate` uses session data even when `turn` is requested. Context widgets use the separate current context and the reported percentage when available.
- `cost` shows the reported USD estimate or credits when available. `rate-limit` uses the account windows and their reset times. Missing totals, costs and quota windows stay hidden.
- The snapshot lacks timestamps, per-model costs, message counts and tool statistics. Duration, session start, last activity, speed and breakdown widgets stay hidden.

| Data                       | Claude Code, agy, and Copilot                                                                                       | pi                                                     | OpenCode                                                     |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------ |
| Token widgets              | Current context in Claude Code and agy. Session totals in Copilot (`total-tokens` includes cached tokens in all tools) | Session totals (`total-tokens` includes cached tokens) | Session totals. Reasoning tokens count as output             |
| Context percent            | Percent from the tool in Claude Code and agy. Context tokens divided by the window in Copilot                       | Context tokens divided by the window                   | Tokens of the last answer divided by the model context limit |
| `cache-hit-rate`           | `session` (`prompt_cache.hit_ratio` in Claude Code, session totals in Copilot) or `turn` (`current_usage`; agy is turn only) | `session` (branch total) or `turn` (last answer)       | `session` (session total) or `turn` (last answer)            |
| `provider`                 | `anthropic`, `bedrock`, `vertex`, or `foundry`. In agy: `antigravity`. In Copilot: `copilot`                        | The pi provider                                        | The OpenCode provider                                        |
| `thinking-level`           | The effort level                                                                                                    | The pi thinking level, for reasoning models            | The model variant                                            |
| `session-name`             | The session name. In agy: the conversation title                                                                    | The pi session name                                    | The session title                                            |
| `total-time`               | The session duration (in agy: time since the first entry in `transcript.jsonl`)                                     | Time since the first message                           | Time since the session started                               |
| `last-activity`            | Time of the last update                                                                                             | Time of the last message                               | Time of the last message                                     |
| `cost`, `cost-by-provider` | `cost` only (hidden when omitted, such as in agy when no cost is reported). In Copilot: AI credits (`AIC`)          | All assistant messages and usage entries of the branch | All assistant messages of the session (hidden on home screen) |
| Width for `flex-separator` | `COLUMNS`, then the terminal. agy gives the width                                                                   | The footer width                                       | The terminal width                                           |

Notes:

- When the terminal width is not known, `flex-separator` is one space. If the right side wraps, set `terminal.widthMode` to `full-minus-40`.
- **pi**: `pi:<color>` colors (for example `pi:dim`) use the pi theme. Lines that are too long are cut at the footer width.
- **OpenCode**: the plugin replaces the `prompt.footer` slot and renders a live OpenCode status row above the statusline whenever the session is running (spinner + `esc interrupt`), in shell mode (`esc exit shell mode`), or has active subagents, background scripts, or shells (clicking opens the picker). Set `"showStatus": false` in plugin options to hide that row. Colors are changed to hex colors. The 16 base colors use a light or dark palette that follows the OpenCode theme, and text with the default color uses the theme text color.
  - **Known limitation:** replacing `prompt.footer` suppresses other OpenCode plugins attached to `prompt.footer.status` (for example, Atuin's status chip or `opencode.btw`) as well as internal-only prompt footer items (such as worktree creation progress and pending file badges). OpenCode's TUI slot API is write-only and does not expose other plugins' slot output or a vertical slot below `prompt.footer`. If you need those plugins visible, move the statusline above the prompt in `cli.json`: `"plugins": [{ "package": "<package folder>", "options": { "placement": "append", "target": "session.composer.top" } }]` (shows only inside a session, not on the home screen, and keeps `prompt.footer` intact).
- **pi, OpenCode and Codex CLI**: the config file is read again when it changes. Git runs in the background, so a slow repo does not slow the screen.

## Speed

Claude Code, agy, and Copilot start the script again for each update. To keep it fast:

- Only the git commands that your enabled widgets need run, in parallel. With no git widget, no git command runs.
- Git results stay in a cache file in `~/.cache/agent-statusline/` for 2 seconds.
- Each git command stops after 400 ms. Then the old cached value is shown, or the git widgets are hidden.
- Git runs with `GIT_OPTIONAL_LOCKS=0`, so it does not lock the index while the agent uses git.
- The script uses the Node.js compile cache (Node 22.1 and later).

Run `agent-statusline doctor` to see the render time on your machine.

## Uninstall

```sh
agent-statusline uninstall all
npm rm -g @sonht1109/agent-statusline
```

## License

MIT. See [LICENSE](LICENSE). The config format, widgets, separators, and presets are ported from pi-footer (MIT, wobondar). See [NOTICE](NOTICE).
