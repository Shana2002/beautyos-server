#!/usr/bin/env bash
# Install this reviewed receiver on the host outside any checkout writable by CI.
set -euo pipefail
cd "${BOS_HOME:-/srv/beautyos}"
if [[ ${BOS_REHEARSAL:-} != offline ]]; then read -r proof; fi
read -r stage sha digest run sequence action
[[ $stage =~ ^(staging|production)$ && $sha =~ ^[a-f0-9]{40}$ && $digest =~ ^sha256:[a-f0-9]{64}$ ]]
[[ $run =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/actions/runs/[0-9]+$ && $sequence =~ ^[0-9]+$ ]]
[[ $action =~ ^(base|preview|apply|retry|resume|status|mobile-(disabled|skipped|failed|queued|published))$ ]]
if [[ ${BOS_REHEARSAL:-} == offline ]]; then
  [[ $action == preview && $stage == staging ]]
  echo "Validated offline deployment request $sha"
  exit 0
fi
# Only an administrator controls this file. Never evaluate incoming shell text.
source .env
[[ $stage == "$BOS_ENV" && $run == "$BOS_REPOSITORY"/actions/runs/* ]]
[[ "$BOS_REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]
[[ $BEAUTYOS_AUTO_DEPLOY == enabled || ( $stage == staging && $BEAUTYOS_AUTO_DEPLOY == staging ) || $action == preview || $action == status ]]
printf '%s\n' "$proof" | node tools/proof.mjs verify "$stage" "$digest" "$action" "$BOS_REPOSITORY" "$BOS_REPOSITORY_ID" "$sha" "$run" "$sequence"
unset proof
exec 9>.local/deploy.lock
flock -w 600 9
previous=$(cat .local/sequence 2>/dev/null || echo 0)
(( sequence >= previous ))
if [[ $action == base ]]; then
  if [[ -s .local/verified ]]; then cat .local/verified; else echo initial; fi
  exit 0
fi
image="ghcr.io/${BOS_REPOSITORY,,}@$digest"
export BOS_IMAGE="$image" RELEASE_SHA="$sha" RUN_PATH="$run"
dc(){ docker compose --env-file .env -f infra/compose.yaml "$@"; }
if [[ $action == mobile-* ]]; then
  [[ $stage == production && $(cat .local/verified) == "$sha $digest" ]]
  dc run --rm --no-deps maintenance node tools/result.mjs "$action"
  exit 0
fi
docker pull "$image"
[[ $(docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$image") == "$sha" ]]
[[ $(docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.source" }}' "$image") == "https://github.com/$BOS_REPOSITORY" ]]
[[ $(docker inspect --format '{{ index .Config.Labels "beautyos.environment" }}' "$image") == "$stage" ]]
if [[ $action == preview || $action == status ]]; then
 dc run --rm --no-deps maintenance node tools/manage.mjs "$action"
 exit 0
fi
if [[ $action == retry || $action == resume ]]; then [[ $(cat .local/desired) == "$sha" ]]; fi
printf '%s\n' "$sha" >.local/desired
printf '%s\n' "$sequence" >.local/sequence
old=$(awk '/^reverse_proxy/{split($2,a,":");print a[1]}' .local/edge/active.caddy)
[[ $old == blue || $old == green ]]
next=green
if [[ $old == green ]]; then next=blue; fi
worker_id=$(dc ps -q worker)
if [[ -z $worker_id || $worker_id == *$'\n'* ]]; then
  echo 'Expected one running worker. Check Compose ps -a worker and restore the verified worker before retrying.' >&2
  exit 1
fi
previous_image=$(docker inspect -f '{{.Config.Image}}' "$worker_id")
previous_sha=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$worker_id" | sed -n 's/^RELEASE_SHA=//p')
[[ -n $previous_image && -n $previous_sha ]]
source infra/switch.sh
switch_attempted=false
recover(){
 trap - EXIT
 result=restored
 if [[ $switch_attempted == true ]]; then switch "$old" || result=required; fi
 BOS_IMAGE="$previous_image" RELEASE_SHA="$previous_sha" dc up -d --no-deps --wait --wait-timeout 120 worker || result=required
 dc exec -T worker node tools/health.mjs worker || result=required
 dc exec -T "$old" node tools/health.mjs || result=required
 dc run --rm --no-deps maintenance node tools/result.mjs "$result" || echo 'Review the release report manually' >&2
 echo "Previous application recovery $result" >&2
 exit 1
}
# A failure inside dc can exit the shell without firing a caller's ERR trap.
# Arm recovery before the stop, and disarm it only after the new slot passes smoke.
trap recover EXIT
dc stop -t 90 worker
dc run --rm --no-deps maintenance node tools/manage.mjs apply
dc up -d --no-deps --wait --wait-timeout 120 "$next" worker
dc exec -T "$next" node tools/health.mjs
switch_attempted=true
switch "$next"
curl --fail --max-time 10 -sS "https://api.$BOS_DOMAIN/api/ready" | grep -F "$sha" >/dev/null
dc run --rm --no-deps maintenance node tools/smoke.mjs
trap - EXIT
printf '%s\n' "$image" >.local/current
printf '%s %s\n' "$sha" "$digest" >.local/verified.next
mv .local/verified.next .local/verified
dc stop -t 45 "$old"
