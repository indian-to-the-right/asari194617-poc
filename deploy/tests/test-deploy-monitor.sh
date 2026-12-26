#!/usr/bin/env bash
set -euo pipefail

deploy=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
cd "$tmp"
sed "s|^project=/var/lib/geek-poc$|project=$tmp|" "$deploy/deploy-main.sh" > deploy-main.sh
grep -Fxq "project=$tmp" deploy-main.sh

# Never touch GitHub, the production host, or an actual notification provider.
mkdir bin
cat > bin/curl <<'MOCK'
#!/usr/bin/env bash
set -eu
case "${!#}" in
  */commits/main)
    jq -nc --arg sha "$target" --argjson verified "$verified" \
      '{sha: $sha, commit: {verification: {verified: $verified}}}' ;;
  */ci.yml/runs\?*)
    jq -nc --arg sha "$target" --argjson conclusion "$conclusion" \
      '{workflow_runs: [{id: 100, run_attempt: 1, head_branch: "main", head_sha: $sha, event: "push",
        head_repository: {full_name: "indian-to-the-right/asari194617-poc"}, conclusion: $conclusion}]}' ;;
  */100/attempts/1/jobs\?*)
    jq -nc --argjson jobs "$jobs" '{jobs: ($jobs | map({name: ., conclusion: "success"}))}' ;;
  *) exit 1 ;;
esac
MOCK
printf '#!/bin/sh\nexit 0\n' > bin/flock
printf '#!/bin/sh\nexit 72\n' > bin/git
printf '#!/bin/sh\nexit 73\n' > bin/docker
printf "#!/bin/sh\necho \"\$now\"\n" > bin/date
printf '#!/bin/sh\ncat >> events\n' > bin/notify
chmod +x bin/*
export PATH="$tmp/bin:$PATH"
export DEPLOY_DELAY_SECONDS=60 DEPLOY_NOTIFY_COMMAND="$tmp/bin/notify"
export target=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
export verified=true conclusion=null jobs='["mobile","api","mariadb"]' now=100
current=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
echo "$current" > current-commit
touch events

poll() {
  bash deploy-main.sh
  grep -Fxq "$target $1" deployment-target
  "$deploy/deploy-monitor.sh"
}

poll ci_pending
verified=false now=115
poll signature_unverified
verified=true conclusion='"success"' now=120
poll required_checks_missing
# The published API image is also required for production.
jobs='["mobile","api","mariadb","deploy-ready"]' now=130
poll required_checks_missing
conclusion='"failure"' now=159
poll ci_failed
[[ ! -s events ]]

# Another push does not mask a sustained delay. Retry a failed delivery.
target=cccccccccccccccccccccccccccccccccccccccc
now=160
bash deploy-main.sh
if DEPLOY_NOTIFY_COMMAND=/usr/bin/false "$deploy/deploy-monitor.sh"; then exit 1; fi
now=161
poll ci_failed
now=200
poll ci_failed
jq -es --arg target "$target" --arg current "$current" '. == [{
  event: "deployment_delayed", target_sha: $target, current_sha: $current,
  reason: "ci_failed", elapsed_seconds: 61
}]' events

# Passing all checks reaches the mocked git command. Simulate the subsequent switch.
conclusion='"success"' jobs='["mobile","api","mariadb","publish-api","deploy-ready"]'
status=0
bash deploy-main.sh || status=$?
[[ $status == 72 ]]
echo "$target" > current-commit
poll deployment_pending
poll deployment_pending
[[ ! -e deployment-delay ]]
jq -es --arg target "$target" 'length == 2 and .[1] == {
  event: "deployment_recovered", target_sha: $target, current_sha: $target,
  reason: "deployed", elapsed_seconds: 100
}' events

# A separate failed attempt must start a new timer, even without a notifier.
unset DEPLOY_NOTIFY_COMMAND
echo "$current" > current-commit
"$deploy/deploy-monitor.sh"
now=265
failure=$(SERVICE_RESULT=exit-code "$deploy/deploy-monitor.sh")
grep -q '^<3>.*"reason":"deployment_failed"' <<< "$failure"
