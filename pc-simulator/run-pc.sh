#!/usr/bin/env sh
set -eu
if ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(+process.versions.node.split(".")[0] < 24)'; then
  printf '%s\n' 'Install Node.js 24 LTS or newer before starting jaxels.' >&2
  exit 1
fi
cd -- "$(dirname -- "$0")"
exec node ./server.mjs
