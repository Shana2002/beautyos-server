#!/usr/bin/env bash
set -euo pipefail
[[ $DEPLOY_HOST =~ ^[a-z0-9.-]+$ && $GITHUB_REF == refs/heads/main && $GITHUB_SHA =~ ^[a-f0-9]{40}$ ]]
[[ $DIGEST =~ ^sha256:[a-f0-9]{64}$ && $STAGE =~ ^(staging|production)$ && $ACTION =~ ^(base|preview|apply|status|retry|resume|mobile-(disabled|skipped|failed|queued|published))$ ]]
DEPLOY_PORT=${DEPLOY_PORT:-22}
# Bound the input before arithmetic, then use decimal for both SSH and known_hosts.
if [[ ! $DEPLOY_PORT =~ ^[0-9]{1,5}$ ]] || (( 10#$DEPLOY_PORT < 1 || 10#$DEPLOY_PORT > 65535 )); then
  echo 'DEPLOY_PORT must be an integer from 1 to 65535' >&2
  exit 1
fi
DEPLOY_PORT=$((10#$DEPLOY_PORT))
host_entry=$DEPLOY_HOST
if [[ $DEPLOY_PORT != 22 ]]; then host_entry="[$DEPLOY_HOST]:$DEPLOY_PORT"; fi
umask 077
directory=$(mktemp -d)
trap 'rm -f "$directory/key" "$directory/hosts"; rmdir "$directory"' EXIT
printf '%s\n' "$DEPLOY_KEY" >"$directory/key"
printf '%s\n' "$HOST_KEYS" >"$directory/hosts"
if ! ssh-keygen -F "$host_entry" -f "$directory/hosts" >/dev/null; then
  echo "DEPLOY_HOST_KEYS needs a verified known_hosts entry for $host_entry" >&2
  exit 1
fi
{
 node tools/proof.mjs issue "$STAGE" "$DIGEST" "$ACTION"
 node tools/request.mjs
} |
 ssh -p "$DEPLOY_PORT" -T -o IdentitiesOnly=yes -o BatchMode=yes \
   -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$directory/hosts" \
   -i "$directory/key" "beautyos-release@$DEPLOY_HOST" deploy
