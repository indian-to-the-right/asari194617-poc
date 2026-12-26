#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $EUID != 0 ]]; then
  printf 'Run this installer as root on the production host.\n' >&2
  exit 1
fi

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
configuration=/etc/geek-poc
state=/var/lib/geek-poc

install -d -o root -g root -m 0700 "$configuration" "$state" "$state/docker"
exec 9>"$state/.deployment.lock"
if ! flock -n 9; then
  printf 'Deployment in progress. Retry installation after it finishes.\n' >&2
  exit 1
fi

runtime="$configuration/runtime.env"
if [[ ! -e "$runtime" ]]; then
  database_password=$(openssl rand -hex 24)
  root_password=$(openssl rand -hex 24)
  runtime_tmp=$(mktemp "$configuration/runtime.XXXXXXXX")
  trap 'rm -f -- "$runtime_tmp"' EXIT
  {
    printf 'MARIADB_DATABASE=geek_poc\n'
    printf 'MARIADB_USER=geek_poc\n'
    printf 'MARIADB_PASSWORD=%s\n' "$database_password"
    printf 'MARIADB_ROOT_PASSWORD=%s\n' "$root_password"
    printf 'SESSION_TTL_HOURS=336\n'
    printf 'CORS_ORIGINS=\n'
    printf 'GOOGLE_MAPS_API_KEY=\n'
    printf 'GOOGLE_MAPS_URL_SIGNING_SECRET=\n'
  } > "$runtime_tmp"
  ln -- "$runtime_tmp" "$runtime"
fi

# Check the new files before replacing the working configuration.
if ! docker compose --env-file "$runtime" --file "$root/compose.yml" \
  --file "$root/compose.production.yml" config --quiet >/dev/null 2>&1; then
  printf 'Check %s syntax and required variables in compose.yml and compose.production.yml.\n' "$runtime" >&2
  exit 1
fi
install -d -o root -g root -m 0755 /usr/local/lib/geek-poc
install -o root -g root -m 0644 "$root/compose.yml" "$root/compose.production.yml" "$configuration/"
install -o root -g root -m 0755 "$root/deploy/deploy-main.sh" /usr/local/lib/geek-poc/
install -o root -g root -m 0755 "$root/deploy/backup-db.sh" "$root/deploy/restore-check.sh" /usr/local/lib/geek-poc/
install -o root -g root -m 0755 "$root/deploy/cleanup-sessions.sh" /usr/local/lib/geek-poc/
install -o root -g root -m 0644 "$root/deploy/systemd/"*.service "$root/deploy/systemd/"*.timer /etc/systemd/system/
systemctl daemon-reload
install -o root -g root -m 0755 "$root/deploy/deploy-monitor.sh" /usr/local/lib/geek-poc/
