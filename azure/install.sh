#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
domain=${1:?Pass the DNS hostname assigned to this VM}
[[ "$domain" =~ ^[a-z0-9][a-z0-9.-]+[.][a-z]{2,}$ ]] || exit 2
[[ "$(uname -m)" = x86_64 ]] || { echo 'Use an x86_64 Linux VM'; exit 2; }
docker compose version >/dev/null
sha256sum -c ../SHA256SUMS
if [[ ! -e .env ]]; then
  set -C
  printf 'WAYPOINT_DOMAIN=%s\nWAYPOINT_OWNER_TOKEN=%s\nWAYPOINT_STUDIO_KEY=%s\n' "$domain" "$(openssl rand -hex 32)" "$(openssl rand -hex 48)" > .env
  set +C
fi
grep -Fxq "WAYPOINT_DOMAIN=$domain" .env || { echo 'Existing domain differs'; exit 3; }
compose=(docker compose -p waypoint-student -f compose.yaml -f azure/compose.azure.yaml)
"${compose[@]}" config --quiet
"${compose[@]}" build waypoint
if [[ ! -e .import-complete ]]; then
  "${compose[@]}" run --rm --no-deps -T -v "$(realpath ../studio.sqlite):/seed.sqlite:ro" waypoint node --input-type=module < azure/restore.mjs
  touch .import-complete
fi
"${compose[@]}" up -d --wait --wait-timeout 180
"${compose[@]}" exec -T waypoint node --input-type=module < azure/check.mjs
printf 'Check public HTTPS at https://%s/#studio before cutover. Owner key is in the private .env file.\n' "$domain"
