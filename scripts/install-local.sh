#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "$0")/.." && pwd)"
ext_dir="${HOME}/.config/raycast/extensions/threadshuttle"

cd "$repo_dir"
if [ ! -x "./node_modules/.bin/ray" ]; then
  npm ci
fi
./node_modules/.bin/ray build -e dist -o "$ext_dir"

if command -v open >/dev/null 2>&1 && pgrep -x Raycast >/dev/null 2>&1; then
  encoded_cwd="$(node -e 'process.stdout.write(encodeURIComponent(process.argv[1]))' "$repo_dir")"
  open -g -b com.raycast.macos "raycast://cli/threadshuttle/build-refresh?cwd=${encoded_cwd}&info=" || true
fi

echo "Installed Threadshuttle for Raycast to ${ext_dir}"
