#!/usr/bin/env bash
# Exercise the real Compose parser without building an image or contacting a daemon.
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
sandbox=$(mktemp -d)
trap 'rm -rf -- "$sandbox"' EXIT
old=1111111111111111111111111111111111111111
next=2222222222222222222222222222222222222222
digest=sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
image="ghcr.io/indian-to-the-right/yorimichi-ride-api@$digest"
mkdir -p "$sandbox/state/source.git" "$sandbox/config" "$sandbox/target"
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
    */jobs\?*) jq -n --arg publish "${PUBLISH_JOB:-publish-api}" \
      '{jobs: [("api","mobile","mariadb",$publish,"deploy-ready") | {name:., conclusion:"success"}]}' ;;
    */commits/"$next"/statuses\?*)
      jq -n --arg digest "$digest" --arg source "https://github.com/$repository" \
        --arg fixture "${IMAGE_STATUS:-valid}" '
          {context:"api-image", state:"success", description:$digest,
           creator:{login:"github-actions[bot]"}, target_url:($source + "/actions/runs/1/attempts/1")}
          | if $fixture == "bad-digest" then [. + {description:"sha256:invalid"}]
            elif $fixture == "wrong-author" then [. + {creator:{login:"someone-else"}}]
            elif $fixture == "wrong-attempt" then [. + {target_url:($source + "/actions/runs/1/attempts/2")}]
            elif $fixture == "superseded" then [. + {state:"pending"}, .]
            elif $fixture == "another-attempt" then [. + {target_url:($source + "/actions/runs/1/attempts/2")}, .]
            else [.] end' ;;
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
    case "$1 $2" in
      'image pull') [[ "$3" == "$image" && "${IMAGE_PULL_FAILS:-false}" != true ]] ;;
      'image inspect')
        jq -n --arg revision "${IMAGE_REVISION:-$next}" --arg source "https://github.com/$repository" \
          '{"org.opencontainers.image.source":$source,"org.opencontainers.image.revision":$revision}' ;;
    esac
  fi
}
run_deploy() {
  # A new shell preserves errexit even when asserting failure in the caller.
  export -f git docker flock curl
  export sandbox next digest image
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
PUBLISH_JOB=other run_deploy
grep -Fq 'Waiting for all production checks' "$sandbox/log"
[[ ! -e "$sandbox/actions" && $(cat "$sandbox/state/current-commit") == "$old" ]]
for fixture in bad-digest wrong-author wrong-attempt superseded; do
  IMAGE_STATUS="$fixture" assert_blocked 'no valid API image digest'
done
if IMAGE_PULL_FAILS=true run_deploy; then echo "Unexpected deployment after pull failure" >&2; exit 1; fi
grep -Fq 'could not pull the API image' "$sandbox/log"
[[ $(cat "$sandbox/actions") == "image pull $image" && $(cat "$sandbox/state/current-commit") == "$old" ]]
rm "$sandbox/actions"
if IMAGE_REVISION="$old" run_deploy; then echo "Unexpected deployment of a mismatched image" >&2; exit 1; fi
grep -Fq 'API image labels do not match main' "$sandbox/log"
[[ $(wc -l <"$sandbox/actions") -eq 2 && $(cat "$sandbox/state/current-commit") == "$old" ]]
rm "$sandbox/actions"
IMAGE_STATUS=another-attempt run_deploy
grep -Fxq "image pull $image" "$sandbox/actions"
grep -Fxq "image tag $image geek-poc-api:$next" "$sandbox/actions"
grep -q 'run --rm --no-deps --pull never migrate' "$sandbox/actions"
grep -q 'up .* api$' "$sandbox/actions"
if grep -q '^build ' "$sandbox/actions"; then echo "Unexpected host image build" >&2; exit 1; fi
[[ $(cat "$sandbox/state/current-commit") == "$next" ]]
