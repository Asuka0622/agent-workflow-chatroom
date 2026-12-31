#!/usr/bin/env sh
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "[Error] Node.js >= 22.12.0 is required (24 LTS recommended): https://nodejs.org/" >&2
  exit 1
fi
exec node scripts/setup.mjs "$@"
