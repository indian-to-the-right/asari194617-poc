#!/usr/bin/env bash
# ExecStopPost reads the last known target even if the deployment failed.
set -euo pipefail
umask 077

threshold=${DEPLOY_DELAY_SECONDS:-1800}
if [[ ! "$threshold" =~ ^[1-9][0-9]{0,8}$ ]]; then
  printf '<3>Invalid DEPLOY_DELAY_SECONDS.\n' >&2
  exit 1
fi

[[ -f deployment-target ]] || exit 0
read -r target reason < deployment-target
[[ "$target" =~ ^[0-9a-f]{40}$ ]]
current=none
if [[ -f current-commit ]]; then
  read -r current < current-commit
  [[ "$current" =~ ^[0-9a-f]{40}$ ]]
fi

# A new push during an unresolved delay must not reset its clock.
now=$(date +%s)
since=$now
notified=no
if [[ -f deployment-delay ]]; then
  read -r since notified < deployment-delay
  [[ "$since" =~ ^[0-9]+$ && "$notified" =~ ^(yes|no)$ ]]
fi
elapsed=$((now > since ? now - since : 0))

save_state() {
  printf '%s %s\n' "$since" "$1" > deployment-delay.tmp
  mv deployment-delay.tmp deployment-delay
}

notify() {
  local event
  event=$(jq -nc --arg event "$1" --arg target "$target" --arg current "$current" \
    --arg reason "$2" --argjson elapsed "$elapsed" \
    '{event: $event, target_sha: $target, current_sha: $current, reason: $reason, elapsed_seconds: $elapsed}')
  if [[ -n "${DEPLOY_NOTIFY_COMMAND:-}" ]]; then
    if [[ "$DEPLOY_NOTIFY_COMMAND" != /* ]] ||
       ! timeout -k 2 15 "$DEPLOY_NOTIFY_COMMAND" <<< "$event" >/dev/null 2>&1; then
      printf '<3>Deployment notification failed, will retry. %s\n' "$event" >&2
      return 1
    fi
  fi
  printf '<%s>%s\n' "$3" "$event"
}

if [[ "$current" == "$target" ]]; then
  if [[ "$notified" == yes ]]; then
    notify deployment_recovered deployed 6
  fi
  rm -f deployment-delay
elif [[ ! -f deployment-delay ]]; then
  save_state no
elif [[ "$notified" == no && "$elapsed" -ge "$threshold" ]]; then
  if [[ "${SERVICE_RESULT:-success}" != success ]]; then
    reason=deployment_failed
  elif [[ -f "failed-deployments/$target" ]]; then
    reason=deployment_quarantined
  fi
  notify deployment_delayed "$reason" 3
  save_state yes
fi
