# agent-notify

Send Telegram alerts when a coding agent finishes a reply, requests permission, asks a question or reports a failure. Closing a session or cancelling a turn sends no alert. Phase 1 is outbound only. Choose options and approve actions in the agent.

Requires Node.js 20 or newer. No runtime dependencies. The command hooks use a POSIX shell.

## Setup

Create a bot with [BotFather](https://t.me/BotFather), start a chat with the bot, and obtain the destination chat ID. Use a chat you trust. Alerts can contain full assistant replies, questions, option labels, permission descriptions and error messages. The notifier does no secret redaction.

By default, alerts and test messages include the hostname of the machine running the notifier when available, for example `✅ Finished · Codex · devbox`. Each alert ends with the absolute working directory when the agent provides one. [Customize messages](#customize-messages) to hide either field or change the layout and icons.

```sh
npm install -g @sonht1109/agent-notify
agent-notify init
```

To install from a source checkout, run `npm install -g ./packages/agent-notify` from the repository root.

Edit `~/.config/agent-notify/config.json` or `$XDG_CONFIG_HOME/agent-notify/config.json` when the XDG path is absolute. The installer creates the file with mode `0600` and preserves existing settings.

```json
{
  "botToken": "${TELEGRAM_BOT_TOKEN}",
  "chatId": "${TELEGRAM_CHAT_ID}",
  "channelId": "${TELEGRAM_CHANNEL_ID}",
  "enabled": true,
  "events": ["finish", "permission", "question", "failed"]
}
```

Set `chatId`, `channelId` or both. For a channel, give the bot permission to post and use the channel ID or public `@channelname`. Each distinct destination receives one copy. A failed delivery to one destination does not block the other.

The snake_case keys `bot_token`, `chat_id` and `channel_id` also work. Mix literal strings with whole `${VARIABLE_NAME}` or `$VARIABLE_NAME` references. For example, use `"chatId": "$TELEGRAM_CHAT_ID"` with `"botToken": "${MY_BOT_TOKEN}"`. Export variables to the process that starts the agent, including any background server. Unset destination variables are skipped. Delivery requires a bot token, at least one resolved destination and valid JSON.

Omit `events` for all four alerts. Set `enabled` to `false` or `events` to `[]` to mute them. Changes to the file apply on the next notification. Restart agents after changing their environment.

```sh
agent-notify doctor          # Validate locally without displaying credentials
agent-notify send test       # Send a test message with the current directory
agent-notify send test --long # Send a two-part sample with 120 numbered lines
agent-notify install all     # Or choose claude, codex, copilot, agy, pi or opencode
```

`agent-notify test` is an alias for `agent-notify send test`. Both commands use the current shell environment and contact Telegram directly. They report failed destinations by setting name and exit with a nonzero status on failure or when notifications are disabled.

Restart the agent. In Codex, review and trust the four notifier hooks in `/hooks`. If the CLI test works but question alerts are missing, check that the `agent-notify` entry under `PreToolUse` is both enabled and trusted. Verify that `agent-notify doctor` lists `question` and the intended destination before starting Codex from the same shell.

If you already run Pi’s standalone `telegram-notify.ts`, disable that extension separately to avoid duplicate alerts and its session-close messages.

## Customize messages

Add either or both of these settings to your existing `config.json`. All six integrations and the CLI test commands use them.

```json
{
  "format": "**{icon} {label}** · *{source}*\n🖥 `{hostname}`\n\n{body}\n\n> **{cwd}**",
  "icons": {
    "finish": "🎉",
    "permission": "🔑",
    "question": "💬",
    "failed": "🚨",
    "test": "🧪"
  }
}
```

Omit `format` to keep the default layout. The `icons` setting overrides individual event icons. Use an empty string to hide one. Run `agent-notify doctor` to check the settings and `agent-notify send test --long` to try the template with a sample reply.

| Field | Value |
| --- | --- |
| `{icon}` | Event icon |
| `{label}` | Finished, Permission needed, Question, Failed or agent-notify |
| `{source}` | Agent name or Test message |
| `{hostname}` | Local hostname |
| `{body}` | Formatted reply, permission, questions with choices or error |
| `{cwd}` | Absolute working directory |

In a custom template, `{cwd}` is plain text. Use `**{cwd}**` for bold, `*{cwd}*` for italic or `` `{cwd}` `` for inline code. Start a line with `> ` for a blockquote. You can combine fields in one style, as in `**{hostname} · {cwd}**`, or put bold text inside a quote, as in `> **{cwd}**`.

The notifier inserts field values literally, so asterisks and backticks in paths stay visible. The `{body}` field retains its own formatting. If a wrapper conflicts with existing code formatting, the inner formatting takes precedence. Omit a field to hide it. Put optional fields on separate lines so the notifier can skip a line when all its fields are empty. If the entire result is empty, the alert shows just the event label.

## Coverage

| Agent | Completion and failure | Permission and question |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/hooks) | `Stop` and `StopFailure` | `permission_prompt` notifications after a prompt has waited about six seconds, plus `AskUserQuestion` |
| [Codex CLI](https://developers.openai.com/codex/hooks/) | `Stop` and failed `PostModelRequest` attempts. A retry may still succeed. | User-reviewed `PermissionRequest` events and `PreToolUse` for `request_user_input` and `request_user_input_async` |
| [GitHub Copilot CLI](https://docs.github.com/en/copilot/reference/hooks-reference) | `agentStop` and nonrecoverable `errorOccurred` | `permission_prompt` notifications and `ask_user` calls |
| [Antigravity CLI](https://antigravity.google/docs/hooks/) | Idle top-level `Stop`, errors and invocation or token limits | `ask_question` only. The CLI has no hook confirming that a permission prompt is waiting for you. |
| Pi | `agent_settled` and failed compaction | `ui_prompt_start` confirmations count as permissions. Other prompts count as questions. Includes details from `rpiv:ask-user:prompt` when available. |
| [OpenCode](https://opencode.ai/docs/plugins/) | Version 2 execution events or version 1 completed messages, idle and errors | Permission requests, forms and question events |

Codex can emit `PermissionRequest` before automatic review. The notifier looks for the matching turn in the last 4 MiB of the local transcript and checks the [effective reviewer](https://developers.openai.com/codex/config-reference/). It skips automatic review, non-interactive modes and requests whose reviewer cannot be verified. Codex has no separate hook confirming that the prompt appeared, so another hook may still handle a manual request. Question alerts are independent of the reviewer setting.

Only events exposed by the installed agent can trigger an alert. Questions written in an ordinary reply arrive as part of the reply. Copilot and Antigravity omit the reply from their stop payloads. Their adapters look for the final answer in the last 1 MiB of the supplied local transcript. When no answer is available, the alert contains only the completion heading.

Delivery uses [Telegram sendMessage](https://core.telegram.org/bots/api#sendmessage) with native text formatting and link previews disabled. By default, alerts highlight the event and question prompts in bold, list choices as bullets and show the absolute folder path in a blockquote. Replies support Markdown headings, bold text, inline code and fenced code blocks. Error traces appear in code blocks.

Replies longer than 4,096 characters split across messages, preferably at line or word boundaries. Continuations are numbered, for example `↪️ Continued 2/3`. Code blocks keep their formatting across pages. In the default layout, the absolute folder path appears once at the end of the last part.

Command hooks start a detached worker. Pi and OpenCode queue sends in the background. Delivery is best effort. Network failures, rate limits and process termination can drop alerts. There is no persistent queue.

## Update

```sh
agent-notify update                 # Update agent-notify and refresh all installed integrations
agent-notify update codex           # Update agent-notify and refresh only the Codex hooks
agent-notify update --skip-global   # Refresh from the current package without running npm
```

If your CLI predates `update`, run `npm i -g @sonht1109/agent-notify@latest` first. For a source checkout, update the checkout and use `--skip-global`.

By default, `update` runs `npm i -g @sonht1109/agent-notify@latest`. All six integrations share the package. The optional target limits which hook files or extensions get refreshed. The command skips missing integrations, unrelated files and integrations pointing to another working copy. It preserves your Telegram settings and other hooks. It also migrates older Claude permission hooks and Antigravity matchers.

If npm fails, the CLI still refreshes integrations from the current package. A failure in any step sets exit code 1. Run the command from a stable installation outside the npx cache. Restart affected agents and review changed Codex hooks in `/hooks`.

## Manage the installation

`install all` configures all six user locations, including agents you may install later. Use individual targets to limit changes. Run the same install command again after moving the package or Node executable.

| Target | User location |
| --- | --- |
| `claude` | `~/.claude/settings.json` or `$CLAUDE_CONFIG_DIR/settings.json` |
| `codex` | `~/.codex/hooks.json` or `$CODEX_HOME/hooks.json` |
| `copilot` | `~/.copilot/hooks/agent-notify.json` under the configured Copilot home |
| `agy` | `~/.gemini/config/hooks.json` |
| `pi` | `~/.pi/agent/extensions/agent-notify.js` under the configured Pi agent directory |
| `opencode` | `~/.config/opencode/plugins/agent-notify.js` under the XDG config home |

Remove the hooks before removing the package. The Telegram config stays in place.

```sh
agent-notify uninstall all
npm uninstall -g @sonht1109/agent-notify
```
