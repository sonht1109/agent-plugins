# @sonht1109/agent-guards

Two guards for coding agents, in one package:

- **agentignore** blocks agent tool calls on protected files and folders. The rules are in `.agentignore` files, with gitignore syntax.
- **secretmask** hides secrets from the model. It puts a placeholder like `__SECRET_PASSWORD_VALUE_1a2b3c4d5e6f__` in place of each secret in tool output, and puts the real value back before a tool runs.

It works with Claude Code, Codex CLI, GitHub Copilot (CLI and VS Code), agy (the Antigravity CLI), OpenCode (1 and 2), and Pi. It has no runtime dependencies. It needs Node.js 20 or later.

This is a guard, not a sandbox. It does not catch obfuscated access, for example a path built at runtime or an exotic interpreter.

## Install

Install the CLI one time, then set up each tool:

```sh
npm i -g @sonht1109/agent-guards
agent-guards init            # create the global config files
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

- `SessionStart` explains placeholders. `PreToolUse` restores placeholders and checks file access in a single handler. This covers shell commands, all file headers and move destinations in `apply_patch`, and recognizable file tools such as MCP file reads.
- For results containing secrets, `PostToolUse` returns the masked text as blocking feedback. Structured results become JSON text. The command has already run. Codex replaces its result for the model and code-mode callers can receive a rejected promise.
- **Local display** can show restored values in the command that Codex ran. Review terminal output and recordings before sharing them, even when the model received only a placeholder.
- Coverage depends on [Codex command hooks](https://developers.openai.com/codex/hooks/). Hosted tools, direct app calls, intermediate output from running commands and later input sent to `write_stdin` can fall outside these hooks. The guards do not sanitize logs or stored history.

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
| Global agentignore rules | `<config dir>/.agentignore` | - |
| secretmask config | first file that exists: `$SECRETMASK_CONFIG`, `./secretmask.config.json` in the project, `<config dir>/secretmask.config.json` | `$SECRETMASK_CONFIG` |
| secretmask state (real values) | `~/.cache/agent-guards/secretmask/` (mode 700, files 600) | `$SECRETMASK_STATE_DIR`, else `$XDG_CACHE_HOME/agent-guards/secretmask/` |

`agent-guards init` copies the examples from [`examples/`](examples) into the config dir. It does not change a file that exists.

A project `secretmask.config.json` holds your keywords. Do not commit it. `agent-guards doctor` warns when git tracks it or does not ignore it.

## agentignore

Rules come from these files, from low to high precedence:

1. Built-in defaults: `.env`, `.env.*`, `*.pem`, `*.key`, `id_rsa*`, `.ssh/`, `.aws/`, and others. See [`examples/.agentignore.example`](examples/.agentignore.example).
2. The global `.agentignore`. Its patterns are relative to `$HOME`.
3. A `.agentignore` in each folder from the root down to the working folder. Each one is relative to its own folder.

```text
secrets/creds.json          pattern; a pattern with "/" is anchored, without "/" it matches at any depth
*.pem
/etc/shadow                 absolute path
~/notes/                    home-relative path; a trailing "/" matches only folders
build/   : write            ops tag: read | write | both (default: both)
!public/key.pem             exception; the last matching line wins
%recursive=off              turn off the recursive-read check
# comment
```

In simple `printf` and `echo` commands, quoted text such as `'select k.key from t k'` is data. This also works when piping the text to `cat`, `tee`, `grep`, `rg`, or an SSH command that reads data with `--filename -`. The guard still checks quoted file paths such as `cat 'k.key'` and `echo text > 'client.pem'`. It checks the full text when a pipeline could run it as code or use it as a list of paths.

In simple `jq` commands, a quoted filter such as `jq -c '.key' data.json` can refer to a field named `key`. The guard still checks input files, redirects and filter files passed with `-f` or `--from-file`.

The guard also stops a recursive read (`grep -r`, `rg`, `tar`, a search tool) of a folder that holds a protected file.

A recursive warning means the guard found a protected path during its own scan, before the command ran. For example, a scan of `/tmp` can flag `/tmp/.aws` even if the agent never named that folder. For simple `rg`, `grep -r` and `cp` commands, the guard scans input directories and skips search patterns and copy destinations. It uses a broader check when it cannot identify the inputs reliably.

### Self-protection

The agent cannot change or remove the guard files. These paths are always protected, and a `!` line cannot remove the protection:

- The package folder (write). The guard finds it from the real path of its own file, so a symlinked install is covered too.
- Each `.agentignore` file, also one that does not exist yet (write).
- The global `secretmask.config.json` and the secretmask state dir (read and write).
- The Copilot launcher: `~/.copilot/hooks/agent-guards/` and `~/.copilot/hooks/agent-guards.json` (write).
- The Codex user hooks file (`$CODEX_HOME/hooks.json` or `~/.codex/hooks.json`) is write-protected.
- The agy hooks file: `~/.gemini/config/hooks.json` (write).

A shell command that removes, moves, or changes the mode of a parent folder of a write-protected path above is also blocked, for example `rm -rf ~/.config` or `mv ~/.copilot/hooks x`. If the package is in a project `node_modules`, this also blocks `rm -rf node_modules` in that project.

For a simple replacement such as `cd /work && t=$(mktemp data.XXXXXX) && jq '.' data > "$t" && mv "$t" data`, the guard checks the files relative to `/work`. It also recognizes an optional `chmod` on the temporary file. If it cannot follow the variable safely, it checks the whole command together.

In quoted inline code such as `python3 -c "print(6 / 2)"`, the guard treats the division sign as an operator. A literal path such as `'/'` inside the code still gets checked.

This protection covers files only. The agent can still run commands that turn the guard off, for example `agent-guards uninstall`, `claude plugin disable`, or `pi remove`, and it can edit the tool configs (`~/.claude/settings.json`, `~/.config/opencode/opencode.json`, `~/.pi/agent/settings.json`). Use the permission settings of your tool to block these commands if you need to.

## secretmask

Built-in rules for well-known credentials are always on: cloud keys, API tokens, private keys, JWTs, passwords in URLs, `password=...` values, and others. A config cannot turn them off.

The config adds your own rules. They work only when `"enabled": true`:

```json
{
  "enabled": true,
  "block_unknown_placeholders": true,
  "session": { "ttl": "12h", "max_mappings": 100000 },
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
| The agentignore check fails | The error goes to stderr. The call continues |
| secretmask cannot restore placeholders | The call is denied if its input has `__SECRET_` or `__VG_`. Else it continues |
| secretmask cannot mask the output | The output passes through without masking |
| The Copilot launcher cannot find the package | A warning on stderr. The call continues |
| A Copilot hook cannot find the launcher | A warning on stderr. The call continues |
| An agy hook fails, or its package is missing | agy logs the error. The call continues |

## Known limits

- Windows is not supported. The hooks use `sh`.
- Copilot CLI also reads hooks from `.claude/settings.json` in a repo. If a repo has guard hooks there and you install the Copilot hooks too, the guards run twice. This is safe: a second mask or restore changes nothing. `doctor` warns about it.
- Pi: the output of a user `!command` (`bashExecution` messages) is not masked before it goes to the model.
- OpenCode 2: a placeholder in a reply of the model is not restored, so you see the placeholder. The masked history also goes into compaction and title requests.
- agy: when a tool output is too long, agy saves the full output to a file and gives the model a short preview. The preview is masked. The file is not, but when the agent reads it, the read is masked.
- agy: in headless mode (`agy -p`), a denied tool call stops the run.
- The shell check reads the command words. It does not expand variables, so `rm -rf $HOME/.config` is not blocked.
- A Claude Code, Codex CLI, Copilot, or agy hook runs a new process for each tool call. The secretmask state is kept in the state dir between calls.

## Credits

secretmask is based on its first version, [opencode-vibeguard](https://github.com/inkdust2021/opencode-vibeguard) (MIT).

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
