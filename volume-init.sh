#!/bin/sh
set -eu
if [ "$(id -u)" = 0 ]; then
  export HOME=/home/node
  install -d -m 700 -o node -g node /var/lib/waypoint/studio
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
