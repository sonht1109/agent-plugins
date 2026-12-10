# agent-statusline

A multi-line statusline for [Claude Code](https://code.claude.com/docs/en/statusline). The config format, widgets, and presets are based on [pi-footer](https://github.com/wobondar/pi-footer), a footer extension for pi.

- About 50 widgets: model, effort, context, tokens, cost, time, git, rate limits, PR, worktree, and more.
- 8 presets. See [Presets](#presets).
- No dependencies. Plain Node.js. A run takes about as long as a small hand-written statusline script.
- Nerd Font icons only. Your terminal font must be a [Nerd Font](https://www.nerdfonts.com/).

> **Do you use pi?** Use [pi-footer](https://github.com/wobondar/pi-footer) in pi. It has more choices: an interactive config UI (`/footer`), widgets that need pi session data (message counts, token speeds, extension statuses), and pi theme colors. agent-statusline is for Claude Code only.

## Default preview

With no config file, the `default` preset shows one line (sample data, colors not shown):

```text
󰚩 anthropic/Opus 5.5 • 󰈈 high • 󰍛 45.2k •  main •  (+12,-3) • 󱐋 $0.4321 • 󱎫 1h 5m
```

| Part | Widget |
| --- | --- |
| `anthropic/Opus 5.5` | `model-provider` |
| `high` | `thinking-level` |
| `45.2k` | `context-length` (tokens in the current context) |
| `main` | `git-branch` |
| `(+12,-3)` | `git-diff` (lines added and removed since HEAD) |
| `$0.4321` | `cost` |
| `1h 5m` | `total-time` |

Run `agent-statusline preview` to see it with colors in your terminal.

## Presets

Create the config from a preset with `agent-statusline init --preset <name>`. Each preview uses sample data. Colors are not shown.

**`default`**: One line: model, effort, context, git, cost, time.

```text
󰚩 anthropic/Opus 5.5 • 󰈈 high • 󰍛 45.2k •  main •  (+12,-3) • 󱐋 $0.4321 • 󱎫 1h 5m
```

**`compact`**: One short line with no separators.

```text
󰚩 Opus 5.5 󰈈 high  main 󰍛 22.6% 󱐋 $0.4321
```

**`powerline`**: One powerline line with colored blocks and a context bar.

```text
󰚩 anthropic/Opus 5.5  main 󰓹 ↑45.2k ↓1.2k 󰍛 [████░░░░░░░░░░░░] 45.2k/200k (23%) 󱎫 1h 5m
```

**`powerline-bright`**: Two powerline lines with text labels and bright colors.

```text
Model: Opus 5.5 Ctx: 45.2k  main (+12,-3) 1h 5m
cwd: ~/projects/my-app Cost: $0.4321
```

**`powerline-blocks`**: Three powerline lines: model and git, token counts, context bar.

```text
Model: Opus 5.5 Ctx: 45.2k  main (+12,-3)
In: 45.2k Out: 1.2k Cached: 45k Total: 46.4k
Ctx [████░░░░░░░░░░░░] 45.2k/200k (23%)1h 5m
```

**`powerline-mono`**: Two powerline lines in gray tones.

```text
Model: Opus 5.5 Ctx: 45.2k  main (+12,-3)  my-app
󰧚 Out: 1.2k 󰆼 Cached: 45k Total: 46.4k Ctx: 45.2k
```

**`git-heavy`**: One line with more git data: commit, file counts, ahead and behind.

```text
󰚩 anthropic/Opus 5.5 •  my-app •  main •  a1b2c3d •  +1 ±2 ?1 •  (+12,-3) • 󰦻 ↑0 ↓0
```

**`pi-footer`**: Two lines, the same layout as the pi footer. Dim colors.

```text
~/projects/my-app (main) • sample session
↑45k ↓1.2k R45k CH99.6% $0.432 (sub) 22.6%/200k Opus 5.5 • high
```

## Install

```sh
npm i -g @sonht1109/agent-statusline
agent-statusline init                 # default preset
agent-statusline install claude
```

Do not run it with `npx`. The `statusLine` command points to the installed files, and the npx cache can be removed at any time.

To start from another preset:

```sh
agent-statusline init --preset powerline
```

`init` does not replace an existing config. Add `--force` to replace it.

If `statusLine` is already set in your Claude Code settings, `install claude` stops and shows the current value. With `--force`, it saves the old value to `~/.config/agent-statusline/claude-statusline.backup.json` and replaces it. `uninstall claude` puts the old value back.

## Commands

| Command | What it does |
| --- | --- |
| `init [--preset <name>] [--force]` | Create the config file from a preset |
| `install claude [--force]` | Set `statusLine` in `~/.claude/settings.json` (or `$CLAUDE_CONFIG_DIR/settings.json`) |
| `uninstall claude` | Remove our `statusLine`, or put the old one back |
| `preview [--input <file.json>]` | Show the statusline for sample data (or your own input) in the current folder |
| `doctor` | Check the config, the settings, and the render time |

## Config

The config file is the first one of:

1. `$AGENT_STATUSLINE_CONFIG`
2. `$XDG_CONFIG_HOME/agent-statusline/config.json`
3. `~/.config/agent-statusline/config.json`

When there is no config file, the `default` preset is used. When the file is not valid JSON, the `default` preset is also used, and `doctor` shows the error.

See [`examples/config.json.example`](examples/config.json.example). The format is based on the pi-footer format (version 1), so the [pi-footer README](https://github.com/wobondar/pi-footer#readme) is a good reference for the widget options. Differences:

- `iconMode` is read but ignored. Icons are always Nerd Font icons. Set `raw: true` or an `icon` text on a widget to change its icon, or set `minimalist: true` to hide all icons.
- `pi:<color>` colors (for example `pi:dim`) show as fixed ANSI colors. `doctor` shows the map.
- `extensionStatusRow` is ignored.
- `NO_COLOR` turns off all colors.

## Widgets

All pi-footer widget options work, for example `raw`, `icon`, `text`, `hideWhenEmpty`, `hideWhenZero`, `fg`, `bg`, `bold`, and the options of each widget.

| Group | Types |
| --- | --- |
| Model | `model`, `provider`, `model-provider`, `thinking-level` (the effort level), `context-window` |
| Session | `cwd`, `cwd-basename`, `session-name`, `session-id`, `total-time`, `elapsed`, `session-start`, `last-activity` |
| Tokens | `context`, `context-bar`, `context-length`, `context-remaining`, `input-tokens`, `output-tokens`, `total-tokens`, `tokens`, `cache-read`, `cache-write`, `cache-hit-rate`, `cost` |
| Git | `git-branch`, `git-sha`, `git-status`, `git-clean`, `git-staged`, `git-unstaged`, `git-untracked`, `git-ahead-behind`, `git-insertions`, `git-deletions`, `git-diff`, `git-root`, `git-remote` |
| Layout | `custom-text`, `separator`, `spacer`, `flex-separator` |
| Claude Code only | `rate-limit-5h`, `rate-limit-7d`, `pr`, `worktree`, `vim-mode`, `output-style`, `agent-name`, `claude-version`, `lines-changed` |

Claude Code only widgets are hidden when Claude Code gives no data for them. For example, rate limits are only for Pro, Max, and Ultra subscribers. The rate limit widgets have a `showReset` option and the same warning and danger color options as `context`.

Not the same as in pi:

- Token widgets show the tokens of the **current context**, not the session total. Claude Code does not give the session total.
- `context`, `context-remaining`, `context-bar`, and the conditional colors use the percent from Claude Code. This percent is of the auto-compact window, so it can be higher than tokens divided by the window size.
- `cache-hit-rate` always uses the last turn.
- `flex-separator` needs the terminal width. The script tries `COLUMNS`, then the terminal. When both fail, it is one space. If the right side wraps, set `terminal.widthMode` to `full-minus-40`.

These pi-footer widgets show nothing, because Claude Code has no data for them: `text-verbosity`, `active-tools`, `event`, `external-status`, `messages`, `user-messages`, `assistant-messages`, `total-messages`, `tool-results`, `compactions`, `input-speed`, `output-speed`, `total-speed`, `runtime`. `doctor` lists the ones that are enabled in your config.

## Speed

Claude Code starts the script again for each update. To keep it fast:

- Only the git commands that your enabled widgets need run, in parallel. With no git widget, no git command runs.
- Git results stay in a cache file in `~/.cache/agent-statusline/` for 2 seconds.
- Each git command stops after 400 ms. Then the old cached value is shown, or the git widgets are hidden.
- Git runs with `GIT_OPTIONAL_LOCKS=0`, so it does not lock the index while the agent uses git.
- The script uses the Node.js compile cache (Node 22.1 and later).

Run `agent-statusline doctor` to see the render time on your machine.

## Uninstall

```sh
agent-statusline uninstall claude
npm rm -g @sonht1109/agent-statusline
```

## License

MIT. See [LICENSE](LICENSE). The config format, widgets, separators, and presets are ported from pi-footer (MIT, wobondar). See [NOTICE](NOTICE).
