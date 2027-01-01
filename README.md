# agent-plugins

Plugins and guards for coding agents. Each folder in `packages/` is one npm package with its own version.

| Package                                       | npm                           | What it does                                                                                                                                                                 |
| --------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [agent-autoformat](packages/agent-autoformat) | `@sonht1109/agent-autoformat` | Formats the files that an agent edited one time, when the agent finishes, with the repo's own `prettier`. For Claude Code, Codex CLI, GitHub Copilot, agy, OpenCode, and Pi. |
| [agent-guards](packages/agent-guards)         | `@sonht1109/agent-guards`     | SecretMask helps keep credentials out of the model's context during trusted coding sessions. [Scope and limits](packages/agent-guards#what-secretmask-protects) · [AgentIgnore migration](packages/agent-guards#upgrading-from-04-or-earlier) |
| [agent-notify](packages/agent-notify)         | `@sonht1109/agent-notify`     | Telegram alerts for replies, permissions, questions and failures across all six agents. Includes the hostname and supports [custom templates and icons](packages/agent-notify#customize-messages). |
| [agent-statusline](packages/agent-statusline) | `@sonht1109/agent-statusline` | A multi-line statusline for Claude Code, Codex CLI, agy, GitHub Copilot, pi, and OpenCode, with widgets and presets based on pi-footer.                                      |

## Codex CLI

Install the packages you want with `agent-statusline install codex`, `agent-guards install codex`, `agent-autoformat install codex` or `agent-notify install codex`. Start a new Codex conversation. Select **Agent Statusline** in `/statusline` and review the installed hooks in `/hooks`. For Telegram credentials and event selection, see the [notifier setup guide](packages/agent-notify).

## Claude Code marketplace

This repo is also a Claude Code plugin marketplace:

```sh
claude plugin marketplace add sonht1109/agent-plugins
claude plugin install agent-guards@agent-plugins
```

## Development

```sh
npm ci
npm test
```

Releases: push a tag `<package>@v<version>` (for example `agent-guards@v0.1.0`). The publish workflow tests and publishes only that package.

## License

MIT. See [LICENSE](LICENSE).
