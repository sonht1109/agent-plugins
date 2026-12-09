#!/bin/sh
# Run a Node.js tool (node, npx) with the global asdf version from ~/.tool-versions.
# A Node.js version pin in the project has no effect on the hook.
# If asdf or the global version is not available, run the tool from PATH.
#
# Usage: global-node.sh node <script> [args...]
#        global-node.sh npx <package> [args...]

tool=$1
shift

version=$(awk '$1 == "nodejs" { print $2; exit }' "$HOME/.tool-versions" 2>/dev/null)
bin_dir="${ASDF_DATA_DIR:-$HOME/.asdf}/installs/nodejs/$version/bin"

if [ -n "$version" ] && [ -x "$bin_dir/$tool" ]; then
  # Run node directly, so child processes still see the project version.
  if [ "$tool" = "node" ]; then
    exec "$bin_dir/node" "$@"
  fi
  # Other tools (npx) start node through their shebang, so they need it first in PATH.
  PATH="$bin_dir:$PATH" exec "$bin_dir/$tool" "$@"
fi

exec "$tool" "$@"
