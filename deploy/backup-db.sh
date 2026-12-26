#!/usr/bin/env bash
set -euo pipefail
umask 077
export LC_ALL=C
export TZ=UTC

state=${BACKUP_STATE_DIRECTORY:-/var/lib/geek-poc}
configuration=${BACKUP_CONFIGURATION_DIRECTORY:-/etc/geek-poc}
mount=${BACKUP_MOUNT:-/mnt/geek-poc-backup}
keep=${BACKUP_KEEP_GENERATIONS:-168}
max_age=${BACKUP_MAX_AGE_SECONDS:-5400}
export DOCKER_CONFIG="$state/docker"

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

[[ $# == 1 && ( $1 == create || $1 == check ) ]] || fail "Usage: $0 {create|check}"
[[ $keep =~ ^[1-9][0-9]{0,3}$ && $max_age =~ ^[1-9][0-9]{0,8}$ ]] ||
  fail 'Backup retention and maximum age must be positive integers.'

open_destination() {
  mountpoint -q -- "$mount" || fail 'The backup filesystem is not mounted.'
  if [[ -L "$mount/yorimichi-db" ]] || ! cd -- "$mount/yorimichi-db"; then
    fail 'The backup directory must exist on the backup filesystem.'
  fi
  [[ $(stat -c '%a' -- .) == 700 ]] || fail 'Set the backup directory to mode 0700.'
}

find_backups() {
  shopt -s nullglob
  backups=()
  for backup in geek-poc-db-*.sql.gz; do
    if [[ $backup =~ ^geek-poc-db-[0-9]{8}T[0-9]{6}Z\.sql\.gz$ &&
          ! -L $backup && -f $backup && -s $backup ]]; then
      backups+=("$backup")
    fi
  done
}

if [[ $1 == check ]]; then
  open_destination
  find_backups
  (( ${#backups[@]} > 0 )) || fail 'No completed database backup was found.'
  latest=${backups[${#backups[@]} - 1]}
  latest_at=$(stat -c '%Y' -- "$latest")
  age=$(( $(date +%s) - latest_at ))
  (( age >= 0 && age <= max_age )) ||
    fail "The latest completed database backup has a timestamp outside the maximum age of $max_age seconds."
  printf 'Most recent database backup is %d seconds old.\n' "$age"
  exit 0
fi

# Do not take a logical snapshot while the deployment is migrating the database.
exec 9>"$state/.deployment.lock"
flock -w 1800 9 || fail 'Timed out waiting for the deployment lock.'
open_destination
snapshot_at=$(date +%s)
archive="geek-poc-db-$(date -d "@$snapshot_at" +%Y%m%dT%H%M%SZ).sql.gz"
[[ ! -e $archive && ! -L $archive ]] || fail 'A backup with this timestamp already exists.'
partial=$(mktemp .backup.XXXXXXXX)
trap 'rm -f -- "$partial"' EXIT

if ! docker compose --env-file "$configuration/runtime.env" \
  --file "$configuration/compose.yml" --file "$configuration/compose.production.yml" \
  exec -T db sh -ec '
    export MYSQL_PWD="$MARIADB_ROOT_PASSWORD"
    exec mariadb-dump --user=root --single-transaction --quick --routines --events "$MARIADB_DATABASE"
  ' | gzip > "$partial"; then
  fail 'Database dump failed. Previous generations were preserved.'
fi
gzip -t -- "$partial"
# Record the start of the snapshot, rather than when compression finished.
touch -d "@$snapshot_at" -- "$partial"
mountpoint -q -- "$mount" || fail 'The backup filesystem became unavailable.'
mv -- "$partial" "$archive"
find_backups
for (( index = 0; index < ${#backups[@]} - keep; index++ )); do
  rm -- "${backups[index]}"
done
printf 'Saved database backup %s.\n' "$archive"
