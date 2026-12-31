#!/usr/bin/env bash
set -euo pipefail
printf 'staging %040d sha256:%064d owner/beautyos-server/actions/runs/1 1 preview\n' 1 1 | BOS_HOME="$PWD" BOS_REHEARSAL=offline bash infra/deploy.sh
if [[ ${GITHUB_ACTIONS:-} != true && ${BOS_DISPOSABLE:-} != yes ]]; then exit 0; fi
[[ ! -f .env && ! -e .local/keys && ! -e .local/edge && ! -e .local/certs ]] || { echo "Use a clean isolated checkout for rehearsal" >&2; exit 1; }
project="bosfixture$(openssl rand -hex 10)"
export BOS_IMAGE="beautyos-server:$project" RELEASE_SHA=fixture COMPOSE_PROJECT_NAME="$project" BOS_ENV=staging BOS_DOMAIN=stage.beautyos.example.com
dc(){ docker compose -p "$project" -f infra/compose.yaml -f infra/fixture.yaml "$@"; }
source infra/switch.sh
[[ -z $(dc ps -aq) ]]
trap 'dc down -v --remove-orphans' EXIT
node tools/keys.mjs
chmod 444 .local/keys/{runtime-1,smtp,sms,postgres,backup}
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=*.$BOS_DOMAIN" \
  -addext "subjectAltName=DNS:*.$BOS_DOMAIN" -keyout .local/certs/privkey.pem -out .local/certs/fullchain.pem 2>/dev/null
docker build -f infra/Dockerfile --build-arg BOS_ENV=staging -t "$BOS_IMAGE" .
dc up -d --wait postgres
dc run --rm --user 0:0 maintenance chown 1000:1000 /data/vault /data/objects /data/branding /data/backups /data/restore
dc run --rm maintenance node tools/manage.mjs bootstrap
dc up -d --wait blue worker caddy
dc exec -T blue node tools/health.mjs
port=$(dc port caddy 443)
[[ $port =~ ^127\.0\.0\.1:([0-9]+)$ ]]
port=${BASH_REMATCH[1]}
probe(){
  curl --noproxy '*' --fail --max-time 12 --silent --show-error \
    --cacert .local/certs/fullchain.pem --resolve "api.$BOS_DOMAIN:$port:127.0.0.1" \
    -H "Host: api.$BOS_DOMAIN" "https://api.$BOS_DOMAIN:$port/api/ready" |
    node -e 'const payload=JSON.parse(require("node:fs").readFileSync(0));if(!payload.ok||payload.sha!==process.argv[1])process.exit(1)' "$1"
}
probe fixture
dc up -d --wait green
switch green
probe fixture-candidate
if dc exec -T -e RELEASE_SHA=invalid green node tools/health.mjs; then exit 1; fi
switch blue
probe fixture
dc stop green
dc exec -T blue node tools/health.mjs
echo 'Verified the TLS switch and return to the running application after a failed health check.'
