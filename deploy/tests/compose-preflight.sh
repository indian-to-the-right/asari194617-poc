#!/usr/bin/env bash
# Exercise the real Compose parser without building an image or contacting a daemon.
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
sandbox=$(mktemp -d)
trap 'rm -rf -- "$sandbox"' EXIT
old=1111111111111111111111111111111111111111
next=2222222222222222222222222222222222222222
mkdir -p "$sandbox/state/source.git" "$sandbox/config" "$sandbox/target/api"
cp "$root/compose.yml" "$root/compose.production.yml" "$sandbox/target/"
echo "$old" >"$sandbox/state/current-commit"
# Expand sandbox only in the isolated shell.
# shellcheck disable=SC2016
sed -e 's|^project=.*|project="$sandbox/state"|' \
    -e 's|^configuration=.*|configuration="$sandbox/config"|' \
    "$root/deploy/deploy-main.sh" >"$sandbox/deploy.sh"

flock() { :; }
curl() {
  case "${!#}" in
    */commits/main) printf '{"sha":"%s","commit":{"verification":{"verified":true}}}' "$next" ;;
    */runs\?*) jq -n --arg sha "$next" --arg repo "${repository:?}" \
      '{workflow_runs:[{head_sha:$sha, head_branch:"main", head_repository:{full_name:$repo},
                        event:"push", conclusion:"success", id:1, run_attempt:1}]}' ;;
    */jobs\?*) jq -n '{jobs: [("api","mobile","mariadb","deploy-ready") | {name:., conclusion:"success"}]}' ;;
    */healthz) echo '{"status":"ok"}' ;;
    *) return 1 ;;
  esac
}
git() {
  case "$3" in
    fetch|merge-base) : ;;
    rev-parse) echo "$next" ;;
    archive) [[ "$4" == "$next" ]] && tar -cf - -C "$sandbox/target" "${@:5}" ;;
    *) return 1 ;;
  esac
}
docker() {
  if [[ "$1" == compose && "$*" == *' config --quiet' ]]; then
    DOCKER_CONFIG="$HOME/.docker" command docker "$@"
  else
    echo "$*" >>"$sandbox/actions"
  fi
}
run_deploy() {
  # A new shell preserves errexit even when asserting failure in the caller.
  export -f git docker flock curl
  export sandbox next
  bash "$sandbox/deploy.sh" >"$sandbox/log" 2>&1
}
assert_blocked() {
  if run_deploy; then echo "Unexpected deployment" >&2; exit 1; fi
  grep -Fq "$1" "$sandbox/log"
  if grep -q 'test-secret' "$sandbox/log"; then echo "Leaked configuration" >&2; exit 1; fi
  [[ ! -e "$sandbox/actions" && $(cat "$sandbox/state/current-commit") == "$old" ]]
}

unset RESEND_API_KEY
cat >"$sandbox/config/runtime.env" <<'ENV'
MARIADB_PASSWORD=test-secret
MARIADB_ROOT_PASSWORD=test-secret
REGISTRATION_CODE=fixture-invite-code
MAIL_FROM=rider@example.com
EMAIL_LINK_BASE_URL=https://example.com
APPLE_TEAM_ID=A123456789
FORWARDED_ALLOW_IPS=127.0.0.1
ENV
for file in compose.yml compose.production.yml; do
  cp "$sandbox/target/"*.yml "$sandbox/config/"
  echo 'services: {}' >"$sandbox/config/$file"
  assert_blocked "reinstall $file"
done
cp "$sandbox/target/"*.yml "$sandbox/config/"
assert_blocked runtime.env
cp "$sandbox/config/runtime.env" "$sandbox/template"
echo 'INVALID="test-secret' >>"$sandbox/config/runtime.env"
assert_blocked runtime.env
cp "$sandbox/template" "$sandbox/config/runtime.env"
echo 'RESEND_API_KEY=test-secret' >>"$sandbox/config/runtime.env"
run_deploy
grep -q 'run --rm --no-deps migrate' "$sandbox/actions"
grep -q 'up .* api$' "$sandbox/actions"
[[ $(cat "$sandbox/state/current-commit") == "$next" ]]
