# @sonht1109/agent-autoformat

Formats the files that a coding agent edited, one time, when the agent finishes.

It does not format on each edit, so a file does not change while the agent works on it. It works with Claude Code, Codex CLI, GitHub Copilot (CLI and VS Code), agy (the Antigravity CLI), OpenCode 2, and Pi. It has no runtime dependencies and needs Node.js 20 or later.

## When files are formatted

| When                                               | Files                                                   |
| -------------------------------------------------- | ------------------------------------------------------- |
| The agent finishes a reply, or a subagent finishes | The files that this agent edited                        |
| Just before the agent runs `git commit`            | The same. A file that was fully staged is staged again. |
| The session ends (Claude Code and Copilot only)    | The files that are left, for example after an interrupt |

The hook formats a file only if all of these are true:

- The repo of the file has a `prettier` config.
- The repo has its own `prettier` in `node_modules`. The hook does not use a global `prettier`.
- The file is new, or its last committed version was already clean. So an edit does not add unrelated format changes to a PR.
- The file is not ignored by `.prettierignore` or `.gitignore`. The hook obeys `.editorconfig`.

If `prettier` fails, the work continues. Claude Code and Codex show one short message. OpenCode and Pi write the message to their log. Files that a shell command changes (for example `sed`) are not formatted.

## Install

Install the CLI one time, then set up each tool:

```sh
npm i -g @sonht1109/agent-autoformat
agent-autoformat install all     # or: claude | codex | copilot | agy | opencode | pi
agent-autoformat doctor          # check the setup
```

`install` skips a tool that is not installed. You can run it again at any time. If one tool fails, the other tools still install, and the exit code is 1.

| Tool               | What `install` does                                                                                                                               | Manual setup                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Claude Code        | Adds the `agent-plugins` marketplace and installs the `agent-autoformat` plugin                                                                   | `claude plugin marketplace add sonht1109/agent-plugins` then `claude plugin install agent-autoformat@agent-plugins` |
| Codex CLI          | Adds four user hooks to `$CODEX_HOME/hooks.json` (default `~/.codex/hooks.json`). Keeps other hooks                                               | [Review the hooks in Codex](#codex-cli)                                                                             |
| GitHub Copilot CLI | Writes `~/.copilot/hooks/agent-autoformat.json` (or `$COPILOT_HOME/hooks/`) and a launcher in `~/.copilot/hooks/agent-autoformat/`                | -                                                                                                                   |
| VS Code Copilot    | `agent-autoformat install copilot --project` writes `.github/hooks/agent-autoformat.json` in the current folder                                   | -                                                                                                                   |
| agy                | Adds the `agent-autoformat` hook to `~/.gemini/config/hooks.json`. The other hooks in the file stay                                               | -                                                                                                                   |
| OpenCode           | Adds `@sonht1109/agent-autoformat` to the `plugins` list in `~/.config/opencode/opencode.json` (or to the old `plugin` list, if the file uses it) | Add `"plugins": ["@sonht1109/agent-autoformat"]`                                                                    |
| Pi                 | Runs `pi install npm:@sonht1109/agent-autoformat`                                                                                                 | Same command                                                                                                        |

Notes:

- The Codex, Copilot, and agy hooks run the package from its install folder. Do not install from `npx`, because the npx cache can be removed. `install codex`, `install copilot`, and `install agy` refuse an npx path.
- If you move or remove the package, the Copilot launcher prints a warning and lets the call continue. Run `agent-autoformat install copilot` again.
- If you move or remove the package, the agy hooks fail and agy lets each call continue. Run `agent-autoformat install agy` again.
- If `opencode.json` has comments or is not valid JSON, `install opencode` does not change it. It prints the line to add. `install agy` does the same for the agy `hooks.json`.
- `agent-autoformat uninstall <tool|all> [--project]` removes only the entries of this package. The Claude Code marketplace stays.

### Codex CLI

Run `agent-autoformat install codex` and open `/hooks` in a new Codex session. **Review and trust** the `PreToolUse`, `PostToolUse`, `Stop`, and `SubagentStop` commands. Codex skips untrusted hooks and can require another review after changes. `doctor` checks registration and package paths.

### Other format hooks

If another format hook runs on each edit (for example the `format-edits.js` hook in `vscode-copilot-kit`), remove it. Else files are formatted on each edit too. `doctor` warns when it finds one.

## Update

Each tool keeps its own copy of the package. Update the CLI and all copies with one command:

```sh
agent-autoformat update          # or: agent-autoformat update <tool>
agent-autoformat doctor          # show the version of each copy
```

`update` first runs `npm i -g @sonht1109/agent-autoformat@latest`. Then it updates the copy of each tool:

| Tool                           | What `update` does                                                                                                                                                          |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code                    | Runs `claude plugin marketplace update agent-plugins`, then `claude plugin update agent-autoformat@agent-plugins`. Restart Claude Code                                      |
| Codex CLI, GitHub Copilot, agy | The hooks run the global package, so `npm i -g` updates them. `update` writes the hook files again. If the hooks use another package folder, `update` does not change them  |
| OpenCode                       | Runs `opencode plugin update @sonht1109/agent-autoformat`. If that fails, it removes only the cache of this package and OpenCode installs the latest version when it starts |
| Pi                             | Runs `pi update --extension npm:@sonht1109/agent-autoformat`. Restart pi                                                                                                    |

Notes:

- A tool that is not installed is skipped. If one step fails, the other steps still run, and the exit code is 1.
- `--skip-global` does not run npm.
- `doctor` shows the version of each copy. It warns when a copy is older than the CLI, and shows the command that fixes it.

## Limits

- A file is formatted only if the repo has its own `prettier`. A global `prettier` is not used.
- The hook formats the files of the edit and patch tools. Files that a shell command changes are not formatted.
- A commit command inside a script or an alias is not detected. A `git commit` command in a shell tool is detected.
- Windows is not supported. The hooks use `sh`.

## License

MIT. See [LICENSE](LICENSE).
