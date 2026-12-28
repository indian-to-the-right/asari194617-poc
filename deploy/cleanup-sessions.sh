#!/usr/bin/env bash
set -euo pipefail
umask 077

state=/var/lib/geek-poc
configuration=/etc/geek-poc
export DOCKER_CONFIG="$state/docker"

exec 9>>"$state/.deployment.lock"
flock -w 60 9

compose() {
  docker compose --env-file "$configuration/runtime.env" \
    --file "$configuration/compose.yml" \
    --file "$configuration/compose.production.yml" "$@"
}

# The previous image may still be serving during installation or after rollback.
container=$(compose ps -q api)
[[ -n "$container" ]]
entrypoint=$(docker inspect --format '{{json .Config.Entrypoint}}' "$container")
if [[ "$entrypoint" == '["/usr/local/bin/yorimichi-api"]' ]]; then
  docker exec "$container" /usr/local/bin/yorimichi-api cleanup-sessions
else
  docker exec "$container" python -m app.session_cleanup
fi
