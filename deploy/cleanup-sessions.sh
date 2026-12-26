#!/usr/bin/env bash
set -euo pipefail
umask 077

state=/var/lib/geek-poc
configuration=/etc/geek-poc
export DOCKER_CONFIG="$state/docker"

exec 9>>"$state/.deployment.lock"
flock -w 60 9

docker compose --env-file "$configuration/runtime.env" \
  --file "$configuration/compose.yml" \
  --file "$configuration/compose.production.yml" \
  exec -T api python -m app.session_cleanup
