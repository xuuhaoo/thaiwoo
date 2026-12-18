#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  for bin in "$HOME"/.nvm/versions/node/*/bin; do
    if [ -x "$bin/node" ]; then export PATH="$bin:$PATH"; fi
  done
fi
if ! command -v node >/dev/null 2>&1; then
  echo '请先安装 Node.js 18 或更高版本，再打开本文件。'
  exit 1
fi
if [ ! -f node_modules/ws/package.json ]; then
  npm ci --ignore-scripts --no-audit --no-fund
fi
exec node lan.cjs --open
