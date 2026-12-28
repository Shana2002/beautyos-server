#!/usr/bin/env bash
set -euo pipefail
[[ $DEPLOY_HOST =~ ^[a-z0-9.-]+$ && $GITHUB_REF == refs/heads/main && $GITHUB_SHA =~ ^[a-f0-9]{40}$ ]]
[[ $DIGEST =~ ^sha256:[a-f0-9]{64}$ && $STAGE =~ ^(staging|production)$ && $ACTION =~ ^(base|preview|apply|status|retry|resume)$ ]]
umask 077
directory=$(mktemp -d)
trap 'rm -f "$directory/key" "$directory/hosts"; rmdir "$directory"' EXIT
printf '%s\n' "$DEPLOY_KEY" >"$directory/key"
printf '%s\n' "$HOST_KEYS" >"$directory/hosts"
{
 node tools/proof.mjs issue "$STAGE" "$DIGEST" "$ACTION"
 printf '%s %s %s %s/actions/runs/%s %s %s\n' "$STAGE" "$GITHUB_SHA" "$DIGEST" "$GITHUB_REPOSITORY" "$GITHUB_RUN_ID" "$GITHUB_RUN_NUMBER" "$ACTION"
} |
 ssh -T -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$directory/hosts" -i "$directory/key" "beautyos-release@$DEPLOY_HOST" deploy
