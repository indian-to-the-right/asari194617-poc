#!/usr/bin/env bash
set -euo pipefail
umask 077

project=/var/lib/geek-poc
configuration=/etc/geek-poc
repository=indian-to-the-right/asari194617-poc
github_api=https://api.github.com/repos/$repository
repository_url=https://github.com/$repository
git_remote=$repository_url.git
registry_image=ghcr.io/indian-to-the-right/yorimichi-ride-api
images=geek-poc-api
head_ref=refs/remotes/origin/main
export DOCKER_CONFIG="$project/docker"
export GIT_TERMINAL_PROMPT=0

cd "$project"
exec 9>.deployment.lock
flock -n 9 || exit 0

github() {
  curl --fail --silent --show-error --max-time 15 --retry 2 --retry-max-time 45 \
    --proto '=https' --header 'Accept: application/vnd.github+json' \
    "$github_api/$1"
}

compose() {
  docker compose --env-file "$configuration/runtime.env" \
    --file "$configuration/compose.yml" \
    --file "$configuration/compose.production.yml" "$@"
}

record_target() {
  printf '%s %s\n' "$commit" "$1" > deployment-target.tmp
  mv deployment-target.tmp deployment-target
}

main=$(github 'commits/main')
commit=$(jq -er '.sha | select(test("^[0-9a-f]{40}$"))' <<< "$main")
record_target deployment_pending
previous=$(cat current-commit 2>/dev/null || true)
if [[ "$commit" == "$previous" ]]; then
  exit 0
fi
if ! jq -e '.commit.verification.verified == true' <<< "$main" >/dev/null; then
  record_target signature_unverified
  printf 'Waiting for a verified signature on main (%s).\n' "$commit"
  exit 0
fi

runs=$(github "actions/workflows/ci.yml/runs?branch=main&head_sha=$commit&per_page=25")
run=$(jq -r --arg commit "$commit" --arg repo "$repository" '
  [.workflow_runs[] | select(
    .head_sha == $commit and .head_branch == "main" and
    .head_repository.full_name == $repo and
    (.event == "push" or .event == "workflow_dispatch")
  )] as $runs |
  ($runs | map(select(.conclusion == "success")) | first) as $success |
  if $success then "\($success.id)/attempts/\($success.run_attempt)"
  elif $runs[0].conclusion != null then "ci_failed"
  else "ci_pending" end
' <<< "$runs")
if [[ "$run" == ci_failed || "$run" == ci_pending ]]; then
  record_target "$run"
  printf 'Waiting for successful CI on main (%s).\n' "$commit"
  exit 0
fi
[[ "$run" =~ ^[0-9]+/attempts/[0-9]+$ ]]

jobs=$(github "actions/runs/$run/jobs?per_page=100")
if ! jq -e '
  [.jobs[] | select(.conclusion == "success") | .name] |
  index("api") != null and index("mobile") != null and
  index("mariadb") != null and index("publish-api") != null and
  index("deploy-ready") != null
' <<< "$jobs" >/dev/null; then
  record_target required_checks_missing
  printf 'Waiting for all production checks on main (%s).\n' "$commit"
  exit 0
fi

failure="failed-deployments/$commit"
if [[ -f "$failure" ]]; then
  printf 'API switch paused for %s. Check %s/%s before retrying.\n' "$commit" "$project" "$failure"
  exit 0
fi

if [[ ! -d source.git ]]; then
  git init --quiet --bare source.git
fi
git -C source.git fetch --quiet --no-tags "$git_remote" "+refs/heads/main:$head_ref"
if [[ $(git -C source.git rev-parse "$head_ref") != "$commit" ]]; then
  printf 'Main moved during fetch. Will check again.\n'
  exit 0
fi
if [[ -n "$previous" ]]; then
  [[ "$previous" =~ ^[0-9a-f]{40}$ ]]
  git -C source.git merge-base --is-ancestor "$previous" "$commit"
fi

release=$(mktemp -d "$project/release.XXXXXXXX")
trap 'rm -rf -- "$release"' EXIT
git -C source.git archive "$commit" compose.yml compose.production.yml | tar -x -C "$release"

export API_IMAGE="$images:$commit"
for file in compose.yml compose.production.yml; do
  if ! cmp -s "$release/$file" "$configuration/$file"; then
    printf 'Deployment blocked for %s: reinstall %s with deploy/install.sh from that revision.\n' \
      "$commit" "$file" >&2
    exit 1
  fi
done
# Compose diagnostics can include fragments of runtime.env. Never send them to the journal.
if ! compose config --quiet >/dev/null 2>&1; then
  printf 'Deployment blocked for %s: check runtime.env syntax and required variables in both Compose files.\n' \
    "$commit" >&2
  exit 1
fi

if ! statuses=$(github "commits/$commit/statuses?per_page=100") ||
   ! digest=$(jq -er --arg run_url "$repository_url/actions/runs/$run" '
     map(select(.context == "api-image" and .creator.login == "github-actions[bot]" and
                .target_url == $run_url)) | first |
     select(.state == "success") | .description |
     select(type == "string" and length == 71 and test("^sha256:[0-9a-f]{64}$"))
   ' <<< "$statuses" 2>/dev/null); then
  printf 'Deployment blocked for %s: no valid API image digest for the successful CI attempt.\n' \
    "$commit" >&2
  exit 1
fi

image="$registry_image@$digest"
if ! docker image pull "$image"; then
  printf 'Deployment blocked for %s: could not pull the API image from GHCR. Check repository access.\n' \
    "$commit" >&2
  exit 1
fi
if ! docker image inspect --format '{{json .Config.Labels}}' "$image" |
     jq -e --arg source "$repository_url" --arg revision "$commit" '
       ."org.opencontainers.image.source" == $source and
       ."org.opencontainers.image.revision" == $revision
     ' >/dev/null; then
  printf 'Deployment blocked for %s: the API image labels do not match main.\n' "$commit" >&2
  exit 1
fi
docker image tag "$image" "$API_IMAGE"

if [[ $(github 'commits/main' | jq -er '.sha') != "$commit" ]]; then
  printf 'Main moved while obtaining the API image. Will check again.\n'
  exit 0
fi

compose up -d --wait --wait-timeout 120 db
backup_base=${previous:-initial}
if [[ ! -s pre-deploy.sql.gz || $(cat pre-deploy-base 2>/dev/null || true) != "$backup_base" ]]; then
  compose exec -T db sh -ec '
    export MYSQL_PWD="$MARIADB_ROOT_PASSWORD"
    exec mariadb-dump --user=root --single-transaction --routines --events "$MARIADB_DATABASE"
  ' | gzip > "$release/pre-deploy.sql.gz"
  mv "$release/pre-deploy.sql.gz" pre-deploy.sql.gz
  printf '%s\n' "$backup_base" > "$release/pre-deploy-base"
  mv "$release/pre-deploy-base" pre-deploy-base
fi
compose run --rm --no-deps --pull never migrate
compose run --rm --no-deps --pull never seed

activate_api() {
  local sha=$1
  local files=$2
  API_IMAGE="$images:$sha" docker compose --env-file "$configuration/runtime.env" \
    --file "$files/compose.yml" --file "$files/compose.production.yml" \
    up -d --no-deps --no-build --pull never --wait --wait-timeout 90 api &&
    curl --fail --silent --show-error --max-time 5 \
      --output /dev/null http://127.0.0.1:18097/healthz
}

record_switch() {
  jq -nc --arg target "$commit" --arg previous "$previous" --arg rollback "$1" \
    '{target_sha: $target, previous_sha: $previous, rollback: $rollback}' > "$release/switch"
  mv "$release/switch" "$failure"
}

# Persist the guard before replacing the running container, including across interruptions.
mkdir -p failed-deployments
record_switch pending
if ! activate_api "$commit" "$configuration"; then
  rollback=unavailable
  if [[ -n "$previous" ]]; then
    # Use the prior revision's container command and health checks with its image.
    mkdir -p "$release/previous"
    if git -C source.git archive "$previous" compose.yml compose.production.yml | tar -x -C "$release/previous" &&
       activate_api "$previous" "$release/previous"; then
      rollback=restored
    else
      rollback=failed
    fi
  fi
  record_switch "$rollback"
  notice=$(jq -c '. + {event: "deployment_switch_failed"}' "$failure")
  printf '<3>%s\n' "$notice" >&2
  if [[ -n "${DEPLOY_NOTIFY_COMMAND:-}" ]]; then
    if [[ "$DEPLOY_NOTIFY_COMMAND" != /* ]] ||
       ! timeout -k 2 15 "$DEPLOY_NOTIFY_COMMAND" <<< "$notice" >/dev/null 2>&1; then
      printf '<3>Deployment switch notification failed for %s.\n' "$commit" >&2
    fi
  fi
  exit 1
fi

printf '%s\n' "$commit" > "$release/current-commit"
mv "$release/current-commit" current-commit
rm -- "$failure"
printf 'Deployed %s.\n' "$commit"
