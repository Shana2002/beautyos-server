#!/usr/bin/env bash
# Run the receiver against a private host directory with no network or Docker daemon.
set -euo pipefail
scratch=$(mktemp -d)
trap 'rm -f "$scratch"/{.env,calls,log,infra/switch.sh,.local/{deploy.lock,current,verified,sequence,desired,edge/active.caddy}}; rmdir "$scratch"/{infra,.local/edge,.local} "$scratch"' EXIT
mkdir -p "$scratch/infra" "$scratch/.local/edge"
cp infra/switch.sh "$scratch/infra/"
cat >"$scratch/.env" <<'ENV'
BOS_ENV=staging
BOS_DOMAIN=stage.example.test
BOS_REPOSITORY=owner/fixture
BOS_REPOSITORY_ID=42
BEAUTYOS_AUTO_DEPLOY=staging
ENV
export BOS_HOME="$scratch"
unset BOS_REHEARSAL
printf -v candidate '%040d' 2
printf -v digest 'sha256:%064d' 2
printf -v prior '%040d' 1
export candidate digest prior

node(){ cat >/dev/null; }
flock(){ :; }
curl(){ echo "$candidate"; }
docker(){
  case $1 in
    pull) return 0 ;;
    inspect)
      case $3 in
        *image.revision*) echo "$candidate" ;;
        *image.source*) echo 'https://github.com/owner/fixture' ;;
        *beautyos.environment*) echo staging ;;
        *Config.Image*) [[ $4 == old-worker ]] && echo previous-image ;;
        *Config.Env*) [[ $4 == old-worker ]] && echo "RELEASE_SHA=$prior" ;;
        *) return 1 ;;
      esac
      return ;;
    compose) shift 5 ;;
    *) return 1 ;;
  esac
  echo "$BOS_IMAGE $RELEASE_SHA $*" >>calls
  case "$*" in
    'ps -q worker') if [[ $scenario != missing ]]; then echo old-worker; fi ;;
    'stop -t 90 worker') [[ $scenario != stop ]] ;;
    *'tools/manage.mjs apply') [[ $scenario != review ]] ;;
    *'tools/health.mjs worker') [[ $scenario != broken ]] ;;
    *'tools/smoke.mjs') [[ $scenario == success ]] ;;
  esac
}
export -f node flock curl docker
export scenario
for scenario in missing stop review smoke broken success; do
  echo 'reverse_proxy blue:4810' >"$scratch/.local/edge/active.caddy"
  echo previous-image >"$scratch/.local/current"
  echo "$prior previous-digest" >"$scratch/.local/verified"
  : >"$scratch/calls"
  rc=0
  printf 'proof\nstaging %s %s owner/fixture/actions/runs/42 7 apply\n' "$candidate" "$digest" |
    bash infra/deploy.sh >"$scratch/log" 2>&1 || rc=$?
  if [[ $scenario == success ]]; then
    [[ $rc == 0 && $(<"$scratch/.local/verified") == "$candidate $digest" ]]
    grep -qx 'reverse_proxy green:4810' "$scratch/.local/edge/active.caddy"
    ! grep -q 'tools/result.mjs' "$scratch/calls" || exit 1
    continue
  fi
  [[ $rc == 1 && $(<"$scratch/.local/verified") == "$prior previous-digest" ]]
  [[ $(<"$scratch/.local/current") == previous-image ]]
  grep -qx 'reverse_proxy blue:4810' "$scratch/.local/edge/active.caddy"
  if [[ $scenario == missing ]]; then
    grep -q 'Expected one running worker' "$scratch/log"
    [[ $(wc -l <"$scratch/calls") == 1 ]]
    continue
  fi
  [[ $(grep -c "^previous-image $prior up .* worker$" "$scratch/calls") == 1 ]]
  grep -q 'exec -T worker node tools/health.mjs worker' "$scratch/calls"
  grep -q 'exec -T blue node tools/health.mjs' "$scratch/calls"
  expected=restored
  if [[ $scenario == broken ]]; then expected=required; fi
  grep -q "tools/result.mjs $expected" "$scratch/calls"
  if [[ $scenario == review || $scenario == stop ]]; then
    ! grep -q 'caddy reload' "$scratch/calls" || exit 1
  else
    [[ $(grep -c 'caddy reload' "$scratch/calls") == 2 ]]
  fi
done
echo 'Deployment rollback, worker checks and successful slot switch passed.'
