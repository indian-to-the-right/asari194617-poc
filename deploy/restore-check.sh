#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 3 || ! $2 =~ ^[a-zA-Z0-9_-]{3,32}$ || ! $3 =~ ^backup-drill-[0-9]{8}$ ]]; then
  printf 'Usage: %s BACKUP.sql.gz TEST_USERNAME backup-drill-YYYYMMDD\n' "$0" >&2
  exit 1
fi

archive=$1
username=$2
marker=$3
gzip -t -- "$archive"

# Use MariaDB's anonymous data volume. It is removed with the disposable container.
container=$(docker run --detach --network none --env MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=1 \
  --env MARIADB_DATABASE=geek_restore mariadb:11.8 --event-scheduler=DISABLED)
cleanup() {
  if ! docker rm --force --volumes "$container" >/dev/null 2>&1; then
    printf 'Remove the isolated restore container and its data volume manually (%s).\n' "$container" >&2
    exit 1
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

ready=false
for (( attempt = 0; attempt < 90; attempt++ )); do
  # The image's initialization server only accepts socket connections.
  if docker exec "$container" mariadb --protocol=tcp --host=127.0.0.1 \
    --user=root --execute='SELECT 1' >/dev/null 2>&1; then
    ready=true
    break
  fi
  sleep 2
done
if ! $ready; then
  printf 'The isolated MariaDB instance did not start.\n' >&2
  exit 1
fi

if ! gzip -dc -- "$archive" |
  docker exec --interactive "$container" mariadb --user=root geek_restore >/dev/null 2>&1; then
  printf 'The backup could not be imported into the isolated MariaDB instance.\n' >&2
  exit 1
fi

if ! result=$(docker exec "$container" mariadb --user=root --batch --skip-column-names \
  geek_restore --execute="
    SELECT EXISTS (SELECT 1 FROM alembic_version)
       AND EXISTS (
         SELECT 1 FROM users JOIN posts ON posts.user_id = users.id
         WHERE users.username = '$username' AND BINARY posts.body = '$marker'
       );
  " 2>/dev/null) || [[ $result != 1 ]]; then
  printf 'The restored schema or the expected test account and post could not be verified.\n' >&2
  exit 1
fi
printf 'Restored the database in isolation and verified the expected test account and post.\n'
