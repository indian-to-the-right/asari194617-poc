#!/usr/bin/env bash
# Run the actual deployment script with isolated state and no network or Docker access.
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
sandbox=$(mktemp -d)
trap 'rm -rf -- "$sandbox"' EXIT
state="$sandbox/state"
mkdir -p "$state/source.git" "$sandbox/config" "$sandbox/previous"
cp "$root/compose.yml" "$root/compose.production.yml" "$sandbox/config/"
cp "$sandbox/config/"*.yml "$sandbox/previous/"
printf '# Previous revision health check
' >>"$sandbox/previous/compose.yml"
# shellcheck disable=SC2016
sed -e 's|^project=.*|project="$sandbox/state"|' \
    -e 's|^configuration=.*|configuration="$sandbox/config"|' \
    "$root/deploy/deploy-main.sh" > "$sandbox/deploy.sh"

flock() { :; }
git() {
  case "$3" in
    fetch|merge-base) : ;;
    rev-parse) echo "$target" ;;
    archive)
      if [[ "$4" == "$target" ]]; then
        tar -cf - -C "$sandbox/config" "${@:5}"
      else
        tar -cf - -C "$sandbox/previous" "${@:5}"
      fi ;;
    *) return 1 ;;
  esac
}
curl() {
  case "${!#}" in
    */commits/main)
      [[ ! -f "$sandbox/offline" ]] || return 7
      printf '{"sha":"%s","commit":{"verification":{"verified":true}}}' "$target" ;;
    */runs\?*) jq -n --arg sha "$target" --arg repo "${repository:?}" \
      '{workflow_runs:[{head_sha:$sha,head_branch:"main",head_repository:{full_name:$repo},
                        event:"push",conclusion:"success",id:1,run_attempt:1}]}' ;;
    */jobs\?*) jq -n '{jobs:[("api","mobile","mariadb","publish-api","deploy-ready")|{name:.,conclusion:"success"}]}' ;;
    */commits/"$target"/statuses\?*)
      jq -n --arg run_url "https://github.com/$repository/actions/runs/1/attempts/1" '
        [{context:"api-image",state:"success",creator:{login:"github-actions[bot]"},
          target_url:$run_url,
          description:"sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]' ;;
    */healthz) [[ ! -f "$sandbox/unhealthy-$(cat running)" ]] ;;
    *) return 1 ;;
  esac
}
docker() {
  if [[ "$1 $2" == 'image inspect' ]]; then
    jq -n --arg revision "$target" --arg source "https://github.com/$repository" \
      '{"org.opencontainers.image.source":$source,"org.opencontainers.image.revision":$revision}'
  fi
  if [[ "$*" == *' up '*' api' ]]; then
    if [[ "${API_IMAGE#*:}" != "$target" ]]; then
      [[ "$*" == *'/previous/compose.yml '* ]] || return 1
      for argument in "$@"; do
        if [[ "$argument" == */previous/compose.yml ]]; then
          grep -q 'Previous revision health check' "$argument" || return 1
        fi
      done
    fi
    echo "${API_IMAGE#*:}" > running
    cat running >> switches
    [[ ! -f "$sandbox/compose-fails" ]] || return 1
  fi
}
timeout() { shift 3; "$@"; }
export -f git docker curl flock timeout
export sandbox target
export DEPLOY_NOTIFY_COMMAND="$sandbox/notify"
cat > "$DEPLOY_NOTIFY_COMMAND" <<'HOOK'
#!/usr/bin/env bash
cat >> "$sandbox/notices"
HOOK
chmod +x "$DEPLOY_NOTIFY_COMMAND"

run_deploy() {
  local result=0
  bash "$sandbox/deploy.sh" > "$sandbox/log" 2>&1 || result=$?
  if [[ "$result" != "$1" ]]; then
    cat "$sandbox/log" >&2
    exit 1
  fi
}

a=1111111111111111111111111111111111111111
b=2222222222222222222222222222222222222222
c=3333333333333333333333333333333333333333
echo "$a" > "$state/current-commit"
target=$b
touch "$sandbox/offline"
run_deploy 7
[[ ! -e "$state/failed-deployments/$b" ]]
rm "$sandbox/offline"

# Switching B fails. Both Compose and the host probe must succeed on A before reporting recovery.
touch "$sandbox/unhealthy-$b"
run_deploy 1
[[ $(cat "$state/running") == "$a" && $(cat "$state/current-commit") == "$a" ]]
jq -e --arg a "$a" --arg b "$b" \
  '.target_sha == $b and .previous_sha == $a and .rollback == "restored"' \
  "$state/failed-deployments/$b" >/dev/null
grep -q '^<3>.*deployment_switch_failed' "$sandbox/log"
run_deploy 0
[[ $(cat "$state/switches") == "$(printf '%s\n%s' "$b" "$a")" ]]
jq -es 'length == 1 and .[0].event == "deployment_switch_failed" and .[0].rollback == "restored"' \
  "$sandbox/notices" >/dev/null

# A distinct approved SHA still deploys. After another failure, explicitly retry that SHA.
target=$c
run_deploy 0
[[ $(cat "$state/current-commit") == "$c" && ! -e "$state/failed-deployments/$c" ]]
target=4444444444444444444444444444444444444444
touch "$sandbox/unhealthy-$target" "$sandbox/unhealthy-$c"
run_deploy 1
jq -e '.rollback == "failed"' "$state/failed-deployments/$target" >/dev/null
rm "$sandbox/unhealthy-$target"
mv "$state/failed-deployments/$target" "$state/failed-deployments/$target.retry"
run_deploy 0
[[ $(cat "$state/current-commit") == "$target" && ! -e "$state/failed-deployments/$target" ]]

# There is no rollback target if the very first Compose activation fails.
rm "$state/current-commit"
target=5555555555555555555555555555555555555555
touch "$sandbox/compose-fails"
run_deploy 1
jq -e '.rollback == "unavailable" and .previous_sha == ""' \
  "$state/failed-deployments/$target" >/dev/null
run_deploy 0
[[ ! -e "$state/current-commit" ]]
