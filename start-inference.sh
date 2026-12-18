#!/bin/sh
set -eu
cd /opt/waypoint-inference
umask 077
exec 9>startup.lock
flock -n 9
if ! curl -fsS --max-time 3 http://127.0.0.1:8181/v1/models >/dev/null 2>&1; then
  nohup runuser -u waypoint_preview -- env LD_LIBRARY_PATH="$PWD/llama-b13132" \
    ./llama-b13132/llama-server --models-dir "$PWD/models" --models-max 1 \
    --host 127.0.0.1 --port 8181 --no-ui -t 2 -c 4096 -np 1 \
    </dev/null >engine.log 2>&1 9>&- &
  curl -fsS --retry 8 --retry-connrefused --retry-delay 1 http://127.0.0.1:8181/v1/models >/dev/null
fi
if ! curl -sS --max-time 3 http://127.0.0.1:8080/ >/dev/null 2>&1; then
  nohup runuser -u waypoint_preview -- env INFERENCE_KEY_FILE="$PWD/key" \
    /opt/waypoint-preview/runtime/node gateway.mjs </dev/null >gateway.log 2>&1 9>&- &
fi
curl -sS --retry 6 --retry-connrefused --retry-delay 1 -o /dev/null -w 'Gateway authentication check: %{http_code}\n' -X POST http://127.0.0.1:8080/v1/chat/completions
