#!/bin/sh
# Stable launcher for the agent-guards Copilot hooks.
# Usage: launch.sh <agentignore|secretmask|session-start> [pre|post]
#
# The file "package-root" next to this script holds the package folder.
# If the package or the adapter is missing, warn and exit 0. Copilot CLI denies
# the tool call when a preToolUse hook fails, so this script must not fail.

dir=$(dirname "$0")
name=$1
shift

root=$(cat "$dir/package-root" 2>/dev/null)
adapter="$root/adapters/copilot/$name.mjs"

if [ -z "$root" ] || [ ! -f "$adapter" ]; then
  echo "agent-guards: adapter not found: $adapter. Run 'agent-guards install copilot' again." >&2
  exit 0
fi

exec sh "$root/bin/global-node.sh" node "$adapter" "$@"
