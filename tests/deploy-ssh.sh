#!/usr/bin/env bash
# Exercise the real sender and known_hosts lookup without a network connection.
set -euo pipefail
scratch=$(mktemp -d)
trap 'rm -f "$scratch"/{host,host.pub,calls,error,output}; rmdir "$scratch"' EXIT
ssh-keygen -q -t ed25519 -N '' -C fixture -f "$scratch/host"
public_key=$(<"$scratch/host.pub")
export scratch RUNNER_TEMP="$scratch" GITHUB_OUTPUT="$scratch/output"
export GITHUB_REPOSITORY=owner/fixture GITHUB_REF=refs/heads/main GITHUB_EVENT_NAME=push
export GITHUB_RUN_ID=42 GITHUB_RUN_NUMBER=7 GITHUB_ACTOR=fixture GH_TOKEN=fixture
printf -v GITHUB_SHA '%040d' 1
printf -v DIGEST 'sha256:%064d' 2
export GITHUB_SHA DIGEST
export DEPLOY_KEY=fixture-key STAGE=staging DEPLOY_HOST=stage.example.test ACTION=preview

# Only stub external services. Keep the request serializer and key lookup real.
node() {
  if [[ $1 == tools/proof.mjs ]]; then
    echo proof >>"$scratch/calls"
    [[ $* == "tools/proof.mjs issue $STAGE $DIGEST $ACTION" ]] || return 1
    echo fixture-proof
  else
    command node "$@"
  fi
}
ssh() {
  echo ssh >>"$scratch/calls"
  local hosts=${11#UserKnownHostsFile=} proof request
  local expected=(
    -p "$expected_port" -T -o IdentitiesOnly=yes -o BatchMode=yes
    -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$hosts"
    -i "${hosts%/*}/key" "beautyos-release@$DEPLOY_HOST" deploy
  )
  if [[ $# != ${#expected[@]} || $* != "${expected[*]}" ]]; then
    echo "Unexpected SSH options for $STAGE $expected_action" >&2
    return 1
  fi
  [[ $(<"$hosts") == "$HOST_KEYS" && $(<"${hosts%/*}/key") == "$DEPLOY_KEY" ]] || return 1
  read -r proof
  read -r request
  [[ $proof == fixture-proof && $request == "$STAGE $GITHUB_SHA $DIGEST owner/fixture/actions/runs/42 7 $expected_action" ]] || return 1
  echo initial
}
docker() {
  case $1 in
    login) cat >/dev/null ;;
    buildx) [[ $2 == build ]] ;;
    *) return 1 ;;
  esac
}
jq() { echo "$DIGEST"; }
export -f ssh node docker jq
bash -c 'declare -F ssh node docker jq >/dev/null'

send() {
  export expected_port=$1 HOST_KEYS="$2 $public_key" expected_action=$ACTION
  if [[ ${3:-} == infra/image.sh ]]; then expected_action=base; fi
  : >"$scratch/calls"
  bash "${3:-infra/send.sh}" >/dev/null
  [[ $(wc -l <"$scratch/calls") == 2 ]]
}
reject() {
  : >"$scratch/calls"
  if bash infra/send.sh 2>"$scratch/error"; then
    echo "Unexpectedly accepted invalid $1" >&2
    exit 1
  fi
  grep -q "$1" "$scratch/error"
  [[ ! -s $scratch/calls ]]
}

unset DEPLOY_PORT
send 22 "$DEPLOY_HOST"
DEPLOY_PORT='' send 22 "$DEPLOY_HOST"
DEPLOY_PORT=22 send 22 "$DEPLOY_HOST"
DEPLOY_PORT=00008 send 8 "[$DEPLOY_HOST]:8"
DEPLOY_PORT=1 send 1 "[$DEPLOY_HOST]:1"
DEPLOY_PORT=65535 send 65535 "[$DEPLOY_HOST]:65535"
for bad in 0 00000 65536 99999999999999999999 -1 +22 22.5 ' 22' '22 ' $'22\n' abc '22 -o' '1+2'; do
  DEPLOY_PORT=$bad reject DEPLOY_PORT
done

export DEPLOY_PORT=22022
HOST_KEYS="$DEPLOY_HOST $public_key" reject DEPLOY_HOST_KEYS
HOST_KEYS="[$DEPLOY_HOST]:2222 $public_key" reject DEPLOY_HOST_KEYS
for ACTION in preview apply retry resume status; do
  send 22022 "[$DEPLOY_HOST]:22022"
done
send 22022 "[$DEPLOY_HOST]:22022" infra/image.sh

export STAGE=production DEPLOY_HOST=prod.example.test DEPLOY_PORT=2222
send 2222 "[$DEPLOY_HOST]:2222" infra/image.sh
for ACTION in apply mobile-disabled mobile-skipped mobile-failed mobile-queued mobile-published; do
  send 2222 "[$DEPLOY_HOST]:2222"
done
echo 'Deployment SSH ports, host pins, arguments and release payloads passed.'
