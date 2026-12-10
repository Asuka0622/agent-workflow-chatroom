#!/usr/bin/env sh
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "[Error] Node.js 20+ is required: https://nodejs.org/"
  exit 1
fi
exec node scripts/setup.mjs "$@"
