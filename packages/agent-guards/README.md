# @sonht1109/agent-guards

**SecretMask aims to keep secrets from accidentally reaching the model during trusted local coding sessions.** For example, if a test prints a database password, SecretMask can replace the password with a placeholder before the model sees the output.

It works with Claude Code, Codex CLI, GitHub Copilot (CLI and VS Code), agy (the Antigravity CLI), OpenCode (1 and 2), and Pi. It has no runtime dependencies. It needs Node.js 20 or later.

## What SecretMask protects

SecretMask masks values it recognizes in [supported tool output](#secretmask). A bare value can go undetected if the rule needs context such as `DB_PASSWORD=`. Some output bypasses the hooks, and VS Code Copilot cannot replace tool results. If masking fails, the original output passes through.

**A placeholder still lets the agent use the secret.** SecretMask restores the real value before the tool runs. That tool can save or transmit it. Even a trusted agent can follow malicious instructions embedded in a file or web page. SecretMask does not prevent prompt injection or deliberate access. Use tool permissions or an OS sandbox to restrict file and network access.

Command hooks [encrypt session mappings on disk](#where-secrets-live). A tool running as your user may still have access to both the key and the encrypted file. OpenCode and Pi keep mappings in memory.

## Upgrading from 0.4 or earlier

**AgentIgnore retired in 0.5.0. This package no longer restricts file access.** Interpreting shell text as file access blocked ordinary commands and still missed some real access.

1. **Before upgrading**, move required restrictions to your agent's permissions or a filesystem sandbox. Cover shell commands and file tools. The built-in rules for environment files, keys and credential folders, custom read and write rules, recursive checks and protection of the hooks, config and state are gone.
2. Run `agent-guards update` to refresh installed copies and user hooks. In each repository with Copilot project hooks, run `agent-guards install copilot --project` and review the change. Restart your tools and review Codex hooks in `/hooks`.
3. Run `agent-guards doctor` from your project. It reports older copies, stale registrations and inactive global or ancestor `.agentignore` files. These files remain on disk. Version 0.5 ignores their contents. Pinned or older copies may still enforce them.

The npm subpath `@sonht1109/agent-guards/agentignore` has been removed. Old command hook entry points temporarily print a migration notice and return no permission decision.

## Install

Install the CLI one time, then set up each tool:

```sh
npm i -g @sonht1109/agent-guards
agent-guards init            # create the global SecretMask config and master key
agent-guards install all     # or: claude | codex | copilot | agy | opencode | pi
agent-guards doctor          # check the setup
```

`install` skips a tool that is not installed. You can run it again at any time. If one tool fails, the other tools still install, and the exit code is 1.

| Tool | What `install` does | Manual setup |
| --- | --- | --- |
| Claude Code | Adds the `agent-plugins` marketplace and installs the `agent-guards` plugin | `claude plugin marketplace add sonht1109/agent-plugins` then `claude plugin install agent-guards@agent-plugins` |
| Codex CLI | Adds three user hooks to `$CODEX_HOME/hooks.json` (default `~/.codex/hooks.json`). Keeps other hooks | [Review the hooks in Codex](#codex-cli) |
| GitHub Copilot CLI | Writes `~/.copilot/hooks/agent-guards.json` (or `$COPILOT_HOME/hooks/`) and a launcher in `~/.copilot/hooks/agent-guards/` | - |
| VS Code Copilot | `agent-guards install copilot --project` writes `.github/hooks/agent-guards.json` in the current folder | - |
| agy | Adds the `agent-guards` hook to `~/.gemini/config/hooks.json`. The other hooks in the file stay | - |
| OpenCode | Adds `@sonht1109/agent-guards` to the `plugins` list in `~/.config/opencode/opencode.json` (or to the old `plugin` list, if the file uses it) | Add `"plugins": ["@sonht1109/agent-guards"]` |
| Pi | Runs `pi install npm:@sonht1109/agent-guards` | Same command |

Notes:

- The Codex, Copilot and agy hooks run the package from its install folder. Do not install from `npx`, because the npx cache can be removed. `install codex`, `install copilot` and `install agy` refuse an npx path.
- If you move or remove the package, the Copilot launcher prints a warning and lets the call continue. Run `agent-guards install copilot` again.
- You can commit `.github/hooks/agent-guards.json`. It runs the launcher in the home folder of each user. If a user has no launcher, each hook prints a warning and lets the call continue. That user has no guard until they run `agent-guards install copilot`.
- If you move or remove the package, the agy hooks fail and agy lets each call continue. `agent-guards doctor` shows it. Run `agent-guards install agy` again.
- If `opencode.json` has comments or is not valid JSON, `install opencode` does not change it. It prints the line to add. `install agy` does the same for the agy `hooks.json`.
- `agent-guards uninstall <tool|all> [--project]` removes only the entries of this package. The Claude Code marketplace stays.

### Codex CLI

Run `agent-guards install codex` and open `/hooks` in a new Codex session. **Review and trust** the `SessionStart`, `PreToolUse` and `PostToolUse` commands. Codex skips untrusted hooks and can require another review after changes. `doctor` checks registration and package paths. Check trust and enabled status in Codex.

- `SessionStart` explains placeholders. `PreToolUse` restores known placeholders and rejects unknown ones by default. Calls without placeholders receive no permission decision. As required by the [Codex hook API](https://developers.openai.com/codex/hooks/), input rewrites use `permissionDecision: "allow"` with `updatedInput`.
- When SecretMask changes a result, Codex may show **Blocked by hook** for `PostToolUse`. The command has already run. Check for side effects before retrying. A `PreToolUse` denial stops the call before it runs.
- SecretMask uses `decision: "block"` so Codex replaces the original result with masked text and [rejects nested code-mode calls](https://developers.openai.com/codex/hooks/#tool-calls-from-code-mode) with that text. In Codex 0.180.0, `continue: false` left the original output readable by nested JavaScript. SecretMask keeps the block for this reason.
- **Local display** can show restored values in the command that Codex ran. Review terminal output and recordings before sharing them, even when the model received only a placeholder.
- Coverage depends on [Codex command hooks](https://developers.openai.com/codex/hooks/). Hosted tools, direct app calls, intermediate output from running commands and later input sent to `write_stdin` can fall outside these hooks. SecretMask does not sanitize logs or stored history.

## Update

Each tool keeps its own copy of the package. Update the CLI and all copies with one command:

```sh
agent-guards update          # or: agent-guards update <tool>
agent-guards doctor          # show the version of each copy
```

`update` first runs `npm i -g @sonht1109/agent-guards@latest`. Then it updates the copy of each tool:

| Tool | What `update` does |
| --- | --- |
| Claude Code | Runs `claude plugin marketplace update agent-plugins`, then `claude plugin update agent-guards@agent-plugins`. Restart Claude Code |
| Codex CLI, GitHub Copilot, agy | The hooks run the global package, so `npm i -g` updates them. `update` writes the hook files again. If the hooks use another package folder, `update` does not change them |
| OpenCode | Runs `opencode plugin update @sonht1109/agent-guards`. If that fails, it removes only the cache of this package (`~/.cache/opencode/npm/@sonht1109/agent-guards@latest`), and OpenCode installs the latest version when it starts. A pinned version, for example `@sonht1109/agent-guards@0.1.0`, is not changed. Restart OpenCode |
| Pi | Runs `pi update --extension npm:@sonht1109/agent-guards`. Restart pi |

Notes:

- A tool that is not installed is skipped. If one step fails, the other steps still run, and the exit code is 1.
- If npm fails (for example, no network or no write access), `update` still updates the tools from their own sources.
- `update` refuses to run from an npx cache.
- When npm installs a new version of the CLI that runs, the new CLI updates the tools.
- `--skip-global` does not run npm.
- The Claude Code marketplace and Pi can get a new version some minutes after npm. Then `update` tells you that a copy is still older. Run it again later.
- `doctor` shows the version of each copy. It warns when a copy is older than the CLI, and shows the command that fixes it.

## Config

| What | Path | Override |
| --- | --- | --- |
| Config dir | `~/.config/agent-guards/` | `$AGENT_GUARDS_CONFIG_DIR`, else `$XDG_CONFIG_HOME/agent-guards/` |
| secretmask config | first file that exists: `$SECRETMASK_CONFIG`, `./secretmask.config.json` in the project, `<config dir>/secretmask.config.json` | `$SECRETMASK_CONFIG` |
| Master key | `~/.local/share/agent-guards/master.key` (mode 600) | `$XDG_DATA_HOME/agent-guards/master.key` |
| Encrypted sessions | `~/.cache/agent-guards/secretmask/` (mode 700, files 600) | `$SECRETMASK_STATE_DIR`, else `$XDG_CACHE_HOME/agent-guards/secretmask/` |

`agent-guards init` creates a private config from [the example](examples/secretmask.config.json.example) and generates the master key if missing. Command hooks can also create the key on first use. You do not need to set a password or put a key in an environment variable.

`secretmask.config.json` remains human-readable and can contain sensitive keywords. Do not commit it. `agent-guards doctor` warns when git tracks it or does not ignore it.

### Where secrets live

Claude Code, Codex, Copilot and agy run separate hook processes. SecretMask encrypts each session's mappings, timestamps and placeholder generation key together with AES-256-GCM. It derives a separate key per session from a randomly generated master key. Reading a cache file alone no longer reveals individual values. Keep the key separate from the cache and restrict access to both.

**Upgrading from plaintext sessions.** On first use of an older session, the hook migrates its unexpired mappings, verifies the encrypted file and then removes the plaintext copy. Inactive files may remain until cleanup. Update all harnesses together because older copies can still write plaintext. Run `agent-guards doctor` to check key status and count legacy files without printing secrets.

**If the master key is deleted**, the next command hook that needs it generates a replacement. An affected session starts a new encrypted file automatically. The old file remains until expiry. Calls using old placeholders are denied. Read the original source again for fresh placeholders. Clearing the cache also loses mappings. Neither case requires restarting the agent.

**If the key is damaged or inaccessible**, SecretMask warns and leaves it alone. Check ownership and permissions and restore the original key if available. If the session cannot be opened, output masking continues without saving new mappings. Calls requiring restoration are denied. There is no plaintext fallback.

New configs use a one-hour lifetime. Existing settings are preserved. Hooks clean up expired mappings during use and sweep stale files when creating or migrating sessions. There is no background deletion timer. A zero lifetime disables expiry.

In supported output, SecretMask replaces recognizable session and config dumps, marked keys and encrypted payloads with a fixed notice that cannot restore the original values. It checks JSON regardless of property order, including line-numbered reads and JSON inside one layer of JSON strings. Legacy entries are recognized by their placeholder, original value and timestamp. Ordinary application responses with fields named `v`, `secret` and `entries` keep their structure unless they contain a recognizable mapping.

SecretMask recognizes keyword and regex rule objects even when disabled. An exclusion list alone is ambiguous. Include a boolean `enabled` or `block_unknown_placeholders` in exclusion-only configs. Unrelated include/exclude globs are left alone. On deeply nested input, SecretMask limits repeated parsing and can omit an object with the expected fields before validating every value.

Individual fields, incomplete documents, other formats and further encoding can still expose values. Malformed surrounding text, especially unmatched quotes, can interfere with detection. Protect the files separately.

## secretmask

Built-in rules for well-known credentials are always on: cloud keys, API tokens, private keys, JWTs, passwords in URLs, `password=...` values, and others. A config cannot turn them off.

The generic assignment rule ignores bare `key` and `token` fields, case-insensitively, in JSON, command output and other text. A dot separates path segments, so `event.key` and `parser.token` also stay readable. Compound fields such as `api_key`, `access_token`, `signing-key` and `app.api_key` still trigger the rule. Known credential formats and custom rules apply independently of the field name.

**An unrecognized credential assigned to a bare or dotted `key` or `token` can now pass through.** Add a custom rule if your application stores secrets in those fields.

The config adds your own rules. They work only when `"enabled": true`:

```json
{
  "enabled": true,
  "block_unknown_placeholders": true,
  "session": { "ttl": "1h", "max_mappings": 100000 },
  "patterns": {
    "keywords": [{ "value": "my-internal-word", "category": "INTERNAL" }],
    "regex": [{ "pattern": "acct-[0-9]{8}", "category": "ACCOUNT" }],
    "exclude": ["a-value-to-keep"]
  }
}
```

- Placeholders have the form `__SECRET_<CATEGORY>_<12 hex chars>__`. The same value at the same place gets the same placeholder again.
- Before a tool runs, the guard puts the real values back. If a placeholder is not known (it expired, or it comes from another session) and `block_unknown_placeholders` is on, the call is denied. The agent must read the source again.
- Placeholders with the old `__VG_` prefix are always denied. They are never restored.
- The agent gets a short rule that explains placeholders: at session start (Claude Code, Codex CLI, Copilot, agy), in the system prompt (OpenCode, Pi).

What each tool supports:

| Tool | Mask tool output | Mask history | Restore tool input | Restore the reply |
| --- | --- | --- | --- | --- |
| Claude Code | yes | - | yes | - |
| Codex CLI | yes, through masked feedback | - | yes | - |
| Copilot CLI | yes | - | yes | - |
| VS Code Copilot | no (VS Code cannot replace a tool result) | - | yes | - |
| agy | yes | - | yes | - |
| OpenCode 1 | yes (history) | yes | yes | yes |
| OpenCode 2 | yes (history) | yes | yes | no (OpenCode 2 has no hook for the reply) |
| Pi | yes | yes | yes | no |

## Failure behavior

| Failure | Result |
| --- | --- |
| secretmask cannot restore placeholders | The call is denied if its input has `__SECRET_` or `__VG_`. Else it continues |
| secretmask cannot mask the output | The output passes through without masking |
| The Copilot launcher cannot find the package | A warning on stderr. The call continues |
| A Copilot hook cannot find the launcher | A warning on stderr. The call continues |
| An agy hook fails, or its package is missing | agy logs the error. The call continues |

## Known limits

- Unrecognized, split or encoded secrets can pass through. Hooks cannot sanitize output they never receive, including some streams, errors and logs.
- Windows is not supported. The hooks use `sh`.
- Copilot CLI also reads hooks from `.claude/settings.json` in a repo. If a repo has guard hooks there and you install the Copilot hooks too, SecretMask runs twice. This is safe: a second mask or restore changes nothing. `doctor` warns about it.
- Pi: the output of a user `!command` (`bashExecution` messages) is not masked before it goes to the model.
- OpenCode 2: a placeholder in a reply of the model is not restored, so you see the placeholder. The masked history also goes into compaction and title requests.
- agy: when a tool output is too long, agy saves the full output to a file and gives the model a short preview. The preview is masked. The file is not, but when the agent reads it, the read is masked.
- agy: in headless mode (`agy -p`), a denied tool call stops the run.
- A Claude Code, Codex CLI, Copilot, or agy hook runs a new process for each tool call. The secretmask state is kept in the state dir between calls.

## Credits

secretmask is based on its first version, [opencode-vibeguard](https://github.com/inkdust2021/opencode-vibeguard) (MIT).

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
